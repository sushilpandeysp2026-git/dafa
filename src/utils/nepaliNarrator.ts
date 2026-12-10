import { safeFetchJson } from './safeFetchJson';
import { cleanSpokenNepali } from './cleanSpokenNepali';
import {
  getCachedClientTtsAudio,
  playTtsWavBase64AndWait,
  setCachedClientTtsAudio,
  speakWithBrowserFallback,
  splitSpeechChunksProgressive,
  stopAllVoicePlayback,
  unlockVoiceAudioPlayback,
} from './voiceAudioPlayer';
import { getFirebaseAuthHeaders } from './userGeminiKeySession';
import { LOCKED_GEMINI_VOICE_NAME } from './voicePreferences';

export interface NarrateOptions {
  text: string;
  language?: 'ne' | 'en';
  userApiKey?: string;
  allowGeminiTts?: boolean;
  onStatus?: (status: 'loading' | 'speaking' | 'idle') => void;
  onError?: (msg: string) => void;
  isCancelled?: () => boolean;
}

/**
 * Speaks Nepali (or English) legal text progressively using Gemini fluent male documentary voice
 * ('Sadaltager' -> 'Charon' fallback) when personal/owner Gemini access is allowed,
 * or directly via deep male browser SpeechSynthesis (zero API key / zero cost).
 */
export async function narrateNepaliDocumentaryText(opts: NarrateOptions): Promise<void> {
  const {
    text,
    language = 'ne',
    userApiKey,
    allowGeminiTts = false,
    onStatus,
    onError,
    isCancelled,
  } = opts;

  unlockVoiceAudioPlayback();
  stopAllVoicePlayback();

  const clean = cleanSpokenNepali(text);
  if (!clean || clean.length < 3) {
    onStatus?.('idle');
    onError?.('पढेर सुनाउन पर्याप्त पाठ उपलब्ध छैन।');
    return;
  }

  // Always use free ne-NP-SagarNeural male voice for Nepali narration (zero key spend)
  const useFreeMaleNeuralTts = language === 'ne' || !userApiKey;

  onStatus?.('loading');

  const chunks = splitSpeechChunksProgressive(clean, 280, 920, 8);
  const authHeaders = useFreeMaleNeuralTts
    ? ({} as Record<string, string>)
    : await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));

  const fetchChunkAudio = async (chunkText: string): Promise<string> => {
    const cachePrefix = useFreeMaleNeuralTts ? 'FREE_SAGAR' : LOCKED_GEMINI_VOICE_NAME;
    const cacheKey = `${language}::nepali_documentary::${cachePrefix}::${chunkText}`;
    const cached = getCachedClientTtsAudio(cacheKey);
    if (cached) return cached;

    const { ok, data } = useFreeMaleNeuralTts
      ? await safeFetchJson('/api/free-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: chunkText,
            language,
          }),
        })
      : await safeFetchJson('/api/gemini/tts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({
            text: chunkText,
            language,
            voiceName: LOCKED_GEMINI_VOICE_NAME,
            voiceStyle: 'nepali_documentary',
            userApiKey: userApiKey || undefined,
          }),
        });

    if (!ok || !data?.audioBase64) {
      if (!useFreeMaleNeuralTts) {
        // Fallback to free male neural TTS before giving up
        const fb = await safeFetchJson('/api/free-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: chunkText, language }),
        });
        if (fb.ok && fb.data?.audioBase64) {
          setCachedClientTtsAudio(cacheKey, String(fb.data.audioBase64));
          return String(fb.data.audioBase64);
        }
      }
      throw new Error(data?.error || 'TTS unavailable');
    }

    setCachedClientTtsAudio(cacheKey, data.audioBase64);
    return String(data.audioBase64);
  };

  try {
    let nextAudioPromise: Promise<string> | null =
      chunks.length > 0 ? fetchChunkAudio(chunks[0]) : null;

    for (let i = 0; i < chunks.length; i++) {
      if (isCancelled?.()) {
        stopAllVoicePlayback();
        onStatus?.('idle');
        return;
      }

      const audioBase64 = await (nextAudioPromise || fetchChunkAudio(chunks[i]));
      if (isCancelled?.()) {
        stopAllVoicePlayback();
        onStatus?.('idle');
        return;
      }

      // Prefetch next chunk in parallel while current chunk plays
      if (i + 1 < chunks.length) {
        nextAudioPromise = fetchChunkAudio(chunks[i + 1]).catch(() => '');
      } else {
        nextAudioPromise = null;
      }

      if (!audioBase64) {
        throw new Error('Empty audio chunk');
      }

      onStatus?.('speaking');
      const playOutcome = await playTtsWavBase64AndWait(audioBase64, {
        voiceStyle: 'nepali_documentary',
        isCancelled,
      });

      if (playOutcome === 'stopped') {
        onStatus?.('idle');
        return;
      }
      if (playOutcome === 'blocked' || playOutcome === 'failed') {
        throw new Error('Playback fallback triggered');
      }
    }

    onStatus?.('idle');
  } catch {
    if (isCancelled?.()) {
      onStatus?.('idle');
      return;
    }

    // Fallback cleanly to deep male browser SpeechSynthesis (zero API dependency)
    onStatus?.('speaking');
    const started = speakWithBrowserFallback(clean, language, {
      voiceStyle: 'nepali_documentary',
      onStart: () => onStatus?.('speaking'),
      onEnd: () => onStatus?.('idle'),
      onError: () => {
        onStatus?.('idle');
        onError?.('ब्राउजर आवाज वा TTS प्ले गर्न सकिएन।');
      },
    });
    if (!started) {
      onStatus?.('idle');
      onError?.('यो डिभाइसमा आवाज प्ले गर्न समर्थन भेटिएन।');
    }
  }
}

export function stopNarrator(): void {
  stopAllVoicePlayback();
}
