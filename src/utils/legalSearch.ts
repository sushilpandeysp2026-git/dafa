import type { LegalRow, StoredDafaSummaryRecord } from '../types';
import {
  getDisplaySectionId,
  getDisplaySectionTitle,
  formatAnusuchiIdOnly,
  formatAnusuchiTitleClean,
} from './urlUtils';
import { isDirtyOrIncompleteDafaRecord } from './summarySanitizer';

const DEVA_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

export function toAsciiDigits(text: string): string {
  return (text || '').replace(/[०-९]/g, ch => {
    const idx = DEVA_DIGITS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

/**
 * Canonicalize any Romanized Nepali or English query token so that:
 * - Case differences ("Dafa", "DAFA", "dafa", "Anusuchi", "Nideshika") match identically
 * - Stretched / doubled vowels ("dafaa", "DAFAA", "daafaa", "anusuchee", "anusuchii", "dharaa") collapse
 * - Common Nepali Romanization consonant variants (ph/f, sh/s, v/w/b, kh/k, dh/d, th/t, bh/b, m/n before labials) unify
 */
export function canonicalizeRomanToken(token: string): string {
  let s = (token || '').toLowerCase().trim();
  if (!s) return '';

  // Collapse stretched vowels (aa->a, ee->i, ii->i, oo->u, uu->u, e+->e, o+->o, a+->a)
  s = s
    .replace(/ee+/g, 'i')
    .replace(/ii+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/uu+/g, 'u')
    .replace(/aa+/g, 'a')
    .replace(/e+/g, 'e')
    .replace(/o+/g, 'o');

  // Normalize Nepali Roman consonant spelling variants
  s = s
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/[vw]/g, 'b')
    .replace(/chh/g, 'ch')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/jh/g, 'j')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/m(?=[bpsfh])/g, 'n')
    .replace(/([a-z])\1+/g, '$1');

  return s;
}

/**
 * Aliases keyed by canonicalized Roman form -> standardized Devanagari legal term.
 */
const CANONICAL_ROMAN_ALIASES: Record<string, string> = {
  // Record types (all 7 dataset types + stretched/case variants)
  dafa: 'दफा',
  daf: 'दफा',
  section: 'दफा',
  sec: 'दफा',
  upadafa: 'उपदफा',
  subsection: 'उपदफा',
  dara: 'धारा',
  dhara: 'धारा',
  article: 'धारा',
  art: 'धारा',
  upadara: 'उपधारा',
  niyam: 'नियम',
  niyama: 'नियम',
  niyamharu: 'नियम',
  rule: 'नियम',
  rules: 'नियम',
  anusuchi: 'अनुसूची',
  anusuchit: 'अनुसूची',
  anusuch: 'अनुसूची',
  schedule: 'अनुसूची',
  schedules: 'अनुसूची',
  nirdesan: 'निर्देशन',
  nidesan: 'निर्देशन',
  sansodan: 'संशोधन',
  sansod: 'संशोधन',
  amendment: 'संशोधन',
  bunda: 'बुँदा',
  buda: 'बुँदा',
  point: 'बुँदा',

  // Document genres / folder / PDF names (including common typos like "nideshika" without 'r')
  nirdesika: 'निर्देशिका',
  nidesika: 'निर्देशिका',
  nirdesik: 'निर्देशिका',
  nidesik: 'निर्देशिका',
  guideline: 'निर्देशिका',
  guidelines: 'निर्देशिका',
  directive: 'निर्देशिका',
  directives: 'निर्देशिका',
  karyabidi: 'कार्यविधि',
  procedure: 'कार्यविधि',
  niyamabali: 'नियमावली',
  niyamoli: 'नियमावली',
  regulation: 'नियमावली',
  regulations: 'नियमावली',
  ain: 'ऐन',
  aen: 'ऐन',
  act: 'ऐन',
  sanbidan: 'संबिधान',
  sabidan: 'संबिधान',
  constitution: 'संबिधान',
  sanhita: 'संहिता',
  samhita: 'संहिता',
  code: 'संहिता',
  adyades: 'अध्यादेश',
  ordinance: 'अध्यादेश',
  ades: 'आदेश',
  karyades: 'कार्यादेश',
  mapdanda: 'मापदण्ड',
  mapdand: 'मापदण्ड',

  // Specific Acts / Domains in the portal
  muluki: 'मुलुकी',
  aparad: 'अपराध',
  aprad: 'अपराध',
  debani: 'देवानी',
  diwani: 'देवानी',
  faujdari: 'फौजदारी',
  malpot: 'मालपोत',
  napi: 'नापी',
  napjanch: 'नापजाँच',
  napjach: 'नापजाँच',
  bumi: 'भूमि',
  bume: 'भूमि',
  land: 'भूमि',
  bupayog: 'भूउपयोग',
  upayog: 'उपयोग',
  jaga: 'जग्गा',
  prasasan: 'प्रशासन',
  guti: 'गुठी',
  ban: 'वन',
  forest: 'वन',
  aktiyar: 'अख्तियार',
  durupayog: 'दुरुपयोग',
  anusandan: 'अनुसन्धान',
  brastachar: 'भ्रष्टाचार',
  nibaran: 'निवारण',
  sukumbasi: 'सुकुम्बासी',
  bumihin: 'भूमिहीन',
  abyabasthit: 'अव्यवस्थित',
  abyabastit: 'अव्यवस्थित',
  basobasi: 'बसोबासी',
  basobas: 'बसोबासी',
  dalit: 'दलित',
  ayog: 'आयोग',
  samasya: 'समस्या',
  samadan: 'समाधान',
  samiti: 'समिति',
  gatan: 'गठन',
  ukada: 'उखडा',
  sresta: 'स्रेस्ता',
  naksa: 'नक्सा',
  adyabadik: 'अद्यावधिक',
  pahichan: 'पहिचान',
  pramanikaran: 'प्रमाणीकरण',
  lagat: 'लगत',
  sangalo: 'संगालो',
  pariched: 'परिच्छेद',
  chapter: 'परिच्छेद',
  bag: 'भाग',
  part: 'भाग',
  rastriya: 'राष्ट्रिय',
  hit: 'हित',
  maulik: 'मौलिक',
  hak: 'हक',
  haq: 'हक',
  sanpati: 'सम्पत्ति',
  nagarikta: 'नागरिकता',
  nagrikta: 'नागरिकता',
  purja: 'पुर्जा',
  lalpurja: 'लालपुर्जा',
  hadbandi: 'हदबन्दी',
  roka: 'रोक्का',
  darta: 'दर्ता',
  namjari: 'नामसारी',
  namsari: 'नामसारी',
  kitakat: 'कित्ताकाट',
  badar: 'बदर',
  jaribana: 'जरिवाना',
  sajaya: 'सजाय',
  myad: 'म्याद',
  punarabelokan: 'पुनरावलोकन',
  punarabedan: 'पुनरावेदन',
  sifaris: 'सिफारिस',
  karbahi: 'कारबाही',
  muabja: 'मुआब्जा',
  chhatipurti: 'क्षतिपूर्ति',
};

