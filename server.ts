import express from 'express';
import path from 'path';
import fs from 'fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'url';

// Lightweight zero-dependency .env loader (never overwrites existing runtime/AI Studio Secrets)
for (const envName of ['.env.local', '.env']) {
  try {
    const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), envName);
    if (!fs.existsSync(envPath)) continue;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = line.slice(0, eqIdx).trim();
      let v = line.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k && process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
  } catch {
    // ignore malformed or unreadable .env file
  }
}
const cachedImport = <T>(loader: () => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= loader());
};

const getGeminiPdfSummaryMod = cachedImport(() => import('./src/services/geminiPdfSummaryService.js'));
const getGeminiDafaSummaryMod = cachedImport(() => import('./src/services/geminiDafaSummaryService.js'));
const getGeminiTitleRepairMod = cachedImport(() => import('./src/services/geminiTitleRepairService.js'));
const getGeminiChatSearchMod = cachedImport(() => import('./src/services/geminiChatAndSearchService.js'));
const getGeminiVoiceMod = cachedImport(() => import('./src/services/geminiVoiceService.js'));
const getFreeEdgeTtsMod = cachedImport(() => import('./src/services/freeEdgeTtsService.js'));
const getGeminiKeyPoolMod = cachedImport(() => import('./src/services/geminiKeyPool.js'));
const getGeminiSmartSearchMod = cachedImport(() => import('./src/services/geminiSmartSearchService.js'));
const getGeminiReportAnalyzerMod = cachedImport(() => import('./src/services/geminiReportAnalyzerService.js'));
const getPdfResolverMod = cachedImport(() => import('./src/services/pdfResolver.js'));
const getPdfPageTextMod = cachedImport(() => import('./src/services/pdfPageTextService.js'));
const getGithubAuthMod = cachedImport(() => import('./src/services/githubAuthHelper.js'));
const getPdfSubmissionMod = cachedImport(() => import('./src/services/pdfSubmissionServer.js'));
const getOfficialSourcesMod = cachedImport(() => import('./src/services/officialSourcesMonitor.js'));
const getAdminsApiMod = cachedImport(() => import('./api/admins.js'));
const getSummariesApiMod = cachedImport(() => import('./api/summaries.js'));
const getGetSummariesApiMod = cachedImport(() => import('./api/get-summaries.js'));
const getSaveSummaryApiMod = cachedImport(() => import('./api/save-summary.js'));
const getDailyBackupApiMod = cachedImport(() => import('./api/daily-backup.js'));
const getUserGeminiKeyApiMod = cachedImport(() => import('./api/user-gemini-key.js'));
const getUpdafaInventoryApiMod = cachedImport(() => import('./api/updafa-inventory.js'));
const getSabdakoshApiMod = cachedImport(() => import('./api/sabdakosh.js'));
const getSyncParityApiMod = cachedImport(() => import('./api/sync-parity.js'));
const getTursoStoreMod = cachedImport(() => import('./src/services/tursoGitHubStore.js'));
const getUpdafaInventoryServiceMod = cachedImport(() => import('./src/services/updafaInventoryService.js'));

class HttpServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = 3000;

app.get('/api/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

// HTTP Brotli / Gzip response compression for JSON, JS, CSS, HTML, and SVG assets
app.use((req, res, next) => {
  if (req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (
    req.path.startsWith('/api/pdf-proxy') ||
    req.path.startsWith('/api/pdf-submissions/staging-file') ||
    req.path.endsWith('.pdf')
  ) {
    return next();
  }
  const ae = String(req.headers['accept-encoding'] || '').toLowerCase();
  const enc: 'br' | 'gzip' | null = /\bbr\b/.test(ae)
    ? 'br'
    : /\bgzip\b/.test(ae)
    ? 'gzip'
    : null;
  if (!enc) return next();

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);

  let decided = false;
  let compStream: zlib.BrotliCompress | zlib.Gzip | null = null;
  let ended = false;
  let downstreamFull = false;
  let pendingEndCb: (() => void) | undefined;

  const shouldCompress = (explicitLen?: number): boolean => {
    if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) return false;
    if (res.getHeader('content-encoding')) return false;
    const cc = String(res.getHeader('cache-control') || '');
    if (/no-transform/i.test(cc)) return false;
    const ct = String(res.getHeader('content-type') || '');
    if (
      !/(?:text\/|application\/(?:json|javascript|xml|x-javascript|wasm)|image\/svg\+xml)/i.test(ct)
    ) {
      return false;
    }
    if (ct.includes('text/event-stream')) return false;
    const headerLen = res.getHeader('content-length');
    const len = explicitLen ?? (headerLen !== undefined ? Number(headerLen) : NaN);
    if (!Number.isNaN(len) && len < 1024) return false;
    return true;
  };

  const initCompression = (explicitLen?: number) => {
    if (decided) return;
    decided = true;
    res.vary('Accept-Encoding');
    if (!shouldCompress(explicitLen)) return;
    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', enc);
    compStream =
      enc === 'br'
        ? zlib.createBrotliCompress({
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2 },
          })
        : zlib.createGzip({ level: 4 });

    compStream.on('data', (chunk: Buffer) => {
      if (origWrite(chunk) === false) {
        downstreamFull = true;
        compStream?.pause();
      }
    });
    compStream.on('drain', () => {
      if (!downstreamFull) {
        res.emit('drain');
      }
    });
    res.on('drain', () => {
      if (downstreamFull) {
        downstreamFull = false;
        compStream?.resume();
      }
    });
    compStream.on('end', () => {
      ended = true;
      if (pendingEndCb) {
        const cb = pendingEndCb;
        pendingEndCb = undefined;
        origEnd(cb);
      } else {
        origEnd();
      }
    });
    compStream.on('error', () => {
      compStream = null;
    });
    res.on('close', () => {
      compStream?.destroy();
    });
  };

  res.writeHead = function (
    statusCode: number,
    statusMessageOrHeaders?: any,
    maybeHeaders?: any
  ) {
    res.statusCode = statusCode;
    const hdrs =
      typeof statusMessageOrHeaders === 'object' && statusMessageOrHeaders !== null
        ? statusMessageOrHeaders
        : typeof maybeHeaders === 'object' && maybeHeaders !== null
        ? maybeHeaders
        : null;
    if (hdrs) {
      for (const [k, v] of Object.entries(hdrs)) {
        if (v !== undefined) res.setHeader(k, v as any);
      }
    }
    initCompression();
    if (typeof statusMessageOrHeaders === 'string') {
      return origWriteHead(statusCode, statusMessageOrHeaders);
    }
    return origWriteHead(statusCode);
  } as any;

  res.write = function (chunk: any, encoding?: any, cb?: any): boolean {
    if (!decided) initCompression();
    if (compStream) {
      if (typeof encoding === 'function') {
        return compStream.write(chunk, encoding);
      }
      return compStream.write(chunk, encoding, cb);
    }
    return origWrite(chunk, encoding, cb);
  } as any;

  res.end = function (chunk?: any, encoding?: any, cb?: any): any {
    let data = chunk;
    let encArg = encoding;
    let cbArg = cb;
    if (typeof data === 'function') {
      cbArg = data;
      data = undefined;
      encArg = undefined;
    } else if (typeof encArg === 'function') {
      cbArg = encArg;
      encArg = undefined;
    }
    if (!decided) {
      const byteLen =
        data !== undefined && data !== null
          ? Buffer.isBuffer(data)
            ? data.length
            : Buffer.byteLength(String(data), encArg || 'utf8')
          : 0;
      initCompression(byteLen);
    }
    if (compStream && !ended) {
      pendingEndCb = cbArg;
      if (data !== undefined && data !== null) {
        compStream.end(data, encArg);
      } else {
        compStream.end();
      }
      return res;
    }
    if (data !== undefined && data !== null) {
      return origEnd(data, encArg, cbArg);
    }
    return origEnd(cbArg);
  } as any;

  next();
});

