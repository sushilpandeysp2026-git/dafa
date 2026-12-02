// Shared browser audio player & recorder helpers for Gemini Voice Assistant
// Handles mobile/desktop autoplay unlocking, Blob WAV playback, AudioContext fallback,
// and browser speechSynthesis fallback when network TTS fails.

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedObjectUrl: string | null = null;
let sharedPlaybackCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeCallbacks: { onEnd?: () => void } | null = null;

function revokeObjectUrl() {
  if (sharedObjectUrl) {
    try {
      URL.revokeObjectURL(sharedObjectUrl);
    } catch {
      // ignore
    }
    sharedObjectUrl = null;
  }
}

function getOrCreateAudioEl(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = 'auto';
  }
  return sharedAudioEl;
}

function getOrCreatePlaybackCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedPlaybackCtx || sharedPlaybackCtx.state === 'closed') {
    sharedPlaybackCtx = new AudioCtx();
  }
  return sharedPlaybackCtx;
}

let activeSpeechToken = 0;

/**
 * Call synchronously inside user click/tap handlers before async fetches
 * so Android Chrome / iOS Safari allow playback when TTS or local reply plays.
 */
export function unlockVoiceAudioPlayback(): void {
  try {
    const ctx = getOrCreatePlaybackCtx();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // ignore WebAudio unlock error
  }

  try {
    const el = getOrCreateAudioEl();
    if (el && el.paused && !el.src) {
      el.muted = true;
      el.src = SILENT_WAV_DATA_URI;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
            el.removeAttribute('src');
          })
          .catch(() => {
            el.muted = false;
            el.removeAttribute('src');
          });
      } else {
        el.muted = false;
      }
    }
  } catch {
    // ignore element unlock error
  }

  // Prime mobile browser speechSynthesis inside the same user tap gesture
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.getVoices();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // ignore speechSynthesis prime error
    }
  }
}

