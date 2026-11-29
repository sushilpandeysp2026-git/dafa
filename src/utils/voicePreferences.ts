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