function lookupRomanAlias(rawToken: string): string | undefined {
  const canon = canonicalizeRomanToken(rawToken);
  return CANONICAL_ROMAN_ALIASES[canon];
}

// Conversational / question stopwords in Nepali Unicode & Romanized Nepali / English
const QUERY_STOPWORDS = new Set([
  'मा',
  'के',
  'छ',
  'छन्',
  'छन',
  'हो',
  'हुन्',
  'हन',
  'को',
  'का',
  'की',
  'लाई',
  'लागि',
  'बाट',
  'ले',
  'र',
  'तथा',
  'वा',
  'वाट',
  'भित्र',
  'माथि',
  'बारे',
  'बारेमा',
  'लेखिएको',
  'लेखिएकोछ',
  'भनिएको',
  'उल्लेख',
  'गरिएको',
  'खोज्नुहोस्',
  'खोज',
  'दिनुहोस्',
  'बताउनुहोस्',
  'देखाउनुहोस्',
  'भन्नुहोस्',
  'पढ्नुहोस्',
  'कुन',
  'कहाँ',
  'कति',
  'कस्तो',
  'कसरी',
  'ma',
  'ke',
  'k',
  'cha',
  'chha',
  'chhan',
  'ho',
  'hun',
  'ko',
  'ka',
  'ki',
  'lai',
  'laagi',
  'bata',
  'le',
  'ra',
  'wa',
  'waa',
  'vitra',
  'bhitra',
  'bare',
  'barema',
  'lekhiyeko',
  'lekheko',
  'lekhiyako',
  'bhaneko',
  'bhanne',
  'bhanidinu',
  'bataidinus',
  'kaha',
  'kun',
  'kasto',
  'bibaran',
  'bibarn',
  'bibarana',
  'pdf',
  'what',
  'is',
  'are',
  'written',
  'says',
  'say',
  'in',
  'on',
  'of',
  'the',
  'a',
  'an',
  'about',
  'tell',
  'me',
  'show',
  'find',
  'search',
  'details',
  'and',
  'or',
]);

// Words stripped only when the user writes a conversational question
const QUESTION_CONTEXT_STOPWORDS = new Set([
  'व्यवस्था',
  'विवरण',
  'जानकारी',
  'सारांश',
]);

