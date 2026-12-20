// Persistent Microphone Permission helper so signed-in users & owners
// grant mic permission once upon Google Sign-In (or first mic tap)
// and never see repetitive permission prompts.

const MIC_PERMISSION_STORAGE_KEY = 'nepal_legal_mic_permission_v1';
const MIC_PERMISSION_EVENT = 'nepal_legal_mic_permission_changed_v1';

export type MicPermissionState = 'unknown' | 'prompt' | 'granted' | 'denied';

let livePermissionState: MicPermissionState = 'unknown';
let watcherAttached = false;

function readStoredMicGranted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(MIC_PERMISSION_STORAGE_KEY) === 'granted';
  } catch {
    return false;
  }
}

export function markMicPermissionGranted(): void {
  livePermissionState = 'granted';
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(MIC_PERMISSION_STORAGE_KEY, 'granted');
  } catch {
    // ignore storage errors
  }
  try {
    window.dispatchEvent(new CustomEvent(MIC_PERMISSION_EVENT, { detail: 'granted' }));
  } catch {
    // ignore dispatch errors
  }
}

export function clearMicPermissionMarker(): void {
  if (livePermissionState === 'granted') {
    livePermissionState = 'prompt';
  }
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(MIC_PERMISSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  try {
    window.dispatchEvent(new CustomEvent(MIC_PERMISSION_EVENT, { detail: livePermissionState }));
  } catch {
    // ignore dispatch errors
  }
}

export function markMicPermissionDenied(): void {
  // Keep as prompt instead of permanently locked 'denied' so subsequent mic taps can re-prompt the browser
  livePermissionState = 'prompt';
  clearMicPermissionMarker();
}

export function isMicrophonePolicyBlockedSync(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const policy = (document as any).permissionsPolicy || (document as any).featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return policy.allowsFeature('microphone') === false;
    }
  } catch {
    // ignore policy check error
  }
  return false;
}

export function isEmbeddedInIframeSync(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isMicBlockedOrDeniedSync(): boolean {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return true;
  }
  return isMicrophonePolicyBlockedSync();
}

export function hasGrantedMicPermission(): boolean {
  if (livePermissionState === 'denied') return false;
  if (livePermissionState === 'granted') return true;
  return readStoredMicGranted();
}

export async function syncMicPermissionStatus(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined') return 'unknown';

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    try {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (status?.state === 'granted') {
        markMicPermissionGranted();
      } else if (status?.state === 'denied') {
        livePermissionState = 'denied';
        clearMicPermissionMarker();
      } else if (status?.state === 'prompt') {
        livePermissionState = 'prompt';
      }

      if (!watcherAttached && status) {
        watcherAttached = true;
        status.onchange = () => {
          if (status.state === 'granted') {
            markMicPermissionGranted();
          } else if (status.state === 'denied') {
            livePermissionState = 'denied';
            clearMicPermissionMarker();
          } else {
            livePermissionState = status.state as MicPermissionState;
          }
        };
      }
      return (status?.state as MicPermissionState) || livePermissionState;
    } catch {
      // Permissions API not supported for 'microphone' on iOS Safari etc.
    }
  }

  return readStoredMicGranted() ? 'granted' : livePermissionState;
}

/**
 * Requests microphone access once (e.g., right after Google Sign-In)
 * and immediately stops the preview stream while persisting 'granted'.
 */
export async function ensureMicPermissionGranted(interactive = true): Promise<boolean> {
  const current = await syncMicPermissionStatus();
  if (current === 'granted' || hasGrantedMicPermission()) {
    return true;
  }
  if (!interactive || current === 'denied') {
    return false;
  }
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return false;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    markMicPermissionGranted();
    return true;
  } catch (err: any) {
    const errName = String(err?.name || '');
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      livePermissionState = 'denied';
      clearMicPermissionMarker();
    }
    return false;
  }
}

let browserVerifiedGranted = false;

export function getLiveMicPermissionStateSync(): MicPermissionState {
  if (browserVerifiedGranted) return 'granted';
  return livePermissionState;
}

export type MicBlockReason =
  | 'iframe_blocked'
  | 'inapp_webview'
  | 'browser_denied'
  | 'insecure_context'
  | 'unsupported'
  | 'prompt'
  | 'granted';

export interface DiagnoseMicBlockOptions {
  errName?: string;
  noPopupShown?: boolean;
  isSpeechError?: boolean;
}

export function isEmbeddedBlockedIframeSync(): boolean {
  if (!isEmbeddedInIframeSync()) return false;
  return isMicrophonePolicyBlockedSync();
}

export function isRestrictedInAppWebViewSync(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (
    /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|BytedanceWebview|ByteLocale|TikTok|Snapchat|WhatsApp|Viber|Telegram|Twitter|LinkedInApp|Pinterest|GSA\/|; wv\)|; wv\b/i.test(
      ua
    )
  ) {
    return true;
  }
  // iOS embedded WKWebView (has AppleWebKit but lacks Safari token and isn't Chrome/Firefox/Edge iOS)
  if (
    /(iPhone|iPod|iPad)/i.test(ua) &&
    /AppleWebKit/i.test(ua) &&
    !/Safari/i.test(ua) &&
    !/CriOS|FxiOS|EdgiOS/i.test(ua)
  ) {
    return true;
  }
  return false;
}

