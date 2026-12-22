import { getActiveAuthBearerToken } from './googleAuthSession';

export interface SafeFetchResult<T = any> {
  ok: boolean;
  status: number;
  data: T;
}

export async function safeFetchJson<T = any>(
  url: string,
  init?: RequestInit
): Promise<SafeFetchResult<T>> {
  let effectiveInit = init;

  const headers = new Headers(init?.headers || {});
  let headersChanged = false;

  if (typeof init?.body === 'string' && !headers.has('Content-Type')) {
    const trimmedBody = init.body.trim();
    if (trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
      headers.set('Content-Type', 'application/json');
      headersChanged = true;
    }
  }

  if (url.startsWith('/api/') && !headers.has('Authorization')) {
    try {
      const token = await getActiveAuthBearerToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
        headersChanged = true;
      }
    } catch {
      // proceed without auth header if token lookup fails
    }
  }

  if (headersChanged) {
    effectiveInit = { ...(init || {}), headers };
  }

  const isAuthEndpoint =
    url.includes('/api/admins') || url.includes('/api/user-gemini-key');
  const maxAttempts = isAuthEndpoint ? 5 : 3;
  let lastNetworkError: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    let rawText = '';
    try {
      res = await fetch(url, effectiveInit);
      rawText = await res.text();
    } catch (fetchErr: any) {
      if (fetchErr?.name === 'AbortError' || init?.signal?.aborted) {
        throw fetchErr;
      }
      lastNetworkError = fetchErr;
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!isOffline && attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, attempt * (isAuthEndpoint ? 1100 : 900)));
        continue;
      }
      throw new Error(
        isOffline
          ? 'तपाईंको इन्टरनेट जडान अफलाइन देखिन्छ। कृपया इन्टरनेट जाँच गरी पुनः प्रयास गर्नुहोस्।'
          : `सर्भरसँग जडान हुन सकेन (${fetchErr?.message || 'Network error'})। कृपया इन्टरनेट जडान जाँच गरी पुनः प्रयास गर्नुहोस्।`
      );
    }

    const trimmed = rawText.trim();

    const isPermanentClientError =
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 404 ||
      res.status === 405;

    if (!trimmed) {
      if (attempt < maxAttempts && !isPermanentClientError) {
        await new Promise(r => setTimeout(r, attempt * 1000));
        continue;
      }
      if (isPermanentClientError) {
        return { ok: false, status: res.status, data: {} as T };
      }
      throw new Error(
        `सर्भरबाट खाली जवाफ आयो (HTTP ${res.status})। कृपया केही क्षणपछि पुनः प्रयास गर्नुहोस्।`
      );
    }

    if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
      if (attempt < maxAttempts && !isPermanentClientError && (res.status === 200 || res.status >= 500)) {
        const delayMs = isAuthEndpoint ? Math.min(2800, 900 + attempt * 500) : attempt * 1200;
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }
      if (res.status === 404 || res.status === 405) {
        return { ok: false, status: res.status, data: {} as T };
      }
      if (res.status === 504 || res.status === 502 || res.status === 503) {
        throw new Error(
          isAuthEndpoint
            ? `सर्भर अस्थायी रूपमा व्यस्त वा रिस्टार्ट हुँदैछ (HTTP ${res.status})। कृपया केही क्षणपछि पुनः प्रयास गर्नुहोस्।`
            : `सर्भर अनुरोध समय सीमा (Timeout HTTP ${res.status}) नाघेर HTML पृष्ठ फर्कियो। सानो दायरा वा पृष्ठ छानी पुनः प्रयास गर्नुहोस्।`
        );
      }
      throw new Error(
        `सर्भरले JSON को सट्टा HTML पृष्ठ पठायो (HTTP ${res.status})। बैकएन्ड सर्भर रिस्टार्ट वा प्रोक्सी त्रुटि भएको हुनसक्छ — कृपया पुनः प्रयास गर्नुहोस्।`
      );
    }

    try {
      const data = JSON.parse(trimmed) as T;
      return { ok: res.ok, status: res.status, data };
    } catch {
      if (res.status === 404 || res.status === 405) {
        return { ok: false, status: res.status, data: {} as T };
      }
      throw new Error(
        `सर्भरबाट अमान्य JSON प्राप्त भयो (HTTP ${res.status}): ${trimmed.slice(0, 140)}`
      );
    }
  }

  throw new Error(
    lastNetworkError?.message
      ? `सर्भरसँग जडान असफल भयो (${lastNetworkError.message})।`
      : 'सर्भरबाट अमान्य प्रतिक्रिया प्राप्त भयो।'
  );
}
