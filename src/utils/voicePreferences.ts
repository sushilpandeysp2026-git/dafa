import { useEffect, useState } from 'react';

export type VoiceLanguagePref = 'ne' | 'en' | 'auto';

export const VOICE_LANG_STORAGE_KEY = 'nepal_legal_voice_lang_v1';
const VOICE_LANG_EVENT = 'nepal_legal_voice_lang_changed_v1';

export function getStoredVoiceLanguage(): VoiceLanguagePref {
  try {
    const raw = localStorage.getItem(VOICE_LANG_STORAGE_KEY);
    if (raw === 'ne' || raw === 'en' || raw === 'auto') {
      return raw;
    }
  } catch {
    // ignore storage failures
  }
  return 'ne';
}

export function setStoredVoiceLanguage(lang: VoiceLanguagePref): void {
  try {
    localStorage.setItem(VOICE_LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage failures
  }
  try {
    window.dispatchEvent(new CustomEvent<VoiceLanguagePref>(VOICE_LANG_EVENT, { detail: lang }));
  } catch {
    // ignore event dispatch errors
  }
}

export function useVoiceLanguagePreference(): [VoiceLanguagePref, (lang: VoiceLanguagePref) => void] {
  const [voiceLang, setVoiceLangState] = useState<VoiceLanguagePref>(() => getStoredVoiceLanguage());

  useEffect(() => {
    const onCustomEvent = (event: Event) => {
      const detail = (event as CustomEvent<VoiceLanguagePref>).detail;
      if (detail === 'ne' || detail === 'en' || detail === 'auto') {
        setVoiceLangState(detail);
      } else {
        setVoiceLangState(getStoredVoiceLanguage());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === VOICE_LANG_STORAGE_KEY) {
        setVoiceLangState(getStoredVoiceLanguage());
      }
    };
    window.addEventListener(VOICE_LANG_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VOICE_LANG_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateVoiceLang = (lang: VoiceLanguagePref) => {
    setVoiceLangState(lang);
    setStoredVoiceLanguage(lang);
  };

  return [voiceLang, updateVoiceLang];
}

export const VOICE_REPLY_STORAGE_KEY = 'nepal_legal_voice_reply_enabled_v1';
const VOICE_REPLY_EVENT = 'nepal_legal_voice_reply_changed_v1';

export function getStoredVoiceReplyEnabled(): boolean {
  try {
    const raw = localStorage.getItem(VOICE_REPLY_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // ignore storage failures
  }
  return true;
}

export function setStoredVoiceReplyEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(VOICE_REPLY_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage failures
  }
  try {
    window.dispatchEvent(new CustomEvent<boolean>(VOICE_REPLY_EVENT, { detail: enabled }));
  } catch {
    // ignore event dispatch errors
  }
}

export function useVoiceReplyPreference(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(() => getStoredVoiceReplyEnabled());

  useEffect(() => {
    const onCustomEvent = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setEnabledState(detail);
      } else {
        setEnabledState(getStoredVoiceReplyEnabled());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === VOICE_REPLY_STORAGE_KEY) {
        setEnabledState(getStoredVoiceReplyEnabled());
      }
    };
    window.addEventListener(VOICE_REPLY_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VOICE_REPLY_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateEnabled = (next: boolean) => {
    setEnabledState(next);
    setStoredVoiceReplyEnabled(next);
  };

  return [enabled, updateEnabled];
}

export type VoiceStylePref =
  | 'nepali_male'
  | 'cinematic_venom'
  | 'nepali_kore'
  | 'cinematic_hero'
  | 'nepali_female';

export const VOICE_STYLE_STORAGE_KEY = 'nepal_legal_voice_style_v1';
const VOICE_STYLE_EVENT = 'nepal_legal_voice_style_changed_v1';

export function isValidVoiceStyle(val: unknown): val is VoiceStylePref {
  return (
    val === 'nepali_male' ||
    val === 'cinematic_venom' ||
    val === 'nepali_kore' ||
    val === 'cinematic_hero' ||
    val === 'nepali_female'
  );
}

export function getStoredVoiceStyle(): VoiceStylePref {
  try {
    const raw = localStorage.getItem(VOICE_STYLE_STORAGE_KEY);
    if (isValidVoiceStyle(raw)) {
      return raw;
    }
  } catch {
    // ignore storage failures
  }
  return 'nepali_male';
}

export function setStoredVoiceStyle(style: VoiceStylePref): void {
  try {
    localStorage.setItem(VOICE_STYLE_STORAGE_KEY, style);
  } catch {
    // ignore storage failures
  }
  try {
    window.dispatchEvent(new CustomEvent<VoiceStylePref>(VOICE_STYLE_EVENT, { detail: style }));
  } catch {
    // ignore event dispatch errors
  }
}

export function useVoiceStylePreference(): [VoiceStylePref, (style: VoiceStylePref) => void] {
  const [style, setStyleState] = useState<VoiceStylePref>(() => getStoredVoiceStyle());

  useEffect(() => {
    const onCustomEvent = (event: Event) => {
      const detail = (event as CustomEvent<VoiceStylePref>).detail;
      if (isValidVoiceStyle(detail)) {
        setStyleState(detail);
      } else {
        setStyleState(getStoredVoiceStyle());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === VOICE_STYLE_STORAGE_KEY) {
        setStyleState(getStoredVoiceStyle());
      }
    };
    window.addEventListener(VOICE_STYLE_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VOICE_STYLE_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateStyle = (next: VoiceStylePref) => {
    setStyleState(next);
    setStoredVoiceStyle(next);
  };

  return [style, updateStyle];
}
