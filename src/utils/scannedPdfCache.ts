import { idbGet, idbSet } from './indexedDbCache';
import { canonicalPdfKey } from './urlUtils';
import {
  devaToAsciiDigits,
  normalizeSoftNepali,
  parseHighlightQuery,
  type PdfVisualLine,
} from './pdfHighlightMatcher';

const IDB_KEY_PREFIX = 'nepal_legal_pdf_ocr_map_v1::';
const MAX_PDF_MEMORY_ENTRIES = 20;
const MAX_SCANNED_HIGHLIGHTS_PER_PDF = 80;
const MAX_HEADING_PAGES_PER_PDF = 80;

export interface CachedScannedHighlightEntry {
  page: number;
  queryKey: string;
  leadingId?: string;
  box2d: [number, number, number, number];
  matchedText: string;
  updatedAt: number;
}

export interface CachedUnicodeHeadingCoord {
  lineId: string;
  rawText: string;
  softText: string;
  box2d: [number, number, number, number];
}

export interface PersistedPdfMappingCache {
  pdfKey: string;
  scannedHighlights: Record<string, CachedScannedHighlightEntry>;
  pageHeadings: Record<string, CachedUnicodeHeadingCoord[]>;
  updatedAt: number;
}

const memoryPdfMap = new Map<string, PersistedPdfMappingCache>();
const loadInFlightMap = new Map<string, Promise<PersistedPdfMappingCache>>();
const persistTimerMap = new Map<string, number>();

function getSafePdfKey(pdfPath: string): string {
  const c = canonicalPdfKey(pdfPath);
  return c || String(pdfPath || '').trim().toLowerCase();
}

function normalizeHighlightLookupKey(highlightText: string): string {
  return normalizeSoftNepali(devaToAsciiDigits(String(highlightText || '').trim())).slice(0, 120);
}

function touchMemoryCache(pdfKey: string, data: PersistedPdfMappingCache): void {
  memoryPdfMap.delete(pdfKey);
  memoryPdfMap.set(pdfKey, data);
  while (memoryPdfMap.size > MAX_PDF_MEMORY_ENTRIES) {
    const oldest = memoryPdfMap.keys().next().value;
    if (!oldest) break;
    memoryPdfMap.delete(oldest);
  }
}

function createEmptyCache(pdfKey: string): PersistedPdfMappingCache {
  return {
    pdfKey,
    scannedHighlights: {},
    pageHeadings: {},
    updatedAt: Date.now(),
  };
}

export async function loadPdfMappingCache(pdfPath: string): Promise<PersistedPdfMappingCache | null> {
  if (typeof window === 'undefined' || !pdfPath) return null;
  const pdfKey = getSafePdfKey(pdfPath);
  if (!pdfKey) return null;

  const mem = memoryPdfMap.get(pdfKey);
  if (mem) {
    touchMemoryCache(pdfKey, mem);
    return mem;
  }

  const existing = loadInFlightMap.get(pdfKey);
  if (existing) return existing;

  const promise = idbGet<PersistedPdfMappingCache>(`${IDB_KEY_PREFIX}${pdfKey}`)
    .then(rec => {
      const resolved =
        rec && typeof rec === 'object'
          ? {
              pdfKey,
              scannedHighlights: rec.scannedHighlights || {},
              pageHeadings: rec.pageHeadings || {},
              updatedAt: rec.updatedAt || Date.now(),
            }
          : createEmptyCache(pdfKey);
      touchMemoryCache(pdfKey, resolved);
      return resolved;
    })
    .catch(() => {
      const empty = createEmptyCache(pdfKey);
      touchMemoryCache(pdfKey, empty);
      return empty;
    })
    .finally(() => {
      loadInFlightMap.delete(pdfKey);
    });

  loadInFlightMap.set(pdfKey, promise);
  return promise;
}

function schedulePersistCache(pdfKey: string, data: PersistedPdfMappingCache): void {
  if (typeof window === 'undefined') return;
  const prevTimer = persistTimerMap.get(pdfKey);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }
  const timer = window.setTimeout(() => {
    persistTimerMap.delete(pdfKey);
    void idbSet(`${IDB_KEY_PREFIX}${pdfKey}`, data).catch(() => null);
  }, 180);
  persistTimerMap.set(pdfKey, timer);
}

/**
 * Looks up cached scanned-page bounding box (`box2d` in 0–1000 space) OR cached Unicode heading coords
 * so scanned PDFs & Preeti-decoded PDFs highlight instantly offline without waiting for Vision OCR.
 */
