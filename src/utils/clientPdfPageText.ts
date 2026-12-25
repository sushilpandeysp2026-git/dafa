import { getPdfCandidateUrls } from './urlUtils';
import { convertPreetiPageToUnicode, isLikelyPreetiText } from '../services/preetiToUnicode';
import { hasCorruptedPdfCmap } from './summarySanitizer';

export interface ClientPdfPageTextResult {
  pdfPath: string;
  page: number;
  span: number;
  totalPages: number;
  text: string;
  corruptedCmap: boolean;
  isPreetiConverted: boolean;
  pagesIncluded: { page: number; text: string }[];
}

const MAX_CACHE_ENTRIES = 60;
const pageTextCache = new Map<string, ClientPdfPageTextResult>();
const inFlightRequests = new Map<string, Promise<ClientPdfPageTextResult | null>>();

let cachedPdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadBrowserPdfjs(): Promise<typeof import('pdfjs-dist')> {
  if (!cachedPdfjsPromise) {
    cachedPdfjsPromise = (async () => {
      const [pdfjsLib, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      if (workerMod?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      }
      return pdfjsLib;
    })().catch(err => {
      cachedPdfjsPromise = null;
      throw err;
    });
  }
  return cachedPdfjsPromise;
}

function setLruCache(key: string, value: ClientPdfPageTextResult): void {
  if (pageTextCache.has(key)) {
    pageTextCache.delete(key);
  } else if (pageTextCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = pageTextCache.keys().next().value;
    if (oldestKey) pageTextCache.delete(oldestKey);
  }
  pageTextCache.set(key, value);
}

/**
 * Extracts text for a PDF page range directly in the browser using pdfjs-dist
 * (with range streaming, Preeti conversion, CMap corruption detection, and LRU caching).
 * Avoids hitting missing /api/pdf-page-text endpoints on static/Vercel deployments.
 */
export async function extractPdfPageTextClient(
  pdfPath: string,
  requestedPage = 1,
  requestedSpan = 1
): Promise<ClientPdfPageTextResult | null> {
  if (typeof window === 'undefined' || !pdfPath) return null;
  const safePage = Math.max(1, Math.trunc(requestedPage || 1));
  const safeSpan = Math.max(1, Math.min(3, Math.trunc(requestedSpan || 1)));
  const cacheKey = `${pdfPath}::p${safePage}::s${safeSpan}`;

  const cached = pageTextCache.get(cacheKey);
  if (cached) {
    setLruCache(cacheKey, cached);
    return cached;
  }

  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<ClientPdfPageTextResult | null> => {
    const candidates = getPdfCandidateUrls(pdfPath);
    if (candidates.length === 0) return null;

    let pdfjsLib: typeof import('pdfjs-dist');
    try {
      pdfjsLib = await loadBrowserPdfjs();
    } catch {
      return null;
    }

    for (const url of candidates.slice(0, 3)) {
      let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
      let pdfDoc: any = null;
      try {
        loadingTask = pdfjsLib.getDocument({
          url,
          disableAutoFetch: true,
          disableStream: false,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          verbosity: 0,
        });
        pdfDoc = await loadingTask.promise;
        const totalPages = Number(pdfDoc?.numPages || 1);
        const startPage = Math.max(1, Math.min(totalPages, safePage));
        const endPage = Math.min(totalPages, startPage + safeSpan - 1);

        const pagesIncluded: { page: number; text: string }[] = [];
        let isPreetiConverted = false;

        for (let p = startPage; p <= endPage; p++) {
          const pageObj = await pdfDoc.getPage(p);
          const content = await pageObj.getTextContent();
          let lastY: number | null = null;
          const lines: string[] = [];
          let currentLine: string[] = [];

          for (const item of (content?.items || []) as Array<{ str?: unknown; transform?: unknown }>) {
            const str = typeof item?.str === 'string' ? item.str : '';
            if (!str) continue;
            const y = Array.isArray(item?.transform) ? Number(item.transform[5]) : NaN;
            if (lastY !== null && Number.isFinite(y) && Math.abs(y - lastY) > 4) {
              const joined = currentLine.join(' ').replace(/\s+/g, ' ').trim();
              if (joined) lines.push(joined);
              currentLine = [str];
            } else {
              currentLine.push(str);
            }
            if (Number.isFinite(y)) lastY = y;
          }
          const tail = currentLine.join(' ').replace(/\s+/g, ' ').trim();
          if (tail) lines.push(tail);

          let pageText = lines.join('\n').trim();
          if (pageText && isLikelyPreetiText(pageText)) {
            pageText = lines
              .map(ln => convertPreetiPageToUnicode(ln))
              .join('\n')
              .trim();
            isPreetiConverted = true;
          }

          pagesIncluded.push({ page: p, text: pageText });
        }

        const combined = pagesIncluded
          .map(p => p.text)
          .filter(Boolean)
          .join('\n\n')
          .trim();

        const corruptedCmap = hasCorruptedPdfCmap(combined);
        const result: ClientPdfPageTextResult = {
          pdfPath,
          page: startPage,
          span: endPage - startPage + 1,
          totalPages,
          text: corruptedCmap ? '' : combined,
          corruptedCmap,
          isPreetiConverted: corruptedCmap ? false : isPreetiConverted,
          pagesIncluded: corruptedCmap ? [] : pagesIncluded,
        };

        setLruCache(cacheKey, result);
        return result;
      } catch {
        // Try next candidate PDF URL (e.g., proxy or GitHub raw)
      } finally {
        try {
          if (pdfDoc?.cleanup) await pdfDoc.cleanup();
        } catch {
          // ignore cleanup error
        }
        try {
          if (loadingTask?.destroy) await loadingTask.destroy();
        } catch {
          // ignore destroy error
        }
      }
    }

    return null;
  })().finally(() => {
    inFlightRequests.delete(cacheKey);
  });

  inFlightRequests.set(cacheKey, task);
  return task;
}
