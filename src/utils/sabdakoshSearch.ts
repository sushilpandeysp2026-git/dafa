import type { SabdakoshEntry } from '../types.js';
import { safeFetchJson } from './safeFetchJson.js';
import {
  canonicalizeRomanToken,
  consonantSkeleton,
  transliterateDevaWordPair,
} from './legalSearch.js';
import {
  getCachedClientTtsAudio,
  getCachedClientTtsAudioAsync,
  playTtsWavBase64,
  registerVoiceStopHook,
  setCachedClientTtsAudio,
  speakWithBrowserFallback,
  stopAllVoicePlayback,
  unlockVoiceAudioPlayback,
} from './voiceAudioPlayer.js';

import {
  BRIHAT_SABDAKOSH_CATEGORY,
  BRIHAT_SABDAKOSH_PDF_NAME,
  BRIHAT_SABDAKOSH_PDF_PATH,
  BRIHAT_SABDAKOSH_REFERENCE,
  dehydrateSabdakoshEntryForStorage,
  hydrateSabdakoshEntries,
  hydrateSabdakoshEntry,
} from './sabdakoshStorage';

export {
  BRIHAT_SABDAKOSH_CATEGORY,
  BRIHAT_SABDAKOSH_PDF_NAME,
  BRIHAT_SABDAKOSH_PDF_PATH,
  BRIHAT_SABDAKOSH_REFERENCE,
  dehydrateSabdakoshEntryForStorage,
  hydrateSabdakoshEntries,
  hydrateSabdakoshEntry,
};

const DEVA_DIGIT_MAP: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

function normalizeText(raw: string, skipNfc = false): string {
  if (!raw) return '';
  const base = skipNfc ? raw : raw.normalize('NFC');
  return base
    .replace(/[०-९]/g, d => DEVA_DIGIT_MAP[d] || d)
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\s.,/#!$%^&*;:{}=\-_`~()।?[\]÷]+/g, ' ')
    .trim();
}

const FOLD_CHAR_MAP: Record<string, string> = {
  'ी': 'ि',
  'ू': 'ु',
  'श': 'स',
  'ष': 'स',
  'ँ': 'ं',
  'व': 'ब',
};

function foldFromNormalized(norm: string): string {
  if (!norm) return '';
  return norm
    .replace(/[ीूशषँव]/g, ch => FOLD_CHAR_MAP[ch] || ch)
    .replace(/य/g, 'या')
    .replace(/याँ/g, 'यां');
}

/**
 * Canonical Nepali phonetic folding so spelling variants
 * (`संसोधन`≈`संशोधन`, `भुमि`≈`भूमि`, `कानून`≈`कानुन`, `संबिधान`≈`संविधान`, `हक` etc.)
 * still match the exact word in Sabdakosh.
 */
function canonicalNepaliFold(raw: string): string {
  return foldFromNormalized(normalizeText(raw));
}

