import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  GeminiServiceError,
  getGeminiKeysCount,
  runWithGeminiKeyFailover,
} from './geminiKeyPool.js';
import { extractPdfPageTextForCompare } from './pdfPageTextService.js';
import { toPhysicalPdfPage } from '../utils/pdfPageMap.js';
import { devaToNum, toDeva } from '../utils/markdownUtils.js';
import type { GroundingSource } from '../types.js';
import { searchLiveWebSources } from './externalWebSearchService.js';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FAST_FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export interface ValidateUserKeyResult {
  valid: boolean;
  model?: string;
  vertexai?: boolean;
  statusCode?: number;
  messageNe: string;
}

export interface SmartSearchCandidateInput {
  folderName: string;
  subfolderName?: string;
  pdfName: string;
  pdfPath: string;
  recordType: string;
  sectionId: string;
  headerTitle: string;
  page: string;
  cachedSummaryNepali?: string;
}

export interface SmartSearchWithUserKeyRequest {
  query: string;
  userApiKey?: string;
  allowServerKey?: boolean;
  useGoogleSearch: boolean;
  candidates: SmartSearchCandidateInput[];
  preferredModel?: string;
  preferredVertexai?: boolean;
  scopeFolderName?: string;
  scopePdfName?: string;
}

export interface SmartSearchWithUserKeyResponse {
  mode: 'pdf-only' | 'pdf-and-internet';
  modelUsed: string;
  confirmedPdfName?: string;
  confirmedFolder?: string;
  confirmedPdfPath?: string;
  headerTitle?: string;
  pageLabel?: string;
  physicalPdfPage?: number;
  answerNepali: string;
  keyPoints: string[];
  groundingSources: GroundingSource[];
  searchQueries: string[];
  extractedPdfUsed: boolean;
  internetWarning?: string;
  matchedSentence?: string;
  rewrittenQueries?: string[];
  verifiedChunksCount?: number;
}

export interface ClientAttemptConfig {
  vertexai: boolean;
  model: string;
  thinkingLevel?: ThinkingLevel;
}

export function createUserGeminiClient(
  apiKey: string,
  timeoutMs = 18_000,
  vertexai = false,
  apiVersion?: string
): GoogleGenAI {
  const safeTimeoutMs = Math.max(10_500, timeoutMs);
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    ...(vertexai ? { vertexai: true } : {}),
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      timeout: safeTimeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getClientAttemptsForKey(
  apiKey: string,
  preferredVertexai?: boolean,
  preferredModel?: string
): ClientAttemptConfig[] {
  const makeListForEndpoint = (vertexai: boolean): ClientAttemptConfig[] => [
    { vertexai, model: PRIMARY_MODEL, thinkingLevel: ThinkingLevel.LOW },
    { vertexai, model: FAST_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL },
  ];

  let list: ClientAttemptConfig[];
  if (typeof preferredVertexai === 'boolean') {
    list = makeListForEndpoint(preferredVertexai);
  } else if (apiKey.trim().startsWith('AQ.')) {
    list = [...makeListForEndpoint(false), ...makeListForEndpoint(true)];
  } else {
    list = [...makeListForEndpoint(false), { vertexai: true, model: PRIMARY_MODEL, thinkingLevel: ThinkingLevel.LOW }];
  }

  if (preferredModel) {
    const idx = list.findIndex(
      item =>
        item.model === preferredModel &&
        (typeof preferredVertexai !== 'boolean' || item.vertexai === preferredVertexai)
    );
    if (idx > 0) {
      const [chosen] = list.splice(idx, 1);
      list.unshift(chosen);
    }
  }
  return list;
}

function stripQuotaBoilerplate(text: string): string {
  return text
    .replace(/You exceeded your current quota,?\s*please check your plan and billing details\.?/gi, '')
    .replace(/For more information on this error,?\s*head to:\s*https?:\/\/\S+/gi, '')
    .replace(/To monitor your current usage,?\s*head to:\s*https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeGoogleErrorDetail(rawMsg: string): string {
  const cleaned = String(rawMsg || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[KEY]')
    .replace(/AQ\.[0-9A-Za-z_.-]{10,}/g, '[KEY]');

  // Parse Google JSON error payload (even if nested or prefixed with HTTP status text)
  try {
    const jsonStart = cleaned.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(cleaned.slice(jsonStart));
      const errObj = parsed?.error || parsed;
      const errMsg = String(errObj?.message || '');
      const details = Array.isArray(errObj?.details) ? errObj.details : [];
      const parts: string[] = [];

      for (const d of details) {
        const typeStr = String(d?.['@type'] || '');
        if (typeStr.includes('Help')) continue;
        if (Array.isArray(d?.violations)) {
          for (const v of d.violations) {
            const metric = v?.quotaMetric || v?.quotaId || v?.subject || '';
            const model = v?.quotaDimensions?.model || '';
            const limitVal = v?.quotaValue !== undefined ? `limit=${v.quotaValue}` : '';
            const desc = v?.description ? String(v.description) : '';
            const piece = [model, metric, limitVal, desc].filter(Boolean).join(' ');
            if (piece) parts.push(piece);
          }
        }
        if (d?.retryDelay) parts.push(`retry=${d.retryDelay}`);
        if (d?.reason) parts.push(`reason=${d.reason}`);
      }

      const strippedMsg = stripQuotaBoilerplate(errMsg);
      if (strippedMsg) parts.push(strippedMsg);

      if (parts.length > 0) {
        return parts.join(' | ').slice(0, 320);
      }
      const statusText = String(errObj?.status || errObj?.code || '');
      if (statusText) {
        return `status=${statusText} (no quotaMetric details returned by Google)`;
      }
    }
  } catch {
    // fall back to text extraction
  }

  return stripQuotaBoilerplate(cleaned).slice(0, 320) || cleaned.replace(/\s+/g, ' ').trim().slice(0, 320);
}

interface AttemptFailure {
  endpoint: 'vertex' | 'aistudio';
  model: string;
  status: number;
  detail: string;
  rawErr: any;
}

function summarizeFailures(failures: AttemptFailure[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const f of failures) {
    const key = `${f.model}(${f.endpoint})`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`${key}:${f.status} ${f.detail.slice(0, 160)}`);
  }
  return lines.slice(0, 4).join(' || ').slice(0, 620);
}

function extractGroundingDetails(response: any): {
  groundingSources: GroundingSource[];
  searchQueries: string[];
} {
  const metadata = response?.candidates?.[0]?.groundingMetadata;
  const rawChunks = Array.isArray(metadata?.groundingChunks) ? metadata.groundingChunks : [];
  const seenUris = new Set<string>();
  const groundingSources: GroundingSource[] = [];

  for (const chunk of rawChunks) {
    const uri = String(chunk?.web?.uri || '').trim();
    const title = String(chunk?.web?.title || '').trim();
    if (!uri || seenUris.has(uri)) continue;
    seenUris.add(uri);
    groundingSources.push({
      uri,
      title: title || uri,
    });
  }

  const searchQueries: string[] = Array.isArray(metadata?.webSearchQueries)
    ? metadata.webSearchQueries.map((q: any) => String(q || '').trim()).filter(Boolean)
    : [];

  return { groundingSources, searchQueries };
}

export function parseApiErrorMessage(
  err: any,
  context?: { isExpressAqKey?: boolean; useGoogleSearch?: boolean; failuresSummary?: string }
): { status: number; messageNe: string } {
  const status = typeof err?.status === 'number' ? err.status : 500;
  const msg = String(err?.message || err || '');
  const lower = `${msg} ${context?.failuresSummary || ''}`.toLowerCase();
  const shortDetail = sanitizeGoogleErrorDetail(msg);
  const summaryTail = context?.failuresSummary ? ` [${context.failuresSummary}]` : ` (${shortDetail})`;

  if (status === 429 || msg.includes('RESOURCE_EXHAUSTED') || lower.includes('quota')) {
    const retryMatch = msg.match(/retry in\s+([\d.]+)s/i);
    const retrySec = retryMatch ? Math.ceil(Number(retryMatch[1])) : null;
    if (
      lower.includes('limit: 0') ||
      lower.includes('limit=0') ||
      lower.includes('limit:0') ||
      lower.includes('free_tier') ||
      (context?.useGoogleSearch && !retrySec)
    ) {
      return {
        status: 429,
        messageNe: context?.useGoogleSearch
          ? `तपाईंको Key को सामान्य कोटा सकिएको होइन — तर "बाह्य इन्टरनेट" (Search Grounding) टुलमा Free Tier (वा Billing बिनाको) कोटा रोकिएको (429) देखियो। "बाह्य इन्टरनेट" टिक हटाएर स्थानीय PDF बाट खोज्न यही Key मज्जाले चल्छ।${summaryTail}`
          : `Gemini API बाट 429 कोटा सीमा (Limit=0) त्रुटि:${summaryTail}`,
      };
    }
    return {
      status: 429,
      messageNe: retrySec
        ? `Gemini API बाट 429 गति सीमा (${retrySec} सेकेन्ड पछि पुनः प्रयास गर्नुहोस्):${summaryTail}`
        : `Gemini API बाट 429 कोटा त्रुटि:${summaryTail}`,
    };
  }
  if (status === 403 || lower.includes('permission_denied')) {
    if (context?.isExpressAqKey && context?.useGoogleSearch) {
      return {
        status: 403,
        messageNe: `यो Key बाट स्थानीय PDF खोज चल्छ, तर "बाह्य इन्टरनेट" (Search Grounding) का लागि Google Cloud Billing / अनुमति आवश्यक देखियो ("बाह्य इन्टरनेट" टिक हटाएर PDF मात्र खोज्न सक्नुहुन्छ)।${summaryTail}`,
      };
    }
    return {
      status: 403,
      messageNe: `Gemini API बाट 403 अनुमति/बिलिङ त्रुटि:${summaryTail}`,
    };
  }
  if (
    status === 401 ||
    status === 400 ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API key not valid') ||
    msg.includes('UNAUTHENTICATED')
  ) {
    return {
      status: 401,
      messageNe: 'यो Gemini API Key अमान्य छ वा मिलेन। कृपया सही Key जाँच गर्नुहोस्।',
    };
  }
  if (
    status === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      status: 503,
      messageNe:
        'Gemini AI सर्भरमा हाल अत्यधिक चाप (503 Temporary High Demand) छ। कृपया केही सेकेन्डपछि पुनः प्रयास गर्नुहोस्।',
    };
  }
  if (lower.includes('timeout') || lower.includes('aborted')) {
    return {
      status: 504,
      messageNe: 'Gemini सर्भरबाट जवाफ आउन समय लाग्यो (Timeout)। पुनः प्रयास गर्नुहोस्।',
    };
  }
  return {
    status,
    messageNe: `Gemini अनुरोध पूरा हुन सकेन:${summaryTail}`,
  };
}

export function pickHigherPriorityError(prev: any, next: any): any {
  if (!prev) return next;
  const prevStatus = typeof prev?.status === 'number' ? prev.status : 500;
  if (prevStatus === 429 || prevStatus === 403) {
    return prev;
  }
  return next;
}

export async function validateUserGeminiKey(rawApiKey: string): Promise<ValidateUserKeyResult> {
  const apiKey = String(rawApiKey || '').trim();
  if (!apiKey || apiKey.length < 15) {
    return {
      valid: false,
      statusCode: 400,
      messageNe: 'कृपया वैध Gemini API Key (AIza... वा AQ....) राख्नुहोस्।',
    };
  }

  const attempts = getClientAttemptsForKey(apiKey);
  let bestErr: any = null;

  for (const attempt of attempts) {
    const ai = createUserGeminiClient(apiKey, 12_000, attempt.vertexai);
    try {
      await ai.models.generateContent({
        model: attempt.model,
        contents: 'Reply with OK',
        ...(attempt.thinkingLevel
          ? { config: { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } } }
          : {}),
      });
      return {
        valid: true,
        model: attempt.model,
        vertexai: attempt.vertexai,
        statusCode: 200,
        messageNe: 'Gemini API Key मान्य छ ✓',
      };
    } catch (err: any) {
      bestErr = pickHigherPriorityError(bestErr, err);
    }
  }

  const parsed = parseApiErrorMessage(bestErr);
  return {
    valid: false,
    statusCode: parsed.status,
    messageNe: parsed.messageNe,
  };
}

