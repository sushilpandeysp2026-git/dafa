import type {
  LegalRow,
  PdfSummaryLanguage,
  PdfSummaryMode,
} from '../types.js';
import { canonicalPdfKey } from './urlUtils.js';

function stableHash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function buildPdfSummaryDocId(
  pdfPath: string,
  mode: PdfSummaryMode = 'executive',
  language: PdfSummaryLanguage = 'ne',
  startPage?: number,
  endPage?: number
): string {
  const rangePart = startPage || endPage ? `p${startPage || 1}_${endPage || 'end'}` : 'full';
  const raw = `${pdfPath}__${mode}__${language}__${rangePart}`;
  return `pdf_${stableHash64(raw)}_${mode}_${language}_${rangePart}`.slice(0, 128);
}

export function buildDafaSummaryDocId(
  row: Pick<
    LegalRow,
    'pdf_name' | 'section_id' | 'anusuchi_id' | 'title_page' | 'anusuchi_print_page' | 'order_index'
  >
): string {
  const canonicalKey = [
    row.pdf_name || '',
    row.section_id || '',
    row.anusuchi_id || '',
    row.title_page || '',
    row.anusuchi_print_page || '',
    String(row.order_index ?? ''),
  ].join('||');
  return `dafa_${stableHash64(canonicalKey)}`.slice(0, 128);
}

export function buildCanonicalSectionKey(
  row: Pick<LegalRow, 'section_id' | 'anusuchi_id' | 'title_page'>
): string {
  return `${(row.section_id || '').trim()}||${(row.anusuchi_id || '').trim()}||${(row.title_page || '').trim()}`;
}

const ANUSUCHI_NORM_CACHE = new Map<string, string>();
const SECTION_NORM_CACHE = new Map<string, string>();
const MAX_LOOKUP_NORM_CACHE = 8000;

export function normalizeAnusuchiLookupKey(raw: string | undefined | null): string {
  if (!raw) return '';
  const input = String(raw);
  const hit = ANUSUCHI_NORM_CACHE.get(input);
  if (hit !== undefined) return hit;

  const ascii = input
    .replace(/[\u0966-\u096F]/g, ch => String(ch.charCodeAt(0) - 0x0966))
    .trim()
    .toLowerCase();
  if (!ascii) {
    ANUSUCHI_NORM_CACHE.set(input, '');
    return '';
  }
  const stripped = ascii
    .replace(
      /^(?:अनुसूची|anusuchi|schedule)\s*[:.\-–]?\s*/gi,
      ''
    )
    .replace(/[\s.।,:;\-–_()[\]]+/g, '');
  const out = !stripped
    ? /अनुसूची|anusuchi|schedule/i.test(ascii)
      ? 'anu_generic'
      : ''
    : `anu_${stripped}`;

  if (ANUSUCHI_NORM_CACHE.size >= MAX_LOOKUP_NORM_CACHE) {
    ANUSUCHI_NORM_CACHE.clear();
  }
  ANUSUCHI_NORM_CACHE.set(input, out);
  return out;
}

export function normalizeSectionLookupKey(raw: string | undefined | null): string {
  if (!raw) return '';
  const input = String(raw);
  const hit = SECTION_NORM_CACHE.get(input);
  if (hit !== undefined) return hit;

  const ascii = input
    .replace(/[\u0966-\u096F]/g, ch => String(ch.charCodeAt(0) - 0x0966))
    .trim()
    .toLowerCase();
  const isAnusuchi = /अनुसूची|anusuchi|schedule/i.test(ascii);
  const stripped = ascii
    .replace(
      /^(?:धारा|दफा|नियम|नियमावली|उपनियम|अनुसूची|प्रस्तावना|अध्याय|परिच्छेद|section|article|rule|schedule|anusuchi)\s*[:.\-–]?\s*/gi,
      ''
    )
    .replace(/[\s.।,:;\-–_()[\]]+/g, '');
  const out = !stripped ? '' : isAnusuchi ? `anu_${stripped}` : stripped;

  if (SECTION_NORM_CACHE.size >= MAX_LOOKUP_NORM_CACHE) {
    SECTION_NORM_CACHE.clear();
  }
  SECTION_NORM_CACHE.set(input, out);
  return out;
}

export function canonicalPdfSlugForLookup(nameOrPath: string | undefined | null): string {
  return canonicalPdfKey(nameOrPath || '');
}