export async function findCachedHighlightCoordinate(params: {
  pdfPath: string;
  page: number;
  highlightText: string;
}): Promise<{ box2d: [number, number, number, number]; matchedText: string } | null> {
  const { pdfPath, page, highlightText } = params;
  if (!pdfPath || !highlightText) return null;
  const cache = await loadPdfMappingCache(pdfPath);
  if (!cache) return null;

  const qKey = normalizeHighlightLookupKey(highlightText);
  const exactKey = `${page}::${qKey}`;
  const exact = cache.scannedHighlights[exactKey];
  if (exact?.box2d && exact.box2d.length === 4) {
    return { box2d: exact.box2d, matchedText: exact.matchedText };
  }

  const parsed = parseHighlightQuery(highlightText);
  const wantLead = devaToAsciiDigits(parsed.leadingId || '').toLowerCase();

  if (wantLead) {
    for (const entry of Object.values(cache.scannedHighlights)) {
      if (entry.page !== page || !entry.box2d) continue;
      if (entry.leadingId && devaToAsciiDigits(entry.leadingId).toLowerCase() === wantLead) {
        return { box2d: entry.box2d, matchedText: entry.matchedText };
      }
    }
  }

  // Fallback to cached Unicode heading coordinate index for the page (works offline for Preeti/Unicode)
  const pageList = cache.pageHeadings[String(page)];
  if (Array.isArray(pageList) && pageList.length > 0) {
    if (wantLead) {
      const leadHit = pageList.find(
        h => devaToAsciiDigits(h.lineId || '').toLowerCase() === wantLead
      );
      if (leadHit) {
        return { box2d: leadHit.box2d, matchedText: leadHit.rawText };
      }
    }
    if (parsed.softTokens.length >= 1) {
      let bestHeading: CachedUnicodeHeadingCoord | null = null;
      let bestHits = 0;
      for (const h of pageList) {
        const hits = parsed.softTokens.filter(t => h.softText.includes(t)).length;
        if (hits > bestHits) {
          bestHits = hits;
          bestHeading = h;
        }
      }
      if (bestHeading && bestHits >= Math.min(2, parsed.softTokens.length)) {
        return { box2d: bestHeading.box2d, matchedText: bestHeading.rawText };
      }
    }
  }

  return null;
}

export async function saveScannedHighlightCoordinate(params: {
  pdfPath: string;
  page: number;
  highlightText: string;
  box2d: [number, number, number, number];
  matchedText: string;
}): Promise<void> {
  const { pdfPath, page, highlightText, box2d, matchedText } = params;
  if (!pdfPath || !highlightText || !Array.isArray(box2d) || box2d.length !== 4) return;
  const pdfKey = getSafePdfKey(pdfPath);
  if (!pdfKey) return;

  const cache = (await loadPdfMappingCache(pdfPath)) || createEmptyCache(pdfKey);
  const qKey = normalizeHighlightLookupKey(highlightText);
  const parsed = parseHighlightQuery(highlightText);
  const fullKey = `${page}::${qKey}`;

  cache.scannedHighlights[fullKey] = {
    page,
    queryKey: qKey,
    leadingId: parsed.leadingId || undefined,
    box2d,
    matchedText: matchedText || highlightText,
    updatedAt: Date.now(),
  };

  // Enforce bounded LRU size per PDF
  const entries = Object.entries(cache.scannedHighlights);
  if (entries.length > MAX_SCANNED_HIGHLIGHTS_PER_PDF) {
    entries.sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0));
    const toRemove = entries.length - MAX_SCANNED_HIGHLIGHTS_PER_PDF;
    for (let i = 0; i < toRemove; i++) {
      delete cache.scannedHighlights[entries[i][0]];
    }
  }

  cache.updatedAt = Date.now();
  touchMemoryCache(pdfKey, cache);
  schedulePersistCache(pdfKey, cache);
}

export async function savePageUnicodeHeadingCoords(params: {
  pdfPath: string;
  page: number;
  visualLines: PdfVisualLine[];
  viewportWidth: number;
  viewportHeight: number;
}): Promise<void> {
  const { pdfPath, page, visualLines, viewportWidth, viewportHeight } = params;
  if (!pdfPath || !viewportWidth || !viewportHeight || visualLines.length === 0) return;

  const headings: CachedUnicodeHeadingCoord[] = [];
  for (const line of visualLines) {
    if (!line.lineId && !/[:ः]/.test(line.rawText)) continue;
    if (!line.items || line.items.length === 0) continue;
    if (line.rawText.length > 140) continue;

    const minX = Math.min(...line.items.map(it => it.x));
    const maxX = Math.max(...line.items.map(it => it.x + it.w));
    const minY = Math.min(...line.items.map(it => it.y - it.h * 0.92));
    const maxY = Math.max(...line.items.map(it => it.y + it.h * 0.36));

    const ymin = Math.max(0, Math.min(999, Math.round((minY / viewportHeight) * 1000)));
    const xmin = Math.max(0, Math.min(999, Math.round((minX / viewportWidth) * 1000)));
    const ymax = Math.max(ymin + 8, Math.min(1000, Math.round((maxY / viewportHeight) * 1000)));
    const xmax = Math.max(xmin + 15, Math.min(1000, Math.round((maxX / viewportWidth) * 1000)));

    headings.push({
      lineId: line.lineId || '',
      rawText: line.rawText.slice(0, 140),
      softText: line.softText.slice(0, 140),
      box2d: [ymin, xmin, ymax, xmax],
    });
    if (headings.length >= 24) break;
  }

  if (headings.length === 0) return;
  const pdfKey = getSafePdfKey(pdfPath);
  if (!pdfKey) return;

  const cache = (await loadPdfMappingCache(pdfPath)) || createEmptyCache(pdfKey);
  cache.pageHeadings[String(page)] = headings;

  const pageKeys = Object.keys(cache.pageHeadings);
  if (pageKeys.length > MAX_HEADING_PAGES_PER_PDF) {
    delete cache.pageHeadings[pageKeys[0]];
  }

  cache.updatedAt = Date.now();
  touchMemoryCache(pdfKey, cache);
  schedulePersistCache(pdfKey, cache);
}