// Known document-level keywords that identify specific Acts / Rules / Directives / Constitution
const DOC_HINT_KEYWORDS = new Set([
  'संबिधान',
  'संविधान',
  'मुलुकी',
  'अपराध',
  'देवानी',
  'फौजदारी',
  'कार्यविधि',
  'संहिता',
  'जग्गा',
  'नापजाँच',
  'नापी',
  'मालपोत',
  'भूउपयोग',
  'भूमि',
  'भुमि',
  'प्रशासन',
  'निर्देशिका',
  'नियमावली',
  'अध्यादेश',
  'अख्तियार',
  'भ्रष्टाचार',
  'सुकुम्बासी',
  'आयोग',
  'गुठी',
  'वन',
  'उखडा',
  'मापदण्ड',
  'कार्यादेश',
  'संगालो',
]);

const RECORD_KIND_WORDS = new Set([
  'दफा',
  'धारा',
  'नियम',
  'अनुसूची',
  'निर्देशन',
  'बुँदा',
  'संशोधन',
]);

export function normalizeSearchText(text: string): string {
  return toAsciiDigits((text || '').normalize('NFC'))
    .replace(/संविधान/g, 'संबिधान')
    .replace(/भुमि/g, 'भूमि')
    .replace(/संसोधन/g, 'संशोधन')
    .replace(/सम्बन्धि|संबन्धि|संबन्धी|सम्वन्धी|सम्वन्धि/g, 'सम्बन्धी')
    .replace(/अध्यावधिक/g, 'अद्यावधिक')
    .replace(/ब्यवस्था|ब्यबस्था|व्यबस्था/g, 'व्यवस्था')
    .replace(/कार्याबिधि|कार्यबिधि/g, 'कार्यविधि')
    .replace(/प्रकृया/g, 'प्रक्रिया')
    .replace(/बिभाग/g, 'विभाग')
    .replace(/बिबरण/g, 'विवरण')
    .replace(/नाप\s+जाँच/g, 'नापजाँच')
    .replace(/अनसुूची/g, 'अनुसूची')
    .toLowerCase()
    .replace(/[()[\]{}.,।:;ः'"`\-–—/?!|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Light Devanagari phonetic folding for spelling-insensitive summary & title matching:
 * handles ब/व, श/ष/स, long/short vowels (ी/ि, ू/ु), ण/न, ँ/ं.
 */
export function foldNepaliPhoneticDeva(normalizedText: string): string {
  return (normalizedText || '')
    .replace(/ी/g, 'ि')
    .replace(/ई/g, 'इ')
    .replace(/ू/g, 'ु')
    .replace(/ऊ/g, 'उ')
    .replace(/[शष]/g, 'स')
    .replace(/व/g, 'ब')
    .replace(/ण/g, 'न')
    .replace(/ँ/g, 'ं');
}

// ============================================================================
// Universal Devanagari -> Canonical Phonetic Roman Transliteration Engine
// Allows ANY Romanized Nepali word (e.g. "nagarikta", "darta", "chori", "namjari")
// to match its Devanagari counterpart in any row or सारांश even if not in the alias map.
// ============================================================================
const DEVA_VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'a',
  इ: 'i',
  ई: 'i',
  उ: 'u',
  ऊ: 'u',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
};

const DEVA_MATRAS: Record<string, string> = {
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'u',
  'ृ': 'ri',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
};

const DEVA_CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'k',
  ग: 'g',
  घ: 'g',
  ङ: 'n',
  च: 'ch',
  छ: 'ch',
  ज: 'j',
  झ: 'j',
  ञ: 'n',
  ट: 't',
  ठ: 't',
  ड: 'd',
  ढ: 'd',
  ण: 'n',
  त: 't',
  थ: 't',
  द: 'd',
  ध: 'd',
  न: 'n',
  प: 'p',
  फ: 'f',
  ब: 'b',
  भ: 'b',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'b',
  श: 's',
  ष: 's',
  स: 's',
  ह: 'h',
  ड़: 'd',
  ढ़: 'd',
};

const VIRAMA = '्';

function transliterateDevaWord(word: string, dropMedialSchwa: boolean): string {
  let out = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (DEVA_VOWELS[ch]) {
      out += DEVA_VOWELS[ch];
      continue;
    }
    if (ch === 'ं' || ch === 'ँ') {
      out += 'n';
      continue;
    }
    if (DEVA_MATRAS[ch] || ch === VIRAMA) {
      continue;
    }
    const cons = DEVA_CONSONANTS[ch];
    if (cons) {
      out += cons;
      const next = chars[i + 1];
      if (next && DEVA_MATRAS[next]) {
        out += DEVA_MATRAS[next];
        i++;
      } else if (next === VIRAMA) {
        i++;
      } else {
        // Inherent 'a': omitted at word end, and optionally omitted medially for schwa deletion
        const isLast = i === chars.length - 1;
        if (!isLast && !dropMedialSchwa) {
          out += 'a';
        }
      }
      continue;
    }
    if (/[a-z0-9]/.test(ch)) {
      out += ch;
    }
  }
  return canonicalizeRomanToken(out);
}

