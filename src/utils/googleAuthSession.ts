import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import firebaseConfig from '../../firebase-applet-config.json';

const ACTIVE_AUTH_EVENT = 'nepal_legal_active_auth_changed_v1';
const PERSISTED_GIS_PROFILE_KEY = 'nepal_legal_gis_profile_hint_v1';

export interface PersistedGoogleProfileHint {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
  updatedAt: number;
}

interface InMemoryGoogleSession {
  user: User;
  accessToken: string;
  expiresAt: number;
  email: string;
}

// Direct Google OAuth access tokens are stored strictly in JS memory (never localStorage/sessionStorage).
let inMemoryGoogleSession: InMemoryGoogleSession | null = null;
let proactiveRefreshTimer: number | null = null;
let silentRefresherFn: ((emailHint?: string) => Promise<User | null>) | null = null;
let silentRefreshInFlight: Promise<string> | null = null;

function isSessionValid(session: InMemoryGoogleSession | null): session is InMemoryGoogleSession {
  if (!session || !session.accessToken) return false;
  return Date.now() < session.expiresAt - 15_000;
}

function notifyAuthChange(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(ACTIVE_AUTH_EVENT, { detail: getActiveAuthUser() }));
  } catch {
    // ignore dispatch errors
  }
}

export function readPersistedGoogleProfileHint(): PersistedGoogleProfileHint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PERSISTED_GIS_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.email === 'string' &&
      parsed.email.includes('@') &&
      typeof parsed.sub === 'string' &&
      parsed.sub.length > 0
    ) {
      return {
        sub: String(parsed.sub),
        email: String(parsed.email).trim().toLowerCase(),
        emailVerified: Boolean(parsed.emailVerified),
        name: typeof parsed.name === 'string' ? parsed.name : undefined,
        picture: typeof parsed.picture === 'string' ? parsed.picture : undefined,
        updatedAt: Number(parsed.updatedAt) || Date.now(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistedGoogleProfileHint(profile: Omit<PersistedGoogleProfileHint, 'updatedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PERSISTED_GIS_PROFILE_KEY,
      JSON.stringify({
        sub: profile.sub,
        email: profile.email.trim().toLowerCase(),
        emailVerified: Boolean(profile.emailVerified),
        name: profile.name,
        picture: profile.picture,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function clearPersistedGoogleProfileHint(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PERSISTED_GIS_PROFILE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function registerSilentGoogleTokenRefresher(
  fn: (emailHint?: string) => Promise<User | null>
): void {
  silentRefresherFn = fn;
}

function clearProactiveRefreshTimer(): void {
  if (proactiveRefreshTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function scheduleProactiveRefresh(expiresInSeconds: number, email: string): void {
  clearProactiveRefreshTimer();
  if (typeof window === 'undefined') return;
  // Refresh 5 minutes before OAuth access token expiry so active users stay signed in seamlessly
  const delayMs = Math.max(60_000, (Math.max(120, expiresInSeconds) - 300) * 1000);
  proactiveRefreshTimer = window.setTimeout(() => {
    proactiveRefreshTimer = null;
    if (!silentRefresherFn) return;
    void silentRefresherFn(email).catch(() => null);
  }, delayMs);
}

async function trySilentTokenRefresh(): Promise<string> {
  if (!silentRefresherFn) return '';
  if (silentRefreshInFlight) return silentRefreshInFlight;
  const emailHint =
    inMemoryGoogleSession?.email || readPersistedGoogleProfileHint()?.email || undefined;
  if (!emailHint) return '';

  silentRefreshInFlight = silentRefresherFn(emailHint)
    .then(refreshedUser => {
      if (refreshedUser && isSessionValid(inMemoryGoogleSession)) {
        return inMemoryGoogleSession.accessToken;
      }
      return '';
    })
    .catch(() => '')
    .finally(() => {
      silentRefreshInFlight = null;
    });

  return silentRefreshInFlight;
}

export function isExplicitGoogleClientIdConfigured(): boolean {
  const fromEnv =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID
      ? String((import.meta as any).env.VITE_GOOGLE_CLIENT_ID).trim()
      : '';
  return Boolean(fromEnv);
}

export function isAllowedDefaultGisOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = String(window.location.hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.run.app') ||
    host.endsWith('.aistudio.google.com')
  );
}

export function getConfiguredGoogleClientId(): string {
  const fromEnv =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID
      ? String((import.meta as any).env.VITE_GOOGLE_CLIENT_ID).trim()
      : '';
  if (fromEnv) return fromEnv;
  const fromConfig =
    firebaseConfig && typeof (firebaseConfig as any).oAuthClientId === 'string'
      ? String((firebaseConfig as any).oAuthClientId).trim()
      : '';
  return fromConfig;
}

export function setInMemoryGoogleSession(
  profile: {
    uid?: string;
    sub: string;
    email: string;
    emailVerified: boolean;
    name?: string;
    picture?: string;
  },
  accessToken: string,
  expiresInSeconds = 3600
): User {
  const safeExpiresSec = Math.max(60, Number(expiresInSeconds) || 3600);
  const expiresAt = Date.now() + safeExpiresSec * 1000;
  const cleanEmail = profile.email.trim().toLowerCase();
  const displayName = (profile.name || cleanEmail.split('@')[0] || 'प्रयोगकर्ता').trim();
  const resolvedUid = profile.uid || (profile.sub.startsWith('google:') ? profile.sub : `google:${profile.sub}`);

  // Persist non-secret profile metadata (never the token) as a login hint for same-account convenience.
  writePersistedGoogleProfileHint({
    sub: profile.sub,
    email: cleanEmail,
    emailVerified: Boolean(profile.emailVerified),
    name: displayName,
    picture: profile.picture,
  });

  const userLike = {
    uid: resolvedUid,
    email: cleanEmail,
    emailVerified: Boolean(profile.emailVerified),
    displayName,
    photoURL: profile.picture || null,
    isAnonymous: false,
    providerId: 'google.com',
    getIdToken: async (forceRefresh = false): Promise<string> => {
      if (!forceRefresh && isSessionValid(inMemoryGoogleSession)) {
        return inMemoryGoogleSession.accessToken;
      }
      const refreshed = await trySilentTokenRefresh();
      if (refreshed) return refreshed;
      if (isSessionValid(inMemoryGoogleSession)) {
        return inMemoryGoogleSession.accessToken;
      }
      clearInMemoryGoogleSession(false);
      throw new Error('Google लगइन सेसनको म्याद सकियो। कृपया पुनः Google Sign-In गर्नुहोस्।');
    },
  } as unknown as User;

  inMemoryGoogleSession = {
    user: userLike,
    accessToken,
    expiresAt,
    email: cleanEmail,
  };
  scheduleProactiveRefresh(safeExpiresSec, cleanEmail);
  notifyAuthChange();
  return userLike;
}

export async function clearServerAuthSessionCookie(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/admins?session=logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ action: 'logout' }),
    });
  } catch {
    // non-fatal cookie clear error
  }
}

export function clearInMemoryGoogleSession(clearProfileHint = true): void {
  const hadSession = Boolean(inMemoryGoogleSession);
  const tokenToRevoke = inMemoryGoogleSession?.accessToken || '';
  inMemoryGoogleSession = null;
  clearProactiveRefreshTimer();
  if (clearProfileHint) {
    clearPersistedGoogleProfileHint();
  }
  if (clearProfileHint && tokenToRevoke && typeof window !== 'undefined' && !tokenToRevoke.startsWith('nls1.')) {
    try {
      const revoke = (window as any).google?.accounts?.oauth2?.revoke;
      if (typeof revoke === 'function') {
        revoke(tokenToRevoke, () => {});
      }
    } catch {
      // non-fatal revocation error
    }
  }
  if (hadSession) {
    notifyAuthChange();
  }
}

export function getInMemoryGoogleUser(): User | null {
  if (!isSessionValid(inMemoryGoogleSession)) {
    if (inMemoryGoogleSession) {
      inMemoryGoogleSession = null;
      notifyAuthChange();
    }
    return null;
  }
  return inMemoryGoogleSession.user;
}

export function getActiveAuthUser(): User | null {
  return getInMemoryGoogleUser() || auth.currentUser || null;
}

export async function getActiveAuthBearerToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && isSessionValid(inMemoryGoogleSession)) {
    return inMemoryGoogleSession.accessToken;
  }
  const refreshed = await trySilentTokenRefresh();
  if (refreshed) {
    return refreshed;
  }
  if (inMemoryGoogleSession && !isSessionValid(inMemoryGoogleSession)) {
    inMemoryGoogleSession = null;
    notifyAuthChange();
  }
  if (auth.currentUser) {
    return await auth.currentUser.getIdToken(forceRefresh);
  }
  return '';
}

export function subscribeActiveAuthUser(callback: (user: User | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => {
    callback(getActiveAuthUser());
  };
  window.addEventListener(ACTIVE_AUTH_EVENT, handler);
  return () => {
    window.removeEventListener(ACTIVE_AUTH_EVENT, handler);
  };
}