function hasRecordUpdafaQuick(rec: { updafaSummary?: string; updafaItems?: unknown[] } | undefined | null): boolean {
  if (!rec) return false;
  if (Array.isArray(rec.updafaItems) && rec.updafaItems.length > 0) return true;
  return Boolean(rec.updafaSummary && rec.updafaSummary.trim().length >= 10);
}

export interface CanonicalDafaLookupIndex<T extends {
  docId: string;
  pdfName?: string;
  pdfPath?: string;
  sectionId?: string;
  titleName?: string;
  titlePage?: string;
  anusuchiId?: string;
  updafaSummary?: string;
  updafaItems?: unknown[];
}> {
  exactMap: Map<string, T>;
  secOnlyMap: Map<string, T>;
  normMap: Map<string, T>;
  anuOnlyMap: Map<string, T>;
}

export function buildCanonicalDafaLookupIndex<T extends {
  docId: string;
  pdfName?: string;
  pdfPath?: string;
  sectionId?: string;
  titleName?: string;
  titlePage?: string;
  anusuchiId?: string;
  updafaSummary?: string;
  updafaItems?: unknown[];
}>(records: Iterable<T>): CanonicalDafaLookupIndex<T> {
  const exactMap = new Map<string, T>();
  const secOnlyMap = new Map<string, T>();
  const normMap = new Map<string, T>();
  const anuOnlyMap = new Map<string, T>();
  const anuRecordsByPdf = new Map<string, T[]>();
  for (const rec of records) {
    if (!rec) continue;
    const pdfKey = canonicalPdfSlugForLookup(rec.pdfName || rec.pdfPath);
    if (!pdfKey) continue;

    const secStr = (rec.sectionId || '').trim();
    const anuStr = (rec.anusuchiId || '').trim();
    const pageStr = (rec.titlePage || '').trim();

    const exactKey = `${pdfKey}||${secStr}||${anuStr}||${pageStr}`;
    const prevExact = exactMap.get(exactKey);
    if (!prevExact || (!hasRecordUpdafaQuick(prevExact) && hasRecordUpdafaQuick(rec))) {
      exactMap.set(exactKey, rec);
    }

    const secOnlyKey = `${pdfKey}||${secStr}||${anuStr}`;
    const prevSecOnly = secOnlyMap.get(secOnlyKey);
    if (!prevSecOnly || (!hasRecordUpdafaQuick(prevSecOnly) && hasRecordUpdafaQuick(rec))) {
      secOnlyMap.set(secOnlyKey, rec);
    }

    const secNorm = normalizeSectionLookupKey(rec.sectionId || rec.titleName);
    const anuSource =
      anuStr || (/^(?:अनुसूची|anusuchi|schedule)/i.test(secStr) ? secStr : '');
    const anuNorm = normalizeAnusuchiLookupKey(anuSource);
    const normKey = `${pdfKey}||${secNorm}||${anuNorm}`;
    const prevNorm = normMap.get(normKey);
    if (!prevNorm || (!hasRecordUpdafaQuick(prevNorm) && hasRecordUpdafaQuick(rec))) {
      normMap.set(normKey, rec);
    }

    if (anuNorm) {
      const anuKey = `${pdfKey}||${anuNorm}`;
      const prevAnu = anuOnlyMap.get(anuKey);
      if (!prevAnu || (!hasRecordUpdafaQuick(prevAnu) && hasRecordUpdafaQuick(rec))) {
        anuOnlyMap.set(anuKey, rec);
      }
      let list = anuRecordsByPdf.get(pdfKey);
      if (!list) {
        list = [];
        anuRecordsByPdf.set(pdfKey, list);
      }
      list.push(rec);
    }
  }
  for (const [pdfKey, list] of anuRecordsByPdf.entries()) {
    const genericKey = `${pdfKey}||anu_generic`;
    if (!anuOnlyMap.has(genericKey) && list.length === 1) {
      anuOnlyMap.set(genericKey, list[0]);
    }
  }
  return { exactMap, secOnlyMap, normMap, anuOnlyMap };
}

const canonicalLookupIndexCache = new WeakMap<
  Map<string, any>,
  CanonicalDafaLookupIndex<any>
>();