function buildPhoneticTokensForText(normalizedText: string): string[] {
  const words = normalizedText.split(' ').filter(Boolean);
  const tokens = new Set<string>();
  for (const w of words) {
    if (/[\u0900-\u097f]/.test(w)) {
      const full = transliterateDevaWord(w, false);
      const schwa = transliterateDevaWord(w, true);
      if (full) tokens.add(full);
      if (schwa && schwa !== full) tokens.add(schwa);
    } else {
      const canon = canonicalizeRomanToken(w);
      if (canon) tokens.add(canon);
    }
  }
  return Array.from(tokens);
}

const rowPhoneticCache = new WeakMap<
  LegalRow,
  { docTokens: string[]; allTokens: string[] }
>();

function getRowPhoneticTokens(row: LegalRow): { docTokens: string[]; allTokens: string[] } {
  const cached = rowPhoneticCache.get(row);
  if (cached) return cached;

  const docNorm = normalizeSearchText(
    [row.pdf_name, row.folder_name, row.subfolder_name].join(' ')
  );
  const allNorm = normalizeSearchText(
    [
      row.section_id,
      row.title_name,
      row.anusuchi_id,
      row.anusuchi_title,
      row.pdf_name,
      row.folder_name,
      row.subfolder_name,
      row.type || '',
    ].join(' ')
  );

  const built = {
    docTokens: buildPhoneticTokensForText(docNorm),
    allTokens: buildPhoneticTokensForText(allNorm),
  };
  rowPhoneticCache.set(row, built);
  return built;
}

function matchesPhoneticToken(romanTokens: string[], rawAsciiToken: string): boolean {
  const canon = canonicalizeRomanToken(rawAsciiToken);
  if (!canon) return false;
  for (const rt of romanTokens) {
    if (rt === canon) return true;
    if (canon.length >= 4 && rt.startsWith(canon)) return true;
    if (canon.length >= 5 && rt.includes(canon)) return true;
  }
  return false;
}

function splitAttachedSuffixes(token: string): string[] {
  if (QUERY_STOPWORDS.has(token)) return [token];

  // Handle attached Nepali/Romanized case suffixes like "संविधानको" or "sambidhanko" or "dharaa5"
  const splitNum = token.replace(/([a-z\u0900-\u097f]+)(\d+[a-z\u0900-\u097f]*)/gi, '$1 $2');
  const pieces = splitNum.split(' ').filter(Boolean);
  const out: string[] = [];

  for (const p of pieces) {
    if (QUERY_STOPWORDS.has(p)) {
      out.push(p);
      continue;
    }
    // Strip attached Devanagari postpositions ("संविधानको" -> "संविधान", "जग्गामा" -> "जग्गा")
    const devaStripped = p.replace(/^(.{3,}?)(को|का|की|मा|ले|लाई|बाट|सँग|सित|हरू|हरु)$/u, '$1');
    if (devaStripped !== p) {
      out.push(devaStripped);
      continue;
    }
    // Strip attached Romanized postpositions ("sambidhanko" -> "sambidhan", "nideshikama" -> "nideshika")
    const romanBase = p.replace(/^([a-z]{4,}?)(ko|ka|ki|ma|lai|bata)$/i, '$1');
    if (romanBase !== p && lookupRomanAlias(romanBase)) {
      out.push(romanBase);
      continue;
    }
    out.push(p);
  }
  return out;
}

export interface ParsedLegalQuery {
  raw: string;
  meaningfulTokens: string[];
  numberTokens: string[];
  docHintTokens: string[];
  topicTokens: string[];
  kindHint: 'धारा' | 'दफा' | 'नियम' | 'अनुसूची' | 'निर्देशन' | 'संशोधन' | 'बुँदा' | null;
}