interface RawLegalRow {
  folder_id?: string;
  subfolder_id?: string;
  folder_name?: string;
  subfolder_name?: string;
  section_id?: string;
  title_name?: string;
  title_page?: string;
  anusuchi_id?: string;
  anusuchi_title?: string;
  anusuchi_print_page?: string;
  pdf_name?: string;
  pdf_path?: string;
  type?: string;
}

interface IndexedBm25Row {
  row: RawLegalRow;
  tokens: Set<string>;
  titleNorm: string;
  metaNorm: string;
  len: number;
}

let cachedBm25Index: { docs: IndexedBm25Row[]; avgLen: number; idf: Map<string, number> } | null = null;

const NEPALI_STOP_WORDS = new Set([
  'र', 'वा', 'तर', 'पनि', 'तथा', 'एवं', 'मा', 'को', 'का', 'की', 'ले', 'लाई', 'बाट', 'देखि', 'सम्म',
  'नेपाल', 'नेपालको', 'ऐन', 'नियम', 'नियमावली', 'दफा', 'धारा', 'उपदफा', 'अनुसूची', 'के', 'छ', 'छन्',
  'हो', 'हुन्छ', 'हुने', 'हुनेछ', 'गर्ने', 'गरिने', 'भन्ने', 'कति', 'कसरी', 'कुन', 'कहाँ', 'भए',
  'भने', 'गर्दा', 'गरे', 'लागि', 'सम्बन्धी', 'व्यवस्था', 'बमोजिम', 'अनुसार', 'the', 'of', 'in', 'to',
  'and', 'for', 'is', 'are', 'what', 'how', 'under', 'nepal', 'act', 'law', 'rule', 'section',
]);

function tokenizeForBm25(text: string): string[] {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[।,.;:!?'"()[\]{}<>/\\|—–\-+*=~`@#$%^&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(' ');
  const out: string[] = [];
  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    if (NEPALI_STOP_WORDS.has(tok)) continue;
    out.push(tok);
    const stripped = tok.replace(/(हरूमा|हरूको|हरूलाई|हरुमा|हरुको|हरुलाई|बाट|देखि|सम्म|लाई|मा|को|का|की|ले|हरु|हरू|सँग|संग)$/u, '');
    if (stripped.length >= 2 && stripped !== tok && !NEPALI_STOP_WORDS.has(stripped)) {
      out.push(stripped);
    }
  }
  return out;
}

