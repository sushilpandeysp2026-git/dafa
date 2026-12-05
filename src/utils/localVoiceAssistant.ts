import type {
  DocumentSummary,
  LegalRow,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';
import type { VoiceActionPayload } from '../components/FloatingAiAssistantWidget';
import {
  buildRowSummarySearchText,
  canonicalizeRomanToken,
  foldNepaliPhonetic,
  matchesPreparedLegalRow,
  normalizeSearchText,
  prepareLegalQuery,
  scorePreparedLegalRowMatch,
  toAsciiDigits,
} from './legalSearch';
import {
  canonicalPdfKey,
  getDisplaySectionId,
  getDisplaySectionTitle,
  getPdfCandidateUrls,
  isAnusuchiRow,
} from './urlUtils';
import { buildDafaSummaryDocId } from './summaryDocIds';
import {
  buildSectionSpokenNepali,
  cleanPdfTitleForSpeech,
  cleanSpokenNepali,
  isConstitutionDocument,
} from './cleanSpokenNepali';

export interface LocalPortalKnowledgeBase {
  allRows: LegalRow[];
  documents: DocumentSummary[];
  cachedDafaMap: Map<string, StoredDafaSummaryRecord>;
  cachedPdfSummaries: StoredPdfSummaryRecord[];
  activeContext?: Record<string, any>;
}

interface FolderAliasSpec {
  folderTabId: string;
  folderId: string;
  labelNe: string;
  labelEn: string;
  numbers: string[];
  keywords: string[];
}

const FOLDER_ALIASES: FolderAliasSpec[] = [
  {
    folderTabId: 'all',
    folderId: 'all',
    labelNe: 'सबै कानुनी दस्तावेज (मुख्य तालिका)',
    labelEn: 'All Legal Documents',
    numbers: [],
    keywords: ['सबै दस्तावेज', 'मुख्य पृष्ठ', 'मुख्य तालिका', 'home', 'all documents', 'all files'],
  },
  {
    folderTabId: 'folder-1',
    folderId: '१.',
    labelNe: '१. नेपालको संबिधान र मुलुकी ऐन',
    labelEn: 'Folder 1: Constitution & Muluki Codes',
    numbers: ['1', '१', 'पहिलो', 'एक'],
    keywords: ['संबिधान', 'संविधान', 'मुलुकी', 'constitution', 'muluki'],
  },
  {
    folderTabId: 'folder-2',
    folderId: '२.',
    labelNe: '२. ऐन',
    labelEn: 'Folder 2: Acts',
    numbers: ['2', '२', 'दोस्रो', 'दुई'],
    keywords: ['ऐन फोल्डर', 'acts folder'],
  },
  {
    folderTabId: 'folder-3',
    folderId: '३.',
    labelNe: '३. अध्यादेश',
    labelEn: 'Folder 3: Ordinances',
    numbers: ['3', '३', 'तेस्रो', 'तीन'],
    keywords: ['अध्यादेश', 'ordinance', 'ordinances'],
  },
  {
    folderTabId: 'folder-4',
    folderId: '४.',
    labelNe: '४. नियमावली',
    labelEn: 'Folder 4: Regulations',
    numbers: ['4', '४', 'चौथो', 'चार'],
    keywords: ['नियमावली फोल्डर', 'regulations folder'],
  },
  {
    folderTabId: 'folder-5',
    folderId: '५.',
    labelNe: '५. निर्देशिका',
    labelEn: 'Folder 5: Directives',
    numbers: ['5', '५', 'पाँचौ', 'पाच', 'पाँच'],
    keywords: ['निर्देशिका फोल्डर', 'directives folder', 'guidelines folder'],
  },
  {
    folderTabId: 'folder-8',
    folderId: '८.',
    labelNe: '८. अख्तियार दुरुपयोग अनुसन्धान आयोग',
    labelEn: 'Folder 8: CIAA',
    numbers: ['8', '८', 'आठौ', 'आठ'],
    keywords: ['अख्तियार', 'भ्रष्टाचार', 'ciaa'],
  },
  {
    folderTabId: 'folder-9',
    folderId: '९.',
    labelNe: '९. भुमि समस्या समाधान समिति',
    labelEn: 'Folder 9: Land Commission',
    numbers: ['9', '९', 'नवौ', 'नौ'],
    keywords: ['भुमि समस्या', 'भूमि समस्या', 'भूमि आयोग', 'समिति', 'commission'],
  },
  {
    folderTabId: 'folder-10',
    folderId: '१०.',
    labelNe: '१०. कानुनी संगालो',
    labelEn: 'Folder 10: Legal Compendium',
    numbers: ['10', '१०', 'दशौ', 'दस', 'दश'],
    keywords: ['संगालो', 'सङ्गालो', 'कानुनी संगालो', 'sangalo'],
  },
  {
    folderTabId: 'folder-11',
    folderId: '११.',
    labelNe: '११. जोड्नु पर्ने कानुन',
    labelEn: 'Folder 11: Related Laws',
    numbers: ['11', '११', 'एघारौ', 'एघार'],
    keywords: ['जोड्नु पर्ने', 'जोड्नुपर्ने'],
  },
  {
    folderTabId: 'folder-12',
    folderId: '१२.',
    labelNe: '१२. मालपोत नापी सम्बन्धि ऐन नियम निर्देशिका कार्यविधि',
    labelEn: 'Folder 12: Malpot & Survey Laws',
    numbers: ['12', '१२', 'बाह्रौ', 'बाह्र'],
    keywords: ['मालपोत नापी', 'malpot napi'],
  },
  {
    folderTabId: 'folder-13',
    folderId: '१३.',
    labelNe: '१३. जिल्ला समिति पुर्जा बाँड्ने प्रक्रिया',
    labelEn: 'Folder 13: District Committee Land Certificate Process',
    numbers: ['13', '१३', 'तेह्रौ', 'तेह्र', 'तेर'],
    keywords: ['जिल्ला समिति', 'पुर्जा बाँड्ने', 'पुर्जा बाड्ने', 'पुर्जा वितरण', 'purja'],
  },
  {
    folderTabId: 'compare',
    folderId: 'compare',
    labelNe: 'संशोधन तुलना (Compare View)',
    labelEn: 'Compare View',
    numbers: [],
    keywords: ['तुलना', 'compare', 'संशोधन तुलना'],
  },
  {
    folderTabId: 'md-sync',
    folderId: 'md-sync',
    labelNe: 'MD + PDF सिङ्क दृश्य',
    labelEn: 'Markdown & PDF Sync',
    numbers: [],
    keywords: ['md sync', 'एमडी सिंक', 'सिङ्क'],
  },
];

export function isBrowserSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export interface BrowserSpeechSession {
  stop: () => void;
  abort: () => void;
}

export function startBrowserSpeechRecognition(options: {
  preferredLang: 'ne' | 'en' | 'auto';
  onStart?: () => void;
  onInterim?: (text: string) => void;
  onFinal: (transcript: string) => void;
  onError: (message: string) => void;
}): BrowserSpeechSession {
  if (typeof window === 'undefined') {
    options.onError('यो डिभाइसमा आवाज पहिचान उपलब्ध छैन।');
    return { stop: () => {}, abort: () => {} };
  }

  const SpeechRecognitionCtor =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  if (!SpeechRecognitionCtor) {
    options.onError(
      'यस ब्राउजरमा सिधा आवाज पहिचान उपलब्ध छैन। कृपया Chrome/Android/Safari प्रयोग गर्नुहोस् वा तल प्रश्न टाइप गर्नुहोस्।'
    );
    return { stop: () => {}, abort: () => {} };
  }

  let recognition: any;
  let stoppedManually = false;
  let aborted = false;
  let settled = false;
  let finalText = '';
  let latestInterim = '';

  const finishWithBestTranscript = () => {
    if (settled || aborted) return;
    settled = true;
    const combined = `${finalText} ${latestInterim}`.replace(/\s+/g, ' ').trim();
    if (combined) {
      options.onFinal(combined);
    } else {
      options.onError('आवाज सुनिएन। माइक थिचेर स्पष्ट बोल्नुहोस् वा तल टाइप गर्नुहोस्।');
    }
  };

  try {
    recognition = new SpeechRecognitionCtor();
    recognition.lang = options.preferredLang === 'en' ? 'en-US' : 'ne-NP';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      options.onStart?.();
    };

    recognition.onresult = (event: any) => {
      let interim = '';
      let finals = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = String(res?.[0]?.transcript || '');
        if (res.isFinal) {
          finals += (finals ? ' ' : '') + txt;
        } else {
          interim += (interim ? ' ' : '') + txt;
        }
      }
      if (finals.trim()) {
        finalText = finals.trim();
      }
      latestInterim = interim.trim();
      const preview = `${finalText} ${latestInterim}`.replace(/\s+/g, ' ').trim();
      if (preview) {
        options.onInterim?.(preview);
      }
    };

    recognition.onerror = (event: any) => {
      if (aborted || settled) return;
      const errCode = String(event?.error || '');
      if (stoppedManually && (finalText || latestInterim)) {
        finishWithBestTranscript();
        return;
      }
      settled = true;
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        options.onError('कृपया ब्राउजरमा माइक्रोफोन अनुमति (Microphone Permission) दिनुहोस्।');
      } else if (errCode === 'no-speech') {
        options.onError('आवाज सुनिएन। पुनः माइक थिचेर नजिकबाट स्पष्ट बोल्नुहोस्।');
      } else if (errCode === 'audio-capture') {
        options.onError('मोबाइल वा कम्प्युटरको माइक्रोफोन भेटिएन।');
      } else if (errCode === 'network') {
        options.onError('ब्राउजर आवाज पहिचानमा इन्टरनेट समस्या आयो। कृपया तल टाइप गरेर पनि सोध्न सक्नुहुन्छ।');
      } else {
        options.onError('आवाज पहिचान हुन सकेन। पुनः प्रयास गर्नुहोस् वा तल प्रश्न टाइप गर्नुहोस्।');
      }
    };

    recognition.onend = () => {
      finishWithBestTranscript();
    };

    recognition.start();
  } catch {
    settled = true;
    options.onError('माइक्रोफोन सुरु गर्न सकिएन। कृपया तल प्रश्न टाइप गर्नुहोस्।');
  }

  return {
    stop: () => {
      stoppedManually = true;
      try {
        recognition?.stop();
      } catch {
        finishWithBestTranscript();
      }
    },
    abort: () => {
      aborted = true;
      settled = true;
      try {
        recognition?.abort();
      } catch {
        // ignore
      }
    },
  };
}