export function parseNaturalLegalQuery(rawQuery: string): ParsedLegalQuery {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) {
    return {
      raw: rawQuery,
      meaningfulTokens: [],
      numberTokens: [],
      docHintTokens: [],
      topicTokens: [],
      kindHint: null,
    };
  }

  const rawPieces = norm.split(' ').flatMap(splitAttachedSuffixes).filter(Boolean);
  const isQuestionQuery =
    /[?？]/.test(rawQuery) ||
    rawPieces.some(t =>
      ['के', 'कुन', 'कहाँ', 'कति', 'कस्तो', 'कसरी', 'छ', 'छन्', 'छन', 'हो', 'हुन्', 'ke', 'k', 'cha', 'chha', 'what', 'which', 'how'].includes(t)
    );

  const meaningfulTokens: string[] = [];
  const numberTokens: string[] = [];
  const docHintTokens: string[] = [];
  const topicTokens: string[] = [];
  let kindHint: ParsedLegalQuery['kindHint'] = null;

  for (const rawTok of rawPieces) {
    if (QUERY_STOPWORDS.has(rawTok)) continue;
    if (isQuestionQuery && QUESTION_CONTEXT_STOPWORDS.has(rawTok)) continue;
    const mapped = lookupRomanAlias(rawTok) || rawTok;
    if (QUERY_STOPWORDS.has(mapped)) continue;
    if (isQuestionQuery && QUESTION_CONTEXT_STOPWORDS.has(mapped)) continue;

    if (
      mapped === 'धारा' ||
      mapped === 'दफा' ||
      mapped === 'नियम' ||
      mapped === 'अनुसूची' ||
      mapped === 'निर्देशन' ||
      mapped === 'संशोधन' ||
      mapped === 'बुँदा'
    ) {
      if (!kindHint) kindHint = mapped;
    }

    if (/^\d+[a-z\u0900-\u097f]?$/i.test(mapped) && mapped.length <= 4) {
      if (!numberTokens.includes(mapped)) numberTokens.push(mapped);
    } else if (DOC_HINT_KEYWORDS.has(mapped)) {
      if (!docHintTokens.includes(mapped)) docHintTokens.push(mapped);
    } else if (!RECORD_KIND_WORDS.has(mapped)) {
      if (!topicTokens.includes(mapped)) topicTokens.push(mapped);
    }

    if (!meaningfulTokens.includes(mapped)) {
      meaningfulTokens.push(mapped);
    }
  }

  // Never collapse a non-empty user query down to 0 tokens (e.g. if user typed only a stopword)
  if (meaningfulTokens.length === 0 && rawPieces.length > 0) {
    for (const p of rawPieces) {
      if (!meaningfulTokens.includes(p)) meaningfulTokens.push(p);
      if (!topicTokens.includes(p)) topicTokens.push(p);
    }
  }

  return {
    raw: rawQuery,
    meaningfulTokens,
    numberTokens,
    docHintTokens,
    topicTokens,
    kindHint,
  };
}

export function tokenizeLegalQuery(rawQuery: string): string[] {
  return parseNaturalLegalQuery(rawQuery).meaningfulTokens;
}

function extractNumericTokenFromId(idStr: string): string {
  const ascii = toAsciiDigits((idStr || '').trim());
  const match = ascii.match(/\d+[a-z\u0900-\u097f]?/i);
  return match ? match[0].toLowerCase() : '';
}

/**
 * Builds the complete searchable सारांश text for a LegalRow from its cached DafaSummaryRecord
 * (including summaryNepali + keyObligations). Returns '' if missing or dirty/incomplete.
 */
export function buildRowSummarySearchText(dafaRec?: StoredDafaSummaryRecord | null): string {
  if (!dafaRec || isDirtyOrIncompleteDafaRecord(dafaRec)) return '';
  const parts: string[] = [];
  if (dafaRec.summaryNepali) parts.push(dafaRec.summaryNepali);
  if (Array.isArray(dafaRec.keyObligations) && dafaRec.keyObligations.length > 0) {
    parts.push(dafaRec.keyObligations.join(' '));
  }
  return parts.join(' ').trim();
}

function tokenMatchesHaystack(
  tok: string,
  normHaystack: string,
  getFoldedHaystack: () => string,
  getPhoneticTokens: () => string[]
): boolean {
  if (!tok) return true;
  if (normHaystack.includes(tok)) return true;
  if (/[\u0900-\u097f]/.test(tok)) {
    const foldedTok = foldNepaliPhoneticDeva(tok);
    if (foldedTok && getFoldedHaystack().includes(foldedTok)) return true;
  }
  if (/^[a-z]+$/i.test(tok)) {
    if (matchesPhoneticToken(getPhoneticTokens(), tok)) return true;
  }
  return false;
}

/**
 * Checks whether a single plain-text field or combined text matches ALL words in a query
 * (supports multi-word combinations in any order across Nepali + Romanized Nepali).
 */
export function matchesNormalizedAllTokens(haystackText: string, rawQuery: string): boolean {
  const parsed = parseNaturalLegalQuery(rawQuery);
  if (parsed.meaningfulTokens.length === 0) return true;
  const normHaystack = normalizeSearchText(haystackText);
  if (!normHaystack) return false;

  let foldedCache: string | null = null;
  let phoneticCache: string[] | null = null;
  const getFolded = () => (foldedCache ??= foldNepaliPhoneticDeva(normHaystack));
  const getPhonetic = () => (phoneticCache ??= buildPhoneticTokensForText(normHaystack));

  return parsed.meaningfulTokens.every(tok =>
    tokenMatchesHaystack(tok, normHaystack, getFolded, getPhonetic)
  );
}

