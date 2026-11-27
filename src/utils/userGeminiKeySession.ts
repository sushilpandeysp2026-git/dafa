import { useState, useEffect, useCallback } from 'react';
import { safeFetchJson } from './safeFetchJson';

export const SESSION_KEY_STORAGE = 'nepal_legal_user_gemini_key_v1';
export const SESSION_KEY_VALID_STORAGE = 'nepal_legal_user_gemini_key_valid_v1';
export const SESSION_KEY_META_STORAGE = 'nepal_legal_user_gemini_key_meta_v1';
const KEY_SYNC_EVENT = 'nepal_legal_user_gemini_key_synced_v1';

export type KeyStatus = 'idle' | 'checking' | 'valid' | 'invalid';

export interface VerifiedKeyMeta {
  model?: string;
  vertexai?: boolean;
}

interface StoredSnapshot {
  userApiKey: string;
  keyStatus: KeyStatus;
  keyMessage: string;
  verifiedMeta: VerifiedKeyMeta;
}

function readSnapshot(): StoredSnapshot {
  try {
    if (typeof window === 'undefined') {
      return { userApiKey: '', keyStatus: 'idle', keyMessage: '', verifiedMeta: {} };
    }
    const storedKey = window.sessionStorage.getItem(SESSION_KEY_STORAGE) || '';
    const storedValid = window.sessionStorage.getItem(SESSION_KEY_VALID_STORAGE) === '1';
    const rawMeta = window.sessionStorage.getItem(SESSION_KEY_META_STORAGE);
    const verifiedMeta = rawMeta ? (JSON.parse(rawMeta) as VerifiedKeyMeta) : {};
    const keyStatus: KeyStatus = storedKey && storedValid ? 'valid' : 'idle';
    return {
      userApiKey: storedKey,
      keyStatus,
      keyMessage: keyStatus === 'valid' ? 'Valid ✓' : '',
      verifiedMeta,
    };
  } catch {
    return { userApiKey: '', keyStatus: 'idle', keyMessage: '', verifiedMeta: {} };
  }
}

function writeSnapshot(snapshot: StoredSnapshot) {
  try {
    if (typeof window === 'undefined') return;
    if (snapshot.userApiKey.trim()) {
      window.sessionStorage.setItem(SESSION_KEY_STORAGE, snapshot.userApiKey.trim());
    } else {
      window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
    }
    if (snapshot.keyStatus === 'valid') {
      window.sessionStorage.setItem(SESSION_KEY_VALID_STORAGE, '1');
      window.sessionStorage.setItem(
        SESSION_KEY_META_STORAGE,
        JSON.stringify(snapshot.verifiedMeta || {})
      );
    } else {
      window.sessionStorage.removeItem(SESSION_KEY_VALID_STORAGE);
      window.sessionStorage.removeItem(SESSION_KEY_META_STORAGE);
    }
    window.dispatchEvent(new CustomEvent(KEY_SYNC_EVENT, { detail: snapshot }));
  } catch {
    // ignore storage errors
  }
}

export function useUserGeminiKeySession() {
  const [state, setState] = useState<StoredSnapshot>(() => readSnapshot());

  useEffect(() => {
    const onSync = (e: Event) => {
      const custom = e as CustomEvent<StoredSnapshot>;
      if (custom.detail) {
        setState(custom.detail);
      } else {
        setState(readSnapshot());
      }
    };
    window.addEventListener(KEY_SYNC_EVENT, onSync);
    return () => window.removeEventListener(KEY_SYNC_EVENT, onSync);
  }, []);

  const setUserApiKey = useCallback((nextKey: string) => {
    setState(prev => {
      const nextStatus: KeyStatus = prev.keyStatus !== 'idle' ? 'idle' : prev.keyStatus;
      const nextMsg = prev.keyStatus !== 'idle' ? '' : prev.keyMessage;
      const updated: StoredSnapshot = {
        userApiKey: nextKey,
        keyStatus: nextStatus,
        keyMessage: nextMsg,
        verifiedMeta: nextStatus === 'idle' ? {} : prev.verifiedMeta,
      };
      writeSnapshot(updated);
      return updated;
    });
  }, []);

  const checkApiKey = useCallback(async (rawOverride?: string): Promise<boolean> => {
    const trimmed = (rawOverride ?? state.userApiKey).trim();
    if (!trimmed) {
      const invalidSnap: StoredSnapshot = {
        userApiKey: '',
        keyStatus: 'invalid',
        keyMessage: 'कृपया Gemini API Key राख्नुहोस्',
        verifiedMeta: {},
      };
      setState(invalidSnap);
      writeSnapshot(invalidSnap);
      return false;
    }

    setState(prev => ({
      ...prev,
      userApiKey: trimmed,
      keyStatus: 'checking',
      keyMessage: 'जाँच हुँदैछ...',
    }));

    try {
      const { ok, data } = await safeFetchJson('/api/gemini/validate-user-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: trimmed }),
      });

      if (ok && data?.valid) {
        const validSnap: StoredSnapshot = {
          userApiKey: trimmed,
          keyStatus: 'valid',
          keyMessage: 'Valid ✓',
          verifiedMeta: {
            model: data?.model,
            vertexai: typeof data?.vertexai === 'boolean' ? data.vertexai : undefined,
          },
        };
        setState(validSnap);
        writeSnapshot(validSnap);
        return true;
      }

      const invalidSnap: StoredSnapshot = {
        userApiKey: trimmed,
        keyStatus: 'invalid',
        keyMessage: data?.messageNe || 'अमान्य API Key',
        verifiedMeta: {},
      };
      setState(invalidSnap);
      writeSnapshot(invalidSnap);
      return false;
    } catch {
      const errSnap: StoredSnapshot = {
        userApiKey: trimmed,
        keyStatus: 'invalid',
        keyMessage: 'नेटवर्क त्रुटि: पुनः जाँच गर्नुहोस्',
        verifiedMeta: {},
      };
      setState(errSnap);
      writeSnapshot(errSnap);
      return false;
    }
  }, [state.userApiKey]);

  const clearApiKey = useCallback(() => {
    const emptySnap: StoredSnapshot = {
      userApiKey: '',
      keyStatus: 'idle',
      keyMessage: '',
      verifiedMeta: {},
    };
    setState(emptySnap);
    writeSnapshot(emptySnap);
  }, []);

  const isKeyValid = state.keyStatus === 'valid' && state.userApiKey.trim().length >= 15;

  return {
    userApiKey: state.userApiKey,
    keyStatus: state.keyStatus,
    keyMessage: state.keyMessage,
    verifiedMeta: state.verifiedMeta,
    isKeyValid,
    setUserApiKey,
    checkApiKey,
    clearApiKey,
  };
}