const DICT_TRAILING_PHRASE_RE =
  /\s*(?:यो\s*भनेको\s*के\s*हो|यो\s*भनेको\s*के|यसको\s*अर्थ\s*के\s*हो|यसको\s*अर्थ\s*के|यसको\s*अर्थ|भनेको\s*के\s*हो|भनेको\s*के|भन्नाले\s*के\s*हो|भन्नाले\s*के|केलाई\s*भनिन्छ|कसलाई\s*भनिन्छ|शब्द\s*को\s*अर्थ\s*के\s*हो|शब्दको\s*अर्थ\s*के\s*हो|शब्द\s*को\s*अर्थ|शब्दको\s*अर्थ|शब्दार्थ|को\s*अर्थ\s*के\s*हो|को\s*अर्थ\s*के|को\s*अर्थ|को\s*परिभाषा|को\s*मतलब|yo\s*vaneko\s*ke?\s*ho|yo\s*bhaneko\s*ke?\s*ho|yesko\s*artha?\s*ke?\s*ho|yasko\s*artha?\s*ke?\s*ho|yesko\s*meaning\s*ke?\s*ho|yasko\s*meaning\s*ke?\s*ho|yesko\s*artha?|yasko\s*artha?|yesko\s*meaning|meaning\s*ke?\s*ho|meaning\s+in\s+nepali|meaning|definition|vaneko\s*ke?\s*ho|bhaneko\s*ke?\s*ho|vaneko\s*ke?|bhaneko\s*ke?|bhannale\s*ke?\s*ho|vannale\s*ke?\s*ho|sabda\s*ko\s*artha?\s*ke?\s*ho|sabdako\s*artha?\s*ke?\s*ho|shabda\s*ko\s*artha?\s*ke?\s*ho|shabdako\s*artha?\s*ke?\s*ho|sanda\s*ko\s*artha?\s*ke?\s*ho|sabda\s*ko\s*artha?|sabdako\s*artha?|shabda\s*ko\s*artha?|shabdako\s*artha?|sanda\s*ko\s*artha?|ko\s*artha?\s*ke?\s*ho|ko\s*artha?|ko\s*paribhasa|ko\s*matlab|shabdartha|sabdartha|vaneko|bhaneko|k\s*ho|ke\s*ho)\s*[?।!]*$/iu;

const DICT_LEADING_PHRASE_RE =
  /^(?:meaning\s+of|definition\s+of|what\s+is\s+(?:the\s+)?meaning\s+of|artha\s+of|शब्दार्थ|अर्थ)\s+/iu;

const DICT_EXPLICIT_INTENT_RE =
  /(?:यो\s*भनेको\s*के(?:\s*हो)?|यसको\s*अर्थ(?:\s*के(?:\s*हो)?)?|भनेको\s*के(?:\s*हो)?|भन्नाले\s*के(?:\s*हो)?|केलाई\s*भनिन्छ|कसलाई\s*भनिन्छ|को\s*अर्थ(?:\s*के(?:\s*हो)?)?|शब्द\s*को\s*अर्थ|शब्दको\s*अर्थ|शब्दार्थ|को\s*मतलब|yo\s*vaneko|yo\s*bhaneko|yesko\s*artha?|yasko\s*artha?|yesko\s*meaning|yasko\s*meaning|vaneko\s*ke?(?:\s*ho)?|bhaneko\s*ke?(?:\s*ho)?|bhannale\s*ke?(?:\s*ho)?|vannale\s*ke?(?:\s*ho)?|(?:sabda|shabda|sanda)\s*ko\s*artha?|(?:sabdako|shabdako)\s*artha?|ko\s*artha?(?:\s*ke?\s*ho)?|ko\s*matlab|shabdartha|sabdartha|meaning(?:\s+of|\s+in\s+nepali|\s*ke?\s*ho)?|definition(?:\s+of)?)/iu;

const DICT_STATUTE_GUARD_RE =
  /(?:दफा|धारा|उपदफा|नियम|उपनियम|अनुसूची|ऐन|नियमावली|निर्देशिका|कार्यविधि|अध्यादेश|संविधान|संबिधान|मापदण्ड|गठन\s*आदेश|परिपत्र|फोल्डर|संहिता|मुलुकी|जग्गा\s*नापजाँच|मालपोत|भूउपयोग|गुठी\s*संस्थान|वन\s*ऐन|local\s*govt|folder|section|article|rule|schedule|clause|ordinance|constitution|act|pdf|[०-९0-9])/iu;

export interface SingleWordDictionaryFocus {
  isSingleWordFocus: boolean;
  headword: string;
  isExplicitMeaningPhrase: boolean;
}

export function isDictionaryMeaningQuestion(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  return DICT_EXPLICIT_INTENT_RE.test(s);
}