export function stopAllVoicePlayback(): void {
  activeSpeechToken += 1;

  if (sharedAudioEl) {
    try {
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  revokeObjectUrl();

  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // ignore
    }
    activeBufferSource = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }

  if (activeCallbacks?.onEnd) {
    const cb = activeCallbacks.onEnd;
    activeCallbacks = null;
    cb();
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = String(base64 || '')
    .replace(/^data:audio\/[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  const binStr = atob(clean);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

export async function playTtsWavBase64(
  base64Audio: string,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): Promise<'played' | 'blocked' | 'failed'> {
  if (!base64Audio) {
    callbacks?.onError?.();
    return 'failed';
  }

  stopAllVoicePlayback();

  let wavBytes: Uint8Array;
  try {
    wavBytes = base64ToUint8Array(base64Audio);
  } catch {
    callbacks?.onError?.();
    return 'failed';
  }

  const blob = new Blob([wavBytes as BlobPart], { type: 'audio/wav' });
  const objectUrl = URL.createObjectURL(blob);
  sharedObjectUrl = objectUrl;

  const el = getOrCreateAudioEl();
  if (el) {
    try {
      el.muted = false;
      el.volume = 1;
      el.src = objectUrl;
      el.load();
      activeCallbacks = { onEnd: callbacks?.onEnd };
      el.onended = () => {
        activeCallbacks = null;
        revokeObjectUrl();
        callbacks?.onEnd?.();
      };
      el.onerror = () => {
        activeCallbacks = null;
        revokeObjectUrl();
        callbacks?.onError?.();
      };
      callbacks?.onStart?.();
      await el.play();
      return 'played';
    } catch (err: any) {
      el.onended = null;
      el.onerror = null;
      activeCallbacks = null;
      // Fallback to unlocked AudioContext playback if <audio> play failed
      const ctx = getOrCreatePlaybackCtx();
      if (ctx) {
        try {
          if (ctx.state === 'suspended') {
            await ctx.resume();
          }
          const copyBuf = wavBytes.slice().buffer;
          const decoded = await ctx.decodeAudioData(copyBuf);
          const source = ctx.createBufferSource();
          source.buffer = decoded;
          source.connect(ctx.destination);
          activeBufferSource = source;
          activeCallbacks = { onEnd: callbacks?.onEnd };
          source.onended = () => {
            if (activeBufferSource === source) activeBufferSource = null;
            activeCallbacks = null;
            revokeObjectUrl();
            callbacks?.onEnd?.();
          };
          callbacks?.onStart?.();
          source.start(0);
          return 'played';
        } catch {
          // AudioContext decode/play also failed
        }
      }
      revokeObjectUrl();
      callbacks?.onError?.();
      if (err?.name === 'NotAllowedError') {
        return 'blocked';
      }
      return 'failed';
    }
  }

  revokeObjectUrl();
  callbacks?.onError?.();
  return 'failed';
}

function splitSpeechChunks(text: string, maxLen = 190): string[] {
  const sentences = text
    .split(/(?<=[।.?!;\n])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return [text.slice(0, maxLen)];

  const chunks: string[] = [];
  let current = '';

  for (const sent of sentences) {
    if (sent.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const subParts = sent.split(/(?<=[,:-])\s+/);
      let sub = '';
      for (const part of subParts) {
        if ((sub + ' ' + part).trim().length <= maxLen) {
          sub = (sub ? sub + ' ' : '') + part;
        } else {
          if (sub) chunks.push(sub);
          sub = part.length > maxLen ? part.slice(0, maxLen) : part;
        }
      }
      if (sub) chunks.push(sub);
      continue;
    }

    if ((current + ' ' + sent).trim().length <= maxLen) {
      current = (current ? current + ' ' : '') + sent;
    } else {
      if (current) chunks.push(current);
      current = sent;
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 12);
}

function pickBestSpeechVoice(lang: 'ne' | 'en', textSample: string): SpeechSynthesisVoice | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
  const voices = window.speechSynthesis.getVoices() || [];
  if (voices.length === 0) return undefined;

  const hasDevanagari = /[\u0900-\u097F]/.test(textSample);
  if (lang === 'en' && !hasDevanagari) {
    return (
      voices.find(v => v.lang.toLowerCase() === 'en-us') ||
      voices.find(v => v.lang.toLowerCase().startsWith('en'))
    );
  }

  return (
    voices.find(v => v.lang.toLowerCase() === 'ne-np') ||
    voices.find(v => v.lang.toLowerCase().startsWith('ne')) ||
    voices.find(v => v.lang.toLowerCase() === 'hi-in') ||
    voices.find(v => v.lang.toLowerCase().startsWith('hi'))
  );
}

export function speakWithBrowserFallback(
  rawText: string,
  lang: 'ne' | 'en' = 'ne',
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  const clean = stripMarkdownForSpeech(rawText);
  if (!clean) return false;

  try {
    stopAllVoicePlayback();
    const myToken = ++activeSpeechToken;
    const chunks = splitSpeechChunks(clean.slice(0, 1400));
    const matchedVoice = pickBestSpeechVoice(lang, clean);
    const hasDevanagari = /[\u0900-\u097F]/.test(clean);
    const utteranceLang =
      lang === 'en' && !hasDevanagari
        ? 'en-US'
        : matchedVoice?.lang || 'ne-NP';

    let idx = 0;
    let started = false;
    activeCallbacks = { onEnd: callbacks?.onEnd };

    const speakNextChunk = () => {
      if (myToken !== activeSpeechToken) return;
      if (idx >= chunks.length) {
        if (activeCallbacks?.onEnd === callbacks?.onEnd) {
          activeCallbacks = null;
        }
        callbacks?.onEnd?.();
        return;
      }

      const chunkText = chunks[idx++];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = utteranceLang;
      utterance.rate = 1.0;
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      utterance.onstart = () => {
        if (myToken !== activeSpeechToken) return;
        if (!started) {
          started = true;
          callbacks?.onStart?.();
        }
      };
      utterance.onend = () => {
        if (myToken !== activeSpeechToken) return;
        speakNextChunk();
      };
      utterance.onerror = () => {
        if (myToken !== activeSpeechToken) return;
        if (idx < chunks.length) {
          speakNextChunk();
        } else {
          if (activeCallbacks?.onEnd === callbacks?.onEnd) {
            activeCallbacks = null;
          }
          callbacks?.onError?.();
        }
      };

      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    };

    callbacks?.onStart?.();
    started = true;
    speakNextChunk();
    return true;
  } catch {
    callbacks?.onError?.();
    return false;
  }
}

export function stripMarkdownForSpeech(text: string): string {
  return String(text || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>~]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pickSupportedRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return undefined;
}
