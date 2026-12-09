import type { SabdakoshEntry } from '../types.js';
import {
  speakWithBrowserFallback,
  stopAllVoicePlayback,
} from './voiceAudioPlayer.js';

function normalizeText(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s.,/#!$%^&*;:{}=\-_`~()।?[\]]/g, ' ')
    .replace(/\s+/g, ' ');
}

export interface SabdakoshMatchResult {
  entry: SabdakoshEntry;
  score: number;
  highlightIndices?: { start: number; end: number };
}

export function searchSabdakosh(
  entries: SabdakoshEntry[],
  rawQuery: string
): SabdakoshMatchResult[] {
  const query = (rawQuery || '').trim();
  if (!query) {
    return entries.map(entry => ({ entry, score: 10 }));
  }

  const queryNorm = normalizeText(query);
  const queryTokens = queryNorm.split(' ').filter(t => t.length > 0);

  const scored: SabdakoshMatchResult[] = [];

  for (const entry of entries) {
    const word = entry.word || '';
    const wordNorm = normalizeText(word);
    const roman = normalizeText(entry.romanized || '');
    const english = normalizeText(entry.englishTerm || '');
    const meaning = normalizeText(entry.meaningNepali || '');
    const category = normalizeText(entry.category || '');
    const refLaw = normalizeText(entry.referenceLaw || '');

    let score = 0;

    // 1. Exact match on word
    if (wordNorm === queryNorm) {
      score += 1200;
    } else if (wordNorm.startsWith(queryNorm)) {
      score += 850;
    } else if (wordNorm.includes(queryNorm)) {
      score += 650;
    }

    // 2. Romanized / English exact or prefix
    if (roman && (roman === queryNorm || roman.startsWith(queryNorm))) {
      score += 700;
    } else if (roman && roman.includes(queryNorm)) {
      score += 450;
    }

    if (english && (english === queryNorm || english.startsWith(queryNorm))) {
      score += 650;
    } else if (english && english.includes(queryNorm)) {
      score += 400;
    }

    // 3. Multi-token matches
    let matchedTokenCount = 0;
    for (const t of queryTokens) {
      if (wordNorm.includes(t)) {
        score += 250;
        matchedTokenCount++;
      } else if (roman.includes(t) || english.includes(t)) {
        score += 180;
        matchedTokenCount++;
      } else if (meaning.includes(t)) {
        score += 90;
        matchedTokenCount++;
      } else if (category.includes(t) || refLaw.includes(t)) {
        score += 50;
        matchedTokenCount++;
      }
    }

    if (matchedTokenCount === queryTokens.length && queryTokens.length > 1) {
      score += 300;
    }

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.word.localeCompare(b.entry.word, 'ne'));
  return scored;
}

let activeSpeakingEntryId: string | null = null;
let activeSpeakerCallbacks: { onEnd?: () => void } | null = null;

export function isSabdakoshEntrySpeaking(id: string): boolean {
  return activeSpeakingEntryId === id;
}

export function stopSabdakoshSpeech(): void {
  activeSpeakingEntryId = null;
  if (activeSpeakerCallbacks?.onEnd) {
    try {
      activeSpeakerCallbacks.onEnd();
    } catch {
      // ignore
    }
  }
  activeSpeakerCallbacks = null;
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

  const cbObj =
    typeof callbacks === 'function'
      ? { onEnd: callbacks }
      : callbacks || {};

  const word = (entry.word || '').trim();
  const meaning = (entry.meaningNepali || '').trim();
  const eng = entry.englishTerm ? ` (${entry.englishTerm})` : '';
  const spokenText = `${word}${eng}। ${meaning}`;

  activeSpeakingEntryId = entry.id;
  activeSpeakerCallbacks = cbObj;

  cbObj.onStart?.();

  const success = speakWithBrowserFallback(spokenText, 'ne', {
    onEnd: () => {
      activeSpeakingEntryId = null;
      activeSpeakerCallbacks = null;
      cbObj.onEnd?.();
    },
    onError: () => {
      activeSpeakingEntryId = null;
      activeSpeakerCallbacks = null;
      cbObj.onError?.();
    },
  });

  if (!success) {
    activeSpeakingEntryId = null;
    activeSpeakerCallbacks = null;
    cbObj.onError?.();
  }

  return success;
}