export function matchesSmartLegalRow(
  row: LegalRow,
  rawQuery: string,
  summaryText?: string
): boolean {
  const parsed = parseNaturalLegalQuery(rawQuery);
  if (parsed.meaningfulTokens.length === 0) return true;

  const secIdRaw = getDisplaySectionId(row) || row.section_id || '';
  const anuIdRaw = formatAnusuchiIdOnly(row.anusuchi_id) || row.anusuchi_id || '';
  const secIdNum = extractNumericTokenFromId(secIdRaw);
  const anuIdNum = extractNumericTokenFromId(anuIdRaw);

  const docText = normalizeSearchText(
    [row.pdf_name, row.folder_name, row.subfolder_name].join(' ')
  );
  const recordTypeNorm = normalizeSearchText(row.type || '');
  const fullHaystack = normalizeSearchText(
    [
      row.section_id,
      row.title_name,
      row.title_page,
      row.anusuchi_id,
      row.anusuchi_title,
      row.anusuchi_print_page,
      row.pdf_name,
      row.folder_name,
      row.subfolder_name,
      row.type || '',
      summaryText || '',
    ].join(' ')
  );

  let foldedDocCache: string | null = null;
  let foldedFullCache: string | null = null;
  let phoneticFullCache: string[] | null = null;
  const getFoldedDoc = () => (foldedDocCache ??= foldNepaliPhoneticDeva(docText));
  const getFoldedFull = () => (foldedFullCache ??= foldNepaliPhoneticDeva(fullHaystack));
  const getPhoneticFull = () =>
    (phoneticFullCache ??= summaryText
      ? buildPhoneticTokensForText(fullHaystack)
      : getRowPhoneticTokens(row).allTokens);

  // Only enforce docHintTokens strictly against document/folder metadata when the user ALSO asked
  // for a section/article/schedule number (e.g., "संविधान धारा ५", "मालपोत दफा ८").
  // For multi-word topic queries without numbers (e.g., "जग्गा रोक्का", "वन क्षेत्र"), allow those words
  // to match ANYWHERE across titles + सारांश + PDF names so relevant सारांश matches aren't hidden!
  if (parsed.docHintTokens.length > 0 && parsed.numberTokens.length > 0) {
    const matchesDoc = parsed.docHintTokens.every(
      tok => docText.includes(tok) || getFoldedDoc().includes(foldNepaliPhoneticDeva(tok))
    );
    if (!matchesDoc) return false;
  }

  // If user asked for a specific kind ("धारा", "दफा", "नियम", "अनुसूची") AND a number ("5"), check cleanly
  if (parsed.numberTokens.length > 0) {
    const targetNum = parsed.numberTokens[0];
    const matchesSecNum = secIdNum === targetNum;
    const matchesAnuNum = anuIdNum === targetNum;
    const isRowAnusuchi = recordTypeNorm === 'अनुसूची' || (!!anuIdRaw && !secIdRaw);

    if (parsed.kindHint === 'अनुसूची') {
      if (!matchesAnuNum && !(isRowAnusuchi && matchesSecNum)) return false;
    } else if (parsed.kindHint) {
      if (isRowAnusuchi) return false;
      const typeMatches = recordTypeNorm
        ? recordTypeNorm === normalizeSearchText(parsed.kindHint)
        : fullHaystack.includes(normalizeSearchText(parsed.kindHint));
      if (!matchesSecNum || !typeMatches) return false;
    } else {
      // Just a number like "5" or "५." -> match exact section/anusuchi ID (or number inside summary/year inside title)
      if (!matchesSecNum && !matchesAnuNum) {
        if (targetNum.length === 4 && fullHaystack.includes(targetNum)) {
          // Allow 4-digit year queries like "२०७२" or "2074"
        } else if (summaryText && normalizeSearchText(summaryText).split(' ').includes(targetNum)) {
          // Allow exact numeric match inside सारांश (e.g. "३५ दिन", "५० प्रतिशत", "२ वर्ष")
        } else {
          return false;
        }
      }
    }
  }

  // Every required content token (topicTokens + non-numbered docHintTokens) must match across title + metadata + सारांश
  const requiredWordTokens =
    parsed.numberTokens.length > 0
      ? parsed.topicTokens
      : [...parsed.docHintTokens, ...parsed.topicTokens];

  if (requiredWordTokens.length > 0) {
    for (const tok of requiredWordTokens) {
      if (!tokenMatchesHaystack(tok, fullHaystack, getFoldedFull, getPhoneticFull)) {
        return false;
      }
    }
  }

  // If query ONLY had a kindHint like "dafa", "DAFAA", "अनुसूची", "धारा" without numbers or other words
  if (
    parsed.kindHint &&
    parsed.numberTokens.length === 0 &&
    parsed.docHintTokens.length === 0 &&
    parsed.topicTokens.length === 0
  ) {
    const isRowAnusuchi = recordTypeNorm === 'अनुसूची' || (!!anuIdRaw && !secIdRaw);
    if (parsed.kindHint === 'अनुसूची') {
      return isRowAnusuchi;
    }
    if (parsed.kindHint === 'संशोधन') {
      return recordTypeNorm === 'संशोधन' || fullHaystack.includes('संशोधन');
    }
    if (recordTypeNorm) {
      return recordTypeNorm === normalizeSearchText(parsed.kindHint);
    }
    return fullHaystack.includes(normalizeSearchText(parsed.kindHint));
  }

  return true;
}