function getAllRowsBm25Index(): { docs: IndexedBm25Row[]; avgLen: number; idf: Map<string, number> } | null {
  if (cachedBm25Index) return cachedBm25Index;
  const candidatesPaths = [
    path.resolve(process.cwd(), 'src/data/all_rows.json'),
    path.resolve(process.cwd(), 'data/all_rows.json'),
  ];
  let rows: RawLegalRow[] | null = null;
  for (const filePath of candidatesPaths) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (Array.isArray(raw) && raw.length > 0) {
        rows = raw as RawLegalRow[];
        break;
      }
    } catch {
      // try next path
    }
  }
  if (!rows) return null;

  const docs: IndexedBm25Row[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;

  for (const row of rows) {
    const title = String(row.title_name || row.anusuchi_title || '');
    const meta = `${row.pdf_name || ''} ${row.folder_name || ''} ${row.subfolder_name || ''} ${row.section_id || ''} ${row.anusuchi_id || ''}`;
    const tokList = tokenizeForBm25(`${title} ${title} ${meta}`);
    const tokSet = new Set(tokList);
    totalLen += Math.max(1, tokList.length);
    for (const t of tokSet) {
      df.set(t, (df.get(t) || 0) + 1);
    }
    docs.push({
      row,
      tokens: tokSet,
      titleNorm: title.toLowerCase(),
      metaNorm: meta.toLowerCase(),
      len: Math.max(1, tokList.length),
    });
  }

  const N = docs.length;
  const idf = new Map<string, number>();
  for (const [term, freq] of df.entries()) {
    idf.set(term, Math.log(1 + (N - freq + 0.5) / (freq + 0.5)));
  }

  cachedBm25Index = {
    docs,
    avgLen: totalLen / Math.max(1, N),
    idf,
  };
  return cachedBm25Index;
}

function shouldRunQueryRewrite(query: string, initialCandidates: SmartSearchCandidateInput[]): boolean {
  const q = query.trim();
  if (q.length < 12) return false;
  const hasExplicitNumber = /(?:दफा|धारा|नियम|उपदफा|अनुसूची|dafa|dhara|niyam|anusuchi)\s*[०-९0-9]+/i.test(q);
  if (hasExplicitNumber && q.length <= 42 && initialCandidates.length > 0) {
    return false;
  }
  return true;
}

async function rewriteLegalQueryWithGemini(params: {
  query: string;
  apiKey: string;
  allowServerKey?: boolean;
  attempts: ClientAttemptConfig[];
  scopeFolderName?: string;
  scopePdfName?: string;
}): Promise<{ rewrittenTerms: string[]; actHint?: string }> {
  const { query, apiKey, allowServerKey, attempts, scopeFolderName, scopePdfName } = params;
  const scopeNote = scopePdfName
    ? `सीमा: "${scopePdfName}" PDF मात्र।`
    : scopeFolderName
    ? `सीमा: "${scopeFolderName}" फोल्डर मात्र।`
    : '';
  const rewritePrompt = `${scopeNote}प्रयोगकर्ताको प्रश्नलाई नेपालका प्रचलित कानुनी ऐन, संहिता र नियमहरूमा प्रयोग हुने सटीक औपचारिक देवनागरी शब्दहरूमा रूपान्तरण (Query Rewrite) गर्नुहोस्।
प्रश्न: "${query}"
नियम:
- rewrittenTerms मा ४ देखि ८ वटा छोटा कानुनी मुख्य शब्द वा वाक्यांश दिनुहोस्।
- यदि प्रश्न कुनै विशेष ऐन/संहितासँग स्पष्ट जोडिएको छ भने actHint मा त्यो ऐनको छोटो नाम लेख्नुहोस्, नत्र खाली स्ट्रिङ।`;

  const runCall = async (ai: GoogleGenAI, model: string): Promise<{ rewrittenTerms: string[]; actHint?: string }> => {
    const res = await ai.models.generateContent({
      model,
      contents: rewritePrompt,
      config: {
        systemInstruction:
          'तपाईं नेपाली कानुनी खोज-शब्द (Query Rewrite) विशेषज्ञ हुनुहुन्छ। सामान्य/बोलचालको प्रश्नलाई नेपालको ऐन/नियमका औपचारिक कानुनी शब्दमा मात्र रूपान्तरण गर्नुहोस्।',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            rewrittenTerms: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            actHint: { type: Type.STRING },
          },
          required: ['rewrittenTerms'],
        },
        ...(model === FAST_FALLBACK_MODEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } : {}),
      },
    });
    const parsed = JSON.parse((res.text || '{}').trim());
    const terms = Array.isArray(parsed.rewrittenTerms)
      ? parsed.rewrittenTerms
          .map((t: any) => String(t || '').trim())
          .filter((t: string) => t.length >= 2)
          .slice(0, 8)
      : [];
    const actHint = String(parsed.actHint || '').trim() || undefined;
    return { rewrittenTerms: terms, actHint };
  };

  if (apiKey.length >= 15) {
    const fastAttempt =
      attempts.find(a => a.model === FAST_FALLBACK_MODEL) || attempts[0];
    if (fastAttempt) {
      try {
        const ai = createUserGeminiClient(apiKey, 6_500, fastAttempt.vertexai);
        const out = await runCall(ai, fastAttempt.model);
        if (out.rewrittenTerms.length > 0) return out;
      } catch {
        // non-fatal fallback
      }
    }
  }

  if (allowServerKey && getGeminiKeysCount() > 0) {
    try {
      const out = await runWithGeminiKeyFailover(
        ai => runCall(ai, FAST_FALLBACK_MODEL),
        `${FAST_FALLBACK_MODEL}::rewrite`,
        { timeoutMs: 5_000, budgetMs: 6_500, maxAttempts: 2 }
      );
      if (out.rewrittenTerms.length > 0) return out;
    } catch {
      // non-fatal fallback
    }
  }

  return { rewrittenTerms: [] };
}

