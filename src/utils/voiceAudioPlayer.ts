// Shared browser audio player & recorder helpers for Gemini Voice Assistant
// Handles mobile/desktop autoplay unlocking, Blob WAV playback, AudioContext fallback,
// and browser speechSynthesis fallback when network TTS fails.

import type { VoiceStylePref } from './voicePreferences';
import { cleanSpokenNepali } from './cleanSpokenNepali';

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedObjectUrl: string | null = null;
let sharedPlaybackCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeAuxNodes: AudioNode[] = [];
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
      refreshVoicesCache();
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

  if (activeAuxNodes.length > 0) {
    for (const node of activeAuxNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    activeAuxNodes = [];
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

function makeWarmSaturationCurve(amount = 8): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; ++i) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function connectCinematicVoiceChain(
  ctx: AudioContext,
  source: AudioBufferSourceNode,
  voiceStyle: VoiceStylePref
): AudioNode[] {
  const nodes: AudioNode[] = [];
  if (voiceStyle === 'nepali_female') {
    source.connect(ctx.destination);
    return nodes;
  }

  // Default natural Nepali Gents Voice:
  // Crystal clear studio broadcast mastering without unnatural distortion or low pitch lag
  if (voiceStyle === 'nepali_male' || !voiceStyle) {
    source.playbackRate.value = 1.0;

    // Highpass 75Hz removes mic rumble
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 75;

    // Subtle natural chest warmth (+1.8dB @ 220Hz)
    const warmPeak = ctx.createBiquadFilter();
    warmPeak.type = 'peaking';
    warmPeak.frequency.value = 220;
    warmPeak.gain.value = 1.8;
    warmPeak.Q.value = 0.9;

    // Consonant crispness (+2.2dB @ 2800Hz) so Devanagari is sharp and clear
    const clarityPeak = ctx.createBiquadFilter();
    clarityPeak.type = 'peaking';
    clarityPeak.frequency.value = 2800;
    clarityPeak.gain.value = 2.2;
    clarityPeak.Q.value = 1.0;

    // Gentle studio leveling compressor
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 12;
    compressor.ratio.value = 2.4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;

    source.connect(highpass);
    highpass.connect(warmPeak);
    warmPeak.connect(clarityPeak);
    clarityPeak.connect(compressor);
    compressor.connect(ctx.destination);

    nodes.push(highpass, warmPeak, clarityPeak, compressor);
    return nodes;
  }

  // Kore Flagship Nepali Studio Voice: rich, warm, ultra-crisp natural articulation
  if (voiceStyle === 'nepali_kore') {
    source.playbackRate.value = 1.0;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 70;

    const bodyWarmth = ctx.createBiquadFilter();
    bodyWarmth.type = 'peaking';
    bodyWarmth.frequency.value = 195;
    bodyWarmth.gain.value = 2.0;
    bodyWarmth.Q.value = 0.85;

    const studioPresence = ctx.createBiquadFilter();
    studioPresence.type = 'peaking';
    studioPresence.frequency.value = 2700;
    studioPresence.gain.value = 2.6;
    studioPresence.Q.value = 1.0;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.knee.value = 10;
    compressor.ratio.value = 2.3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.11;

    source.connect(highpass);
    highpass.connect(bodyWarmth);
    bodyWarmth.connect(studioPresence);
    studioPresence.connect(compressor);
    compressor.connect(ctx.destination);

    nodes.push(highpass, bodyWarmth, studioPresence, compressor);
    return nodes;
  }

  // Cinematic Venom: ultra-deep, gravelly symbiote resonance while keeping Nepali syllables razor-clear
  if (voiceStyle === 'cinematic_venom') {
    source.playbackRate.value = 0.91;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 48;

    const subBass = ctx.createBiquadFilter();
    subBass.type = 'lowshelf';
    subBass.frequency.value = 105;
    subBass.gain.value = 7.8;

    const rumblePeak = ctx.createBiquadFilter();
    rumblePeak.type = 'peaking';
    rumblePeak.frequency.value = 175;
    rumblePeak.gain.value = 4.2;
    rumblePeak.Q.value = 1.3;

    const clarityPeak = ctx.createBiquadFilter();
    clarityPeak.type = 'peaking';
    clarityPeak.frequency.value = 2550;
    clarityPeak.gain.value = 3.5;
    clarityPeak.Q.value = 1.1;

    const saturation = ctx.createWaveShaper();
    saturation.curve = makeWarmSaturationCurve(11);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -17;
    compressor.knee.value = 14;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.14;

    source.connect(highpass);
    highpass.connect(subBass);
    subBass.connect(rumblePeak);
    rumblePeak.connect(clarityPeak);
    clarityPeak.connect(saturation);
    saturation.connect(compressor);
    compressor.connect(ctx.destination);

    nodes.push(highpass, subBass, rumblePeak, clarityPeak, saturation, compressor);
    return nodes;
  }

  // Cinematic Hero: deeper narrator presence
  source.playbackRate.value = 0.95;

  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 140;
  lowShelf.gain.value = 5.0;

  const clarityPeak = ctx.createBiquadFilter();
  clarityPeak.type = 'peaking';
  clarityPeak.frequency.value = 2500;
  clarityPeak.Q.value = 1.1;
  clarityPeak.gain.value = 2.5;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 14;
  compressor.ratio.value = 3.0;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.14;

  source.connect(lowShelf);
  lowShelf.connect(clarityPeak);
  clarityPeak.connect(compressor);
  compressor.connect(ctx.destination);

  nodes.push(lowShelf, clarityPeak, compressor);
  return nodes;
}

export async function playTtsWavBase64(
  base64Audio: string,
  callbacks?: {
    voiceStyle?: VoiceStylePref;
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
  const voiceStyle: VoiceStylePref = callbacks?.voiceStyle || 'nepali_male';

  let wavBytes: Uint8Array;
  try {
    wavBytes = base64ToUint8Array(base64Audio);
  } catch {
    callbacks?.onError?.();
    return 'failed';
  }

  // Prefer Web Audio API DSP chain first for Cinematic Venom / Deep Narrator bass + symbiote resonance
  const ctx = getOrCreatePlaybackCtx();
  if (ctx && voiceStyle !== 'nepali_female') {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const copyBuf = wavBytes.slice().buffer;
      const decoded = await ctx.decodeAudioData(copyBuf);
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      const fxNodes = connectCinematicVoiceChain(ctx, source, voiceStyle);
      activeBufferSource = source;
      activeAuxNodes = fxNodes;
      activeCallbacks = { onEnd: callbacks?.onEnd };
      source.onended = () => {
        if (activeBufferSource === source) activeBufferSource = null;
        for (const n of fxNodes) {
          try {
            n.disconnect();
          } catch {
            // ignore
          }
        }
        activeAuxNodes = [];
        activeCallbacks = null;
        callbacks?.onEnd?.();
      };
      callbacks?.onStart?.();
      source.start(0);
      return 'played';
    } catch {
      // Fall through cleanly to <audio> element playback
    }
  }

  const blob = new Blob([wavBytes as BlobPart], { type: 'audio/wav' });
  const objectUrl = URL.createObjectURL(blob);
  sharedObjectUrl = objectUrl;

  const el = getOrCreateAudioEl();
  if (el) {
    try {
      el.muted = false;
      el.volume = 1;
      el.playbackRate =
        voiceStyle === 'cinematic_venom' ? 0.91 : voiceStyle === 'cinematic_hero' ? 0.95 : 1.0;
      if ('preservesPitch' in el) {
        (el as any).preservesPitch = voiceStyle === 'nepali_female' || voiceStyle === 'nepali_kore';
      }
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
      const fallbackCtx = getOrCreatePlaybackCtx();
      if (fallbackCtx) {
        try {
          if (fallbackCtx.state === 'suspended') {
            await fallbackCtx.resume();
          }
          const copyBuf = wavBytes.slice().buffer;
          const decoded = await fallbackCtx.decodeAudioData(copyBuf);
          const source = fallbackCtx.createBufferSource();
          source.buffer = decoded;
          const fxNodes = connectCinematicVoiceChain(fallbackCtx, source, voiceStyle);
          activeBufferSource = source;
          activeAuxNodes = fxNodes;
          activeCallbacks = { onEnd: callbacks?.onEnd };
          source.onended = () => {
            if (activeBufferSource === source) activeBufferSource = null;
            activeAuxNodes = [];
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

let cachedBrowserVoices: SpeechSynthesisVoice[] = [];

function refreshVoicesCache(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) {
      cachedBrowserVoices = list;
    }
  } catch {
    // ignore
  }
  return cachedBrowserVoices;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    refreshVoicesCache();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', refreshVoicesCache);
    } else if ('onvoiceschanged' in window.speechSynthesis) {
      (window.speechSynthesis as any).onvoiceschanged = refreshVoicesCache;
    }
  } catch {
    // ignore
  }
}

// Explicit male voice markers across Google Android, Samsung, Microsoft Windows, Apple iOS/macOS
const MALE_HINTS =
  /(male|purush|gents|man\b|boy\b|hemant|madhur|prabhat|ravi|rishi|tarun|ajay|vijay|deepak|sunil|anand|sanjay|guy|george|david|mark|alex|daniel|hia|hie|hid|him|mle|smh)/i;

// Known female voice markers (including Google's single female Nepali voice: ne-np-x-nep and "Nepali (Nepal)")
const FEMALE_HINTS =
  /(female|mahila|woman|girl|lady|kalpana|swara|neerja|heera|lekha|priya|zira|samantha|victoria|karen|veena|kore|zephyr|susan|catherine|hazel|hib|hic|ne-np-x-nep|nepali\s*\(nepal\)|nepali\(nepal\))/i;

function pickBestSpeechVoice(
  lang: 'ne' | 'en',
  textSample: string,
  voiceStyle: VoiceStylePref = 'nepali_male'
): SpeechSynthesisVoice | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
  let voices = refreshVoicesCache();
  if (voices.length === 0) {
    try {
      voices = window.speechSynthesis.getVoices() || [];
    } catch {
      voices = [];
    }
  }
  if (voices.length === 0) return undefined;

  const preferMale = voiceStyle !== 'nepali_female';
  const hasDevanagari = /[\u0900-\u097F]/.test(textSample);

  // If text is pure English and requested lang is 'en'
  if (lang === 'en' && !hasDevanagari) {
    const enVoices = voices.filter(v => (v.lang || '').toLowerCase().startsWith('en'));
    if (preferMale) {
      const maleEn = enVoices.find(
        v =>
          MALE_HINTS.test(`${v.name} ${v.voiceURI}`) &&
          !FEMALE_HINTS.test(`${v.name} ${v.voiceURI}`)
      );
      if (maleEn) return maleEn;
      const neutralEn = enVoices.find(v => !FEMALE_HINTS.test(`${v.name} ${v.voiceURI}`));
      if (neutralEn) return neutralEn;
    } else {
      const femaleEn = enVoices.find(v => FEMALE_HINTS.test(`${v.name} ${v.voiceURI}`));
      if (femaleEn) return femaleEn;
    }
    return enVoices[0] || voices[0];
  }

  // Devanagari text (Nepali legal text):
  // Always prioritize genuine fluent native Nepali (ne / ne-NP) over accented English fallback!
  const preferNativeClearNepali = voiceStyle === 'nepali_female' || voiceStyle === 'nepali_kore';
  const scored = voices.map(v => {
    const nameUri = `${v.name || ''} ${v.voiceURI || ''}`.toLowerCase();
    const vLang = (v.lang || '').toLowerCase();
    const isExplicitFemale = FEMALE_HINTS.test(nameUri);
    const isExplicitMale = MALE_HINTS.test(nameUri) && !isExplicitFemale;
    const isNativeNepali = vLang === 'ne-np' || vLang === 'ne' || vLang.startsWith('ne-');
    const isDevanagariLang =
      isNativeNepali ||
      vLang.startsWith('hi') ||
      vLang.startsWith('mr') ||
      vLang.startsWith('sa') ||
      vLang.startsWith('bho');

    let score = 0;

    if (preferNativeClearNepali) {
      if (isNativeNepali && /kore|natural|online|google/i.test(nameUri)) {
        score = 32000;
      } else if (isNativeNepali) {
        score = 26000;
      } else if (isDevanagariLang && isExplicitFemale) {
        score = 14000;
      } else if (isDevanagariLang) {
        score = 10000;
      } else if (isExplicitFemale) {
        score = 2000;
      } else {
        score = 10;
      }
    } else {
      // Male / Venom / Hero presets: native Nepali male first, then ANY fluent native Nepali (pitch-tuned lower),
      // then fluent Hindi Devanagari male — NEVER sacrifice Nepali fluency to an English-accented voice!
      if (isNativeNepali && isExplicitMale) {
        score = 30000;
      } else if (isNativeNepali && !isExplicitFemale) {
        score = 24000;
      } else if (isNativeNepali) {
        score = 19000;
      } else if (isDevanagariLang && isExplicitMale) {
        score = 13000;
        if (/hia|hie|hid|hemant|madhur|rishi|prabhat/i.test(nameUri)) {
          score += 2000;
        }
      } else if (isDevanagariLang && !isExplicitFemale) {
        score = 9000;
      } else if (isDevanagariLang) {
        score = 7000;
      } else if (vLang.startsWith('en') && isExplicitMale) {
        score = 1500;
      } else {
        score = 10;
      }
    }

    return { voice: v, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.voice;
}

export function speakWithBrowserFallback(
  rawText: string,
  lang: 'ne' | 'en' = 'ne',
  callbacks?: {
    voiceStyle?: VoiceStylePref;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  const clean = cleanSpokenNepali(rawText);
  if (!clean) return false;

  const voiceStyle: VoiceStylePref = callbacks?.voiceStyle || 'nepali_male';

  try {
    stopAllVoicePlayback();
    const myToken = ++activeSpeechToken;
    const chunks = splitSpeechChunks(clean.slice(0, 1400));
    const matchedVoice = pickBestSpeechVoice(lang, clean, voiceStyle);
    const hasDevanagari = /[\u0900-\u097F]/.test(clean);
    const utteranceLang =
      lang === 'en' && !hasDevanagari
        ? 'en-US'
        : matchedVoice?.lang || 'ne-NP';

    const voiceDescriptor = `${matchedVoice?.name || ''} ${matchedVoice?.voiceURI || ''}`.toLowerCase();
    const isActuallyMale =
      MALE_HINTS.test(voiceDescriptor) && !FEMALE_HINTS.test(voiceDescriptor);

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

      if (voiceStyle === 'nepali_male') {
        if (isActuallyMale) {
          utterance.pitch = 0.96;
          utterance.rate = 1.01;
        } else {
          // Fluent ne-NP voice pitch-tuned deeper toward warm male tone
          utterance.pitch = 0.78;
          utterance.rate = 0.98;
        }
      } else if (voiceStyle === 'nepali_kore') {
        utterance.pitch = 1.0;
        utterance.rate = 1.01;
      } else if (voiceStyle === 'cinematic_hero') {
        if (isActuallyMale) {
          utterance.pitch = 0.86;
          utterance.rate = 0.95;
        } else {
          utterance.pitch = 0.70;
          utterance.rate = 0.92;
        }
      } else if (voiceStyle === 'cinematic_venom') {
        if (isActuallyMale) {
          utterance.pitch = 0.68;
          utterance.rate = 0.88;
        } else {
          utterance.pitch = 0.58;
          utterance.rate = 0.86;
        }
      } else {
        // nepali_female
        utterance.pitch = 1.03;
        utterance.rate = 1.0;
      }

      if (matchedVoice) {
        utterance.voice = matchedVoice;
        utterance.lang = matchedVoice.lang;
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
  return cleanSpokenNepali(text);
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
