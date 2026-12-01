import { useState, useEffect, useCallback } from 'react';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { safeFetchJson } from './safeFetchJson';

export const OPEN_ACCOUNT_GEMINI_KEY_MODAL_EVENT = 'nepal_legal_open_account_gemini_key_modal_v1';
const KEY_SYNC_EVENT = 'nepal_legal_user_gemini_key_synced_v2';

export type KeyStatus = 'idle' | 'checking' | 'valid' | 'invalid';

export interface VerifiedKeyMeta {
  model?: string;
  vertexai?: boolean;
}

interface AccountKeySnapshot {
  currentUser: User | null;
  isSignedIn: boolean;
  isLoadingAccountKey: boolean;
  hasAccountKey: boolean;
  keyHint: string;
  keyStatus: KeyStatus;
  keyMessage: string;
  verifiedMeta: VerifiedKeyMeta;
}

let sharedSnapshot: AccountKeySnapshot = {
  currentUser: typeof window !== 'undefined' ? auth.currentUser : null,
  isSignedIn: typeof window !== 'undefined' ? Boolean(auth.currentUser) : false,
  isLoadingAccountKey: false,
  hasAccountKey: false,
  keyHint: '',
  keyStatus: 'idle',
  keyMessage: '',
  verifiedMeta: {},
};

let authListenerAttached = false;
let lastLoadedUid = '';
let inFlightFetchUid = '';

function emitSnapshot(next: AccountKeySnapshot) {
  sharedSnapshot = next;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(KEY_SYNC_EVENT, { detail: next }));
  }
}

export async function refreshAccountGeminiKeyStatus(
  userOverride?: User | null,
  force = false
): Promise<AccountKeySnapshot> {
  const user = userOverride !== undefined ? userOverride : auth.currentUser;
  if (!user) {
    lastLoadedUid = '';
    const signedOutSnap: AccountKeySnapshot = {
      currentUser: null,
      isSignedIn: false,
      isLoadingAccountKey: false,
      hasAccountKey: false,
      keyHint: '',
      keyStatus: 'idle',
      keyMessage: '',
      verifiedMeta: {},
    };
    emitSnapshot(signedOutSnap);
    return signedOutSnap;
  }

  if (!force && lastLoadedUid === user.uid && sharedSnapshot.keyStatus !== 'idle') {
    return sharedSnapshot;
  }
  if (!force && inFlightFetchUid === user.uid) {
    return sharedSnapshot;
  }

  inFlightFetchUid = user.uid;
  emitSnapshot({
    ...sharedSnapshot,
    currentUser: user,
    isSignedIn: true,
    isLoadingAccountKey: true,
  });

  try {
    const token = await user.getIdToken();
    const { ok, data } = await safeFetchJson('/api/user-gemini-key', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    lastLoadedUid = user.uid;

    if (ok && data?.hasKey) {
      const next: AccountKeySnapshot = {
        currentUser: user,
        isSignedIn: true,
        isLoadingAccountKey: false,
        hasAccountKey: true,
        keyHint: String(data.keyHint || ''),
        keyStatus: 'valid',
        keyMessage: 'खातामा लिङ्क गरिएको ✓',
        verifiedMeta: {
          model: data.preferredModel,
          vertexai: typeof data.preferredVertexai === 'boolean' ? data.preferredVertexai : undefined,
        },
      };
      emitSnapshot(next);
      return next;
    }

    const noKeySnap: AccountKeySnapshot = {
      currentUser: user,
      isSignedIn: true,
      isLoadingAccountKey: false,
      hasAccountKey: false,
      keyHint: '',
      keyStatus: 'idle',
      keyMessage: '',
      verifiedMeta: {},
    };
    emitSnapshot(noKeySnap);
    return noKeySnap;
  } catch {
    const errSnap: AccountKeySnapshot = {
      currentUser: user,
      isSignedIn: true,
      isLoadingAccountKey: false,
      hasAccountKey: false,
      keyHint: '',
      keyStatus: 'idle',
      keyMessage: '',
      verifiedMeta: {},
    };
    emitSnapshot(errSnap);
    return errSnap;
  } finally {
    if (inFlightFetchUid === user.uid) {
      inFlightFetchUid = '';
    }
  }
}

function ensureAuthListener() {
  if (authListenerAttached || typeof window === 'undefined') return;
  authListenerAttached = true;
  onAuthStateChanged(auth, user => {
    void refreshAccountGeminiKeyStatus(user, false);
  });
}

export function openAccountGeminiKeyModal() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_GEMINI_KEY_MODAL_EVENT));
  }
}