export function getCachedCanonicalDafaLookupIndex<T extends {
  docId: string;
  pdfName?: string;
  pdfPath?: string;
  sectionId?: string;
  titleName?: string;
  titlePage?: string;
  anusuchiId?: string;
  updafaSummary?: string;
  updafaItems?: unknown[];
}>(cachedDafaMap: Map<string, T> | undefined | null): CanonicalDafaLookupIndex<T> | undefined {
  if (!cachedDafaMap || cachedDafaMap.size === 0) return undefined;
  const cached = canonicalLookupIndexCache.get(cachedDafaMap);
  if (cached) return cached as CanonicalDafaLookupIndex<T>;
  const built = buildCanonicalDafaLookupIndex(cachedDafaMap.values());
  canonicalLookupIndexCache.set(cachedDafaMap, built);
  return built;
}

const canonicalRowRecordCache = new WeakMap<
  CanonicalDafaLookupIndex<any>,
  WeakMap<object, unknown>
>();
const MISSING_RECORD_SENTINEL = Symbol('missing_dafa_record');

export function findBestDafaRecordForRow<T extends {
  docId: string;
  pdfName?: string;
  pdfPath?: string;
  sectionId?: string;
  titleName?: string;
  titlePage?: string;
  anusuchiId?: string;
  summaryNepali?: string;
  updafaSummary?: string;
  updafaItems?: unknown[];
}>(
  row: Pick<
    LegalRow,
    'pdf_name' | 'pdf_path' | 'section_id' | 'title_name' | 'anusuchi_id' | 'title_page' | 'anusuchi_print_page' | 'order_index'
  >,
  cachedDafaMap: Map<string, T> | undefined | null,
  canonicalIndex?: CanonicalDafaLookupIndex<T>
): T | undefined {
  if (!cachedDafaMap || cachedDafaMap.size === 0) return undefined;

  let rowMap: WeakMap<object, unknown> | undefined;
  if (canonicalIndex && row && typeof row === 'object') {
    rowMap = canonicalRowRecordCache.get(canonicalIndex);
    if (!rowMap) {
      rowMap = new WeakMap<object, unknown>();
      canonicalRowRecordCache.set(canonicalIndex, rowMap);
    } else if (rowMap.has(row)) {
      const hit = rowMap.get(row);
      return hit === MISSING_RECORD_SENTINEL ? undefined : (hit as T);
    }
  }

  const direct = cachedDafaMap.get(buildDafaSummaryDocId(row));
  if (direct && hasRecordUpdafaQuick(direct)) {
    rowMap?.set(row, direct);
    return direct;
  }

  if (!canonicalIndex) return direct;
  const pdfKey = canonicalPdfSlugForLookup(row.pdf_name || row.pdf_path);
  if (!pdfKey) {
    rowMap?.set(row, direct ?? MISSING_RECORD_SENTINEL);
    return direct;
  }

  const secStr = (row.section_id || '').trim();
  const anuStr = (row.anusuchi_id || '').trim();
  const pageStr = (row.title_page || row.anusuchi_print_page || '').trim();

  const exactKey = `${pdfKey}||${secStr}||${anuStr}||${pageStr}`;
  const exactMatch = canonicalIndex.exactMap.get(exactKey);

  const secOnlyKey = `${pdfKey}||${secStr}||${anuStr}`;
  const secMatch = canonicalIndex.secOnlyMap.get(secOnlyKey);

  const anuSource =
    anuStr || (/^(?:अनुसूची|anusuchi|schedule)/i.test(secStr) ? secStr : '');
  const anuNorm = normalizeAnusuchiLookupKey(anuSource);
  const normKey = `${pdfKey}||${normalizeSectionLookupKey(row.section_id || row.title_name)}||${anuNorm}`;
  const normMatch = canonicalIndex.normMap.get(normKey);
  const anuMatch = anuNorm ? canonicalIndex.anuOnlyMap.get(`${pdfKey}||${anuNorm}`) : undefined;

  const fallback =
    exactMatch && hasRecordUpdafaQuick(exactMatch)
      ? exactMatch
      : secMatch && hasRecordUpdafaQuick(secMatch)
        ? secMatch
        : normMatch && hasRecordUpdafaQuick(normMatch)
          ? normMatch
          : anuMatch && hasRecordUpdafaQuick(anuMatch)
            ? anuMatch
            : exactMatch || secMatch || normMatch || anuMatch;

  let resolved: T | undefined;
  if (!direct) {
    resolved = fallback;
  } else if (fallback && !hasRecordUpdafaQuick(direct) && hasRecordUpdafaQuick(fallback)) {
    resolved = {
      ...direct,
      updafaSummary: fallback.updafaSummary,
      updafaItems: fallback.updafaItems,
    };
  } else {
    resolved = direct;
  }

  rowMap?.set(row, resolved ?? MISSING_RECORD_SENTINEL);
  return resolved;
}

