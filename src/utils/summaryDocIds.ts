import type {
  LegalRow,
  PdfSummaryLanguage,
  PdfSummaryMode,
} from '../types.js';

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

