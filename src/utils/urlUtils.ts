import type { LegalRow } from '../types.js';
import { findSangaloByPdfPathOrName } from '../data/sangaloCatalog.js';

/**
 * Normalizes a relative PDF path for GitHub Raw/Blob URLs inside `sushilpandeysp2026-git/dafa`.
 * Encodes each path segment individually while preserving `/` separators.
 */
export function toGitHubPath(pdfPath: string): string {
  if (!pdfPath) return '';
  const clean = pdfPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const repoRel = clean.startsWith('public/') ? clean : `public/${clean}`;
  return repoRel
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

export function toGitHubRawUrl(pdfPath: string): string {
  return `https://raw.githubusercontent.com/sushilpandeysp2026-git/dafa/main/${toGitHubPath(pdfPath)}`;
}

export function toGitHubBlobUrl(pdfPath: string): string {
  return `https://github.com/sushilpandeysp2026-git/dafa/blob/main/${toGitHubPath(pdfPath)}`;
}

/**
 * Direct static URL for PDF served from Vite/Vercel (e.g. /pdfs/१.%20.../...)
 */
export function toStaticPdfUrl(pdfPath: string): string {
  if (!pdfPath) return '';
  const clean = pdfPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const withPrefix = clean.startsWith('pdfs/') ? clean : `pdfs/${clean}`;
  return '/' + withPrefix.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

/**
 * Expands known directory/spelling aliases so both legacy data paths and on-disk `public/pdfs` paths resolve.
 */
export function expandPdfPathAliases(pdfPath: string): string[] {
  const clean = (pdfPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean) return [];
  const withPdfs = clean.startsWith('pdfs/') ? clean : `pdfs/${clean}`;

  const rawSet = new Set<string>([withPdfs]);
  if (clean !== withPdfs) rawSet.add(clean);

  if (clean.includes('१२.८.')) {
    rawSet.add(
      'pdfs/५. निर्देशिका/५.२. जग्गा नापजाँच तथा नक्सा स्रेस्ता अध्यावधिक सम्बन्धि निर्देशिका, २०८१/जग्गा नापजाँच तथा नक्सा स्रेस्ता अध्यावधिक सम्बन्धि निर्देशिका, २०८१.pdf'
    );
  }
  if (clean.includes('वन नियमावली')) {
    rawSet.add(
      'pdfs/११. जोड्नु पर्ने कानुन/११.१. भुमि आयोग हाल/वन नियमावली (तेस्रो संसोधन २०८२) २०७९, २०८२-१०-०८.pdf'
    );
    rawSet.add('pdfs/४. नियमावली/वन नियमावली (तेस्रो संसोधन २०८२) २०७९, २०८२-१०-०८.pdf');
  }
  if (clean.includes('भूमि सम्बन्धी (एक्काइसौ संसोधन) नियमहरु २०२१')) {
    rawSet.add(
      'pdfs/४. नियमावली/भूमि सम्बन्धी (एक्काइसौ संसोधन) नियमहरु २०२१, २०८३-०२-११.pdf.pdf'
    );
  }
  if (clean.includes('१०.२. भूमि शब्दकोश') || clean.includes('१०.३. भूमि शब्दकोश')) {
    rawSet.add(
      'pdfs/१०. कानुनी संगालो/१०.३. भूमि शब्दकोश २०७७/भूमि शब्दकोश(तेस्रो संसोधन २०७७), २०७०-१०-०१.pdf'
    );
  }
  if (clean.includes('१०.३. नेपाली बृहत् शब्दकोश') || clean.includes('१०.४. नेपाली बृहत् शब्दकोश')) {
    rawSet.add(
      'pdfs/१०. कानुनी संगालो/१०.४. नेपाली बृहत् शब्दकोश नेपाल प्रज्ञा प्रिष्ठानद्वारा/नेपाली बृहत् शब्दकोश(दसौँ संस्करण २०७५),२०४०.pdf'
    );
  }
  if (clean.includes('अख्तियार दुरूपयोग अनुसन्धान आयोग') && clean.includes('नियमावली २०५९')) {
    rawSet.add(
      'pdfs/८. आयोग/८.१. आयोग ऐन/८.१.१. संवैधानिक आयोग ऐन/अख्तियार दुरूपयोग अनुसन्धान आयोग (पाँचौं संसोधन२०८३) नियमावली २०५९, २०८३-०६-२८.pdf'
    );
  }

  for (const p of Array.from(rawSet)) {
    const folder1LegacyRx = /^pdfs\/१\.\s*(?:नेपालको संबिधान र मुलुकी ऐन|संबिधान र मुलुकी संहिता)\//;
    const folder1CurrentRx = /^pdfs\/१\.\s*नेपालको संबिधान र मुलुकी संहिता\//;
    if (folder1LegacyRx.test(p)) {
      rawSet.add(p.replace(folder1LegacyRx, 'pdfs/१. नेपालको संबिधान र मुलुकी संहिता/'));
    } else if (folder1CurrentRx.test(p)) {
      rawSet.add(p.replace(folder1CurrentRx, 'pdfs/१. नेपालको संबिधान र मुलुकी ऐन/'));
      rawSet.add(p.replace(folder1CurrentRx, 'pdfs/१. संबिधान र मुलुकी संहिता/'));
    }
  }

  for (const p of Array.from(rawSet)) {
    if (p.includes('१.१. नेपालको संबिधान (२०७२-०६-०३).pdf')) {
      rawSet.add(
        p.replace(
          '१.१. नेपालको संबिधान (२०७२-०६-०३).pdf',
          '१.१. नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf'
        )
      );
    }
    if (
      p.includes('१.२. मुलुकी देबानी संहिता २०७४.pdf') ||
      p.includes('१.२. मुलुकी देवानी संहिता ऐन २०७४, २०७५-०५-०१.pdf')
    ) {
      rawSet.add(
        p
          .replace(
            '१.२. मुलुकी देबानी संहिता २०७४.pdf',
            '१.२. मुलुकी देवानी संहिता २०७४, २०७५-०५-०१.pdf'
          )
          .replace(
            '१.२. मुलुकी देवानी संहिता ऐन २०७४, २०७५-०५-०१.pdf',
            '१.२. मुलुकी देवानी संहिता २०७४, २०७५-०५-०१.pdf'
          )
      );
    }
    if (p.includes('१.४.१. मुलुकी फौजदारी कार्यविधि संहिता २०७४ अनुसूची-१.pdf')) {
      rawSet.add(
        p.replace(
          '१.४.१. मुलुकी फौजदारी कार्यविधि संहिता २०७४ अनुसूची-१.pdf',
          '१.४.१. मुलुकी फौजदारी कार्यविधि संहिता २०७४,को अनसुूची-१.pdf'
        )
      );
    }
    if (p.includes('अनसुूची-१')) rawSet.add(p.replace(/अनसुूची-१\.pdf$/, 'अनुसूची-१.pdf'));
    if (p.includes('अनुसूची-१')) rawSet.add(p.replace(/अनुसूची-१\.pdf$/, 'अनसुूची-१.pdf'));
    if (/^pdfs\/१२\.[^/]+\/१२\.५\.\s/.test(p)) {
      rawSet.add(p.replace(/^(pdfs\/१२\.[^/]+\/१२\.५\.)\s+/, '$1  '));
      rawSet.add(p.replace(/^(pdfs\/१२\.[^/]+\/१२\.५\.)\s{2,}/, '$1 '));
    }
    if (/\s+\.pdf$/i.test(p)) {
      rawSet.add(p.replace(/\s+\.pdf$/i, '.pdf'));
    }
  }

  return Array.from(rawSet).filter(Boolean);
}

/**
 * Robust candidate URLs in priority order for loading PDF documents:
 * 1. Direct static assets on Vercel Edge CDN / Vite (/pdfs/...) using canonical disk alias + exact path (native HTTP 206 Range)
 * 2. Express / Vercel API streaming proxy (/api/pdf-proxy?path=...) - resolves Sangalo slicing & dynamic GitHub-synced PDFs
 * 3. Remote GitHub Raw URLs (top 2 unique canonical aliases) with CORS enabled (*)
 */
export function getPdfCandidateUrls(pdfPath: string): string[] {
  if (!pdfPath) return [];
  const clean = pdfPath.replace(/\\/g, '/').trim();
  if (clean.startsWith('blob:')) return [clean];
  const rel = clean.replace(/^\/+/, '');
  if (!rel) return [];

  const candidates: string[] = [];
  const proxyUrl = `/api/pdf-proxy?path=${encodeURIComponent(rel)}`;

  // Virtual sliced Sangalo (5-11) standalone PDFs without a physical disk copy slice via /api/pdf-proxy;
  // physically sliced PDFs (संगालो-N-...) can be served directly via /pdfs/... first.
  const isPhysicalSlicedSangalo = /\/संगालो-[०-९0-9]+-[^/]+\.pdf$/i.test(rel);
  if (findSangaloByPdfPathOrName(rel) && !isPhysicalSlicedSangalo) {
    candidates.push(proxyUrl);
    return candidates;
  }

  const aliases = expandPdfPathAliases(rel);
  const sortedAliases = [...aliases].sort((a, b) => {
    const aDiskLikely =
      a.includes('१. नेपालको संबिधान र मुलुकी संहिता/') ||
      a.includes('८. आयोग/') ||
      a.includes('१०.३. भूमि शब्दकोश') ||
      a.includes('१०.४. नेपाली बृहत् शब्दकोश') ||
      a.includes('११.१. भुमि आयोग हाल/') ||
      a.includes('५.२. जग्गा नापजाँच');
    const bDiskLikely =
      b.includes('१. नेपालको संबिधान र मुलुकी संहिता/') ||
      b.includes('८. आयोग/') ||
      b.includes('१०.३. भूमि शब्दकोश') ||
      b.includes('१०.४. नेपाली बृहत् शब्दकोश') ||
      b.includes('११.१. भुमि आयोग हाल/') ||
      b.includes('५.२. जग्गा नापजाँच');
    if (aDiskLikely !== bDiskLikely) return aDiskLikely ? -1 : 1;
    return 0;
  });

  // 1. Top unique static URLs first
  for (const alias of sortedAliases.slice(0, 3)) {
    const staticUrl = toStaticPdfUrl(alias);
    if (staticUrl) candidates.push(staticUrl);
  }

  // 2. Express / Vercel API proxy fallback (handles dynamic/GitHub-synced PDFs & disk aliases)
  candidates.push(proxyUrl);

  // 3. Remote GitHub Raw URLs (top 2 unique canonical aliases)
  for (const alias of sortedAliases.slice(0, 2)) {
    const githubRaw = toGitHubRawUrl(alias);
    if (githubRaw) candidates.push(githubRaw);
  }

  return Array.from(new Set(candidates));
}

/**
 * Strips leading numeric prefixes (e.g., `१.१. `, `१२.५. `, `1.2. `) and whitespace for consistent doc matching
 */
export function stripDocPrefix(name: string): string {
  return (name || '')
    .replace(/^[०-९0-9]+(\.[०-९0-9]+)*\.\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const CANONICAL_PDF_KEY_CACHE = new Map<string, string>();
const CANONICAL_DEDUP_KEY_CACHE = new Map<string, string>();
const MAX_URL_KEY_CACHE = 8000;

/**
 * Canonical normalized key for matching identical/repeated PDFs across folders
 * regardless of folder numeric prefixes (e.g. `१२.१. जग्गा...` === `जग्गा...`).
 */
export function canonicalPdfKey(nameOrPath: string): string {
  const input = nameOrPath || '';
  const hit = CANONICAL_PDF_KEY_CACHE.get(input);
  if (hit !== undefined) return hit;

  const base = input.split('/').pop() || '';
  let result = stripDocPrefix(base.normalize('NFKC'))
    .replace(/अनसुूची/g, 'अनुसूची')
    .replace(/संबिधान/g, 'संविधान')
    .replace(/देबानी/g, 'देवानी')
    .toLowerCase();

  // Map renamed Folder 1 legacy filenames so saved Turso/GitHub summaries match 100%
  if (result === 'नेपालको संविधान (२०७२-०६-०३).pdf') {
    result = 'नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf';
  } else if (
    result === 'मुलुकी देवानी संहिता ऐन २०७४, २०७५-०५-०१.pdf' ||
    result === 'मुलुकी देवानी संहिता २०७४.pdf'
  ) {
    result = 'मुलुकी देवानी संहिता २०७४, २०७५-०५-०१.pdf';
  }

  if (CANONICAL_PDF_KEY_CACHE.size >= MAX_URL_KEY_CACHE) {
    CANONICAL_PDF_KEY_CACHE.clear();
  }
  CANONICAL_PDF_KEY_CACHE.set(input, result);
  return result;
}

/**
 * Stronger canonical key for deduplicating identical laws repeated across multiple folders
 * (e.g. Folder 5 vs Folder 10/11/12 copies with minor hyphen/spelling/date variations).
 */
export function canonicalDedupDocKey(nameOrPath: string): string {
  const input = nameOrPath || '';
  const hit = CANONICAL_DEDUP_KEY_CACHE.get(input);
  if (hit !== undefined) return hit;

  const base = canonicalPdfKey(input)
    .replace(/\.pdf$/i, '')
    .replace(/भुमि/g, 'भूमि')
    .replace(/संबिधान/g, 'संविधान')
    .replace(/सम्बन्धि/g, 'सम्बन्धी')
    .replace(/अध्यावधिक/g, 'अद्यावधिक')
    .replace(/संशोधन|संसोधन/g, 'संशोधन')
    .replace(/(संगालो[-–\s]*[०-९0-9]+)\s*[-–]+\s*/g, '$1 ')
    .replace(/[\s,._\-–()[\]]+/g, ' ')
    .trim();

  if (CANONICAL_DEDUP_KEY_CACHE.size >= MAX_URL_KEY_CACHE) {
    CANONICAL_DEDUP_KEY_CACHE.clear();
  }
  CANONICAL_DEDUP_KEY_CACHE.set(input, base);
  return base;
}

/**
 * Folders 10 (कानुनी संगालो), 11 (जोड्नु पर्ने कानुन), and 12 (मालपोत नापी सम्बन्धि ऐन नियम निर्देशिका कार्यविधि)
 * are compendium/linking folders; repeated PDFs in these folders should be suppressed in voice/summary answers
 * when the primary folder already contains the same document.
 */
export function isLinkingCompendiumFolder(folderIdOrPathOrName?: string | null): boolean {
  const s = (folderIdOrPathOrName || '').trim();
  if (!s) return false;
  return (
    /(?:^|\/|\s)(?:१०|११|१२|10|11|12)\.(?=\s|\/|$)/.test(s) ||
    /^(?:१०|११|१२|10|11|12)\.?$/.test(s) ||
    /कानुनी\s*संगालो|जोड्नु\s*पर्ने|मालपोत\s*नापी\s*सम्बन्धि/.test(s)
  );
}

/**
 * Legal hierarchy / recency priority rank so ordinances/amendments and primary statutes
 * appear clearly when a provision spans multiple documents.
 */
export function getLegalAuthorityRank(nameOrFolder?: string | null): number {
  const s = (nameOrFolder || '').toLowerCase();
  if (!s) return 0;
  if (/संविधान|संबिधान|constitution/.test(s)) return 6;
  if (/अध्यादेश|ordinance|२०८३|२०८२.*संशोधन|२०८२.*संसोधन|तेस्रो\s*सं/.test(s)) return 5;
  if (/ऐन|संहिता|\bact\b|\bcode\b/.test(s)) return 4;
  if (/नियमावली|नियम|rules|regulation/.test(s)) return 3;
  if (/निर्देशिका|directive|guideline/.test(s)) return 2;
  if (/कार्यविधि|मापदण्ड|गठन\s*आदेश|procedure/.test(s)) return 1;
  return 0;
}

/**
 * Consistent prefix-agnostic PDF name matcher used across all folders and master tables
 */
export function matchesDocName(rowPdfName: string, docFilename: string): boolean {
  if (!rowPdfName || !docFilename) return false;
  if (rowPdfName === docFilename) return true;
  const normRow = stripDocPrefix(rowPdfName);
  const normDoc = stripDocPrefix(docFilename);
  return (
    normRow === normDoc ||
    rowPdfName.includes(normDoc) ||
    docFilename.includes(normRow)
  );
}

/**
 * Checks whether a row belongs to a specific folder (supports single or comma-separated folder_id)
 */
export function rowBelongsToFolder(
  row: LegalRow,
  folderId: string,
  folderName: string
): boolean {
  if (row.folder_id === folderId) return true;
  if (row.folder_id) {
    const ids = row.folder_id.split(',').map(s => s.trim());
    if (ids.includes(folderId)) return true;
  }
  if (row.folder_name === folderName || row.folder_name?.startsWith(folderId + ' ')) {
    return true;
  }
  if (
    folderId === '१.' &&
    (row.pdf_name?.includes('संबिधान') ||
      row.pdf_name?.includes('संविधान') ||
      row.pdf_name?.includes('अपराध संहिता') ||
      row.pdf_name?.includes('देवानी संहिता') ||
      row.pdf_name?.includes('फौजदारी कार्यविधि'))
  ) {
    return true;
  }
  return false;
}

/**
 * Identifies dedicated Anusuchi rows consistently (without misclassifying धारा rows that cross-reference schedules)
 */
export function isAnusuchiRow(row: LegalRow): boolean {
  return (
    row.type === 'अनुसूची' ||
    /^अनुसूची/i.test(row.section_id || '') ||
    (!row.section_id && !!row.anusuchi_id)
  );
}

/**
 * Normalizes an Anusuchi ID cell so only the Anusuchi ID (never an Anusuchi title) is shown.
 */
export function formatAnusuchiIdOnly(anusuchiId?: string): string {
  const raw = (anusuchiId || '').trim();
  if (!raw) return '';
  return raw
    .split(',')
    .map(part =>
      part
        .trim()
        .replace(/[:：].*$/, '')
        .replace(/\.+$/, '')
        .trim()
    )
    .filter(Boolean)
    .join(', ');
}

/**
 * Strips redundant leading "अनुसूची-X:" prefix from Anusuchi Title when there is remaining title text
 * and it is not a multi-schedule "|" summary string.
 */
export function formatAnusuchiTitleClean(anusuchiTitle?: string): string {
  const raw = (anusuchiTitle || '').trim();
  if (!raw) return '';
  if (raw.includes('|')) return raw;
  const stripped = raw
    .replace(/^अनुसूची\s*[-–]?\s*[०-९0-9]+(?:\s*\(?[क-ह]\)?)?\s*[:：]\s*/i, '')
    .trim();
  return stripped || raw;
}

export function getDisplaySectionId(row: LegalRow): string {
  if (isAnusuchiRow(row)) return '';
  return row.section_id || '';
}

export function getDisplaySectionTitle(row: LegalRow): string {
  if (isAnusuchiRow(row)) return '';
  return row.title_name || '';
}

export function getDisplaySectionPage(row: LegalRow): string {
  if (isAnusuchiRow(row)) return '';
  return row.title_page || '';
}


const NE_COLLATOR = new Intl.Collator('ne', { numeric: true });
const DEVA_INT_CACHE = new Map<string, number>();
const PREFIX_PARTS_CACHE = new Map<string, number[]>();

/**
 * Converts Devanagari digits (०-९) in a string to ASCII digits (0-9)
 */
export function devaDigitsToAscii(s: string): string {
  return (s || '').replace(/[०-९]/g, d => String('०१२३४५६७८९'.indexOf(d)));
}

/**
 * Extracts leading integer from Devanagari/ASCII string, or 999999 if none
 */
export function parseDevaInt(s: string): number {
  if (!s) return 999999;
  const cached = DEVA_INT_CACHE.get(s);
  if (cached !== undefined) return cached;
  const ascii = devaDigitsToAscii(s).trim();
  const m = ascii.match(/^([0-9]+)/);
  const val = m ? parseInt(m[1], 10) : 999999;
  if (DEVA_INT_CACHE.size < 2000) DEVA_INT_CACHE.set(s, val);
  return val;
}

/**
 * Extracts hierarchical numeric prefix from filenames/subfolder IDs (e.g., "१.४.१. ..." -> [1, 4, 1])
 */
export function extractNumericPrefixParts(s: string): number[] {
  const key = s || '';
  const cached = PREFIX_PARTS_CACHE.get(key);
  if (cached) return cached;
  const ascii = devaDigitsToAscii(key).trim();
  const m = ascii.match(/^([0-9]+(?:\.[0-9]+)*)/);
  const parts = m ? m[1].split('.').map(n => parseInt(n, 10) || 0) : [999999];
  if (PREFIX_PARTS_CACHE.size < 3000) PREFIX_PARTS_CACHE.set(key, parts);
  return parts;
}

export function compareNumericPrefixes(a: string, b: string): number {
  const pa = extractNumericPrefixParts(a);
  const pb = extractNumericPrefixParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? -1;
    const vb = pb[i] ?? -1;
    if (va !== vb) return va - vb;
  }
  return NE_COLLATOR.compare(a || '', b || '');
}

const NEPALI_SUFFIX_ORDER = 'कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह';

interface ParsedSectionSortKey {
  isSchedule: boolean;
  nums: number[];
  suffixRank: number;
  raw: string;
}

const SECTION_SORT_KEY_CACHE = new WeakMap<LegalRow, ParsedSectionSortKey>();

function parseSectionSortKey(row: LegalRow): ParsedSectionSortKey {
  const cached = SECTION_SORT_KEY_CACHE.get(row);
  if (cached) return cached;

  const isSchedule = isAnusuchiRow(row);
  const target = isSchedule
    ? (row.anusuchi_id || row.section_id || '')
    : (row.section_id || row.anusuchi_id || '');
  const ascii = devaDigitsToAscii(target).trim();

  // Extract all numbers in order (e.g., "अनुसूची-1 (2.1.1.10)" -> [1, 2, 1, 1, 10], "3(5क)" -> [3, 5])
  const numMatches = ascii.match(/[0-9]+/g);
  const nums = numMatches ? numMatches.map(n => parseInt(n, 10)) : [999998];

  // Check Devanagari alphabetical suffix like क, ख, ग inside "१२क." or "३(५क)"
  let suffixRank = 0;
  const suffixMatch = ascii.match(/[0-9]+([क-ह])/);
  if (suffixMatch) {
    const idx = NEPALI_SUFFIX_ORDER.indexOf(suffixMatch[1]);
    suffixRank = idx >= 0 ? idx + 1 : 99;
  }

  const key = { isSchedule, nums, suffixRank, raw: ascii };
  SECTION_SORT_KEY_CACHE.set(row, key);
  return key;
}

/**
 * Serial legal comparator: Folder ID -> Subfolder ID -> PDF Name (numeric prefix) -> Sections before Schedules -> Section/Anusuchi numeric parts
 */
export function compareLegalRows(a: LegalRow, b: LegalRow): number {
  const fA = parseDevaInt(a.folder_id);
  const fB = parseDevaInt(b.folder_id);
  if (fA !== fB) return fA - fB;

  if ((a.subfolder_id || '') !== (b.subfolder_id || '')) {
    const sfCmp = compareNumericPrefixes(a.subfolder_id || '', b.subfolder_id || '');
    if (sfCmp !== 0) return sfCmp;
  }

  if (a.pdf_name !== b.pdf_name) {
    const pdfCmp = compareNumericPrefixes(a.pdf_name, b.pdf_name);
    if (pdfCmp !== 0) return pdfCmp;
  }

  const ka = parseSectionSortKey(a);
  const kb = parseSectionSortKey(b);

  if (ka.isSchedule !== kb.isSchedule) {
    return ka.isSchedule ? 1 : -1;
  }

  const len = Math.max(ka.nums.length, kb.nums.length);
  for (let i = 0; i < len; i++) {
    const va = ka.nums[i] ?? -1;
    const vb = kb.nums[i] ?? -1;
    if (va !== vb) return va - vb;
  }

  if (ka.suffixRank !== kb.suffixRank) {
    return ka.suffixRank - kb.suffixRank;
  }

  if (a.order_index !== undefined && b.order_index !== undefined && a.order_index !== b.order_index) {
    return a.order_index - b.order_index;
  }

  return NE_COLLATOR.compare(ka.raw, kb.raw);
}

function sanitizePdfDownloadFilename(rawName?: string, fallbackPath?: string): string {
  const baseFromPath = (fallbackPath || '').split('/').pop() || '';
  const candidate = (rawName || baseFromPath || 'document.pdf')
    .replace(/[\r\n\0]/g, '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .trim();
  const safe = candidate || 'document.pdf';
  return /\.pdf$/i.test(safe) ? safe : `${safe}.pdf`;
}

function isSafeDownloadUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('blob:')) return true;
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try {
    const parsed = new URL(
      url,
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost'
    );
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function clickAnchorDownload(href: string, filename: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Triggers a streaming full-PDF download for any user without buffering the whole PDF in RAM
 * when served from same-origin static CDN (/pdfs/...) or /api/pdf-proxy.
 * Falls back to blob download only when downloading from a cross-origin URL.
 */
export async function triggerFullPdfDownload(
  pdfPath: string,
  filename?: string,
  activeResolvedUrl?: string
): Promise<void> {
  if (typeof document === 'undefined' || !pdfPath) return;

  const clean = pdfPath.replace(/\\/g, '/').trim();
  const safeFilename = sanitizePdfDownloadFilename(filename, clean);

  // 1. Local blob URL
  if (clean.startsWith('blob:') && isSafeDownloadUrl(clean)) {
    clickAnchorDownload(clean, safeFilename);
    return;
  }

  const rel = clean.replace(/^\/+/, '');
  if (!rel) return;

  // 2. Virtual sliced Sangalo PDFs must go through /api/pdf-proxy with download=1
  if (findSangaloByPdfPathOrName(rel)) {
    const sangaloUrl = `/api/pdf-proxy?path=${encodeURIComponent(rel)}&download=1`;
    clickAnchorDownload(sangaloUrl, safeFilename);
    return;
  }

  // 3. Reuse already-resolved active URL when available (zero extra HEAD round-trip)
  const resolved = (activeResolvedUrl || '').trim();
  if (resolved && isSafeDownloadUrl(resolved)) {
    if (resolved.startsWith('blob:') || resolved.startsWith('/pdfs/')) {
      clickAnchorDownload(resolved, safeFilename);
      return;
    }
    if (resolved.startsWith('/api/pdf-proxy')) {
      const sep = resolved.includes('?') ? '&' : '?';
      const dlUrl = resolved.includes('download=1') ? resolved : `${resolved}${sep}download=1`;
      clickAnchorDownload(dlUrl, safeFilename);
      return;
    }
    try {
      const resp = await fetch(resolved);
      if (resp.ok) {
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        clickAnchorDownload(objUrl, safeFilename);
        window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        return;
      }
    } catch {
      // Fall through to candidate probing below
    }
  }

  // 4. Probe candidate URLs (same-origin static /pdfs/... first for full speed & zero serverless limits)
  const candidates = getPdfCandidateUrls(rel);
  for (const cand of candidates) {
    if (!isSafeDownloadUrl(cand)) continue;
    if (cand.startsWith('/pdfs/')) {
      try {
        const headResp = await fetch(cand, { method: 'HEAD' });
        const ct = (headResp.headers.get('content-type') || '').toLowerCase();
        if (headResp.ok && !ct.includes('text/html')) {
          clickAnchorDownload(cand, safeFilename);
          return;
        }
      } catch {
        // Try next candidate
      }
    } else if (cand.startsWith('/api/pdf-proxy')) {
      const sep = cand.includes('?') ? '&' : '?';
      const dlUrl = cand.includes('download=1') ? cand : `${cand}${sep}download=1`;
      clickAnchorDownload(dlUrl, safeFilename);
      return;
    }
  }

  // 5. Fallback to proxy download endpoint
  clickAnchorDownload(`/api/pdf-proxy?path=${encodeURIComponent(rel)}&download=1`, safeFilename);
}