function retrieveCandidatesByBm25(params: {
  rewrittenTerms: string[];
  actHint?: string;
  scopeFolderName?: string;
  scopePdfName?: string;
  maxResults?: number;
}): SmartSearchCandidateInput[] {
  const index = getAllRowsBm25Index();
  if (!index || params.rewrittenTerms.length === 0) return [];

  const queryPhrases = params.rewrittenTerms.map(t => t.toLowerCase()).filter(t => t.length >= 2);
  const queryTokens = Array.from(new Set(tokenizeForBm25(params.rewrittenTerms.join(' '))));
  if (queryTokens.length === 0 && queryPhrases.length === 0) return [];

  const actHintNorm = String(params.actHint || '').toLowerCase().trim();
  const scopeFolderNorm = String(params.scopeFolderName || '').toLowerCase().trim();
  const scopePdfNorm = String(params.scopePdfName || '').toLowerCase().trim();
  const avgLen = index.avgLen;
  const k1 = 1.2;
  const b = 0.6;

  const scored: Array<{ doc: IndexedBm25Row; score: number }> = [];
  for (const doc of index.docs) {
    const r = doc.row;
    if (scopePdfNorm && String(r.pdf_name || '').toLowerCase().trim() !== scopePdfNorm) continue;
    if (scopeFolderNorm && String(r.folder_name || '').toLowerCase().trim() !== scopeFolderNorm) continue;

    let score = 0;
    for (const term of queryTokens) {
      if (!doc.tokens.has(term)) continue;
      const idf = index.idf.get(term) || 1;
      const inTitleBoost = doc.titleNorm.includes(term) ? 1.65 : 1.0;
      const tf = inTitleBoost > 1 ? 2 : 1;
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.len / avgLen)))) * inTitleBoost;
    }

    for (const phrase of queryPhrases) {
      if (phrase.length >= 4 && doc.titleNorm.includes(phrase)) {
        score += 4.5;
      } else if (phrase.length >= 4 && doc.metaNorm.includes(phrase)) {
        score += 1.8;
      }
    }

    if (actHintNorm && actHintNorm.length >= 3 && doc.metaNorm.includes(actHintNorm)) {
      score += 3.2;
    }

    if (score >= 2.2) {
      scored.push({ doc, score });
    }
  }

  scored.sort((a, b2) => b2.score - a.score);
  const picked: SmartSearchCandidateInput[] = [];
  const pdfCount = new Map<string, number>();
  const maxOut = params.maxResults ?? 4;

  for (const { doc } of scored) {
    const r = doc.row;
    const pdfPath = String(r.pdf_path || '').trim();
    const pdfName = String(r.pdf_name || '').trim();
    if (!pdfPath || !pdfName) continue;
    const perPdf = pdfCount.get(pdfPath) || 0;
    if (!scopePdfNorm && perPdf >= 1) continue;
    pdfCount.set(pdfPath, perPdf + 1);

    picked.push({
      folderName: String(r.folder_name || '').trim(),
      subfolderName: String(r.subfolder_name || '').trim() || undefined,
      pdfName,
      pdfPath,
      recordType: String(r.type || (r.anusuchi_id ? 'अनुसूची' : 'दफा')).trim(),
      sectionId: String(r.section_id || r.anusuchi_id || '').trim(),
      headerTitle: String(r.title_name || r.anusuchi_title || '').trim(),
      page: String(r.title_page || r.anusuchi_print_page || '१').trim(),
    });
    if (picked.length >= maxOut) break;
  }

  return picked;
}

function mergeCandidatesWithRescued(
  original: SmartSearchCandidateInput[],
  rescued: SmartSearchCandidateInput[],
  maxTotal = 6
): SmartSearchCandidateInput[] {
  const seen = new Set<string>();
  const merged: SmartSearchCandidateInput[] = [];
  const makeKey = (c: SmartSearchCandidateInput) =>
    `${c.pdfPath}::${c.recordType}::${c.sectionId}::${c.page}`;

  const pushUnique = (c: SmartSearchCandidateInput) => {
    const key = makeKey(c);
    if (seen.has(key) || merged.length >= maxTotal) return;
    seen.add(key);
    merged.push(c);
  };

  for (const c of original.slice(0, 3)) pushUnique(c);
  const existingPdfs = new Set(merged.map(m => m.pdfPath));
  for (const c of rescued) {
    if (!existingPdfs.has(c.pdfPath)) {
      pushUnique(c);
      existingPdfs.add(c.pdfPath);
    }
  }
  for (const c of rescued) pushUnique(c);
  for (const c of original.slice(3)) pushUnique(c);

  return merged;
}

interface PreparedPdfChunk {
  index: number;
  candidate: SmartSearchCandidateInput;
  dataPageNum: number;
  physicalPage: number;
  extractedPageText: string;
  extractedPdfUsed: boolean;
}

interface PreparedPdfContext {
  primary: SmartSearchCandidateInput;
  dataPageNum: number;
  physicalPage: number;
  extractedPageText: string;
  extractedPdfUsed: boolean;
  verifiedChunksCount: number;
  chunks: PreparedPdfChunk[];
  contextLines: string;
}

async function prepareLocalPdfContext(
  candidates: SmartSearchCandidateInput[]
): Promise<PreparedPdfContext | null> {
  if (candidates.length === 0) return null;

  const selectedSlots: Array<{ index: number; candidate: SmartSearchCandidateInput; dataPageNum: number; physicalPage: number }> = [];
  const usedSlotKeys = new Set<string>();
  const usedPdfs = new Set<string>();

  for (let i = 0; i < candidates.length && selectedSlots.length < 3; i++) {
    const c = candidates[i];
    if (!c.pdfPath || usedPdfs.has(c.pdfPath)) continue;
    const dataPageNum = devaToNum(c.page || '1');
    const physicalPage = toPhysicalPdfPage(c.pdfPath, dataPageNum);
    usedPdfs.add(c.pdfPath);
    usedSlotKeys.add(`${c.pdfPath}::${physicalPage}`);
    selectedSlots.push({ index: i + 1, candidate: c, dataPageNum, physicalPage });
  }

  for (let i = 0; i < candidates.length && selectedSlots.length < 3; i++) {
    const c = candidates[i];
    if (!c.pdfPath) continue;
    const dataPageNum = devaToNum(c.page || '1');
    const physicalPage = toPhysicalPdfPage(c.pdfPath, dataPageNum);
    const key = `${c.pdfPath}::${physicalPage}`;
    if (usedSlotKeys.has(key)) continue;
    usedSlotKeys.add(key);
    selectedSlots.push({ index: i + 1, candidate: c, dataPageNum, physicalPage });
  }

  const chunks: PreparedPdfChunk[] = await Promise.all(
    selectedSlots.map(async slot => {
      let extractedPageText = '';
      let extractedPdfUsed = false;
      try {
        const pageExtract = await extractPdfPageTextForCompare(slot.candidate.pdfPath, slot.physicalPage, 2);
        if (pageExtract.text && !pageExtract.corruptedCmap) {
          extractedPageText = pageExtract.text.slice(0, 3200);
          extractedPdfUsed = true;
        }
      } catch {
        // Gracefully continue with verified PDF structure & cached summary if raw PDF page read fails
      }
      return {
        index: slot.index,
        candidate: slot.candidate,
        dataPageNum: slot.dataPageNum,
        physicalPage: slot.physicalPage,
        extractedPageText,
        extractedPdfUsed,
      };
    })
  );

  const primaryChunk = chunks.find(ch => ch.extractedPdfUsed) || chunks[0];
  const primary = primaryChunk?.candidate || candidates[0];
  const dataPageNum = primaryChunk?.dataPageNum || devaToNum(primary.page || '1');
  const physicalPage = primaryChunk?.physicalPage || toPhysicalPdfPage(primary.pdfPath, dataPageNum);
  const extractedChunks = chunks.filter(ch => ch.extractedPdfUsed && ch.extractedPageText);
  const extractedPdfUsed = extractedChunks.length > 0;
  const verifiedChunksCount = extractedChunks.length;

  const contextLines = candidates
    .map((c, idx) => {
      const cachedPart = c.cachedSummaryNepali
        ? `\n   - संकलित सारांश: ${c.cachedSummaryNepali}`
        : '';
      return `${idx + 1}. फोल्डर: ${c.folderName}${c.subfolderName ? ` > ${c.subfolderName}` : ''} | PDF: ${c.pdfName} | पहिचान: ${c.recordType} ${c.sectionId} | शीर्षक: ${c.headerTitle} | पृष्ठ: ${c.page}${cachedPart}`;
    })
    .join('\n');

  return {
    primary,
    dataPageNum,
    physicalPage,
    extractedPageText: primaryChunk?.extractedPageText || '',
    extractedPdfUsed,
    verifiedChunksCount,
    chunks,
    contextLines,
  };
}