function detectQueryLanguage(transcript: string, preferred: 'ne' | 'en' | 'auto'): 'ne' | 'en' {
  if (preferred === 'en') return 'en';
  if (preferred === 'ne') return 'ne';
  const devMatches = (transcript || '').match(/[\u0900-\u097F]/g) || [];
  const latinMatches = (transcript || '').match(/[a-zA-Z]/g) || [];
  if (devMatches.length >= 2) return 'ne';
  if (latinMatches.length >= 4) return 'en';
  return 'ne';
}

function extractRequestedPage(transcript: string): string {
  const ascii = toAsciiDigits(transcript || '');
  const m = ascii.match(/(?:पृष्ठ|पेज|page|pg|p\.?)\s*(?:नं\.?|नम्बर|no\.?|number)?\s*([0-9]{1,4})/i);
  if (m && m[1]) return m[1];
  return '';
}

function matchFolderFromTranscript(transcript: string): FolderAliasSpec | null {
  const raw = (transcript || '').trim();
  const ascii = toAsciiDigits(raw).toLowerCase();
  const norm = normalizeSearchText(raw);

  // Explicit "folder N" or "फोल्डर N"
  const explicitFolderMatch = ascii.match(/(?:folder|फोल्डर|फोलडर|tab|ट्याब)\s*(?:नं\.?|नम्बर|no\.?|number)?\s*([0-9]{1,2})/);
  if (explicitFolderMatch && explicitFolderMatch[1]) {
    const num = explicitFolderMatch[1];
    const found = FOLDER_ALIASES.find(f => f.numbers.includes(num));
    if (found) return found;
  }

  // Ordinal folder words ("तेह्र नम्बर फोल्डर", "पहिलो फोल्डर")
  if (/(?:folder|फोल्डर|फोलडर)/i.test(raw)) {
    for (const f of FOLDER_ALIASES) {
      if (f.numbers.some(n => ascii.includes(n) || norm.includes(n))) {
        return f;
      }
    }
  }

  // Strong tab / unique folder keywords
  for (const f of FOLDER_ALIASES) {
    for (const kw of f.keywords) {
      if (norm.includes(normalizeSearchText(kw)) || ascii.includes(kw.toLowerCase())) {
        return f;
      }
    }
  }

  return null;
}

