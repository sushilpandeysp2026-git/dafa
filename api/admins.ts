import {
  SESSION_COOKIE_NAME,
  createSignedSessionToken,
  getGitHubDataRepoConfig,
  getOwnerConfig,
  isTursoConfigured,
  listAdminsFromTurso,
  maskEmailForDiagnostic,
  migrateAdminsToTursoAndGitHub,
  removeAdminFromTursoAndGitHub,
  upsertAdminInTursoAndGitHub,
  verifyFirebaseTokenAndResolveRole,
  verifySignedSessionToken,
} from '../src/services/tursoGitHubStore.js';

const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 3600;
const SESSION_MEMORY_TOKEN_TTL_SEC = 12 * 3600;

function isHttpsRequest(req: any): boolean {
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https') return true;
  const origin = String(req?.headers?.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  if (Boolean(req?.socket?.encrypted) || Boolean(req?.connection?.encrypted)) return true;
  return false;
}

function isTrustedSameOriginRequest(req: any): boolean {
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!host) return false;
  const origin = String(req?.headers?.origin || '').trim();
  if (origin) {
    try {
      if (new URL(origin).host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  const referer = String(req?.headers?.referer || '').trim();
  if (!origin && referer) {
    try {
      if (new URL(referer).host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function readCookieValue(req: any, cookieName: string): string {
  const raw = String(req?.headers?.cookie || '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === cookieName) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

function setSessionCookieHeader(
  res: any,
  value: string,
  maxAgeSec: number,
  isHttps: boolean
): void {
  const encoded = encodeURIComponent(value);
  const attrs = [`${SESSION_COOKIE_NAME}=${encoded}`, 'HttpOnly', 'Path=/api', `Max-Age=${maxAgeSec}`];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

async function readJsonBodySafe(req: any): Promise<Record<string, any>> {
  if (req?.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, any>;
  }
  if (typeof req?.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function resolveAuthStatusCode(msg: string): number {
  if (
    msg.includes('Sign-In') ||
    msg.includes('टोकन') ||
    msg.includes('प्रमाणीकरण') ||
    msg.includes('प्रमाणित')
  ) {
    return 401;
  }
  if (msg.includes('समय सीमा') || /timeout|timed out/i.test(msg)) {
    return 504;
  }
  return 400;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} समय सीमा (${Math.round(ms / 1000)}s) नाघ्यो।`));
    }, ms);
    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const method = String(req?.method || 'GET').toUpperCase();
  const sessionAction = String(req?.query?.session || '').trim().toLowerCase();
  const httpsReq = isHttpsRequest(req);

  try {
    if (method === 'GET' && sessionAction === 'restore') {
      if (!isTrustedSameOriginRequest(req)) {
        return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
      }
      const cookieVal = readCookieValue(req, SESSION_COOKIE_NAME);
      const parsed = cookieVal ? verifySignedSessionToken(cookieVal) : null;
      if (!parsed) {
        return res.status(200).json({ success: true, authenticated: false });
      }
      let restoredCaller: Awaited<ReturnType<typeof verifyFirebaseTokenAndResolveRole>>;
      try {
        restoredCaller = await verifyFirebaseTokenAndResolveRole(`Bearer ${cookieVal}`);
      } catch {
        setSessionCookieHeader(res, '', 0, httpsReq);
        return res.status(200).json({ success: true, authenticated: false });
      }
      const sessionToken = createSignedSessionToken(restoredCaller, SESSION_MEMORY_TOKEN_TTL_SEC);
      const refreshedCookie = createSignedSessionToken(restoredCaller, SESSION_COOKIE_MAX_AGE_SEC);
      setSessionCookieHeader(res, refreshedCookie, SESSION_COOKIE_MAX_AGE_SEC, httpsReq);
      const { ownerEmail, ownerUid, ownerSource } = getOwnerConfig();
      const tursoConfigured = isTursoConfigured();
      return res.status(200).json({
        success: true,
        authenticated: true,
        uid: restoredCaller.uid,
        email: restoredCaller.email,
        displayName: restoredCaller.displayName,
        isOwner: restoredCaller.isOwner,
        isAdmin: restoredCaller.isAdmin,
        isAdminOrOwner: restoredCaller.isAdminOrOwner,
        autoClaimedUid: restoredCaller.autoClaimedUid,
        tursoConfigured,
        ownerUidConfigured: Boolean(ownerUid),
        ownerEmailHint: restoredCaller.isOwner ? undefined : maskEmailForDiagnostic(ownerEmail),
        ownerSource: restoredCaller.isOwner ? undefined : ownerSource,
        sessionToken,
        expiresIn: SESSION_MEMORY_TOKEN_TTL_SEC,
      });
    }

    if (method === 'POST' && sessionAction === 'logout') {
      const xrw = String(req?.headers?.['x-requested-with'] || '');
      const hasOrigin = Boolean(req?.headers?.origin);
      if (!isTrustedSameOriginRequest(req) || (!hasOrigin && xrw !== 'XMLHttpRequest')) {
        return res.status(403).json({ success: false, error: 'Origin validation failed' });
      }
      setSessionCookieHeader(res, '', 0, httpsReq);
      return res.status(200).json({ success: true });
    }

    const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
    const caller = await verifyFirebaseTokenAndResolveRole(
      typeof authHeader === 'string' ? authHeader : undefined
    );

    if (method === 'GET') {
      const sessionToken = createSignedSessionToken(caller, SESSION_MEMORY_TOKEN_TTL_SEC);
      if (isTrustedSameOriginRequest(req)) {
        const cookieToken = createSignedSessionToken(caller, SESSION_COOKIE_MAX_AGE_SEC);
        setSessionCookieHeader(res, cookieToken, SESSION_COOKIE_MAX_AGE_SEC, httpsReq);
      }

      const tursoConfigured = isTursoConfigured();
      if (!caller.isOwner) {
        const { ownerEmail, ownerUid, ownerSource } = getOwnerConfig();
        return res.status(200).json({
          success: true,
          uid: caller.uid,
          email: caller.email,
          displayName: caller.displayName,
          isOwner: false,
          isAdmin: caller.isAdmin,
          isAdminOrOwner: caller.isAdminOrOwner,
          autoClaimedUid: caller.autoClaimedUid,
          tursoConfigured,
          ownerUidConfigured: Boolean(ownerUid),
          ownerEmailHint: maskEmailForDiagnostic(ownerEmail),
          ownerSource,
          sessionToken,
          sessionExpiresIn: SESSION_MEMORY_TOKEN_TTL_SEC,
        });
      }

      let admins: Awaited<ReturnType<typeof listAdminsFromTurso>> = [];
      let tursoError = '';
      try {
        admins = await withTimeout(listAdminsFromTurso(), 4500, 'Turso एडमिन सूची जाँच');
      } catch (tursoErr: any) {
        tursoError = String(tursoErr?.message || 'Turso जडान त्रुटि');
      }
      const { ownerEmail, ownerUid } = getOwnerConfig();
      const { repo, branch } = getGitHubDataRepoConfig();

      return res.status(200).json({
        success: true,
        uid: caller.uid,
        email: caller.email,
        displayName: caller.displayName,
        isOwner: true,
        isAdmin: false,
        isAdminOrOwner: true,
        autoClaimedUid: false,
        tursoConfigured,
        ...(tursoError ? { tursoError } : {}),
        ownerEmail,
        ownerUidConfigured: Boolean(ownerUid),
        githubRepo: `${repo} (${branch})`,
        admins,
        sessionToken,
        sessionExpiresIn: SESSION_MEMORY_TOKEN_TTL_SEC,
      });
    }

    // All mutations (POST, DELETE) are strictly restricted to the Single Owner
    if (!caller.isOwner) {
      return res.status(403).json({
        success: false,
        error: 'यो कार्य स्थायी Owner ले मात्र गर्न पाउनुहुन्छ (Admin सूची व्यवस्थापन केवल Owner को अधिकारमा छ)।',
      });
    }

    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBodySafe(req);
      if (body?.mode === 'migrate') {
        const entries = Array.isArray(body?.admins) ? body.admins.slice(0, 500) : [];
        const result = await migrateAdminsToTursoAndGitHub({
          entries,
          addedByEmail: caller.email,
        });
        return res.status(200).json({
          success: true,
          ...result,
          messageNe: `${result.importedCount} एडमिन खाता Turso र GitHub (data/admins.json) मा सारियो।`,
        });
      }

      const email = String(body?.email || '').trim();
      const uid = body?.uid ? String(body.uid).trim() : '';
      const result = await upsertAdminInTursoAndGitHub({
        email,
        uid,
        addedByEmail: caller.email,
      });
      return res.status(200).json({
        success: true,
        ...result,
        messageNe: result.admin.uid
          ? `एडमिन खाता (${result.admin.email}) Turso र GitHub मा सेभ भयो।`
          : `एडमिन खाता (${result.admin.email}) थपियो। पहिलो Google Login गर्दा UID स्वतः सेभ हुनेछ।`,
      });
    }

    if (method === 'DELETE') {
      const body = await readJsonBodySafe(req);
      const email = body?.email ? String(body.email) : String(req?.query?.email || '');
      const uid = body?.uid ? String(body.uid) : String(req?.query?.uid || '');
      const result = await removeAdminFromTursoAndGitHub({ email, uid });
      return res.status(200).json({
        success: true,
        ...result,
        messageNe: 'एडमिन अनुमति Turso र GitHub बाट हटाइयो।',
      });
    }

    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  } catch (err: any) {
    const msg = err?.message || 'Admin व्यवस्थापन अनुरोध असफल भयो।';
    return res.status(resolveAuthStatusCode(msg)).json({
      success: false,
      error: msg,
    });
  }
}