export function scoreLegalRowMatch(
  row: LegalRow,
  rawQuery: string,
  dafaSummary?: StoredDafaSummaryRecord | string
): number {
  const parsed = parseNaturalLegalQuery(rawQuery);
  if (parsed.meaningfulTokens.length === 0) return 0;

  const secIdRaw = getDisplaySectionId(row) || row.section_id || '';
  const anuIdRaw = formatAnusuchiIdOnly(row.anusuchi_id) || row.anusuchi_id || '';
  const secIdNum = extractNumericTokenFromId(secIdRaw);
  const anuIdNum = extractNumericTokenFromId(anuIdRaw);

  const secId = normalizeSearchText(secIdRaw);
  const secTitle = normalizeSearchText(getDisplaySectionTitle(row) || row.title_name);
  const anuId = normalizeSearchText(anuIdRaw);
  const anuTitle = normalizeSearchText(
    formatAnusuchiTitleClean(row.anusuchi_title) || row.anusuchi_title
  );
  const titleCombined = `${secTitle} ${anuTitle}`.trim();
  const foldedTitle = foldNepaliPhoneticDeva(titleCombined);

  const pdfNorm = normalizeSearchText(row.pdf_name);
  const folderNorm = normalizeSearchText(row.folder_name);
  const typeNorm = normalizeSearchText(row.type || '');

  const rawSummaryStr =
    typeof dafaSummary === 'string'
      ? dafaSummary
      : buildRowSummarySearchText(dafaSummary);
  const summaryNorm = normalizeSearchText(rawSummaryStr);
  const foldedSummary = summaryNorm ? foldNepaliPhoneticDeva(summaryNorm) : '';
  const obligationsNorm =
    typeof dafaSummary === 'object' && dafaSummary && Array.isArray(dafaSummary.keyObligations)
      ? normalizeSearchText(dafaSummary.keyObligations.join(' '))
      : '';

  let score = 0;

  for (const numTok of parsed.numberTokens) {
    if (parsed.kindHint === 'अनुसूची') {
      if (anuIdNum === numTok) score += 230;
      else if (secIdNum === numTok) score += 160;
    } else {
      if (secIdNum === numTok) score += 230;
      else if (anuIdNum === numTok) score += 180;
    }
    if (secId === numTok || anuId === numTok) {
      score += 150;
    } else if (secId.split(' ').includes(numTok) || anuId.split(' ').includes(numTok)) {
      score += 80;
    }
    if (summaryNorm && summaryNorm.split(' ').includes(numTok)) {
      score += 20;
    }
  }

  if (parsed.kindHint && typeNorm === normalizeSearchText(parsed.kindHint)) {
    score += 90;
  }

  for (const docTok of parsed.docHintTokens) {
    if (pdfNorm.includes(docTok)) score += 110;
    else if (folderNorm.includes(docTok)) score += 45;
    if (titleCombined.includes(docTok)) score += 45;
    if (summaryNorm.includes(docTok)) score += 22;
  }

  const allContentTokens = [...parsed.docHintTokens, ...parsed.topicTokens];
  let titleMatchedCount = 0;
  let summaryMatchedCount = 0;

  for (const tok of parsed.topicTokens) {
    const foldedTok = foldNepaliPhoneticDeva(tok);
    if (titleCombined.includes(tok)) {
      score += 55;
      titleMatchedCount++;
    } else if (foldedTok && foldedTitle.includes(foldedTok)) {
      score += 35;
      titleMatchedCount++;
    }
    if (pdfNorm.includes(tok)) {
      score += 25;
    }
    if (summaryNorm.includes(tok)) {
      score += 28;
      summaryMatchedCount++;
    } else if (foldedSummary && foldedTok && foldedSummary.includes(foldedTok)) {
      score += 18;
      summaryMatchedCount++;
    }
    if (obligationsNorm && obligationsNorm.includes(tok)) {
      score += 16;
    }
    if (/^[a-z]+$/i.test(tok)) {
      const { docTokens, allTokens } = getRowPhoneticTokens(row);
      if (matchesPhoneticToken(docTokens, tok)) score += 25;
      else if (matchesPhoneticToken(allTokens, tok)) score += 20;
      else if (summaryNorm) {
        const sumPhon = buildPhoneticTokensForText(summaryNorm);
        if (matchesPhoneticToken(sumPhon, tok)) score += 18;
      }
    }
  }

  for (const docTok of parsed.docHintTokens) {
    if (titleCombined.includes(docTok)) titleMatchedCount++;
    if (summaryNorm.includes(docTok)) summaryMatchedCount++;
  }

  // Multi-word combination bonuses (exact phrase & all-words-together inside title or सारांश)
  const fullPhrase = allContentTokens.join(' ');
  if (allContentTokens.length > 1 && fullPhrase) {
    if (titleCombined.includes(fullPhrase)) score += 140;
    if (summaryNorm && summaryNorm.includes(fullPhrase)) score += 115;
    if (titleMatchedCount === allContentTokens.length) score += 75;
    if (summaryMatchedCount === allContentTokens.length) score += 65;
  }

  return score;
}