export function useUserGeminiKeySession() {
  const [state, setState] = useState<AccountKeySnapshot>(() => {
    ensureAuthListener();
    return sharedSnapshot;
  });

  useEffect(() => {
    ensureAuthListener();
    const onSync = (e: Event) => {
      const custom = e as CustomEvent<AccountKeySnapshot>;
      if (custom.detail) {
        setState(custom.detail);
      } else {
        setState(sharedSnapshot);
      }
    };
    window.addEventListener(KEY_SYNC_EVENT, onSync);
    if (auth.currentUser && lastLoadedUid !== auth.currentUser.uid) {
      void refreshAccountGeminiKeyStatus(auth.currentUser, false);
    }
    return () => window.removeEventListener(KEY_SYNC_EVENT, onSync);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    const cred = await signInWithPopup(auth, googleProvider);
    if (cred.user) {
      await refreshAccountGeminiKeyStatus(cred.user, true);
    }
    return cred.user || null;
  }, []);

  const saveAccountApiKey = useCallback(async (rawApiKey: string): Promise<{ ok: boolean; message: string }> => {
    const user = auth.currentUser;
    if (!user) {
      return { ok: false, message: 'पहिले Google Sign-In गर्नुहोस्।' };
    }
    const trimmed = rawApiKey.trim();
    if (!trimmed || trimmed.length < 15) {
      emitSnapshot({
        ...sharedSnapshot,
        keyStatus: 'invalid',
        keyMessage: 'कृपया मान्य Gemini API Key राख्नुहोस्।',
      });
      return { ok: false, message: 'कृपया मान्य Gemini API Key राख्नुहोस्।' };
    }

    emitSnapshot({
      ...sharedSnapshot,
      keyStatus: 'checking',
      keyMessage: 'जाँच र सेभ हुँदैछ...',
    });

    try {
      const token = await user.getIdToken();
      const { ok, data } = await safeFetchJson('/api/user-gemini-key', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ apiKey: trimmed }),
      });

      if (ok && data?.hasKey) {
        lastLoadedUid = user.uid;
        emitSnapshot({
          currentUser: user,
          isSignedIn: true,
          isLoadingAccountKey: false,
          hasAccountKey: true,
          keyHint: String(data.keyHint || ''),
          keyStatus: 'valid',
          keyMessage: data.messageNe || 'खातामा लिङ्क गरिएको ✓',
          verifiedMeta: {
            model: data.model || data.preferredModel,
            vertexai: typeof data.vertexai === 'boolean' ? data.vertexai : undefined,
          },
        });
        return {
          ok: true,
          message: data.messageNe || 'तपाईंको व्यक्तिगत Gemini API Key खातामा सेभ भयो।',
        };
      }

      const errMsg = data?.messageNe || data?.error || 'अमान्य API Key।';
      emitSnapshot({
        ...sharedSnapshot,
        keyStatus: 'invalid',
        keyMessage: errMsg,
      });
      return { ok: false, message: errMsg };
    } catch (err: any) {
      const errMsg = err?.message || 'नेटवर्क त्रुटि: पुनः प्रयास गर्नुहोस्।';
      emitSnapshot({
        ...sharedSnapshot,
        keyStatus: 'invalid',
        keyMessage: errMsg,
      });
      return { ok: false, message: errMsg };
    }
  }, []);

  const clearAccountApiKey = useCallback(async (): Promise<void> => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      await safeFetchJson('/api/user-gemini-key', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // ignore error
    }
    emitSnapshot({
      currentUser: user,
      isSignedIn: true,
      isLoadingAccountKey: false,
      hasAccountKey: false,
      keyHint: '',
      keyStatus: 'idle',
      keyMessage: '',
      verifiedMeta: {},
    });
  }, []);

  const isKeyValid = state.isSignedIn;

  return {
    currentUser: state.currentUser,
    isSignedIn: state.isSignedIn,
    isLoadingAccountKey: state.isLoadingAccountKey,
    hasAccountKey: state.hasAccountKey,
    keyHint: state.keyHint,
    // Raw key is never exposed client-side once linked; server resolves it from Bearer token.
    userApiKey: '',
    keyStatus: state.isSignedIn ? 'valid' : state.keyStatus,
    keyMessage: state.isSignedIn ? 'Google खाता प्रमाणित ✓' : state.keyMessage,
    verifiedMeta: state.verifiedMeta,
    isKeyValid,
    signInWithGoogle,
    openKeySetupModal: openAccountGeminiKeyModal,
    saveAccountApiKey,
    clearAccountApiKey,
    refreshAccountKeyStatus: () => refreshAccountGeminiKeyStatus(auth.currentUser, true),
  };
}