function formatMultiChunkPdfText(chunks: PreparedPdfChunk[], maxCharsPerChunk = 3200): string {
  const usable = chunks.filter(ch => ch.extractedPdfUsed && ch.extractedPageText);
  if (usable.length === 0) return '';
  return usable
    .map(
      ch =>
        `[स्रोत ${toDeva(ch.index)}] ${ch.candidate.pdfName} | ${ch.candidate.recordType} ${ch.candidate.sectionId} — ${ch.candidate.headerTitle} (PDF पृ. ${toDeva(ch.physicalPage)}–${toDeva(ch.physicalPage + 1)})\n${ch.extractedPageText.slice(0, maxCharsPerChunk)}`
    )
    .join('\n\n---\n\n');
}

async function runLocalPdfOnlySearch(params: {
  query: string;
  apiKey: string;
  allowServerKey?: boolean;
  attempts: ClientAttemptConfig[];
  pdfContext: PreparedPdfContext;
  internetWarning?: string;
  scopeFolderName?: string;
  scopePdfName?: string;
  rewrittenQueries?: string[];
}): Promise<SmartSearchWithUserKeyResponse> {
  const {
    query,
    apiKey,
    allowServerKey,
    attempts,
    pdfContext,
    internetWarning,
    scopeFolderName,
    scopePdfName,
    rewrittenQueries,
  } = params;
  const { primary, dataPageNum, physicalPage, extractedPdfUsed, verifiedChunksCount, chunks, contextLines } =
    pdfContext;
  const multiChunkText = formatMultiChunkPdfText(chunks, 3200);

  const scopeLine = scopePdfName
    ? `व्यक्तिगत PDF सीमा: केवल "${scopePdfName}" PDF कागजात भित्रबाट मात्र उत्तर दिनुहोस् (अन्य PDF वा बाह्य स्रोत नल्याउनुहोस्)\n`
    : scopeFolderName
    ? `फोल्डर सीमा: केवल "${scopeFolderName}" फोल्डर भित्रका PDF कागजातहरू मात्र\n`
    : '';

  const rewriteNote =
    rewrittenQueries && rewrittenQueries.length > 0
      ? `खोज-विस्तार शब्दहरू (Query Rewrite): ${rewrittenQueries.join(', ')}\n`
      : '';

  const prompt = `${scopeLine}${rewriteNote}प्रयोगकर्ताको प्रश्न: "${query}"

=== पुष्टि भएको स्थानीय PDF संरचना र उम्मेदवार सूची ===
${contextLines}

${
  multiChunkText
    ? `=== बहु-स्रोत (Multi-Chunk RAG) वास्तविक PDF पाठ ===\n${multiChunkText}`
    : '(नोट: यी PDF बाट सिधै युनिकोड पाठ निकाल्न स्क्यान/Preeti सीमा रहेकाले माथि पुष्टि भएको शीर्षक र संकलित सारांशका आधारमा मात्र उत्तर दिनुहोस्।)'
}

अनिवार्य नियमहरू:
१. माथि दिइएका सबै उम्मेदवार र PDF स्रोतहरू (१, २, ३...) तुलना गरेर प्रश्नको सबैभन्दा सटीक उत्तर दिने **एउटै मुख्य स्रोत** छान्नुहोस् र matchedCandidateIndex मा त्यसको नम्बर (1-based integer) लेख्नुहोस्।
२. केवल माथि दिइएको स्थानीय PDF संरचना र PDF पाठ भित्रबाट मात्र उत्तर दिनुहोस्। बाहिरी वेबसाइट वा इन्टरनेटको कुरा कदापि नल्याउनुहोस्।
३. matchedSentence मा उक्त दफा/उपदफा वा PDF पाठको सबैभन्दा निर्णायक **१ सटीक वाक्य** जस्ताको तस्तै वा स्पष्ट रूपमा लेख्नुहोस्।
४. प्रयोगकर्ताले जे सोधेको छ (जस्तै यदि केवल धारा ५ वा दफा ७ मात्र सोधेको छ भने), त्यही धारा/दफा/अनुसूची र त्यसका उपदफाको मात्र स्पष्ट र सटीक उत्तर दिनुहोस् — अन्य असम्बन्धित दफा वा भूमिका नथप्नुहोस्।
५. headerTitle, confirmedPdfName, confirmedFolder, pageLabel, matchedSentence र answerNepali शुद्ध नेपाली देवनागरी युनिकोडमा लेख्नुहोस्।`;

  const executeLocalCall = async (
    ai: GoogleGenAI,
    model: string,
    thinkingLevel?: ThinkingLevel
  ): Promise<SmartSearchWithUserKeyResponse> => {
    const config: Record<string, any> = {
      systemInstruction:
        'तपाईं स्थानीय नेपाली कानुनी PDF संग्रह भित्रबाट मात्र उत्तर दिने विशेषज्ञ विश्लेषक हुनुहुन्छ। दिइएका बहु-स्रोत PDF पृष्ठहरू तुलना गरी सबैभन्दा सटीक स्रोत, लक्षित दफा/उपदफा/धारा/अनुसूची, निर्णायक वाक्य (matchedSentence), सारांश र पृष्ठ नम्बर स्पष्ट नेपालीमा दिनुहोस्।',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          matchedCandidateIndex: { type: Type.INTEGER },
          confirmedPdfName: { type: Type.STRING },
          confirmedFolder: { type: Type.STRING },
          headerTitle: { type: Type.STRING },
          pageLabel: { type: Type.STRING },
          matchedSentence: { type: Type.STRING },
          answerNepali: { type: Type.STRING },
          keyPoints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['confirmedPdfName', 'headerTitle', 'pageLabel', 'answerNepali'],
      },
    };
    if (thinkingLevel) {
      config.thinkingConfig = { thinkingLevel };
    }

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config,
    });

    const rawJson = (response.text || '{}').trim();
    const parsed = JSON.parse(rawJson);

    const chosenIdx = Number(parsed.matchedCandidateIndex);
    const chosenChunk =
      Number.isInteger(chosenIdx) && chosenIdx >= 1
        ? chunks.find(ch => ch.index === chosenIdx)
        : undefined;
    const finalCandidate = chosenChunk?.candidate || primary;
    const finalDataPage = chosenChunk?.dataPageNum ?? dataPageNum;
    const finalPhysicalPage = chosenChunk?.physicalPage ?? physicalPage;

    return {
      mode: 'pdf-only',
      modelUsed: model,
      confirmedPdfName: String(parsed.confirmedPdfName || finalCandidate.pdfName),
      confirmedFolder: String(parsed.confirmedFolder || finalCandidate.folderName),
      confirmedPdfPath: finalCandidate.pdfPath,
      headerTitle: String(parsed.headerTitle || finalCandidate.headerTitle),
      pageLabel: String(
        parsed.pageLabel ||
          `पुस्तक पृ. ${toDeva(finalCandidate.page || '१')}${finalPhysicalPage !== finalDataPage ? ` (PDF पृ. ${toDeva(finalPhysicalPage)})` : ''}`
      ),
      physicalPdfPage: finalPhysicalPage,
      matchedSentence: String(parsed.matchedSentence || '').trim() || undefined,
      answerNepali: String(parsed.answerNepali || '').trim(),
      keyPoints: Array.isArray(parsed.keyPoints)
        ? parsed.keyPoints.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 4)
        : [],
      groundingSources: [],
      searchQueries: [],
      extractedPdfUsed,
      verifiedChunksCount,
      ...(rewrittenQueries && rewrittenQueries.length > 0 ? { rewrittenQueries } : {}),
      ...(internetWarning ? { internetWarning } : {}),
    };
  };

  let bestErr: any = null;
  if (apiKey.length >= 15) {
    for (const attempt of attempts) {
      const ai = createUserGeminiClient(apiKey, 20_000, attempt.vertexai);
      try {
        return await executeLocalCall(ai, attempt.model, attempt.thinkingLevel);
      } catch (err: any) {
        bestErr = pickHigherPriorityError(bestErr, err);
      }
    }
  }

  if (allowServerKey && getGeminiKeysCount() > 0) {
    try {
      return await runWithGeminiKeyFailover(
        ai => executeLocalCall(ai, PRIMARY_MODEL, ThinkingLevel.LOW),
        PRIMARY_MODEL,
        { timeoutMs: 14_000, budgetMs: 24_000 }
      );
    } catch {
      try {
        return await runWithGeminiKeyFailover(
          ai => executeLocalCall(ai, FAST_FALLBACK_MODEL, ThinkingLevel.MINIMAL),
          FAST_FALLBACK_MODEL,
          { timeoutMs: 18_000, budgetMs: 36_000 }
        );
      } catch (err: any) {
        bestErr = pickHigherPriorityError(bestErr, err);
      }
    }
  }

  if (bestErr instanceof GeminiServiceError) {
    throw new Error(bestErr.message);
  }
  const mapped = parseApiErrorMessage(bestErr, {
    isExpressAqKey: apiKey.startsWith('AQ.'),
    useGoogleSearch: false,
  });
  throw new Error(mapped.messageNe);
}