/**
 * Checks whether a query actually matched inside a row's सारांश text.
 */
export function hasSummaryMatch(rawQuery: string, summaryText: string): boolean {
  if (!summaryText || !rawQuery.trim()) return false;
  const parsed = parseNaturalLegalQuery(rawQuery);
  const wordTokens = [...parsed.docHintTokens, ...parsed.topicTokens];
  if (wordTokens.length === 0) return false;

  const normSum = normalizeSearchText(summaryText);
  if (!normSum) return false;
  const foldedSum = foldNepaliPhoneticDeva(normSum);
  let phonTokens: string[] | null = null;

  return wordTokens.some(tok => {
    if (normSum.includes(tok)) return true;
    if (/[\u0900-\u097f]/.test(tok) && foldedSum.includes(foldNepaliPhoneticDeva(tok))) return true;
    if (/^[a-z]+$/i.test(tok)) {
      phonTokens ??= buildPhoneticTokensForText(normSum);
      return matchesPhoneticToken(phonTokens, tok);
    }
    return false;
  });
}

/**
 * Extracts a concise, centered snippet from सारांश text showing where the search term(s) matched.
 */
export function extractMatchedSummarySnippet(
  summaryText: string,
  rawQuery: string,
  maxLen: number = 180
): string {
  const clean = String(summaryText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;

  const parsed = parseNaturalLegalQuery(rawQuery);
  const tokens = [...parsed.docHintTokens, ...parsed.topicTokens, ...parsed.numberTokens];

  let bestIdx = -1;
  const lowerClean = toAsciiDigits(clean).toLowerCase();
  for (const tok of tokens) {
    const idx = lowerClean.indexOf(tok);
    if (idx >= 0) {
      bestIdx = idx;
      break;
    }
  }

  if (bestIdx < 0) {
    // Try word-by-word normalized matching in original text
    const words = clean.split(' ');
    let charPos = 0;
    for (const w of words) {
      const nw = normalizeSearchText(w);
      const fw = foldNepaliPhoneticDeva(nw);
      if (tokens.some(t => nw.includes(t) || fw.includes(foldNepaliPhoneticDeva(t)))) {
        bestIdx = charPos;
        break;
      }
      charPos += w.length + 1;
    }
  }

  if (bestIdx < 0) {
    return `${clean.slice(0, maxLen).trim()}...`;
  }

  const start = Math.max(0, bestIdx - Math.floor(maxLen * 0.35));
  const adjustedStart =
    start > 0 ? (clean.indexOf(' ', start) > 0 && clean.indexOf(' ', start) < bestIdx ? clean.indexOf(' ', start) + 1 : start) : 0;
  let end = Math.min(clean.length, adjustedStart + maxLen);
  if (end < clean.length) {
    const lastSpace = clean.lastIndexOf(' ', end);
    if (lastSpace > adjustedStart + 40) end = lastSpace;
  }

  const prefix = adjustedStart > 0 ? '...' : '';
  const suffix = end < clean.length ? '...' : '';
  return `${prefix}${clean.slice(adjustedStart, end).trim()}${suffix}`;
}

/**
 * Splits display text into segments for safe React <mark> highlighting of matched query terms.
 */
export function splitTextForHighlight(
  text: string,
  rawQuery: string
): Array<{ text: string; match: boolean }> {
  const src = String(text || '');
  if (!src || !rawQuery.trim()) return [{ text: src, match: false }];

  const parsed = parseNaturalLegalQuery(rawQuery);
  const rawWords = normalizeSearchText(rawQuery).split(' ').filter(w => w.length >= 2);
  const candidates = Array.from(
    new Set([
      ...parsed.docHintTokens,
      ...parsed.topicTokens,
      ...rawWords,
    ])
  )
    .filter(t => t.length >= 2)
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);

  if (candidates.length === 0) return [{ text: src, match: false }];

  const escaped = candidates.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  try {
    const rx = new RegExp(`(${escaped.join('|')})`, 'giu');
    const parts = src.split(rx);
    if (parts.length <= 1) return [{ text: src, match: false }];
    const lowerSet = new Set(candidates.map(c => c.toLowerCase()));
    return parts
      .filter(p => p.length > 0)
      .map(p => ({
        text: p,
        match: lowerSet.has(p.toLowerCase()),
      }));
  } catch {
    return [{ text: src, match: false }];
  }
}