function matchBestDocument(
  query: string,
  documents: DocumentSummary[]
): { doc: DocumentSummary; score: number } | null {
  const rawQ = (query || '').trim();
  if (!rawQ || documents.length === 0) return null;

  const qNorm = normalizeSearchText(rawQ);
  const qFolded = foldNepaliPhonetic(qNorm);
  const prepared = prepareLegalQuery(rawQ);

  // Also expand Roman tokens using canonicalizeRomanToken
  const rawTokens = Array.from(
    new Set([
      ...prepared.parsed.docHintTokens,
      ...prepared.parsed.topicTokens,
      ...qNorm
        .split(/\s+/)
        .filter(t => t.length >= 2)
        .filter(t => !['खोल', 'खोल्नुहोस्', 'देखाऊ', 'पढ', 'सुनाऊ', 'सारांश', 'open', 'show', 'read', 'pdf', 'please'].includes(t)),
    ])
  );

  let bestDoc: DocumentSummary | null = null;
  let bestScore = 0;

  for (const doc of documents) {
    const fileNorm = normalizeSearchText(doc.filename);
    const folderNorm = normalizeSearchText(doc.folderName);
    const subNorm = normalizeSearchText(doc.subfolderName || '');
    const fileFolded = foldNepaliPhonetic(fileNorm);
    const folderFolded = foldNepaliPhonetic(folderNorm);

    let score = 0;
    if (qNorm.length >= 3 && fileNorm.includes(qNorm)) score += 200;
    else if (qFolded.length >= 3 && fileFolded.includes(qFolded)) score += 160;

    for (const tok of rawTokens) {
      const fTok = foldNepaliPhonetic(tok);
      const rTok = /^[a-z]+$/i.test(tok) ? canonicalizeRomanToken(tok) : '';
      if (fileNorm.includes(tok) || (fTok && fileFolded.includes(fTok))) {
        score += 55;
      } else if (subNorm.includes(tok)) {
        score += 30;
      } else if (folderNorm.includes(tok) || (fTok && folderFolded.includes(fTok))) {
        score += 18;
      } else if (rTok && (fileFolded.includes(rTok) || folderFolded.includes(rTok))) {
        score += 15;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestDoc = doc;
    }
  }

  return bestDoc && bestScore >= 40 ? { doc: bestDoc, score: bestScore } : null;
}

function findPdfSummaryRecord(
  pdfPath: string,
  pdfName: string,
  cachedPdfSummaries: StoredPdfSummaryRecord[]
): StoredPdfSummaryRecord | undefined {
  if (!cachedPdfSummaries || cachedPdfSummaries.length === 0) return undefined;
  const targetKey = canonicalPdfKey(pdfPath || pdfName);
  return (
    cachedPdfSummaries.find(s => s.pdfPath === pdfPath) ||
    cachedPdfSummaries.find(s => targetKey && canonicalPdfKey(s.pdfPath || s.pdfName) === targetKey)
  );
}

async function extractPdfPageTextClientOrServer(pdfPath: string, pageNum: number): Promise<string> {
  if (!pdfPath) return '';

  // 1. Try local Express route first (instant when server.ts is active)
  try {
    const resp = await fetch(
      `/api/pdf-page-text?path=${encodeURIComponent(pdfPath)}&page=${encodeURIComponent(String(pageNum))}&span=1`
    );
    const contentType = resp.headers.get('content-type') || '';
    if (resp.ok && contentType.includes('application/json')) {
      const data = await resp.json();
      const extracted = String(data?.text || '').replace(/\s+/g, ' ').trim();
      if (extracted.length > 30) {
        return extracted;
      }
    }
  } catch {
    // Fallback to browser-side pdfjs extraction below
  }

  // 2. Fallback: browser-side pdfjs-dist extraction (works on Vercel static CDN with 0 server cost)
  try {
    const pdfjsLib = await import('pdfjs-dist');
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    if (workerMod?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }
    const candidates = getPdfCandidateUrls(pdfPath);
    for (const url of candidates.slice(0, 2)) {
      try {
        const loadingTask = pdfjsLib.getDocument({ url, disableAutoFetch: true, disableStream: false });
        const pdfDoc = await loadingTask.promise;
        const safePage = Math.max(1, Math.min(pageNum, pdfDoc.numPages || 1));
        const page = await pdfDoc.getPage(safePage);
        const content = await page.getTextContent();
        const text = (content.items || [])
          .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        await loadingTask.destroy().catch(() => {});
        if (text.length > 25) {
          return text;
        }
      } catch {
        // try next candidate URL
      }
    }
  } catch {
    // non-fatal; caller falls back to portal summaries/rows
  }

  return '';
}

function searchPortalRowsAndSummaries(
  query: string,
  kb: LocalPortalKnowledgeBase,
  limit = 5
): {
  scoredRows: { row: LegalRow; score: number; rec?: StoredDafaSummaryRecord }[];
  matchedPdfSummaries: StoredPdfSummaryRecord[];
} {
  const clean = (query || '').trim();
  if (!clean) return { scoredRows: [], matchedPdfSummaries: [] };

  const prepared = prepareLegalQuery(clean);
  const scoredRows: { row: LegalRow; score: number; rec?: StoredDafaSummaryRecord }[] = [];

  for (const row of kb.allRows) {
    const rec = kb.cachedDafaMap.get(buildDafaSummaryDocId(row));
    if (!matchesPreparedLegalRow(row, prepared, rec)) continue;
    let score = scorePreparedLegalRowMatch(row, prepared, rec);
    if (rec?.summaryNepali && rec.summaryNepali.trim().length > 20) {
      score += 40;
    }
    scoredRows.push({ row, score, rec });
  }

  scoredRows.sort(
    (a, b) => b.score - a.score || (a.row.order_index || 0) - (b.row.order_index || 0)
  );

  // Also check PDF-level cached summaries if row matches are sparse or broad
  const qNorm = normalizeSearchText(clean);
  const qTokens = qNorm.split(/\s+/).filter(t => t.length >= 2);
  const matchedPdfSummaries: { rec: StoredPdfSummaryRecord; score: number }[] = [];

  for (const ps of kb.cachedPdfSummaries) {
    const blob = normalizeSearchText(
      [
        ps.documentTitle,
        ps.pdfName,
        ps.overview,
        ...(ps.keyPoints || []),
        ...(ps.importantSections || []).map(s => `${s.reference} ${s.title} ${s.summary}`),
      ].join(' ')
    );
    const blobFolded = foldNepaliPhonetic(blob);
    let score = 0;
    if (qNorm.length >= 4 && blob.includes(qNorm)) score += 90;
    for (const t of qTokens) {
      const ft = foldNepaliPhonetic(t);
      if (blob.includes(t) || (ft && blobFolded.includes(ft))) {
        score += 20;
      }
    }
    if (score >= 40) {
      matchedPdfSummaries.push({ rec: ps, score });
    }
  }

  matchedPdfSummaries.sort((a, b) => b.score - a.score);

  return {
    scoredRows: scoredRows.slice(0, limit),
    matchedPdfSummaries: matchedPdfSummaries.slice(0, 3).map(m => m.rec),
  };
}

function formatRowLabel(row: LegalRow): string {
  const isAnu = isAnusuchiRow(row);
  const isConst = isConstitutionDocument({
    pdfName: row.pdf_name,
    pdfPath: row.pdf_path,
    folderName: row.folder_name,
    recordType: row.type,
  });
  const secUnit = isConst ? 'धारा' : row.type || 'दफा';
  const secId = isAnu
    ? row.anusuchi_id || 'अनुसूची'
    : `${secUnit} ${getDisplaySectionId(row) || row.section_id || ''}`.trim();
  const title = (isAnu
    ? row.anusuchi_title || row.title_name
    : getDisplaySectionTitle(row) || row.title_name || row.anusuchi_title || ''
  ).trim();
  return `${secId}${title ? ` — ${title}` : ''}`.trim();
}

export async function resolveLocalVoiceCommand(params: {
  transcript: string;
  preferredLanguage: 'ne' | 'en' | 'auto';
  kb: LocalPortalKnowledgeBase;
}): Promise<VoiceActionPayload> {
  const transcript = (params.transcript || '').trim();
  const lang = detectQueryLanguage(transcript, params.preferredLanguage);
  const { kb } = params;
  const active = kb.activeContext || {};
  const lower = transcript.toLowerCase();

  // 1. Close PDF viewer
  if (/(बन्द गर|बन्द गर्नु|बन्द गर्|close pdf|close viewer|exit pdf|बन्द गरिदेऊ)/i.test(transcript)) {
    return {
      action: 'close_viewer',
      params: { language: lang },
      spokenReply:
        lang === 'en'
          ? 'Closing the current PDF viewer.'
          : 'हाल खुलेको PDF भ्युअर बन्द गरिएको छ।',
      displayText:
        lang === 'en' ? 'Closed the PDF viewer.' : 'PDF भ्युअर बन्द गरियो।',
    };
  }

  // 2. Explain currently open modal row / section (including all saved updafas)
  if (
    active.activeRowSummary &&
    /(यो के हो|यसको अर्थ|बुझाऊ|व्याख्या|explain this|what does this mean|अर्थ भन)/i.test(transcript)
  ) {
    const summary = String(active.activeRowSummary).trim();
    const label = String(active.sectionLabel || cleanPdfTitleForSpeech(active.pdfName || '')).trim();
    const isConst = isConstitutionDocument({
      pdfName: active.pdfName,
      pdfPath: active.pdfPath,
      folderName: active.activeFolderName,
      textSample: `${label} ${summary}`,
    });
    return {
      action: 'explain_current',
      params: { language: lang },
      spokenReply: cleanSpokenNepali(summary || `${label} को व्यवस्था`, { isConstitution: isConst }),
      displayText: `**${label || 'वर्तमान दफा'}**\n\n${summary}`,
    };
  }

  // 3. Read current or requested PDF page aloud (Zero-API-Key!)
  if (
    /(पढेर सुना|पढिदेऊ|सुनाऊ|यो pdf पढ|यो पेज पढ|यो पृष्ठ पढ|read this|read pdf|read page|read aloud)/i.test(
      transcript
    )
  ) {
    const requestedPage = extractRequestedPage(transcript);
    const docMatch = matchBestDocument(transcript, kb.documents);
    const targetPath = docMatch?.doc.path || String(active.pdfPath || '') || kb.documents[0]?.path || '';
    const targetName =
      docMatch?.doc.filename ||
      String(active.pdfName || '') ||
      kb.documents.find(d => d.path === targetPath)?.filename ||
      'PDF दस्तावेज';
    const cleanTargetName = cleanPdfTitleForSpeech(targetName) || 'दस्तावेज';
    const isTargetConst = isConstitutionDocument({ pdfName: targetName, pdfPath: targetPath });
    const pageToRead = requestedPage || String(active.page || '1');
    const pageNum = Math.max(1, parseInt(toAsciiDigits(pageToRead), 10) || 1);

    const extracted = await extractPdfPageTextClientOrServer(targetPath, pageNum);
    if (extracted && extracted.length > 35) {
      const spokenPart = extracted.slice(0, 1400);
      return {
        action: 'read_pdf',
        params: {
          pdfPath: targetPath,
          page: String(pageNum),
          language: lang,
        },
        matchedPdfPath: targetPath,
        matchedPdfName: targetName,
        matchedPage: String(pageNum),
        spokenReply: cleanSpokenNepali(
          lang === 'en'
            ? `Reading page ${pageNum}. ${spokenPart}`
            : `पृष्ठ ${pageNum} बाट पाठ सुनाउँदैछु: ${spokenPart}`,
          { isConstitution: isTargetConst }
        ),
        displayText: `**${cleanTargetName} (पृष्ठ ${pageNum})**\n\n${extracted.slice(0, 1400)}`,
      };
    }

    // If scanned PDF has no embedded text layer, speak stored dafa/PDF summaries & all saved updafas for that page!
    const pageRows = kb.allRows.filter(r => {
      const sameDoc =
        r.pdf_path === targetPath ||
        canonicalPdfKey(r.pdf_name || r.pdf_path) === canonicalPdfKey(targetPath || targetName);
      if (!sameDoc) return false;
      const rPage = toAsciiDigits(r.title_page || r.anusuchi_print_page || '').trim();
      return rPage === String(pageNum);
    });

    const pageSpokenList = pageRows
      .map(r => {
        const rec = kb.cachedDafaMap.get(buildDafaSummaryDocId(r));
        if (rec) {
          return buildSectionSpokenNepali({
            pdfName: r.pdf_name,
            pdfPath: r.pdf_path,
            folderName: r.folder_name,
            recordType: r.type,
            sectionId: getDisplaySectionId(r) || r.section_id,
            anusuchiId: r.anusuchi_id,
            titleName: getDisplaySectionTitle(r) || r.title_name || r.anusuchi_title,
            isAnusuchi: isAnusuchiRow(r),
            summaryNepali: rec.summaryNepali,
            updafaSummary: rec.updafaSummary,
            updafaItems: rec.updafaItems,
            keyObligations: rec.keyObligations,
            includeDocNamePrefix: false,
          });
        }
        return formatRowLabel(r);
      })
      .filter(Boolean);

    const pdfSum = findPdfSummaryRecord(targetPath, targetName, kb.cachedPdfSummaries);
    if (pageSpokenList.length > 0) {
      const combined = pageSpokenList.slice(0, 3).join(' । ');
      return {
        action: 'read_pdf',
        params: { pdfPath: targetPath, page: String(pageNum), language: lang },
        matchedPdfPath: targetPath,
        matchedPdfName: targetName,
        matchedPage: String(pageNum),
        spokenReply: cleanSpokenNepali(combined, { isConstitution: isTargetConst }),
        displayText: `**${cleanTargetName} — पृष्ठ ${pageNum} सारांश**\n\n${pageSpokenList.slice(0, 4).join('\n\n')}`,
      };
    }

    if (pdfSum?.overview) {
      return {
        action: 'read_pdf',
        params: { pdfPath: targetPath, page: String(pageNum), language: lang },
        matchedPdfPath: targetPath,
        matchedPdfName: targetName,
        matchedPage: String(pageNum),
        spokenReply: cleanSpokenNepali(pdfSum.overview, { isConstitution: isTargetConst }),
        displayText: `**${cleanTargetName} (सारांश)**\n\n${pdfSum.overview}`,
      };
    }

    return {
      action: 'read_pdf',
      params: { pdfPath: targetPath, page: String(pageNum), language: lang },
      matchedPdfPath: targetPath,
      matchedPdfName: targetName,
      matchedPage: String(pageNum),
      spokenReply: cleanSpokenNepali(
        lang === 'en'
          ? `Opened ${cleanTargetName} at page ${pageNum}, but this scanned page has no readable text layer.`
          : `${cleanTargetName} को पृष्ठ ${pageNum} खोलियो, तर यो पृष्ठ स्क्यान गरिएको छवि भएकोले सिधै अक्षर पढ्न सकिएन।`,
        { isConstitution: isTargetConst }
      ),
      displayText: `${cleanTargetName} (पृष्ठ ${pageNum}) खोलियो।`,
    };
  }

  // 4. Open & speak PDF Summary ("सारांश सुनाऊ / देखाऊ")
  if (/(सारांश|सार सुना|summary|summarize|सरंश)/i.test(transcript)) {
    const docMatch = matchBestDocument(transcript, kb.documents);
    const targetPath = docMatch?.doc.path || String(active.pdfPath || '') || kb.documents[0]?.path || '';
    const targetName =
      docMatch?.doc.filename ||
      String(active.pdfName || '') ||
      kb.documents.find(d => d.path === targetPath)?.filename ||
      'दस्तावेज';
    const cleanTargetName = cleanPdfTitleForSpeech(targetName) || 'दस्तावेज';
    const isTargetConst = isConstitutionDocument({ pdfName: targetName, pdfPath: targetPath });

    const pdfSum = findPdfSummaryRecord(targetPath, targetName, kb.cachedPdfSummaries);
    const summaryText = pdfSum
      ? [pdfSum.overview, ...(pdfSum.keyPoints || []).slice(0, 5)].filter(Boolean).join(' । ')
      : '';

    return {
      action: 'open_summary',
      params: { pdfPath: targetPath, language: lang },
      matchedPdfPath: targetPath,
      matchedPdfName: targetName,
      spokenReply: cleanSpokenNepali(
        summaryText
          ? `${cleanTargetName} को सारांश: ${summaryText}`
          : `${cleanTargetName} को सारांश विन्डो खोलिएको छ।`,
        { isConstitution: isTargetConst }
      ),
      displayText: summaryText
        ? `**${cleanTargetName} — सारांश**\n\n${pdfSum?.overview || ''}\n\n${(pdfSum?.keyPoints || [])
            .slice(0, 4)
            .map(p => `• ${p}`)
            .join('\n')}`
        : `${cleanTargetName} को सारांश विन्डो खोलियो।`,
    };
  }

  // 5. Folder / Tab navigation
  const wantsOpenVerb = /(खोल|खोल्नु|देखाऊ|जाऊ|open|show|go to|switch)/i.test(transcript);
  const folderAlias = matchFolderFromTranscript(transcript);
  const hasSectionNumber = /(?:दफा|धारा|नियम|अनुसूची|उपदफा|section|article|rule|schedule)\s*[०-९0-9]+/i.test(
    transcript
  );

  if (folderAlias && (wantsOpenVerb || !hasSectionNumber)) {
    const isExplicitFolderPhrase = /(फोल्डर|फोलडर|folder|ट्याब|tab|तुलना|compare|md sync|पुर्जा बाँड्ने|सबै दस्तावेज|मुख्य पृष्ठ)/i.test(
      transcript
    );
    if (isExplicitFolderPhrase) {
      return {
        action: 'open_folder',
        params: {
          folderId: folderAlias.folderId,
          folderTabId: folderAlias.folderTabId,
          language: lang,
        },
        spokenReply:
          lang === 'en'
            ? `Opening ${folderAlias.labelEn}.`
            : `${folderAlias.labelNe} खोलिएको छ।`,
        displayText: `${folderAlias.labelNe} खोलियो।`,
      };
    }
  }

  // 6. Open specific PDF directly ("संविधान खोल", "मालपोत ऐन देखाऊ") when no section query
  const docMatch = matchBestDocument(transcript, kb.documents);
  if (docMatch && wantsOpenVerb && !hasSectionNumber) {
    const requestedPage = extractRequestedPage(transcript) || '1';
    const cleanDocName = cleanPdfTitleForSpeech(docMatch.doc.filename) || docMatch.doc.filename;
    const isDocConst = isConstitutionDocument({ pdfName: docMatch.doc.filename, pdfPath: docMatch.doc.path });
    const pdfSum = findPdfSummaryRecord(docMatch.doc.path, docMatch.doc.filename, kb.cachedPdfSummaries);
    const intro = pdfSum?.overview ? ` संक्षिप्त विवरण: ${pdfSum.overview.slice(0, 400)}` : '';
    return {
      action: 'open_pdf',
      params: {
        pdfPath: docMatch.doc.path,
        page: requestedPage,
        language: lang,
      },
      matchedPdfPath: docMatch.doc.path,
      matchedPdfName: docMatch.doc.filename,
      matchedPage: requestedPage,
      spokenReply: cleanSpokenNepali(
        lang === 'en'
          ? `Opening ${cleanDocName} on page ${requestedPage}.${intro}`
          : `${cleanDocName} खोलिएको छ।${intro}`,
        { isConstitution: isDocConst }
      ),
      displayText: `**${cleanDocName}** (पृष्ठ ${requestedPage}) खोलियो।${
        pdfSum?.overview ? `\n\n${pdfSum.overview}` : ''
      }`,
    };
  }

  // 7. Search portal sections/summaries and speak verified Nepali legal answer including ALL saved updafas!
  const { scoredRows, matchedPdfSummaries } = searchPortalRowsAndSummaries(transcript, kb, 4);
  const wantsSearchFilter = /(खोज|खोजिदेऊ|देखाऊ|search|find|filter)/i.test(lower);

  if (scoredRows.length > 0) {
    const top = scoredRows[0];
    const topPage = top.row.title_page || top.row.anusuchi_print_page || '1';
    const isTopConst = isConstitutionDocument({
      pdfName: top.row.pdf_name,
      pdfPath: top.row.pdf_path,
      folderName: top.row.folder_name,
      recordType: top.row.type,
    });

    const fullSpokenReply = top.rec
      ? buildSectionSpokenNepali({
          pdfName: top.row.pdf_name,
          pdfPath: top.row.pdf_path,
          folderName: top.row.folder_name,
          recordType: top.row.type,
          sectionId: getDisplaySectionId(top.row) || top.row.section_id,
          anusuchiId: top.row.anusuchi_id,
          titleName: getDisplaySectionTitle(top.row) || top.row.title_name || top.row.anusuchi_title,
          isAnusuchi: isAnusuchiRow(top.row),
          summaryNepali: top.rec.summaryNepali,
          updafaSummary: top.rec.updafaSummary,
          updafaItems: top.rec.updafaItems,
          keyObligations: top.rec.keyObligations,
          includeDocNamePrefix: true,
        })
      : buildSectionSpokenNepali({
          pdfName: top.row.pdf_name,
          pdfPath: top.row.pdf_path,
          folderName: top.row.folder_name,
          recordType: top.row.type,
          sectionId: getDisplaySectionId(top.row) || top.row.section_id,
          anusuchiId: top.row.anusuchi_id,
          titleName: getDisplaySectionTitle(top.row) || top.row.title_name || top.row.anusuchi_title,
          isAnusuchi: isAnusuchiRow(top.row),
          summaryNepali: `${cleanPdfTitleForSpeech(top.row.pdf_name)} मा यो व्यवस्था उल्लेख छ।`,
          includeDocNamePrefix: true,
        });

    const extraLines = scoredRows
      .slice(0, 3)
      .map(({ row, rec }) => {
        const pg = row.title_page || row.anusuchi_print_page || '1';
        const lbl = formatRowLabel(row);
        const cleanDoc = cleanPdfTitleForSpeech(row.pdf_name) || row.pdf_name;
        const sum = rec?.summaryNepali?.trim() || '';
        const upSummary = rec?.updafaSummary?.trim() || '';
        const upItemsText =
          Array.isArray(rec?.updafaItems) && rec.updafaItems.length > 0
            ? rec.updafaItems
                .map(
                  u =>
                    `  - ${u.label || ''} ${u.title ? `(${u.title})` : ''}: ${u.summaryNepali || ''}`
                )
                .join('\n')
            : '';
        return `**${cleanDoc}** (पृ. ${pg}) — ${lbl}${sum ? `\n${sum}` : ''}${
          upSummary ? `\n\n${upSummary}` : ''
        }${upItemsText ? `\n${upItemsText}` : ''}`;
      })
      .join('\n\n');

    const shouldOpenExactPdf = wantsOpenVerb && hasSectionNumber;
    const action: VoiceActionPayload['action'] = shouldOpenExactPdf
      ? 'open_pdf'
      : wantsSearchFilter
      ? 'search_dafa'
      : 'ask_question';

    return {
      action,
      params: {
        pdfPath: top.row.pdf_path,
        sectionQuery: transcript,
        page: topPage,
        question: transcript,
        language: lang,
      },
      matchedPdfPath: top.row.pdf_path,
      matchedPdfName: top.row.pdf_name,
      matchedPage: topPage,
      spokenReply: cleanSpokenNepali(fullSpokenReply, { isConstitution: isTopConst }),
      displayText: extraLines,
    };
  }

  if (matchedPdfSummaries.length > 0) {
    const ps = matchedPdfSummaries[0];
    const cleanPsName = cleanPdfTitleForSpeech(ps.pdfName) || ps.pdfName;
    const isPsConst = isConstitutionDocument({ pdfName: ps.pdfName, pdfPath: ps.pdfPath });
    const spoken = [ps.overview, ...(ps.keyPoints || []).slice(0, 4)].filter(Boolean).join(' । ');
    return {
      action: wantsSearchFilter ? 'search_dafa' : 'ask_question',
      params: {
        pdfPath: ps.pdfPath,
        sectionQuery: transcript,
        question: transcript,
        language: lang,
      },
      matchedPdfPath: ps.pdfPath,
      matchedPdfName: ps.pdfName,
      spokenReply: cleanSpokenNepali(spoken, { isConstitution: isPsConst }),
      displayText: `**${cleanPsName}**\n\n${ps.overview}\n\n${(ps.keyPoints || [])
        .slice(0, 4)
        .map(p => `• ${p}`)
        .join('\n')}`,
    };
  }

  // Fallback folder match if user only spoke a folder name without "folder" keyword
  if (folderAlias) {
    return {
      action: 'open_folder',
      params: {
        folderId: folderAlias.folderId,
        folderTabId: folderAlias.folderTabId,
        language: lang,
      },
      spokenReply: `${folderAlias.labelNe} खोलिएको छ।`,
      displayText: `${folderAlias.labelNe} खोलियो।`,
    };
  }

  // Portal stats helper
  if (/(कति फाइल|कति दस्तावेज|कति दफा|how many)/i.test(transcript)) {
    const msg = `यस पोर्टलमा कुल ${kb.documents.length} वटा कानुनी PDF दस्तावेज र ${kb.allRows.length} वटा धारा, दफा तथा अनुसूची विवरण उपलब्ध छन्।`;
    return {
      action: 'ask_question',
      params: { question: transcript, language: lang },
      spokenReply: msg,
      displayText: msg,
    };
  }

  const notFoundNe = `“${transcript}” सँग मिल्ने दफा वा दस्तावेज भेटिएन। कृपया जस्तै “संविधान धारा २५”, “जग्गा नापजाँच ऐन दफा ३”, “फोल्डर १३ खोल”, वा “यो PDF पढेर सुनाऊ” भनेर सोध्नुहोस्।`;
  const notFoundEn = `No exact section matched "${transcript}". Try saying "Open folder 13", "Constitution Article 25", or "Read this PDF".`;
  return {
    action: 'ask_question',
    params: { question: transcript, language: lang },
    spokenReply: lang === 'en' ? notFoundEn : notFoundNe,
    displayText: lang === 'en' ? notFoundEn : notFoundNe,
  };
}

export async function answerLocalLegalQuestion(params: {
  question: string;
  kb: LocalPortalKnowledgeBase;
}): Promise<{ reply: string; language: 'ne' | 'en'; matchedCount: number }> {
  const q = (params.question || '').trim();
  const lang = detectQueryLanguage(q, 'auto');

  const { scoredRows, matchedPdfSummaries } = searchPortalRowsAndSummaries(q, params.kb, 5);

  if (scoredRows.length === 0 && matchedPdfSummaries.length === 0) {
    // Check if user wants current activeContext explained
    if (params.kb.activeContext?.summarySnippet) {
      return {
        language: lang,
        matchedCount: 1,
        reply: `**${params.kb.activeContext.sectionLabel || params.kb.activeContext.pdfName || 'सक्रिय सन्दर्भ'}**\n\n${params.kb.activeContext.summarySnippet}`,
      };
    }
    return {
      language: lang,
      matchedCount: 0,
      reply:
        lang === 'en'
          ? `No direct match was found in the local portal database for "${q}". Try specific Act/Section names (e.g., "Constitution Article 25", "Land Survey Act section 3", "Malpot", "Purja").`
          : `“${q}” का लागि पोर्टलको स्थानीय कानुनी डेटाबेसमा सिधै मिल्दो दफा भेटिएन।\n\nकृपया ऐन, धारा, दफा वा विषय स्पष्ट लेखेर वा बोलेर सोध्नुहोस् — जस्तै:\n- संविधान धारा २५\n- जग्गा नापजाँच ऐन दफा ३\n- मालपोत नामसारी\n- भूमि समस्या समाधान आयोग`,
    };
  }

  const parts: string[] = [];

  if (scoredRows.length > 0) {
    parts.push(
      lang === 'en'
        ? '### Matching Legal Provisions in Portal:'
        : '### पोर्टलमा भेटिएका सम्बन्धित कानुनी प्रावधानहरू:'
    );

    for (const { row, rec } of scoredRows) {
      const pg = row.title_page || row.anusuchi_print_page || '१';
      const lbl = formatRowLabel(row);
      const summary = rec?.summaryNepali?.trim() || 'यस दफाको पूर्ण पाठ सम्बन्धित PDF को उक्त पृष्ठमा हेर्न सकिन्छ।';
      const obligations =
        rec?.keyObligations && rec.keyObligations.length > 0
          ? `\n- **मुख्य बुँदा:** ${rec.keyObligations.slice(0, 3).join(' · ')}`
          : '';
      parts.push(
        `**${row.pdf_name}** (पृष्ठ ${pg})\n*${lbl}*\n${summary}${obligations}`
      );
    }
  }

  if (matchedPdfSummaries.length > 0) {
    parts.push('### सम्बन्धित दस्तावेज सारांश:');
    for (const ps of matchedPdfSummaries.slice(0, 2)) {
      const kp =
        ps.keyPoints && ps.keyPoints.length > 0
          ? `\n${ps.keyPoints
              .slice(0, 3)
              .map(p => `- ${p}`)
              .join('\n')}`
          : '';
      parts.push(`**${ps.pdfName}**\n${ps.overview}${kp}`);
    }
  }

  return {
    language: lang,
    matchedCount: scoredRows.length + matchedPdfSummaries.length,
    reply: parts.join('\n\n'),
  };
}