// Dedicated large JSON limit ONLY for authenticated PDF upload staging
app.post('/api/pdf-submissions/upload', express.json({ limit: '38mb' }), async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, stageUserUploadedPdf } = await getPdfSubmissionMod();
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    const {
      folderId,
      folderName,
      subfolderName,
      pdfName,
      submissionType,
      base64Pdf,
      headingScreenshotBase64,
    } = req.body || {};
    const { record } = await stageUserUploadedPdf({
      user,
      folderId: String(folderId || ''),
      folderName: String(folderName || ''),
      subfolderName: subfolderName ? String(subfolderName) : '',
      pdfName: String(pdfName || ''),
      submissionType: submissionType === 'new_version' ? 'new_version' : 'new_pdf',
      base64Pdf: String(base64Pdf || ''),
      headingScreenshotBase64: String(headingScreenshotBase64 || ''),
    });
    return res.json({ success: true, record });
  } catch (err: any) {
    const msg = err?.message || 'PDF अपलोड गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

// Dedicated 10mb JSON limit for Gemini voice audio transcription BEFORE global 2mb middleware
app.post('/api/gemini/transcribe', express.json({ limit: '10mb' }), async (req, res) => {
  try {
    const body = req.body || {};
    const [{ transcribeAudioWithGemini }, creds] = await Promise.all([
      getGeminiVoiceMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await transcribeAudioWithGemini(
      String(body.audioBase64 || ''),
      body.mimeType ? String(body.mimeType) : undefined,
      body.preferredLanguage === 'ne' || body.preferredLanguage === 'en'
        ? body.preferredLanguage
        : 'auto',
      creds.userApiKey,
      creds.preferredModel,
      creds.preferredVertexai,
      creds.allowServerKey
    );
    res.json({ success: true, text: result.transcript, language: result.language });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'अडियो ट्रान्सक्राइब गर्न असफल भयो।');
  }
});

// Dedicated 18mb JSON limit for uploaded PDF/Image document legal analyzer BEFORE global 2mb middleware
app.post('/api/gemini/analyze-document', express.json({ limit: '18mb' }), async (req, res) => {
  try {
    const body = req.body || {};
    const [{ analyzeUploadedDocumentForLaws }, creds] = await Promise.all([
      getGeminiReportAnalyzerMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await analyzeUploadedDocumentForLaws({
      fileName: String(body.fileName || 'document'),
      mimeType: String(body.mimeType || 'text/plain'),
      fileBase64: body.fileBase64 ? String(body.fileBase64) : undefined,
      pastedText: body.pastedText ? String(body.pastedText) : undefined,
      question: body.question ? String(body.question) : undefined,
      candidates: Array.isArray(body.candidates) ? body.candidates : [],
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'कागजात विश्लेषण गर्न असफल भयो।');
  }
});

// Dedicated 4mb JSON limit for structured Nepali legal report generation
app.post('/api/gemini/generate-report', express.json({ limit: '4mb' }), async (req, res) => {
  try {
    const body = req.body || {};
    const [{ generateStructuredLegalReport }, creds] = await Promise.all([
      getGeminiReportAnalyzerMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const report = await generateStructuredLegalReport({
      topic: String(body.topic || ''),
      templateType: body.templateType,
      factsOrNotes: body.factsOrNotes ? String(body.factsOrNotes) : undefined,
      officeOrAuthority: body.officeOrAuthority ? String(body.officeOrAuthority) : undefined,
      useGoogleSearch: Boolean(body.useGoogleSearch),
      candidates: Array.isArray(body.candidates) ? body.candidates : [],
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, report });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'कानुनी रिपोर्ट तयार गर्न असफल भयो।');
  }
});

// Scanned PDF page highlight locator via fast free-tier Gemini Vision
app.post('/api/gemini/locate-highlight', express.json({ limit: '4mb' }), async (req, res) => {
  try {
    const body = req.body || {};
    const [{ locatePdfHighlightInScannedPage }, creds] = await Promise.all([
      getGeminiReportAnalyzerMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await locatePdfHighlightInScannedPage({
      imageBase64: String(body.imageBase64 || ''),
      mimeType: body.mimeType ? String(body.mimeType) : 'image/jpeg',
      highlightText: String(body.highlightText || ''),
      pdfName: body.pdfName ? String(body.pdfName) : undefined,
      pageNumber: body.pageNumber ? Number(body.pageNumber) : undefined,
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'स्क्यान पृष्ठमा दफा खोज्न सकिएन।');
  }
});

// Turso + GitHub Admins, Summaries, Backups & Per-User Gemini Key APIs
app.all('/api/admins', express.json({ limit: '2mb' }), async (req, res) => {
  const { default: handler } = await getAdminsApiMod();
  return handler(req, res);
});
app.all('/api/summaries', express.json({ limit: '15mb' }), async (req, res) => {
  const { default: handler } = await getSummariesApiMod();
  return handler(req, res);
});
app.all('/api/get-summaries', express.json({ limit: '2mb' }), async (req, res) => {
  const { default: handler } = await getGetSummariesApiMod();
  return handler(req, res);
});
app.all('/api/save-summary', express.json({ limit: '15mb' }), async (req, res) => {
  const { default: handler } = await getSaveSummaryApiMod();
  return handler(req, res);
});
app.all('/api/daily-backup', express.json({ limit: '2mb' }), async (req, res) => {
  const { default: handler } = await getDailyBackupApiMod();
  return handler(req, res);
});
app.all('/api/sync-parity', express.json({ limit: '1mb' }), async (req, res) => {
  const { default: handler } = await getSyncParityApiMod();
  return handler(req, res);
});
app.all('/api/user-gemini-key', express.json({ limit: '64kb' }), async (req, res) => {
  const { default: handler } = await getUserGeminiKeyApiMod();
  return handler(req, res);
});

app.use(express.json({ limit: '2mb' }));

// 0. Gemini Multi-Key Pool Status (counts only, zero secret values)
app.get('/api/gemini/pool-status', async (_req, res) => {
  const { getGeminiPoolStatus } = await getGeminiKeyPoolMod();
  res.json({ success: true, ...getGeminiPoolStatus() });
});

app.get('/api/gemini/verify-keys', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }
    const [{ verifyFirebaseTokenAndResolveRole }, { verifyAllGeminiKeys }] = await Promise.all([
      getTursoStoreMod(),
      getGeminiKeyPoolMod(),
    ]);
    const caller = await verifyFirebaseTokenAndResolveRole(authHeader).catch(() => null);
    if (!caller?.uid) {
      res.status(401).json({ success: false, error: 'Invalid or expired authentication token' });
      return;
    }
    if (!caller.isAdminOrOwner) {
      res.status(403).json({ success: false, error: 'Admin or Owner permission required' });
      return;
    }
    const rawModel = String(req.query.model || '').trim();
    const model = rawModel === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
    const results = await verifyAllGeminiKeys(model);
    res.json({ success: true, model, results });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Key verification failed' });
  }
});

// 0b. Validate User-Supplied Gemini API Key (returns boolean valid + status message; never logs key)
app.post('/api/gemini/validate-user-key', async (req, res) => {
  try {
    const { apiKey } = req.body || {};
    const { validateUserGeminiKey } = await getGeminiSmartSearchMod();
    const result = await validateUserGeminiKey(String(apiKey || ''));
    res.json({ success: result.valid, ...result });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      valid: false,
      messageNe: err?.message || 'API Key परीक्षण गर्न सकिएन।',
    });
  }
});

// 0c. Dual-Mode Smart Legal Search using User's Own Gemini API Key (or Owner key for Admin)
app.post('/api/gemini/smart-search', async (req, res) => {
  try {
    const body = req.body || {};
    const [{ runSmartLegalSearchWithUserKey }, creds] = await Promise.all([
      getGeminiSmartSearchMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await runSmartLegalSearchWithUserKey({
      query: String(body.query || ''),
      userApiKey: creds.userApiKey || '',
      useGoogleSearch: Boolean(body.useGoogleSearch),
      candidates: Array.isArray(body.candidates) ? body.candidates : [],
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
      scopeFolderName: body.scopeFolderName ? String(body.scopeFolderName) : undefined,
      scopePdfName: body.scopePdfName ? String(body.scopePdfName) : undefined,
    });
    res.json({ success: true, result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'स्मार्ट खोज पूरा गर्न सकिएन।');
  }
});

function cleanGeminiErrorMessage(raw: string, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && (trimmed.includes('"message"') || trimmed.includes('"error"'))) {
    try {
      const parsed = JSON.parse(trimmed);
      const inner = parsed?.error?.message || parsed?.message;
      if (inner && typeof inner === 'string') {
        if (/high demand|overloaded|spikes in demand|503|UNAVAILABLE/i.test(inner)) {
          return 'Gemini AI सर्भरमा हाल अत्यधिक चाप छ। कृपया केही समयपछि पुनः प्रयास गर्नुहोस् वा निःशुल्क स्थानीय खोज/सारांश प्रयोग गर्नुहोस्।';
        }
        if (/quota|resource exhausted|429/i.test(inner)) {
          return 'Gemini API को अनुरोध सीमा (Quota) सकिएको छ। कृपया आफ्नै Key राख्नुहोस् वा स्थानीय मोड प्रयोग गर्नुहोस्।';
        }
        return inner;
      }
    } catch {
      // not JSON
    }
  }
  if (/high demand|overloaded|spikes in demand|503|UNAVAILABLE/i.test(trimmed)) {
    return 'Gemini AI सर्भरमा हाल अत्यधिक चाप छ। कृपया केही समयपछि पुनः प्रयास गर्नुहोस् वा निःशुल्क स्थानीय खोज/सारांश प्रयोग गर्नुहोस्।';
  }
  return trimmed || fallback;
}

function sendGeminiErrorJson(res: express.Response, err: any, fallbackMessage: string) {
  const upstreamStatus = typeof err?.status === 'number' ? err.status : 500;
  const safeMessage = cleanGeminiErrorMessage(String(err?.message || ''), fallbackMessage);

  // AI Studio nginx intercepts 403, 502, 503, 504 with HTML pages (/forbidden.html, /warmup.html).
  // Return 422 / 500 so clients always receive structured JSON with the exact upstreamStatus.
  const safeHttpStatus =
    upstreamStatus === 403
      ? 422
      : upstreamStatus === 502 || upstreamStatus === 503 || upstreamStatus === 504
      ? 500
      : upstreamStatus;

  res.status(safeHttpStatus).json({
    success: false,
    upstreamStatus,
    error: safeMessage,
  });
}

async function resolveUserGeminiCredentials(
  req: express.Request,
  body: Record<string, any> = {},
  _allowPublicServerPool = false
): Promise<{
  userApiKey?: string;
  preferredModel?: string;
  preferredVertexai?: boolean;
  allowServerKey: boolean;
}> {
  const bodyKey = body?.userApiKey ? String(body.userApiKey).trim() : '';
  const bodyModel = body?.preferredModel ? String(body.preferredModel) : undefined;
  const bodyVertex =
    typeof body?.preferredVertexai === 'boolean' ? body.preferredVertexai : undefined;

  if (bodyKey.length >= 15 && !bodyKey.startsWith('MY_GEMINI_API_KEY')) {
    return {
      userApiKey: bodyKey,
      preferredModel: bodyModel,
      preferredVertexai: bodyVertex,
      allowServerKey: false,
    };
  }

  const authHeader = req.headers.authorization;
  if (authHeader) {
    const { verifyFirebaseTokenAndResolveRole, getUserSavedGeminiKeySecret } =
      await getTursoStoreMod();
    let caller: Awaited<ReturnType<typeof verifyFirebaseTokenAndResolveRole>> | null = null;
    try {
      caller = await verifyFirebaseTokenAndResolveRole(authHeader);
    } catch {
      caller = null;
    }

    if (caller?.uid) {
      const isPrivileged = Boolean(caller.isAdminOrOwner);
      const saved = await getUserSavedGeminiKeySecret(caller.uid, caller.email);
      if (saved?.apiKey) {
        return {
          userApiKey: saved.apiKey,
          preferredModel: bodyModel || saved.preferredModel,
          preferredVertexai:
            bodyVertex !== undefined ? bodyVertex : saved.preferredVertexai,
          allowServerKey: isPrivileged,
        };
      }
      if (isPrivileged) {
        return {
          preferredModel: bodyModel,
          preferredVertexai: bodyVertex,
          allowServerKey: true,
        };
      }
      throw new HttpServiceError(
        403,
        'Owner को सर्भर Gemini Key सामान्य प्रयोगकर्ताका लागि प्रयोग हुँदैन। कृपया बाह्य इन्टरनेट वा Gemini AI को लागि आफ्नै व्यक्तिगत Gemini API Key राख्नुहोस्।'
      );
    }
  }

  throw new HttpServiceError(
    403,
    'Owner को सर्भर Gemini Key सार्वजनिक रूपमा प्रयोग हुँदैन। कृपया आफ्नै व्यक्तिगत Gemini API Key राख्नुहोस् (वा Gemini Key बिना नै स्थानीय खोज र आवाज निर्देशन चलाउनुहोस्)।'
  );
}

// 1. Gemini AI PDF Summary Endpoint
app.post('/api/gemini/summarize-pdf', async (req, res) => {
  try {
    const body = req.body || {};
    const {
      pdfPath,
      mode,
      language,
      startPage,
      endPage,
      customQuestion,
      useFastFallback,
    } = body;
    const [{ summarizePdfWithGemini }, creds] = await Promise.all([
      getGeminiPdfSummaryMod(),
      resolveUserGeminiCredentials(req, body),
    ]);
    const summary = await summarizePdfWithGemini({
      pdfPath: String(pdfPath || ''),
      mode,
      language,
      startPage: startPage ? parseInt(String(startPage), 10) : undefined,
      endPage: endPage ? parseInt(String(endPage), 10) : undefined,
      customQuestion: customQuestion ? String(customQuestion) : undefined,
      useFastFallback: Boolean(useFastFallback),
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, summary });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'PDF सारांश तयार गर्न असफल भयो।');
  }
});

// 3. Gemini AI Batch Dafa & Updafa Summary Endpoint
app.post('/api/gemini/summarize-dafas', async (req, res) => {
  try {
    const body = req.body || {};
    const { pdfPath, items, useFastFallback, mode } = body;
    const [{ summarizeDafasBatchWithGemini }, creds] = await Promise.all([
      getGeminiDafaSummaryMod(),
      resolveUserGeminiCredentials(req, body),
    ]);
    const safeMode = mode === 'updafa' || mode === 'dafa' ? mode : 'full';
    const results = await summarizeDafasBatchWithGemini(
      String(pdfPath || ''),
      items || [],
      Boolean(useFastFallback),
      {
        userApiKey: creds.userApiKey,
        preferredModel: creds.preferredModel,
        preferredVertexai: creds.preferredVertexai,
        allowServerKey: creds.allowServerKey,
        mode: safeMode,
      }
    );
    res.json({ success: true, results });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'दफा / उपदफा सारांश तयार गर्न असफल भयो।');
  }
});

app.post('/api/_maintenance/repair-titles', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const { verifyFirebaseTokenAndResolveRole } = await getTursoStoreMod();
    const caller = authHeader ? await verifyFirebaseTokenAndResolveRole(authHeader).catch(() => null) : null;
    if (!caller?.isAdminOrOwner) {
      return res.status(403).json({ success: false, error: 'Owner/Admin permission required' });
    }
    const { pdfPath, items, model, omitCorruptedText } = req.body || {};
    const { repairTitlesBatchFromPdf } = await getGeminiTitleRepairMod();
    const results = await repairTitlesBatchFromPdf(String(pdfPath || ''), items || [], {
      model: model ? String(model) : undefined,
      omitCorruptedText: Boolean(omitCorruptedText),
    });
    res.json({ success: true, results });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'Title repair failed');
  }
});

// 3b. Gemini Multi-Turn Legal Chatbot Endpoint (strictly user's own key or Owner/Admin)
app.post('/api/gemini/chat', async (req, res) => {
  try {
    const body = req.body || {};
    const { history, message, taskMode, enableSearch, activeContext } = body;
    const [{ chatWithLegalAssistant }, creds] = await Promise.all([
      getGeminiChatSearchMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await chatWithLegalAssistant({
      history: Array.isArray(history) ? history : [],
      message: String(message || ''),
      taskMode,
      enableSearch: Boolean(enableSearch),
      activeContext,
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'कानुनी सहायक च्याट जवाफ तयार गर्न असफल भयो।');
  }
});

// 3c. Gemini Google Search Grounding Endpoint (strictly user's own key or Owner/Admin)
app.post('/api/gemini/search-grounding', async (req, res) => {
  try {
    const body = req.body || {};
    const { query, contextTitle } = body;
    const [{ searchLegalUpdatesWithGrounding }, creds] = await Promise.all([
      getGeminiChatSearchMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await searchLegalUpdatesWithGrounding({
      query: String(query || ''),
      contextTitle: contextTitle ? String(contextTitle) : undefined,
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'Google Search ग्राउन्डिङ खोज असफल भयो।');
  }
});

// 3e. TTS Audio Generation Endpoint (strictly user's own key or Owner/Admin)
app.post('/api/gemini/tts', async (req, res) => {
  try {
    const body = req.body || {};
    const { text, style, language, ttsModel } = body;
    const [{ generateSpeechTtsWithGemini }, ttsCreds] = await Promise.all([
      getGeminiVoiceMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const safeVoice = 'Sadaltager' as const;
    const safeStyle = 'nepali_documentary' as const;
    const safeTtsModel =
      ttsModel === 'gemini-3.8-flash-tts' || ttsModel === 'gemini-3.8-flash-lite-tts'
        ? ttsModel
        : undefined;
    const audioBase64 = await generateSpeechTtsWithGemini(String(text || '').slice(0, 3200), {
      language: language === 'ne' || language === 'en' ? language : undefined,
      voiceName: safeVoice,
      voiceStyle: safeStyle,
      style: style ? String(style) : undefined,
      ttsModel: safeTtsModel,
      userApiKey: ttsCreds.userApiKey,
      preferredVertexai: ttsCreds.preferredVertexai,
      allowServerKey: ttsCreds.allowServerKey,
    });
    res.json({ success: true, audioBase64 });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'आवाज (TTS) उत्पन्न गर्न असफल भयो।');
  }
});

// 3e-free. Zero-key Free Nepali Male Pahadi BBC Documentary TTS (ne-NP-SagarNeural / en-GB-RyanNeural)
app.post('/api/free-tts', async (req, res) => {
  try {
    let body: Record<string, any> =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : {};
    if (!body.text && typeof req.body === 'string' && req.body.trim()) {
      try {
        body = JSON.parse(req.body);
      } catch {
        // ignore invalid json string
      }
    }
    if (!body.text && !req.readableEnded) {
      const rawChunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > 256 * 1024) break;
        rawChunks.push(buf);
      }
      const rawStr = Buffer.concat(rawChunks).toString('utf8').trim();
      if (rawStr.startsWith('{')) {
        try {
          body = JSON.parse(rawStr);
        } catch {
          // ignore
        }
      }
    }
    const text = String(body.text || '').trim();
    const language = body.language === 'ne' || body.language === 'en' ? body.language : undefined;
    if (!text) {
      res.status(400).json({ success: false, error: 'आवाज निकाल्न पाठ आवश्यक छ।' });
      return;
    }
    const { generateFreeMaleNepaliTts } = await getFreeEdgeTtsMod();
    const result = await generateFreeMaleNepaliTts(text, { language });
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(503).json({
      success: false,
      error: err?.message || 'निःशुल्क नेपाली पुरुष आवाज तयार गर्न सकिएन।',
    });
  }
});

// 3f. Voice Command Intent Parser Endpoint (strictly user's own key or Owner/Admin)
app.post('/api/gemini/voice-command', async (req, res) => {
  try {
    const body = req.body || {};
    const { transcript, activeContext, preferredLanguage } = body;
    const [{ parseVoiceCommandWithGemini }, creds] = await Promise.all([
      getGeminiVoiceMod(),
      resolveUserGeminiCredentials(req, body, false),
    ]);
    const result = await parseVoiceCommandWithGemini({
      transcript: String(transcript || ''),
      preferredLanguage:
        preferredLanguage === 'ne' || preferredLanguage === 'en' ? preferredLanguage : 'auto',
      userApiKey: creds.userApiKey,
      preferredModel: creds.preferredModel,
      preferredVertexai: creds.preferredVertexai,
      allowServerKey: creds.allowServerKey,
      activeContext,
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'आवाज निर्देशन प्रशोधन गर्न असफल भयो।');
  }
});

// 3g. Folder 11 Intelligence & Grounding Research Endpoint (signed-in user session)
app.post('/api/gemini/folder11-research', async (req, res) => {
  try {
    const body = req.body || {};
    const { existingPdfs } = body;
    const [{ runFolder11ResearchWithGemini }, creds] = await Promise.all([
      getGeminiVoiceMod(),
      resolveUserGeminiCredentials(req, body),
    ]);
    const result = await runFolder11ResearchWithGemini(
      creds.userApiKey,
      Array.isArray(existingPdfs) ? existingPdfs.map(x => String(x || '')) : [],
      creds.preferredModel,
      creds.preferredVertexai,
      creds.allowServerKey
    );
    res.json({ success: true, result });
  } catch (err: any) {
    sendGeminiErrorJson(res, err, 'फोल्डर ११ कानुनी विश्लेषण गर्न असफल भयो।');
  }
});

// 4. PDF Streaming Proxy Endpoint (Range-capable, single active remote slot, minimal RAM)
app.get('/api/pdf-proxy', async (req, res) => {
  try {
    const pdfPath = String(req.query.path || '').trim();
    if (!pdfPath || pdfPath.includes('\0') || !pdfPath.toLowerCase().endsWith('.pdf')) {
      return res.status(400).send('Invalid PDF path parameter');
    }

    const isDownload = req.query.download === '1';

    const { resolvePdfForProxy } = await getPdfResolverMod();
    const { filePath, source } = await resolvePdfForProxy(pdfPath);
    const downloadName = path.basename(pdfPath).replace(/["\r\n]/g, '');

    const stat = fs.statSync(filePath);
    const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      isDownload ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}` : 'inline'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Accept-Ranges, Content-Range, Content-Length, ETag'
    );
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', stat.mtime.toUTCString());
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('X-PDF-Source', source === 'github' ? 'remote' : source);

    return res.sendFile(filePath, { etag: false, lastModified: false }, err => {
      if (err && !res.headersSent) {
        const code = (err as any)?.code;
        if (code !== 'ECONNABORTED' && code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          res.status(500).send('PDF स्ट्रिम गर्न असफल भयो।');
        }
      }
    });
  } catch (err: any) {
    if (res.headersSent) return;
    if (err?.name === 'AbortError' || String(err?.message || '').includes('रद्द')) {
      return res.status(499).send('PDF लोड रद्द गरियो।');
    }
    const msg = err?.message || 'Internal error streaming PDF';
    const status = msg.includes('फेला परेन') ? 404 : msg.includes('अमान्य') ? 400 : 500;
    return res.status(status).send(msg);
  }
});

// 4b. Clean PDF Page Text Extractor for Side-by-Side Compare View
app.get('/api/pdf-page-text', async (req, res) => {
  try {
    const pdfPath = String(req.query.path || '').trim();
    if (!pdfPath) {
      return res.status(400).json({ success: false, error: 'Missing PDF path parameter' });
    }
    const page = parseInt(String(req.query.page || '1'), 10) || 1;
    const span = parseInt(String(req.query.span || '1'), 10) || 1;
    const { extractPdfPageTextForCompare } = await getPdfPageTextMod();
    const data = await extractPdfPageTextForCompare(pdfPath, page, span);
    return res.json({ success: true, ...data });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'PDF पृष्ठ पाठ निकाल्न असफल भयो।',
    });
  }
});

// 4c. PDF Submission Queue, Staged File Preview, Approved Manifest & Admin/Owner Repo Approval
app.get('/api/pdf-submissions/approved', async (_req, res) => {
  try {
    const { readApprovedUploadsManifest } = await getPdfSubmissionMod();
    const items = await readApprovedUploadsManifest();
    return res.json({ success: true, items });
  } catch {
    return res.json({ success: true, items: [] });
  }
});

app.get('/api/pdf-submissions/pending-queue', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, listServerStagingQueue } = await getPdfSubmissionMod();
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    const all = await listServerStagingQueue();
    const visible = user.isAdminOrOwner
      ? all
      : all.filter(item => item.submittedByUid === user.uid || item.status === 'approved');
    return res.json({ success: true, items: visible });
  } catch (err: any) {
    return res.status(401).json({
      success: false,
      error: err?.message || 'पहुँच अस्वीकृत गरियो।',
    });
  }
});

app.get('/api/pdf-submissions/staging-file/:stagingId', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, listServerStagingQueue, resolveStagedPdfPath } =
      await getPdfSubmissionMod();
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    const stagingId = String(req.params.stagingId || '').trim();
    const all = await listServerStagingQueue();
    const queueItem = all.find(r => r.stagingId === stagingId);
    if (!user.isAdminOrOwner && queueItem?.submittedByUid !== user.uid) {
      return res.status(403).json({ success: false, error: 'यो फाइल हेर्ने अनुमति छैन।' });
    }
    const filePath = resolveStagedPdfPath(stagingId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  } catch (err: any) {
    return res.status(404).json({
      success: false,
      error: err?.message || 'PDF फाइल फेला परेन।',
    });
  }
});

app.get('/api/pdf-submissions/screenshot/:stagingId', async (req, res) => {
  try {
    const {
      verifyBearerFirebaseUser,
      listServerStagingQueue,
      resolveStagedScreenshotBuffer,
      resolveStagedScreenshotPath,
    } = await getPdfSubmissionMod();
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    const stagingId = String(req.params.stagingId || '').trim();
    const all = await listServerStagingQueue();
    const queueItem = all.find(r => r.stagingId === stagingId);
    if (!user.isAdminOrOwner && queueItem?.submittedByUid !== user.uid) {
      return res.status(403).json({ success: false, error: 'यो स्क्रिनशट हेर्ने अनुमति छैन।' });
    }
    const shot = await resolveStagedScreenshotBuffer(stagingId);
    res.setHeader('Content-Type', shot.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (shot.buffer) {
      return res.send(shot.buffer);
    }
    if (shot.filePath) {
      return res.sendFile(shot.filePath);
    }
    const fallback = resolveStagedScreenshotPath(stagingId);
    return res.sendFile(fallback.filePath);
  } catch (err: any) {
    return res.status(404).json({
      success: false,
      error: err?.message || 'हेडिङ स्क्रिनशट फेला परेन।',
    });
  }
});

app.post('/api/pdf-submissions/review', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, reviewPdfSubmissionOnServer } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'स्वीकृत वा अस्वीकृत गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const {
      submissionId,
      stagingId,
      action,
      submissionType,
      folderId,
      folderName,
      subfolderName,
      pdfName,
      reviewNote,
      fallbackRecord,
    } = req.body || {};

    const result = await reviewPdfSubmissionOnServer({
      reviewer,
      submissionId: String(submissionId || ''),
      stagingId: String(stagingId || ''),
      action: action === 'reject' ? 'reject' : 'approve',
      submissionType: submissionType === 'new_version' ? 'new_version' : 'new_pdf',
      folderId: String(folderId || ''),
      folderName: String(folderName || ''),
      subfolderName: subfolderName ? String(subfolderName) : '',
      pdfName: String(pdfName || ''),
      reviewNote: reviewNote ? String(reviewNote) : '',
      fallbackRecord,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'समीक्षा पूरा गर्न सकिएन।',
    });
  }
});

// 4d. Official Nepal Legal Sources (Law Commission, Department of Printing, Supreme Court) New PDF Monitor (Admin/Owner only)
app.get('/api/official-sources/check-new-pdfs', async (req, res) => {
  try {
    const [{ verifyBearerFirebaseUser }, { checkOfficialNepalLegalSources }] = await Promise.all([
      getPdfSubmissionMod(),
      getOfficialSourcesMod(),
    ]);
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!user.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'आधिकारिक स्रोत जाँच गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
      });
    }
    const result = await checkOfficialNepalLegalSources();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'आधिकारिक स्रोत जाँच गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/official-sources/mark-seen', async (req, res) => {
  try {
    const [{ verifyBearerFirebaseUser }, { markOfficialSourcesSeen }] = await Promise.all([
      getPdfSubmissionMod(),
      getOfficialSourcesMod(),
    ]);
    const user = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!user.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'यो कार्य गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
      });
    }
    const urls = Array.isArray(req.body?.urls)
      ? req.body.urls.map((u: unknown) => String(u || ''))
      : undefined;
    const out = await markOfficialSourcesSeen(urls);
    return res.json({ success: true, ...out });
  } catch (err: any) {
    const msg = err?.message || 'चिन्ह लगाउन सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

// 4e. Direct Official PDF Import to Repo, GitHub Repo Diff Scan/Sync, Modify, Remove & Custom 10-Col Rows
app.get('/api/repo-pdfs/state', async (_req, res) => {
  try {
    const [{ readRepoLiveState }, { resolveGitHubToken }] = await Promise.all([
      getPdfSubmissionMod(),
      getGithubAuthMod(),
    ]);
    const state = await readRepoLiveState();
    const gh = resolveGitHubToken();
    return res.json({
      success: true,
      ...state,
      githubAuth: {
        hasToken: Boolean(gh.token),
        sourceVar: gh.sourceVar,
        tokenType: gh.tokenType,
      },
    });
  } catch (e: any) {
    return res.json({ success: true, approvedUploads: [], removedPaths: [], customRows: [], err: e?.message });
  }
});
app.post('/api/official-sources/import-to-repo', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, importOfficialPdfToRepo } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'आधिकारिक PDF रिपोमा तान्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const { sourceUrl, folderId, folderName, subfolderName, pdfName, submissionType } =
      req.body || {};
    const result = await importOfficialPdfToRepo({
      reviewer,
      sourceUrl: String(sourceUrl || ''),
      folderId: String(folderId || ''),
      folderName: String(folderName || ''),
      subfolderName: subfolderName ? String(subfolderName) : '',
      pdfName: String(pdfName || ''),
      submissionType: submissionType === 'new_version' ? 'new_version' : 'new_pdf',
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'आधिकारिक PDF रिपोमा तान्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.get('/api/repo-pdfs/scan-github', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, scanGitHubRepoPdfDiffs } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'GitHub रिपो स्क्यान गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const result = await scanGitHubRepoPdfDiffs();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'GitHub रिपो स्क्यान असफल भयो।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/github-config', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, saveActiveGitHubRepoConfig, scanGitHubRepoPdfDiffs } =
      await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'GitHub रिपो सेटिङ परिवर्तन गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const { repo, branch } = req.body || {};
    const saved = await saveActiveGitHubRepoConfig({
      reviewer,
      repo: String(repo || ''),
      branch: branch ? String(branch) : 'main',
    });
    const scanResult = await scanGitHubRepoPdfDiffs();
    return res.json({
      success: true,
      messageNe: saved.messageNe,
      ...scanResult,
    });
  } catch (err: any) {
    const msg = err?.message || 'GitHub रिपो सेटिङ सेभ गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/sync-github', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, syncGitHubPdfToPortal } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'GitHub PDF सिंक गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const { items, githubPath, sha, size, folderId, folderName, subfolderName, pdfName } = req.body || {};

    if (Array.isArray(items) && items.length > 0) {
      const results = [];
      for (const it of items) {
        const r = await syncGitHubPdfToPortal({
          reviewer,
          githubPath: String(it.path || it.githubPath || ''),
          sha: String(it.sha || ''),
          size: Number(it.size || 0),
          folderId: it.folderId ? String(it.folderId) : undefined,
          folderName: it.folderName ? String(it.folderName) : undefined,
          subfolderName: it.subfolderName !== undefined ? String(it.subfolderName) : undefined,
          pdfName: it.filename || it.pdfName ? String(it.filename || it.pdfName) : undefined,
        });
        results.push(r.approvedEntry);
      }
      return res.json({
        success: true,
        approvedEntries: results,
        messageNe: `${results.length} वटा GitHub PDF सफलतापूर्वक पोर्टलमा जोडिए!`,
      });
    }

    const result = await syncGitHubPdfToPortal({
      reviewer,
      githubPath: String(githubPath || ''),
      sha: String(sha || ''),
      size: Number(size || 0),
      folderId: folderId ? String(folderId) : undefined,
      folderName: folderName ? String(folderName) : undefined,
      subfolderName: subfolderName !== undefined ? String(subfolderName) : undefined,
      pdfName: pdfName ? String(pdfName) : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'GitHub PDF सिंक गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/dismiss-github-diff', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, dismissGitHubDiffAlert } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'GitHub अलर्ट बन्द गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const { githubPath, sha } = req.body || {};
    const result = await dismissGitHubDiffAlert({
      reviewer,
      githubPath: String(githubPath || ''),
      sha: sha ? String(sha) : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'GitHub अलर्ट बन्द गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/modify', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, modifyRepoPdf } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'PDF परिमार्जन गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const {
      currentPath,
      folderId,
      folderName,
      subfolderName,
      pdfName,
      submissionType,
      amendmentLabel,
      issueDateBs,
    } = req.body || {};
    const result = await modifyRepoPdf({
      reviewer,
      currentPath: String(currentPath || ''),
      folderId: String(folderId || ''),
      folderName: String(folderName || ''),
      subfolderName: subfolderName ? String(subfolderName) : '',
      pdfName: String(pdfName || ''),
      submissionType: submissionType === 'new_version' ? 'new_version' : 'new_pdf',
      amendmentLabel: amendmentLabel ? String(amendmentLabel) : undefined,
      issueDateBs: issueDateBs ? String(issueDateBs) : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'PDF परिमार्जन गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/remove', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, removeRepoPdf } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isOwner) {
      return res.status(403).json({
        success: false,
        error: 'PDF हटाउने अधिकार स्थायी Owner लाई मात्र छ।',
      });
    }
    const { pdfPath, sha } = req.body || {};
    const result = await removeRepoPdf({
      reviewer,
      pdfPath: String(pdfPath || ''),
      sha: sha ? String(sha) : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'PDF हटाउन सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

app.post('/api/repo-pdfs/save-rows', async (req, res) => {
  try {
    const { verifyBearerFirebaseUser, saveCustomLegalRowsForPdf } = await getPdfSubmissionMod();
    const reviewer = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!reviewer.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: '१०-स्तम्भ डेटा सेभ गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
      });
    }
    const { pdfPath, pdfName, folderId, folderName, subfolderName, mode, rows } = req.body || {};
    const result = await saveCustomLegalRowsForPdf({
      reviewer,
      pdfPath: String(pdfPath || ''),
      pdfName: String(pdfName || ''),
      folderId: String(folderId || ''),
      folderName: String(folderName || ''),
      subfolderName: subfolderName ? String(subfolderName) : '',
      mode: mode === 'append' ? 'append' : 'replace',
      rawRows: Array.isArray(rows) ? rows : [],
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || '१०-स्तम्भ डेटा सेभ गर्न सकिएन।';
    const status = msg.includes('Sign-In') || msg.includes('टोकन') ? 401 : 400;
    return res.status(status).json({ success: false, error: msg });
  }
});

// 4f. Updafa Inventory Count & Scan Endpoints (Turso + JSON)
app.all('/api/updafa-inventory', async (req, res) => {
  const { default: handler } = await getUpdafaInventoryApiMod();
  return handler(req, res);
});

app.post('/api/updafa-inventory/scan', async (req, res) => {
  try {
    const [{ verifyBearerFirebaseUser }, { scanAllPdfsUpdafaInventory }] = await Promise.all([
      getPdfSubmissionMod(),
      getUpdafaInventoryServiceMod(),
    ]);
    const caller = await verifyBearerFirebaseUser(req.headers.authorization);
    if (!caller.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'उपदफा संख्या स्क्यान गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
      });
    }
    const body = req.body || {};
    const result = await scanAllPdfsUpdafaInventory({
      targetPdfPath: body.targetPdfPath ? String(body.targetPdfPath) : undefined,
      targetPdfPaths: Array.isArray(body.targetPdfPaths)
        ? body.targetPdfPaths.map((x: any) => String(x)).filter(Boolean)
        : undefined,
      skipGitHubSync: Boolean(body.skipGitHubSync),
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = err?.message || 'उपदफा संख्या स्क्यान गर्न सकिएन।';
    const status =
      msg.includes('Sign-In') || msg.includes('टोकन') || msg.includes('प्रमाणीकरण')
        ? 401
        : 500;
    return res.status(status).json({ success: false, error: msg });
  }
});

// 4g. Sabdakosh Dictionary Endpoints (Turso + JSON + GitHub Sync + External AI Extractor)
app.all('/api/sabdakosh', async (req, res) => {
  const { default: handler } = await getSabdakoshApiMod();
  return handler(req, res);
});
app.all('/api/sabdakosh/*', async (req, res) => {
  const { default: handler } = await getSabdakoshApiMod();
  return handler(req, res);
});

// Ensure unmatched /api/* routes never fall back to HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, error: 'API endpoint फेला परेन।' });
});

// Ensure Express middleware errors (e.g., invalid JSON body) return JSON
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api')) {
    return res.status(err?.status || 500).json({
      success: false,
      error: err?.message || 'आन्तरिक सर्भर त्रुटि भयो।',
    });
  }
  return next(err);
});

app.use(
  express.static(path.resolve(__dirname, 'public'), {
    etag: true,
    lastModified: true,
    maxAge: '10m',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.json')) {
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      } else if (filePath.endsWith('.pdf')) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

// Never serve SPA index.html (200 text/html) for missing /pdfs/* asset requests
app.use('/pdfs', (_req, res) => {
  res.status(404).type('text/plain').send('PDF file not found');
});

let httpServer: ReturnType<typeof app.listen>;

if (process.env.NODE_ENV === 'production') {
  app.use(
    express.static(path.resolve(__dirname, 'dist'), {
      etag: true,
      lastModified: true,
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get('*', (req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
  httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
  });
} else {
  let viteMiddleware: express.RequestHandler | null = null;
  let viteInitPromise: Promise<void> | null = null;

  app.use(async (req, res, next) => {
    if (!viteMiddleware && viteInitPromise) {
      await viteInitPromise;
    }
    if (viteMiddleware) {
      return viteMiddleware(req, res, next);
    }
    return next();
  });

  httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
  });

  viteInitPromise = import('vite')
    .then(({ createServer }) =>
      createServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        },
        appType: 'spa',
      })
    )
    .then(vite => {
      viteMiddleware = vite.middlewares;
    })
    .catch(err => {
      console.error('[Vite dev middleware init error]', err);
    });
}