export function cleanDictionaryQuery(raw: string): string {
  let out = (raw || '').trim();
  // Loop up to 3 times so nested forms like "kanlaa yo vaneko k ho" or "kanlaa sabda ko artha k ho" strip cleanly
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(DICT_LEADING_PHRASE_RE, '')
      .replace(DICT_TRAILING_PHRASE_RE, '')
      .replace(/^["'“‘(]+|["'”’)?।!]+$/g, '')
      .trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Determines whether a search/voice query strictly focuses on a SINGLE word for Sabdartha lookup.
 * - Bare single word (e.g. "कान्ला", "kanlaa", "गुठी", "मोही") -> TRUE
 * - Explicit meaning question around ONE word (e.g. "kanlaa yo vaneko k ho", "कान्लाको अर्थ के हो", "guthi meaning k ho") -> TRUE
 * - Multiple content words (e.g. "सूचनाको हक", "जग्गा दर्ता", "mohi hak") -> FALSE (never show Sabdartha)
 * - Statute / folder / section / numbered citations -> FALSE
 */
export function getSingleWordDictionaryFocus(raw: string): SingleWordDictionaryFocus {
  const s = (raw || '').trim();
  if (!s || DICT_STATUTE_GUARD_RE.test(s)) {
    return { isSingleWordFocus: false, headword: '', isExplicitMeaningPhrase: false };
  }
  const isExplicit = isDictionaryMeaningQuestion(s);
  const cleaned = cleanDictionaryQuery(s)
    .replace(/^["'“‘(]+|["'”’)?।!,;:]+$/g, '')
    .trim();
  if (!cleaned) {
    return { isSingleWordFocus: false, headword: '', isExplicitMeaningPhrase: isExplicit };
  }
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length !== 1) {
    return { isSingleWordFocus: false, headword: '', isExplicitMeaningPhrase: isExplicit };
  }
  // Ignore standalone Nepali stop/question particles
  if (/^(?:के|हो|छ|यो|त्यो|कुन|कहाँ|कसरी|र|वा|तथा|मा|को|का|की|ले|लाई|बाट|k|ke|ho|yo|ra|ma|ko)$/iu.test(tokens[0])) {
    return { isSingleWordFocus: false, headword: '', isExplicitMeaningPhrase: isExplicit };
  }
  return {
    isSingleWordFocus: true,
    headword: tokens[0],
    isExplicitMeaningPhrase: isExplicit,
  };
}

function extractHeadwordVariants(word: string): string[] {
  const clean = (word || '').normalize('NFC').trim();
  if (!clean) return [];
  const rawParts = clean
    .split(/[÷/]+/)
    .map(p => p.trim())
    .filter(Boolean);
  const all = new Set<string>([clean, ...rawParts]);
  for (const item of Array.from(all)) {
    const noSubDigit = item.replace(/[०-९\d]+$/, '').trim();
    if (noSubDigit) all.add(noSubDigit);
    const noLeadDash = item.replace(/^[–\-]+\s*/, '').trim();
    if (noLeadDash) {
      all.add(noLeadDash);
      const noBoth = noLeadDash.replace(/[०-९\d]+$/, '').trim();
      if (noBoth) all.add(noBoth);
    }
  }
  return Array.from(all);
}

interface VariantPair {
  norm: string;
  fold: string;
  words: string[] | null;
  foldWords: string[] | null;
}

interface PreindexedSabdakoshItem {
  entry: SabdakoshEntry;
  isBhumi: boolean;
  variantPairs: VariantPair[];
  wordNorm: string;
  wordFold: string;
  roman: string;
  english: string;
  engTerms: string[];
  meaning: string;
  meaningFold: string;
  category: string;
  refLaw: string;
}

const sabdakoshIndexCache = new WeakMap<SabdakoshEntry[], PreindexedSabdakoshItem[]>();

function normalizeLatinText(raw: string): string {
  if (!raw) return '';
  return normalizeText(
    raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
}

interface PhoneticHeadEntry {
  heads: string[];
  skels: string[];
}

const sabdakoshPhoneticHeadsCache = new WeakMap<SabdakoshEntry[], PhoneticHeadEntry[]>();

function getPreindexedPhoneticHeads(
  entries: SabdakoshEntry[],
  indexed: PreindexedSabdakoshItem[]
): PhoneticHeadEntry[] {
  const cached = sabdakoshPhoneticHeadsCache.get(entries);
  if (cached && cached.length === indexed.length) return cached;

  const out: PhoneticHeadEntry[] = new Array(indexed.length);
  for (let i = 0; i < indexed.length; i++) {
    const item = indexed[i];
    const headSet = new Set<string>();
    const skelSet = new Set<string>();

    if (item.roman) {
      for (const rt of item.roman.split(' ')) {
        if (!rt) continue;
        const c = canonicalizeRomanToken(rt);
        if (c) {
          headSet.add(c);
          if (c.length >= 5) skelSet.add(consonantSkeleton(c));
        }
      }
      const joinedRoman = canonicalizeRomanToken(item.roman.replace(/\s+/g, ''));
      if (joinedRoman) headSet.add(joinedRoman);
    }

    for (let vi = 0; vi < item.variantPairs.length; vi++) {
      const vNorm = item.variantPairs[vi].norm;
      if (!vNorm) continue;
      if (/[\u0900-\u097f]/.test(vNorm)) {
        const words = vpWordsOrSingle(vNorm);
        let joinedFull = '';
        let joinedSchwa = '';
        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi];
          if (!w) continue;
          const [full, schwa] = transliterateDevaWordPair(w);
          if (full) {
            headSet.add(full);
            if (full.length >= 5) skelSet.add(consonantSkeleton(full));
            joinedFull += full;
          }
          if (schwa) {
            headSet.add(schwa);
            if (schwa.length >= 5) skelSet.add(consonantSkeleton(schwa));
            joinedSchwa += schwa;
          }
        }
        if (words.length > 1) {
          if (joinedFull) {
            headSet.add(joinedFull);
            if (joinedFull.length >= 5) skelSet.add(consonantSkeleton(joinedFull));
          }
          if (joinedSchwa && joinedSchwa !== joinedFull) {
            headSet.add(joinedSchwa);
            if (joinedSchwa.length >= 5) skelSet.add(consonantSkeleton(joinedSchwa));
          }
        }
      } else {
        const c = canonicalizeRomanToken(vNorm);
        if (c) {
          headSet.add(c);
          if (c.length >= 5) skelSet.add(consonantSkeleton(c));
        }
      }
    }

    out[i] = {
      heads: Array.from(headSet),
      skels: Array.from(skelSet),
    };
  }
  sabdakoshPhoneticHeadsCache.set(entries, out);
  return out;
}

function vpWordsOrSingle(norm: string): string[] {
  return norm.includes(' ') ? norm.split(' ') : [norm];
}

function expandAsciiQueryVariants(token: string): string[] {
  const out = new Set<string>();
  const base = canonicalizeRomanToken(token);
  if (base) out.add(base);
  if (/ksh|chh/i.test(token)) {
    const kshCanon = canonicalizeRomanToken(token.replace(/ksh/gi, 'ks').replace(/chh/gi, 'ks'));
    if (kshCanon) out.add(kshCanon);
  }
  return Array.from(out);
}

function getPreindexedSabdakosh(entries: SabdakoshEntry[]): PreindexedSabdakoshItem[] {
  const cached = sabdakoshIndexCache.get(entries);
  if (cached && cached.length === entries.length) return cached;

  const indexed: PreindexedSabdakoshItem[] = new Array(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const word = entry.word || '';
    const variants = extractHeadwordVariants(word);
    const variantPairs: VariantPair[] = [];
    for (let vi = 0; vi < variants.length; vi++) {
      const norm = normalizeText(variants[vi], true);
      if (!norm) continue;
      const fold = foldFromNormalized(norm);
      const hasSpace = norm.includes(' ');
      variantPairs.push({
        norm,
        fold,
        words: hasSpace ? norm.split(' ') : null,
        foldWords: hasSpace || fold.includes(' ') ? fold.split(' ') : null,
      });
    }
    const wordNorm = variantPairs[0]?.norm || normalizeText(word, true);
    const wordFold = variantPairs[0]?.fold || foldFromNormalized(wordNorm);
    const english = entry.englishTerm ? normalizeLatinText(entry.englishTerm) : '';
    const engTerms = english
      ? english
          .split(/[,;]+/)
          .map(s => s.trim())
          .filter(Boolean)
      : [];
    const meaning = entry.meaningNepali ? normalizeText(entry.meaningNepali, true) : '';
    indexed[i] = {
      entry,
      isBhumi: !String(entry.id || '').startsWith('bhs_'),
      variantPairs,
      wordNorm,
      wordFold,
      roman: entry.romanized ? normalizeLatinText(entry.romanized) : '',
      english,
      engTerms,
      meaning,
      meaningFold: meaning ? foldFromNormalized(meaning) : '',
      category: entry.category ? normalizeText(entry.category, true) : '',
      refLaw: entry.referenceLaw ? normalizeText(entry.referenceLaw, true) : '',
    };
  }
  sabdakoshIndexCache.set(entries, indexed);
  return indexed;
}

export type SabdakoshMatchType = 'exact' | 'compound' | 'prefix' | 'roman_english' | 'meaning';

export interface SabdakoshMatchResult {
  entry: SabdakoshEntry;
  score: number;
  matchType: SabdakoshMatchType;
  highlightIndices?: { start: number; end: number };
}

export function searchSabdakosh(
  entries: SabdakoshEntry[],
  rawQuery: string
): SabdakoshMatchResult[] {
  const cleanedRaw = cleanDictionaryQuery(rawQuery);
  if (!cleanedRaw) {
    return [];
  }

  const queryNorm = normalizeLatinText(cleanedRaw);
  if (!queryNorm) {
    return [];
  }
  const queryFold = foldFromNormalized(queryNorm);
  const queryTokens = queryNorm.split(' ').filter(t => t.length > 0);
  const queryFoldTokens = queryTokens.map(t => foldFromNormalized(t));

  const asciiTokens = queryTokens.filter(t => /[a-z]/i.test(t));
  const hasAsciiQuery = asciiTokens.length > 0;
  const asciiVariants = hasAsciiQuery
    ? asciiTokens.map(t => ({
        raw: t,
        canons: expandAsciiQueryVariants(t),
        skel: consonantSkeleton(canonicalizeRomanToken(t)),
      }))
    : [];
  const joinedAsciiCanon =
    hasAsciiQuery && asciiTokens.length > 1
      ? canonicalizeRomanToken(asciiTokens.join(''))
      : '';

  const indexed = getPreindexedSabdakosh(entries);
  const phoneticHeads = hasAsciiQuery ? getPreindexedPhoneticHeads(entries, indexed) : null;
  const scored: SabdakoshMatchResult[] = [];

  for (let idx = 0; idx < indexed.length; idx++) {
    const item = indexed[idx];
    const {
      entry,
      isBhumi,
      variantPairs,
      wordNorm,
      wordFold,
      roman,
      english,
      engTerms,
      meaning,
      meaningFold,
      category,
      refLaw,
    } = item;

    let score = 0;
    let matchType: SabdakoshMatchType = 'meaning';

    // 1. Strict Exact Headword Match (including `÷` / `/` variants & canonical spelling)
    let isExactHead = false;
    let isExactCanonical = false;
    let isWholeTokenHead = false;
    let isPrefixHead = false;
    let isSubstringHead = false;

    for (let vi = 0; vi < variantPairs.length; vi++) {
      const vp = variantPairs[vi];
      const vNorm = vp.norm;
      const vFold = vp.fold;
      if (vNorm === queryNorm) {
        isExactHead = true;
        break;
      }
      if (vFold === queryFold) {
        isExactCanonical = true;
      } else if (vNorm.startsWith(`${queryNorm} `) || vFold.startsWith(`${queryFold} `)) {
        isWholeTokenHead = true;
      } else if (vNorm.startsWith(queryNorm) || vFold.startsWith(queryFold)) {
        isPrefixHead = true;
      } else if (
        (vp.words && vp.words.includes(queryNorm)) ||
        (vp.foldWords && vp.foldWords.includes(queryFold))
      ) {
        isWholeTokenHead = true;
      } else if (vNorm.includes(queryNorm) || vFold.includes(queryFold)) {
        isSubstringHead = true;
      }
    }

    if (isExactHead) {
      score += 2500;
      matchType = 'exact';
    } else if (isExactCanonical) {
      score += 2200;
      matchType = 'exact';
    } else if (isWholeTokenHead) {
      score += 1350 - Math.min(200, Math.max(0, wordNorm.length - queryNorm.length) * 4);
      matchType = 'compound';
    } else if (isPrefixHead) {
      score += 1050 - Math.min(180, Math.max(0, wordNorm.length - queryNorm.length) * 3);
      matchType = 'prefix';
    } else if (isSubstringHead) {
      score += 780;
      matchType = 'prefix';
    }

    // 2. Romanized / English exact or prefix
    if (roman === queryNorm || (engTerms.length > 0 && engTerms.includes(queryNorm))) {
      score += 1900;
      if (matchType === 'meaning') matchType = 'exact';
    } else if (roman && roman.startsWith(queryNorm)) {
      score += 950;
      if (matchType === 'meaning') matchType = 'roman_english';
    } else if (engTerms.length > 0 && engTerms.some(t => t.startsWith(queryNorm))) {
      score += 880;
      if (matchType === 'meaning') matchType = 'roman_english';
    } else if ((roman && roman.includes(queryNorm)) || (english && english.includes(queryNorm))) {
      score += 560;
      if (matchType === 'meaning') matchType = 'roman_english';
    }

    // 2b. Universal Phonetic Roman-English -> Devanagari Headword matching (covers all 123,363+ words)
    if (phoneticHeads) {
      const ph = phoneticHeads[idx];
      let bestPhScore = 0;
      let phExact = false;

      if (joinedAsciiCanon && ph.heads.includes(joinedAsciiCanon)) {
        bestPhScore = 2150;
        phExact = true;
      }

      if (!phExact && asciiVariants.length > 0) {
        let matchedAsciiTokens = 0;
        for (let ai = 0; ai < asciiVariants.length; ai++) {
          const av = asciiVariants[ai];
          let tokBest = 0;
          for (let ci = 0; ci < av.canons.length; ci++) {
            const qtCanon = av.canons[ci];
            if (!qtCanon) continue;
            if (ph.heads.includes(qtCanon)) {
              tokBest = Math.max(tokBest, asciiVariants.length === 1 ? 2100 : 1200);
              if (asciiVariants.length === 1) phExact = true;
            } else if (qtCanon.length >= 2) {
              for (let hi = 0; hi < ph.heads.length; hi++) {
                const rh = ph.heads[hi];
                if (rh.startsWith(qtCanon)) {
                  const s = 1020 - Math.min(220, Math.max(0, rh.length - qtCanon.length) * 6);
                  tokBest = Math.max(tokBest, s);
                } else if (qtCanon.length >= 4 && rh.includes(qtCanon)) {
                  tokBest = Math.max(tokBest, 660);
                }
              }
            }
            if (tokBest === 0 && qtCanon.length >= 5 && av.skel && ph.skels.includes(av.skel)) {
              tokBest = Math.max(tokBest, 1180);
            }
          }
          if (tokBest > 0) {
            matchedAsciiTokens++;
            bestPhScore += tokBest;
          }
        }
        if (asciiVariants.length > 1 && matchedAsciiTokens === asciiVariants.length) {
          bestPhScore += 450;
        }
      }

      if (bestPhScore > 0) {
        score += bestPhScore;
        if (phExact) matchType = 'exact';
        else if (matchType === 'meaning') matchType = 'roman_english';
      }
    }

    // 3. Multi-token / meaning matches
    let matchedTokenCount = 0;
    for (let i = 0; i < queryTokens.length; i++) {
      const t = queryTokens[i];
      const tf = queryFoldTokens[i];
      if (wordNorm.includes(t) || wordFold.includes(tf)) {
        score += 260;
        matchedTokenCount++;
      } else if ((roman && roman.includes(t)) || (english && english.includes(t))) {
        score += 190;
        matchedTokenCount++;
      } else if (meaning.includes(t) || meaningFold.includes(tf)) {
        score += 65;
        matchedTokenCount++;
      } else if ((category && category.includes(t)) || (refLaw && refLaw.includes(t))) {
        score += 35;
        matchedTokenCount++;
      }
    }

    if (matchedTokenCount === queryTokens.length && queryTokens.length > 1) {
      if (wordNorm.includes(queryNorm) || wordFold.includes(queryFold)) {
        score += 400;
      } else {
        score += 180;
      }
    }

    if (score > 0) {
      if (isBhumi) score += 15;
      scored.push({ entry, score, matchType });
    }
  }

  if (scored.length > 400) {
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.entry.word.length - b.entry.word.length ||
        (a.entry.word < b.entry.word ? -1 : a.entry.word > b.entry.word ? 1 : 0)
    );
  } else {
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.entry.word.length - b.entry.word.length ||
        a.entry.word.localeCompare(b.entry.word, 'ne')
    );
  }

  // If there is an exact or headword match for a single-word/short lookup, keep results focused
  // (all headword/roman/english matches first, and cap noisy meaning-only matches)
  const hasStrongHeadMatch = scored.some(m => m.score >= 1000);
  if (hasStrongHeadMatch) {
    const headAndAlias = scored.filter(m => m.score >= 560);
    const topMeaningOnly = scored.filter(m => m.score < 560).slice(0, 5);
    return [...headAndAlias, ...topMeaningOnly];
  }

  return scored;
}

const SABDAKOSH_PARTITIONS_CACHE = new WeakMap<
  SabdakoshEntry[],
  { bhumi: SabdakoshEntry[]; brihat: SabdakoshEntry[] }
>();

export function partitionSabdakoshEntries(
  entries: SabdakoshEntry[],
  filter: 'all' | 'bhumi' | 'brihat'
): SabdakoshEntry[] {
  if (filter === 'all' || entries.length === 0) return entries;
  let cached = SABDAKOSH_PARTITIONS_CACHE.get(entries);
  if (!cached) {
    const bhumi: SabdakoshEntry[] = [];
    const brihat: SabdakoshEntry[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (String(e.id || '').startsWith('bhs_')) {
        brihat.push(e);
      } else {
        bhumi.push(e);
      }
    }
    cached = { bhumi, brihat };
    SABDAKOSH_PARTITIONS_CACHE.set(entries, cached);
  }
  return filter === 'bhumi' ? cached.bhumi : cached.brihat;
}

let activeSpeakingEntryId: string | null = null;
let activeSpeakerCallbacks: { onEnd?: () => void } | null = null;
let sabdakoshSpeechToken = 0;

function resetSabdakoshSpeechStateOnly(): void {
  sabdakoshSpeechToken += 1;
  activeSpeakingEntryId = null;
  const cb = activeSpeakerCallbacks;
  activeSpeakerCallbacks = null;
  if (cb?.onEnd) {
    try {
      cb.onEnd();
    } catch {
      // ignore
    }
  }
}

registerVoiceStopHook(resetSabdakoshSpeechStateOnly, 'sabdakosh');

export function isSabdakoshEntrySpeaking(id: string): boolean {
  return activeSpeakingEntryId === id;
}

export function stopSabdakoshSpeech(): void {
  resetSabdakoshSpeechStateOnly();
  stopAllVoicePlayback();
}

export function speakSabdakoshEntry(
  entry: SabdakoshEntry,
  callbacks?: (() => void) | {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  stopSabdakoshSpeech();
  unlockVoiceAudioPlayback();

  const cbObj =
    typeof callbacks === 'function'
      ? { onEnd: callbacks }
      : callbacks || {};

  const word = (entry.word || '').trim();
  const meaning = (entry.meaningNepali || '').trim();
  const eng = entry.englishTerm ? ` (${entry.englishTerm})` : '';
  const spokenText = `${word}${eng}। ${meaning}`.trim().slice(0, 1200);
  if (!spokenText) {
    cbObj.onError?.();
    return false;
  }

  const myToken = ++sabdakoshSpeechToken;
  activeSpeakingEntryId = entry.id;
  activeSpeakerCallbacks = cbObj;
  cbObj.onStart?.();

  const clearIfActive = (kind: 'end' | 'error') => {
    if (myToken !== sabdakoshSpeechToken) return;
    activeSpeakingEntryId = null;
    activeSpeakerCallbacks = null;
    if (kind === 'end') cbObj.onEnd?.();
    else cbObj.onError?.();
  };

  const label = word ? `शब्दार्थ: ${word}` : 'शब्दार्थ वाचन';

  const fallbackOffline = () => {
    if (myToken !== sabdakoshSpeechToken) return;
    const ok = speakWithBrowserFallback(spokenText, 'ne', {
      voiceStyle: 'nepali_documentary',
      label,
      source: 'sabdakosh',
      onEnd: () => clearIfActive('end'),
      onError: () => clearIfActive('error'),
    });
    if (!ok) clearIfActive('error');
  };

  const cacheKey = `FREE_SAGAR::ne::${spokenText}`;
  const cachedAudio = getCachedClientTtsAudio(cacheKey);
  if (cachedAudio) {
    void playTtsWavBase64(cachedAudio, {
      mimeType: 'audio/mpeg',
      voiceStyle: 'nepali_documentary',
      label,
      source: 'sabdakosh',
      onEnd: () => clearIfActive('end'),
      onError: () => fallbackOffline(),
    });
    return true;
  }

  void (async () => {
    try {
      const idbAudio = await getCachedClientTtsAudioAsync(cacheKey);
      if (myToken !== sabdakoshSpeechToken) return;
      if (idbAudio) {
        const outcome = await playTtsWavBase64(idbAudio, {
          mimeType: 'audio/mpeg',
          voiceStyle: 'nepali_documentary',
          label,
          source: 'sabdakosh',
          onEnd: () => clearIfActive('end'),
          onError: () => fallbackOffline(),
        });
        if (outcome === 'failed' || outcome === 'blocked') {
          fallbackOffline();
        }
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        fallbackOffline();
        return;
      }
      const resp = await safeFetchJson('/api/free-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: spokenText, language: 'ne' }),
      });
      if (myToken !== sabdakoshSpeechToken) return;
      if (resp.ok && resp.data?.success && resp.data?.audioBase64) {
        const b64 = String(resp.data.audioBase64);
        setCachedClientTtsAudio(cacheKey, b64);
        const outcome = await playTtsWavBase64(b64, {
          mimeType: resp.data.mimeType || 'audio/mpeg',
          voiceStyle: 'nepali_documentary',
          label,
          source: 'sabdakosh',
          onEnd: () => clearIfActive('end'),
          onError: () => fallbackOffline(),
        });
        if (outcome === 'failed' || outcome === 'blocked') {
          fallbackOffline();
        }
        return;
      }
      fallbackOffline();
    } catch {
      fallbackOffline();
    }
  })();

  return true;
}