export async function runSmartLegalSearchWithUserKey(
  req: SmartSearchWithUserKeyRequest
): Promise<SmartSearchWithUserKeyResponse> {
  const query = String(req.query || '').trim();
  const apiKey = String(req.userApiKey || '').trim();
  const hasValidUserKey = apiKey.length >= 15 && !apiKey.startsWith('MY_GEMINI_API_KEY');
  const canUseServerPool = Boolean(req.allowServerKey) && getGeminiKeysCount() > 0;

  if (!query) {
    throw new Error('कृपया खोज्न चाहेको विवरण वा प्रश्न लेख्नुहोस्।');
  }
  if (!hasValidUserKey && !canUseServerPool) {
    throw new Error('कृपया स्मार्ट AI खोज प्रयोग गर्न पहिले Google Sign-In गर्नुहोस्।');
  }

  const attempts = hasValidUserKey
    ? getClientAttemptsForKey(apiKey, req.preferredVertexai, req.preferredModel)
    : [];
  const initialCandidates = Array.isArray(req.candidates) ? req.candidates.slice(0, 6) : [];
  const scopePdfName = req.scopePdfName ? String(req.scopePdfName).trim() : '';
  const scopeFolderName = req.scopeFolderName ? String(req.scopeFolderName).trim() : '';
  const effectiveUseGoogleSearch = scopePdfName ? false : Boolean(req.useGoogleSearch);

  // Step 1: Server-side statutory Query Rewrite + BM25 re-retrieval for complex/natural questions
  let rewrittenQueries: string[] = [];
  let candidates = initialCandidates;
  if (shouldRunQueryRewrite(query, initialCandidates)) {
    const rewriteOut = await rewriteLegalQueryWithGemini({
      query,
      apiKey,
      allowServerKey: canUseServerPool,
      attempts,
      scopeFolderName: scopeFolderName || undefined,
      scopePdfName: scopePdfName || undefined,
    });
    rewrittenQueries = rewriteOut.rewrittenTerms;
    if (rewrittenQueries.length > 0) {
      const rescued = retrieveCandidatesByBm25({
        rewrittenTerms: rewrittenQueries,
        actHint: rewriteOut.actHint,
        scopeFolderName: scopeFolderName || undefined,
        scopePdfName: scopePdfName || undefined,
        maxResults: 4,
      });
      if (rescued.length > 0) {
        candidates = mergeCandidatesWithRescued(initialCandidates, rescued, 6);
      }
    }
  }

  // Step 2: Parallel Multi-Chunk Multi-PDF RAG extraction across Top 3 distinct PDFs/pages
  const pdfContext = await prepareLocalPdfContext(candidates);
  const multiChunkCombinedText = pdfContext ? formatMultiChunkPdfText(pdfContext.chunks, 2800) : '';
  const scopePrefix = scopeFolderName
    ? `लक्षित फोल्डर: "${scopeFolderName}" (स्थानीय खोज यही फोल्डरका PDF भित्र मात्र सीमित छ)\n`
    : '';

  // Mode 1: "बाह्य इन्टरनेट" Checkbox TICKED -> Combined Local PDF + External Internet Search via Gemini Key
  if (effectiveUseGoogleSearch) {
    const combinedPrompt = pdfContext
      ? `${scopePrefix}${rewrittenQueries.length > 0 ? `खोज-विस्तार शब्दहरू: ${rewrittenQueries.join(', ')}\n` : ''}प्रयोगकर्ताको प्रश्न: "${query}"

=== १. स्थानीय PDF संग्रहबाट मिल्ने सामग्री ===
${pdfContext.contextLines}

${
  multiChunkCombinedText
    ? `=== बहु-स्रोत (Multi-Chunk RAG) स्थानीय PDF पाठ ===\n${multiChunkCombinedText}`
    : '(स्थानीय PDF संरचना र सारांश माथि उपलब्ध छ।)'
}

=== २. बाह्य इन्टरनेट (External Search) निर्देशन ===
माथि दिइएको स्थानीय PDF को सन्दर्भ र बाह्य इन्टरनेट खोज टुल दुवैको प्रयोग गरी प्रयोगकर्ताको प्रश्नको पूर्ण, प्रमाणित र सटीक उत्तर दिनुहोस्:
- यदि स्थानीय PDF मा सान्दर्भिक व्यवस्था छ भने: **"स्थानीय PDF बाट"** शीर्षकमा PDF नाम, दफा/धारा/अनुसूची र पृष्ठ नम्बर सहित स्पष्ट लेख्नुहोस्।
- **"बाह्य इन्टरनेटबाट"** शीर्षकमा पछिल्ला संशोधन, नेपाल राजपत्र, कानुन आयोग वा आधिकारिक वेब स्रोतका तथ्यहरू संक्षिप्त रूपमा प्रस्तुत गर्नुहोस्।
- शुद्ध नेपाली देवनागरीमा (वा प्रश्न शुद्ध अङ्ग्रेजीमा भए अङ्ग्रेजीमा) लेख्नुहोस्।`
      : `${scopePrefix}प्रयोगकर्ताको प्रश्न: "${query}"

(नोट: ${scopeFolderName ? `"${scopeFolderName}" फोल्डरभित्रका PDF मा` : 'स्थानीय PDF संग्रहमा'} यस प्रश्नसँग ठ्याक्कै मिल्ने शीर्षक/दफा फेला परेन।)
कृपया बाह्य इन्टरनेट खोज टुलबाट प्रमाणित तथ्य खोजेर प्रयोगकर्ताको प्रश्नको स्पष्ट, संक्षिप्त र शुद्ध नेपाली देवनागरीमा (वा प्रश्न शुद्ध अङ्ग्रेजीमा भए अङ्ग्रेजीमा) उत्तर दिनुहोस्।`;

    const executeCombinedCall = async (
      ai: GoogleGenAI,
      model: string,
      thinkingLevel?: ThinkingLevel
    ): Promise<SmartSearchWithUserKeyResponse> => {
      const config: Record<string, any> = {
        systemInstruction:
          'तपाईं नेपाली कानुनी तथा सामान्य विषयको एकीकृत शोध सहायक हुनुहुन्छ। तपाईंले स्थानीय PDF संग्रहको सन्दर्भ (यदि उपलब्ध छ भने) र बाह्य इन्टरनेट खोज (Google Search Grounding) दुवैलाई जोडेर तथ्यपरक, स्पष्ट र शुद्ध नेपाली देवनागरीमा उत्तर दिनुपर्छ।',
        tools: [{ googleSearch: {} }],
      };
      if (thinkingLevel) {
        config.thinkingConfig = { thinkingLevel };
      }

      const response = await ai.models.generateContent({
        model,
        contents: combinedPrompt,
        config,
      });

      const answerNepali = String(response.text || '').trim();
      if (!answerNepali) {
        throw new Error('PDF र बाह्य इन्टरनेट खोजबाट उत्तर प्राप्त हुन सकेन।');
      }
      const { groundingSources, searchQueries } = extractGroundingDetails(response);
      if (groundingSources.length === 0) {
        try {
          const supplemental = await searchLiveWebSources(query, 5);
          if (supplemental.groundingSources.length > 0) {
            return {
              mode: 'pdf-and-internet',
              modelUsed: model,
              ...(pdfContext
                ? {
                    confirmedPdfName: pdfContext.primary.pdfName,
                    confirmedFolder: pdfContext.primary.folderName,
                    confirmedPdfPath: pdfContext.primary.pdfPath,
                    headerTitle: pdfContext.primary.headerTitle,
                    pageLabel: `पुस्तक पृ. ${toDeva(pdfContext.primary.page || '१')}${
                      pdfContext.physicalPage !== pdfContext.dataPageNum
                        ? ` (PDF पृ. ${toDeva(pdfContext.physicalPage)})`
                        : ''
                    }`,
                    physicalPdfPage: pdfContext.physicalPage,
                    extractedPdfUsed: pdfContext.extractedPdfUsed,
                    verifiedChunksCount: pdfContext.verifiedChunksCount,
                  }
                : { extractedPdfUsed: false, verifiedChunksCount: 0 }),
              ...(rewrittenQueries.length > 0 ? { rewrittenQueries } : {}),
              answerNepali,
              keyPoints: [],
              groundingSources: supplemental.groundingSources,
              searchQueries: searchQueries.length > 0 ? searchQueries : supplemental.searchQueries,
            };
          }
        } catch {
          // Ignore supplemental search errors
        }
      }

      return {
        mode: 'pdf-and-internet',
        modelUsed: model,
        ...(pdfContext
          ? {
              confirmedPdfName: pdfContext.primary.pdfName,
              confirmedFolder: pdfContext.primary.folderName,
              confirmedPdfPath: pdfContext.primary.pdfPath,
              headerTitle: pdfContext.primary.headerTitle,
              pageLabel: `पुस्तक पृ. ${toDeva(pdfContext.primary.page || '१')}${
                pdfContext.physicalPage !== pdfContext.dataPageNum
                  ? ` (PDF पृ. ${toDeva(pdfContext.physicalPage)})`
                  : ''
              }`,
              physicalPdfPage: pdfContext.physicalPage,
              extractedPdfUsed: pdfContext.extractedPdfUsed,
              verifiedChunksCount: pdfContext.verifiedChunksCount,
            }
          : { extractedPdfUsed: false, verifiedChunksCount: 0 }),
        ...(rewrittenQueries.length > 0 ? { rewrittenQueries } : {}),
        answerNepali,
        keyPoints: [],
        groundingSources,
        searchQueries,
      };
    };

    let bestErr: any = null;
    const failures: AttemptFailure[] = [];
    if (hasValidUserKey) {
      for (const attempt of attempts) {
        const ai = createUserGeminiClient(apiKey, 16_000, attempt.vertexai);
        try {
          return await executeCombinedCall(ai, attempt.model, attempt.thinkingLevel);
        } catch (err: any) {
          bestErr = pickHigherPriorityError(bestErr, err);
          failures.push({
            endpoint: attempt.vertexai ? 'vertex' : 'aistudio',
            model: attempt.model,
            status: typeof err?.status === 'number' ? err.status : 500,
            detail: sanitizeGoogleErrorDetail(String(err?.message || err || '')),
            rawErr: err,
          });
        }
      }
    }

    if (canUseServerPool) {
      for (const model of [PRIMARY_MODEL, FAST_FALLBACK_MODEL]) {
        try {
          return await runWithGeminiKeyFailover(
            ai =>
              executeCombinedCall(
                ai,
                model,
                model === FAST_FALLBACK_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW
              ),
            `${model}::search`,
            { timeoutMs: 12_000, budgetMs: 26_000, maxAttempts: 4 }
          );
        } catch (err: any) {
          bestErr = pickHigherPriorityError(bestErr, err);
          failures.push({
            endpoint: 'aistudio',
            model,
            status: typeof err?.status === 'number' ? err.status : 500,
            detail: sanitizeGoogleErrorDetail(String(err?.message || err || '')),
            rawErr: err,
          });
        }
      }
    }

    // Live outbound web search fallback (guarantees external internet search works reliably even on free-tier 429 grounding limits)
    const liveWeb = await searchLiveWebSources(query, 6);
    if (liveWeb.items.length > 0) {
      const webSnippetsText = liveWeb.items
        .map(
          (item, i) =>
            `${i + 1}. शीर्षक: ${item.title}\n   लिङ्क: ${item.uri}${
              item.snippet ? `\n   अंश: ${item.snippet}` : ''
            }`
        )
        .join('\n\n');

      const webSynthesisPrompt = `${scopePrefix}प्रयोगकर्ताको प्रश्न: "${query}"

${
  pdfContext
    ? `=== १. स्थानीय PDF संग्रहबाट मिल्ने सामग्री ===
${pdfContext.contextLines}
${
  multiChunkCombinedText
    ? `\nस्थानीय PDF पाठ (Multi-Chunk RAG):\n${multiChunkCombinedText.slice(0, 5000)}`
    : ''
}\n`
    : ''
}
=== २. बाह्य इन्टरनेट (Live Web Search) बाट प्राप्त ताजा स्रोतहरू ===
${webSnippetsText}

निर्देशन:
- माथि दिइएका स्थानीय PDF सन्दर्भ (यदि छ भने) र बाह्य इन्टरनेटका लाइभ वेब नतिजाहरू संश्लेषण गरी शुद्ध नेपाली देवनागरीमा (वा प्रश्न अङ्ग्रेजीमा भए अङ्ग्रेजीमा) स्पष्ट, बुँदागत र सटीक उत्तर दिनुहोस्।
- "बाह्य इन्टरनेटबाट" खण्डमा प्राप्त वेब स्रोतहरूका मुख्य तथ्य र सन्दर्भ उल्लेख गर्नुहोस्।`;

      const synthesizeWithAi = async (
        ai: GoogleGenAI,
        model: string,
        thinkingLevel: ThinkingLevel
      ): Promise<string> => {
        const res = await ai.models.generateContent({
          model,
          contents: webSynthesisPrompt,
          config: {
            systemInstruction:
              'तपाईं नेपाली कानुनी तथा सामान्य विषयको शोध सहायक हुनुहुन्छ। दिइएको लाइभ वेब खोज नतिजा र स्थानीय PDF पाठका आधारमा सटीक र स्पष्ट नेपालीमा उत्तर दिनुहोस्।',
            thinkingConfig: { thinkingLevel },
          },
        });
        const txt = String(res.text || '').trim();
        if (!txt) throw new Error('Empty synthesis output');
        return txt;
      };

      let synthesizedText = '';
      let usedSynthesisModel = 'live-web-search';

      if (hasValidUserKey) {
        for (const attempt of attempts) {
          try {
            const ai = createUserGeminiClient(apiKey, 16_000, attempt.vertexai);
            synthesizedText = await synthesizeWithAi(
              ai,
              attempt.model,
              attempt.thinkingLevel ?? ThinkingLevel.LOW
            );
            usedSynthesisModel = `${attempt.model}+live-web`;
            break;
          } catch {
            // try next
          }
        }
      }

      if (!synthesizedText && canUseServerPool) {
        for (const [m, tl] of [
          [FAST_FALLBACK_MODEL, ThinkingLevel.MINIMAL],
          [PRIMARY_MODEL, ThinkingLevel.LOW],
        ] as const) {
          try {
            synthesizedText = await runWithGeminiKeyFailover(
              ai => synthesizeWithAi(ai, m, tl),
              m,
              { timeoutMs: 12_000, budgetMs: 32_000, maxAttempts: 6 }
            );
            usedSynthesisModel = `${m}+live-web`;
            break;
          } catch {
            // try next
          }
        }
      }

      if (!synthesizedText) {
        const directLines = liveWeb.items
          .map(
            (it, idx) =>
              `${idx + 1}. **${it.title}**\n   ${it.snippet || it.uri}`
          )
          .join('\n\n');
        synthesizedText = pdfContext
          ? `**स्थानीय PDF बाट:** ${pdfContext.primary.pdfName} (${pdfContext.primary.headerTitle}, पृ. ${pdfContext.primary.page})\n\n**बाह्य इन्टरनेटबाट प्राप्त ताजा वेब नतिजाहरू:**\n${directLines}`
          : `**बाह्य इन्टरनेटबाट प्राप्त ताजा वेब नतिजाहरू:**\n${directLines}`;
      }

      return {
        mode: 'pdf-and-internet',
        modelUsed: usedSynthesisModel,
        ...(pdfContext
          ? {
              confirmedPdfName: pdfContext.primary.pdfName,
              confirmedFolder: pdfContext.primary.folderName,
              confirmedPdfPath: pdfContext.primary.pdfPath,
              headerTitle: pdfContext.primary.headerTitle,
              pageLabel: `पुस्तक पृ. ${toDeva(pdfContext.primary.page || '१')}${
                pdfContext.physicalPage !== pdfContext.dataPageNum
                  ? ` (PDF पृ. ${toDeva(pdfContext.physicalPage)})`
                  : ''
              }`,
              physicalPdfPage: pdfContext.physicalPage,
              extractedPdfUsed: pdfContext.extractedPdfUsed,
              verifiedChunksCount: pdfContext.verifiedChunksCount,
            }
          : { extractedPdfUsed: false, verifiedChunksCount: 0 }),
        ...(rewrittenQueries.length > 0 ? { rewrittenQueries } : {}),
        answerNepali: synthesizedText,
        keyPoints: [],
        groundingSources: liveWeb.groundingSources,
        searchQueries: liveWeb.searchQueries,
      };
    }

    const failuresSummary = summarizeFailures(failures);
    console.warn('[smart-search:pdf-and-internet] all grounding attempts failed:', failuresSummary);
    const isExpressAqKey = apiKey.startsWith('AQ.');
    const mapped = parseApiErrorMessage(bestErr, {
      isExpressAqKey,
      useGoogleSearch: true,
      failuresSummary,
    });

    if (pdfContext && (mapped.status === 429 || mapped.status === 403)) {
      return runLocalPdfOnlySearch({
        query,
        apiKey,
        allowServerKey: req.allowServerKey,
        attempts,
        pdfContext,
        internetWarning: mapped.messageNe,
        scopeFolderName: scopeFolderName || undefined,
        rewrittenQueries,
      });
    }

    throw new Error(mapped.messageNe);
  }

  if (!pdfContext) {
    return {
      mode: 'pdf-only',
      modelUsed: 'local-pdf-index',
      answerNepali: scopePdfName
        ? `तपाईंले खोज्नुभएको प्रश्नसँग मिल्ने कुनै दफा/धारा/अनुसूची "${scopePdfName}" PDF भित्र फेला परेन।`
        : scopeFolderName
        ? `तपाईंले खोज्नुभएको प्रश्नसँग मिल्ने कुनै PDF वा दफा/धारा/अनुसूची "${scopeFolderName}" फोल्डरभित्र फेला परेन। यस फोल्डरका PDF र बाह्य इन्टरनेट दुवैबाट खोज्न छेउको "बाह्य इन्टरनेट" चेकमार्कमा टिक लगाउनुहोस्।`
        : 'तपाईंले खोज्नुभएको प्रश्नसँग मिल्ने कुनै PDF वा दफा/धारा/अनुसूची हाम्रो स्थानीय PDF संग्रहभित्र फेला परेन। स्थानीय PDF र बाह्य इन्टरनेट दुवैबाट खोज्न चाहनुहुन्छ भने छेउको "बाह्य इन्टरनेट" चेकमार्कमा टिक लगाउनुहोस्।',
      keyPoints: [],
      groundingSources: [],
      searchQueries: [],
      extractedPdfUsed: false,
      verifiedChunksCount: 0,
      ...(rewrittenQueries.length > 0 ? { rewrittenQueries } : {}),
    };
  }

  return runLocalPdfOnlySearch({
    query,
    apiKey,
    allowServerKey: req.allowServerKey,
    attempts,
    pdfContext,
    scopeFolderName: scopeFolderName || undefined,
    scopePdfName: scopePdfName || undefined,
    rewrittenQueries,
  });
}