export function isAndroidDeviceSync(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

/**
 * Returns true when we know synchronously (before calling getUserMedia)
 * that the current iframe, Permissions-Policy, or in-app WebView blocks
 * the native microphone permission popup.
 */
export function shouldLaunchCleanBrowserSync(): boolean {
  return (
    isEmbeddedBlockedIframeSync() ||
    isMicrophonePolicyBlockedSync() ||
    isRestrictedInAppWebViewSync()
  );
}

export function shouldShowCleanBrowserButton(reason: MicBlockReason): boolean {
  return reason !== 'granted' && reason !== 'prompt';
}

function isSafeHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getStandaloneVoiceUrl(): string {
  const fallback = 'https://dafaa.vercel.app/?voice=1#voice-mic';
  if (typeof window === 'undefined') return fallback;
  try {
    const u = new URL(window.location.href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return fallback;
    }
    u.searchParams.set('voice', '1');
    u.hash = 'voice-mic';
    return u.toString();
  } catch {
    const candidate = `${window.location.origin}${window.location.pathname}?voice=1#voice-mic`;
    return isSafeHttpOrHttpsUrl(candidate) ? candidate : fallback;
  }
}

export function getAndroidChromeIntentUrl(): string {
  const standalone = getStandaloneVoiceUrl();
  if (!isSafeHttpOrHttpsUrl(standalone)) return 'https://dafaa.vercel.app/?voice=1#voice-mic';
  try {
    const u = new URL(standalone);
    const scheme = u.protocol.replace(':', '') || 'https';
    return `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
      standalone
    )};end`;
  } catch {
    return standalone;
  }
}

export function getPreferredCleanBrowserLaunchTarget(): {
  href: string;
  target: '_self' | '_blank';
  isAndroidIntent: boolean;
  standaloneUrl: string;
} {
  const standaloneUrl = getStandaloneVoiceUrl();
  if (isAndroidDeviceSync() && isRestrictedInAppWebViewSync()) {
    return {
      href: getAndroidChromeIntentUrl(),
      target: '_self',
      isAndroidIntent: true,
      standaloneUrl,
    };
  }
  return {
    href: standaloneUrl,
    target: '_blank',
    isAndroidIntent: false,
    standaloneUrl,
  };
}

/**
 * Synchronously attempts to open a clean standalone browser tab inside a direct user click
 * via an anchor element (avoiding window.open/window.alert and never clobbering window.top).
 */
export function openStandaloneBrowserForMicSync(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const launch = getPreferredCleanBrowserLaunchTarget();
  if (!launch.isAndroidIntent && !isSafeHttpOrHttpsUrl(launch.href)) {
    return false;
  }

  try {
    const a = document.createElement('a');
    a.href = launch.href;
    a.target = launch.target;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

export async function copyStandaloneVoiceUrl(): Promise<boolean> {
  const url = getStandaloneVoiceUrl();
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // fall through to textarea copy fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function diagnoseMicBlockReason(
  options?: DiagnoseMicBlockOptions
): Promise<MicBlockReason> {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'insecure_context';
  }
  if (isEmbeddedBlockedIframeSync() || isMicrophonePolicyBlockedSync()) {
    return 'iframe_blocked';
  }
  if (isRestrictedInAppWebViewSync()) {
    return 'inapp_webview';
  }

  const inIframe = isEmbeddedInIframeSync();
  const errName = String(options?.errName || '');
  const isDeniedError =
    Boolean(options?.isSpeechError) ||
    errName === 'NotAllowedError' ||
    errName === 'PermissionDeniedError' ||
    errName === 'SecurityError';

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return inIframe && isDeniedError ? 'iframe_blocked' : 'unsupported';
  }

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    try {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (status?.state === 'denied') {
        return inIframe ? 'iframe_blocked' : 'browser_denied';
      }
      if (status?.state === 'granted') {
        if (isDeniedError && inIframe) {
          return 'iframe_blocked';
        }
        browserVerifiedGranted = true;
        return 'granted';
      }
      if (status?.state === 'prompt') {
        if (isDeniedError) {
          return inIframe ? 'iframe_blocked' : 'browser_denied';
        }
        return 'prompt';
      }
    } catch {
      // ignore on browsers without permissions.query support (e.g. iOS Safari / Android WebView)
    }
  }

  if (isDeniedError) {
    return inIframe ? 'iframe_blocked' : 'browser_denied';
  }
  if (options?.noPopupShown && inIframe) {
    return 'iframe_blocked';
  }
  return 'prompt';
}

/**
 * Synchronously triggers the browser's native microphone permission dialog
 * inside a direct user click/tap handler (zero prior awaits or permission queries).
 */
export function triggerInstantMicPermissionPrompt(): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return Promise.reject(Object.assign(new Error('MICROPHONE_UNSUPPORTED'), { name: 'NotSupportedError' }));
  }
  return navigator.mediaDevices.getUserMedia({ audio: true });
}

export function subscribeMicPermissionState(callback: (granted: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => {
    callback(hasGrantedMicPermission());
  };
  window.addEventListener(MIC_PERMISSION_EVENT, handler);
  return () => {
    window.removeEventListener(MIC_PERMISSION_EVENT, handler);
  };
}
