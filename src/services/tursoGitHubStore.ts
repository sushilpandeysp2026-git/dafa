import fs from 'fs';
import path from 'path';
import { createClient, type Client, type InStatement } from '@libsql/client';
import {
  fetchGitHubWithSmartAuth,
  resolveGitHubToken,
} from './githubAuthHelper.ts';
import type {
  ApprovedRepoDocumentEntry,
  DafaSummaryItem,
  PdfSummaryLanguage,
  PdfSummaryMode,
  PdfSummarySectionItem,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';

export interface TursoAdminEntry {
  email: string;
  uid: string;
  role: 'admin';
  addedByEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TursoPdfMetadataRecord extends ApprovedRepoDocumentEntry {
  description?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface VerifiedTursoUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  isOwner: boolean;
  isAdmin: boolean;
  isAdminOrOwner: boolean;
  autoClaimedUid: boolean;
}

export interface GitHubSyncResult {
  synced: boolean;
  path: string;
  repo: string;
  branch: string;
  error?: string;
}

const DEFAULT_OWNER_EMAIL = 'sushilpandey.sp2026@gmail.com';
const DEFAULT_GITHUB_REPO = 'sushilpandeysp2026-git/Dafa';

let cachedClient: Client | null = null;
let cachedClientKey = '';
let schemaInitialized = false;
let schemaInitPromise: Promise<void> | null = null;

function readFirebaseConfigSafe(): {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
} {
  const envApiKey =
    process.env.FIREBASE_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    '';
  const envProjectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    '';
  if (envApiKey) {
    return {
      apiKey: envApiKey.trim(),
      projectId: envProjectId.trim() || undefined,
    };
  }
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(import.meta.dirname, '../../firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8'));
      }
    } catch {
      // ignore
    }
  }
  return {};
}

export function getOwnerConfig(): { ownerEmail: string; ownerUid: string } {
  const rawEmail = process.env.OWNER_EMAIL;
  const ownerEmail = (
    rawEmail !== undefined && rawEmail.trim() !== ''
      ? rawEmail
      : process.env.OWNER_UID?.trim()
        ? ''
        : DEFAULT_OWNER_EMAIL
  )
    .trim()
    .toLowerCase();
  const ownerUid = String(process.env.OWNER_UID || '').trim();
  return { ownerEmail, ownerUid };
}

export function isSingleOwnerMatch(email: string, uid: string): boolean {
  const { ownerEmail, ownerUid } = getOwnerConfig();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUid = String(uid || '').trim();
  if (!cleanEmail && !cleanUid) return false;

  if (ownerEmail && ownerUid) {
    return cleanEmail === ownerEmail && cleanUid === ownerUid;
  }
  if (ownerEmail) {
    return cleanEmail === ownerEmail;
  }
  if (ownerUid) {
    return cleanUid === ownerUid;
  }
  return false;
}

export function getGitHubDataRepoConfig(): { repo: string; branch: string } {
  let savedRepo = '';
  let savedBranch = '';
  try {
    const cfgPath = path.resolve(
      process.cwd(),
      'submissions_pending/github_repo_config.json'
    );
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed?.repo) savedRepo = String(parsed.repo).trim();
      if (parsed?.branch) savedBranch = String(parsed.branch).trim();
    }
  } catch {
    // ignore
  }
  const repo =
    String(
      process.env.GITHUB_REPO ||
        process.env.GITHUB_SUBMISSIONS_REPO ||
        process.env.GITHUB_PDF_REPO ||
        savedRepo ||
        DEFAULT_GITHUB_REPO
    ).trim() || DEFAULT_GITHUB_REPO;
  const branch =
    String(
      process.env.GITHUB_BRANCH ||
        process.env.GITHUB_PDF_BRANCH ||
        savedBranch ||
        'main'
    ).trim() || 'main';
  return { repo, branch };
}

export function isTursoConfigured(): boolean {
  const url = String(process.env.TURSO_DATABASE_URL || '').trim();
  return Boolean(url);
}

function getTursoClient(): Client {
  const url = String(process.env.TURSO_DATABASE_URL || '').trim();
  const authToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
  if (!url) {
    throw new Error(
      'TURSO_DATABASE_URL सेट गरिएको छैन। कृपया Vercel वा .env मा Turso Database URL र Auth Token राख्नुहोस्।'
    );
  }
  const key = `${url}::${authToken.slice(0, 8)}`;
  if (!cachedClient || cachedClientKey !== key) {
    cachedClient = createClient({
      url,
      ...(authToken ? { authToken } : {}),
    });
    cachedClientKey = key;
    schemaInitialized = false;
    schemaInitPromise = null;
  }
  return cachedClient;
}

export async function ensureTursoSchema(): Promise<Client> {
  const client = getTursoClient();
  if (schemaInitialized) return client;
  if (schemaInitPromise) {
    await schemaInitPromise;
    return client;
  }

  schemaInitPromise = (async () => {
    const statements: InStatement[] = [
      `CREATE TABLE IF NOT EXISTS admins (
        email TEXT PRIMARY KEY NOT NULL,
        uid TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'admin',
        added_by_email TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_admins_uid ON admins(uid)`,
      `CREATE TABLE IF NOT EXISTS pdf_summaries (
        doc_id TEXT PRIMARY KEY NOT NULL,
        pdf_path TEXT NOT NULL,
        pdf_name TEXT NOT NULL,
        folder_id TEXT NOT NULL DEFAULT '',
        folder_name TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'executive',
        language TEXT NOT NULL DEFAULT 'ne',
        document_title TEXT NOT NULL DEFAULT '',
        overview TEXT NOT NULL DEFAULT '',
        analyzed_range TEXT NOT NULL DEFAULT '',
        total_pages INTEGER NOT NULL DEFAULT 1,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        key_points_json TEXT NOT NULL DEFAULT '[]',
        important_sections_json TEXT NOT NULL DEFAULT '[]',
        compliance_json TEXT NOT NULL DEFAULT '[]',
        schedules_json TEXT NOT NULL DEFAULT '[]',
        input_method TEXT NOT NULL DEFAULT 'pdf-multimodal',
        model_used TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        updated_by_uid TEXT NOT NULL DEFAULT '',
        is_public INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_pdf_summaries_path ON pdf_summaries(pdf_path)`,
      `CREATE TABLE IF NOT EXISTS dafa_summaries (
        doc_id TEXT PRIMARY KEY NOT NULL,
        pdf_path TEXT NOT NULL,
        pdf_name TEXT NOT NULL,
        folder_id TEXT NOT NULL DEFAULT '',
        section_id TEXT NOT NULL DEFAULT '',
        title_name TEXT NOT NULL DEFAULT '',
        title_page TEXT NOT NULL DEFAULT '',
        record_type TEXT NOT NULL DEFAULT 'दफा',
        anusuchi_id TEXT NOT NULL DEFAULT '',
        anusuchi_title TEXT NOT NULL DEFAULT '',
        summary_nepali TEXT NOT NULL DEFAULT '',
        key_obligations_json TEXT NOT NULL DEFAULT '[]',
        model_used TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        updated_by_uid TEXT NOT NULL DEFAULT '',
        is_public INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dafa_summaries_path ON dafa_summaries(pdf_path)`,
      `CREATE TABLE IF NOT EXISTS pdf_metadata (
        path TEXT PRIMARY KEY NOT NULL,
        folder_id TEXT NOT NULL DEFAULT '',
        folder_name TEXT NOT NULL DEFAULT '',
        subfolder_id TEXT NOT NULL DEFAULT '',
        subfolder_name TEXT NOT NULL DEFAULT '',
        filename TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        category TEXT NOT NULL DEFAULT '',
        total_sections INTEGER NOT NULL DEFAULT 0,
        total_schedules INTEGER NOT NULL DEFAULT 0,
        total_rows INTEGER NOT NULL DEFAULT 0,
        description TEXT NOT NULL DEFAULT '',
        amendment_label TEXT NOT NULL DEFAULT '',
        issue_date_bs TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        submission_id TEXT NOT NULL DEFAULT '',
        submission_type TEXT NOT NULL DEFAULT 'new_pdf',
        approved_at_iso TEXT NOT NULL DEFAULT '',
        github_sha TEXT NOT NULL DEFAULT '',
        updated_by_uid TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ];
    for (const stmt of statements) {
      await client.execute(stmt);
    }
    schemaInitialized = true;
  })().catch(err => {
    schemaInitPromise = null;
    throw err;
  });

  await schemaInitPromise;
  return client;
}

function clampStr(val: unknown, maxLen: number): string {
  const s = String(val ?? '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function parseJsonArray<T = string>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function verifyFirebaseTokenAndResolveRole(
  authHeader: string | undefined
): Promise<VerifiedTursoUser> {
  const token = String(authHeader || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  if (!token || token.length < 20) {
    throw new Error('प्रमाणीकरण आवश्यक छ। कृपया पहिले Google Sign-In गर्नुहोस्।');
  }

  const cfg = readFirebaseConfigSafe();
  if (!cfg.apiKey) {
    throw new Error('Firebase कन्फिगरेसन (API Key) फेला परेन।');
  }

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    }
  );
  if (!lookupRes.ok) {
    throw new Error('अमान्य वा म्याद सकिएको लगइन टोकन। कृपया पुनः Sign-In गर्नुहोस्।');
  }

  const data = (await lookupRes.json()) as any;
  const fbUser = Array.isArray(data?.users) ? data.users[0] : null;
  if (!fbUser || !fbUser.localId || !fbUser.email) {
    throw new Error('प्रयोगकर्ता प्रमाणित हुन सकेन।');
  }
  if (!fbUser.emailVerified) {
    throw new Error('कृपया प्रमाणित Google इमेल खाता प्रयोग गर्नुहोस्।');
  }

  const uid = String(fbUser.localId).trim();
  const email = normalizeEmail(fbUser.email);
  const displayName = String(fbUser.displayName || 'प्रयोगकर्ता').slice(0, 120);
  const isOwner = isSingleOwnerMatch(email, uid);

  let isAdmin = false;
  let autoClaimedUid = false;

  if (!isOwner && isTursoConfigured()) {
    try {
      const client = await ensureTursoSchema();
      const rs = await client.execute({
        sql: `SELECT email, uid, role FROM admins WHERE uid = ? OR LOWER(email) = ? LIMIT 2`,
        args: [uid, email],
      });

      for (const row of rs.rows) {
        const rowEmail = normalizeEmail(row.email);
        const rowUid = String(row.uid || '').trim();

        if (rowUid && rowUid === uid) {
          isAdmin = true;
          // Keep email in sync if needed
          if (rowEmail !== email && email) {
            await client.execute({
              sql: `UPDATE admins SET email = ?, updated_at = ? WHERE uid = ?`,
              args: [email, new Date().toISOString(), uid],
            });
            void syncAdminsToGitHub();
          }
          break;
        }

        // First-login auto-UID claim when Owner pre-added Admin by Gmail only (empty UID)
        if (!rowUid && rowEmail === email) {
          const nowIso = new Date().toISOString();
          await client.execute({
            sql: `UPDATE admins SET uid = ?, updated_at = ? WHERE LOWER(email) = ? AND uid = ''`,
            args: [uid, nowIso, rowEmail],
          });
          isAdmin = true;
          autoClaimedUid = true;
          // Sync updated data/admins.json to GitHub immediately
          await syncAdminsToGitHub().catch(() => null);
          break;
        }
      }
    } catch {
      // Non-fatal lookup failure leaves isAdmin = false
    }
  } else if (!isOwner) {
    const fallbackAdmins = await readFallbackJsonFromGitHubOrLocal<{
      admins?: TursoAdminEntry[];
    }>('data/admins.json');
    if (Array.isArray(fallbackAdmins?.admins)) {
      const match = fallbackAdmins.admins.find(
        a => (a.uid && a.uid === uid) || (!a.uid && normalizeEmail(a.email) === email)
      );
      if (match) isAdmin = true;
    }
  }

  return {
    uid,
    email,
    emailVerified: true,
    displayName,
    isOwner,
    isAdmin,
    isAdminOrOwner: isOwner || isAdmin,
    autoClaimedUid,
  };
}

// ============================================================================
// GitHub Sync Helpers (data/admins.json & data/summaries.json)
// ============================================================================

async function commitJsonFileToGitHub(
  repoRelPath: string,
  payload: unknown,
  commitMessage: string
): Promise<GitHubSyncResult> {
  const { repo, branch } = getGitHubDataRepoConfig();
  const { token } = resolveGitHubToken();
  if (!token) {
    return {
      synced: false,
      path: repoRelPath,
      repo,
      branch,
      error: 'GITHUB_TOKEN सेट नभएकाले GitHub रिपो सिंक छोडियो।',
    };
  }

  const encodedPath = repoRelPath
    .split('/')
    .filter(Boolean)
    .map(s => encodeURIComponent(s))
    .join('/');
  const apiUrl = `https://api.github.com/repos/${repo}/contents/${encodedPath}`;
  const encodedContent = Buffer.from(
    `${JSON.stringify(payload, null, 2)}\n`,
    'utf8'
  ).toString('base64');

  const writeAttempt = async (): Promise<Response> => {
    let existingSha: string | undefined;
    const getRes = await fetchGitHubWithSmartAuth(
      `${apiUrl}?ref=${encodeURIComponent(branch)}`,
      { tokenOverride: token }
    );
    if (getRes.ok) {
      const existingJson = (await getRes.json()) as any;
      if (existingJson?.sha) existingSha = String(existingJson.sha);
    }

    return fetchGitHubWithSmartAuth(apiUrl, {
      method: 'PUT',
      tokenOverride: token,
      extraHeaders: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: commitMessage,
        content: encodedContent,
        branch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });
  };

  try {
    let putRes = await writeAttempt();
    if (putRes.status === 409) {
      // Retry once if SHA raced with another commit
      putRes = await writeAttempt();
    }
    if (!putRes.ok) {
      let apiMsg = '';
      try {
        const j = (await putRes.json()) as any;
        if (j?.message) apiMsg = ` (${j.message})`;
      } catch {
        // ignore
      }
      return {
        synced: false,
        path: repoRelPath,
        repo,
        branch,
        error: `GitHub सिंक HTTP ${putRes.status}${apiMsg}`,
      };
    }

    // Also update local workspace file when running in stateful Express/local dev
    try {
      const localPath = path.resolve(process.cwd(), repoRelPath);
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    } catch {
      // Read-only filesystem on Vercel serverless is expected
    }

    return {
      synced: true,
      path: repoRelPath,
      repo,
      branch,
    };
  } catch (err: any) {
    return {
      synced: false,
      path: repoRelPath,
      repo,
      branch,
      error: err?.message || 'GitHub सिंक गर्दा नेटवर्क त्रुटि भयो।',
    };
  }
}

async function readFallbackJsonFromGitHubOrLocal<T>(
  repoRelPath: string
): Promise<T | null> {
  try {
    const localPath = path.resolve(process.cwd(), repoRelPath);
    if (fs.existsSync(localPath)) {
      return JSON.parse(fs.readFileSync(localPath, 'utf8')) as T;
    }
  } catch {
    // ignore
  }

  try {
    const { repo, branch } = getGitHubDataRepoConfig();
    const { token } = resolveGitHubToken();
    const encodedPath = repoRelPath
      .split('/')
      .filter(Boolean)
      .map(s => encodeURIComponent(s))
      .join('/');
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const res = await fetchGitHubWithSmartAuth(apiUrl, { tokenOverride: token || undefined });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    if (json?.content) {
      const decoded = Buffer.from(String(json.content).replace(/\s+/g, ''), 'base64').toString('utf8');
      return JSON.parse(decoded) as T;
    }
    if (json?.download_url) {
      const rawRes = await fetch(String(json.download_url));
      if (rawRes.ok) return (await rawRes.json()) as T;
    }
  } catch {
    // ignore
  }
  return null;
}

// ============================================================================
// Admins CRUD (Turso + GitHub data/admins.json)
// ============================================================================

export async function listAdminsFromTurso(): Promise<TursoAdminEntry[]> {
  if (!isTursoConfigured()) return [];
  const client = await ensureTursoSchema();
  const rs = await client.execute(
    `SELECT email, uid, role, added_by_email, created_at, updated_at FROM admins ORDER BY created_at DESC`
  );
  return rs.rows.map(r => ({
    email: normalizeEmail(r.email),
    uid: String(r.uid || '').trim(),
    role: 'admin',
    addedByEmail: normalizeEmail(r.added_by_email),
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  }));
}

export async function syncAdminsToGitHub(
  commitMessage = 'Sync admins allowlist to data/admins.json'
): Promise<GitHubSyncResult> {
  const admins = await listAdminsFromTurso();
  const { ownerEmail } = getOwnerConfig();
  return commitJsonFileToGitHub(
    'data/admins.json',
    {
      updatedAt: new Date().toISOString(),
      ownerEmail,
      totalAdmins: admins.length,
      admins,
    },
    commitMessage
  );
}

export async function upsertAdminInTursoAndGitHub(params: {
  email: string;
  uid?: string;
  addedByEmail: string;
}): Promise<{
  admin: TursoAdminEntry;
  admins: TursoAdminEntry[];
  githubSync: GitHubSyncResult;
}> {
  const cleanEmail = clampStr(normalizeEmail(params.email), 254);
  const cleanUid = clampStr(String(params.uid || '').trim(), 128);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('कृपया मान्य Gmail / इमेल ठेगाना लेख्नुहोस्।');
  }
  if (cleanUid && !/^[a-zA-Z0-9_\-]{3,128}$/.test(cleanUid)) {
    throw new Error('अमान्य Firebase UID (अक्षर, अंक, _ वा - मात्र हुनुपर्छ)।');
  }

  const client = await ensureTursoSchema();
  const nowIso = new Date().toISOString();

  await client.execute({
    sql: `INSERT INTO admins (email, uid, role, added_by_email, created_at, updated_at)
          VALUES (?, ?, 'admin', ?, ?, ?)
          ON CONFLICT(email) DO UPDATE SET
            uid = CASE WHEN excluded.uid != '' THEN excluded.uid ELSE admins.uid END,
            added_by_email = excluded.added_by_email,
            updated_at = excluded.updated_at`,
    args: [cleanEmail, cleanUid, normalizeEmail(params.addedByEmail), nowIso, nowIso],
  });

  const admins = await listAdminsFromTurso();
  const admin = admins.find(a => a.email === cleanEmail) || {
    email: cleanEmail,
    uid: cleanUid,
    role: 'admin' as const,
    addedByEmail: normalizeEmail(params.addedByEmail),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const githubSync = await syncAdminsToGitHub(
    `Add/update admin (${cleanEmail}) in data/admins.json`
  );

  return { admin, admins, githubSync };
}

export async function migrateAdminsToTursoAndGitHub(params: {
  entries: Array<{ email?: string; uid?: string; createdAt?: string }>;
  addedByEmail: string;
}): Promise<{
  importedCount: number;
  admins: TursoAdminEntry[];
  githubSync: GitHubSyncResult;
}> {
  const client = await ensureTursoSchema();
  const nowIso = new Date().toISOString();
  const validEntries: Array<{ email: string; uid: string; createdAt: string }> = [];

  for (const raw of params.entries) {
    const email = clampStr(normalizeEmail(raw?.email), 254);
    const uid = clampStr(String(raw?.uid || '').trim(), 128);
    if (!email || !email.includes('@')) continue;
    if (uid && !/^[a-zA-Z0-9_\-]{3,128}$/.test(uid)) continue;
    const createdAt = raw?.createdAt ? clampStr(String(raw.createdAt), 64) : nowIso;
    validEntries.push({ email, uid, createdAt });
  }

  if (validEntries.length > 0) {
    const stmts: InStatement[] = validEntries.map(e => ({
      sql: `INSERT INTO admins (email, uid, role, added_by_email, created_at, updated_at)
            VALUES (?, ?, 'admin', ?, ?, ?)
            ON CONFLICT(email) DO UPDATE SET
              uid = CASE WHEN excluded.uid != '' THEN excluded.uid ELSE admins.uid END,
              updated_at = excluded.updated_at`,
      args: [e.email, e.uid, normalizeEmail(params.addedByEmail), e.createdAt, nowIso],
    }));
    await client.batch(stmts, 'write');
  }

  const admins = await listAdminsFromTurso();
  const githubSync = await syncAdminsToGitHub(
    `Migrate ${validEntries.length} admin(s) to data/admins.json`
  );
  return { importedCount: validEntries.length, admins, githubSync };
}

export async function removeAdminFromTursoAndGitHub(params: {
  email?: string;
  uid?: string;
}): Promise<{
  removedCount: number;
  admins: TursoAdminEntry[];
  githubSync: GitHubSyncResult;
}> {
  const cleanEmail = clampStr(normalizeEmail(params.email), 254);
  const cleanUid = clampStr(String(params.uid || '').trim(), 128);
  if (!cleanEmail && !cleanUid) {
    throw new Error('हटाउनका लागि Admin को Gmail वा UID आवश्यक छ।');
  }

  const client = await ensureTursoSchema();
  let removedCount = 0;
  if (cleanEmail && cleanUid) {
    const res = await client.execute({
      sql: `DELETE FROM admins WHERE LOWER(email) = ? OR uid = ?`,
      args: [cleanEmail, cleanUid],
    });
    removedCount = res.rowsAffected;
  } else if (cleanEmail) {
    const res = await client.execute({
      sql: `DELETE FROM admins WHERE LOWER(email) = ?`,
      args: [cleanEmail],
    });
    removedCount = res.rowsAffected;
  } else {
    const res = await client.execute({
      sql: `DELETE FROM admins WHERE uid = ?`,
      args: [cleanUid],
    });
    removedCount = res.rowsAffected;
  }

  const admins = await listAdminsFromTurso();
  const githubSync = await syncAdminsToGitHub(
    `Remove admin (${cleanEmail || cleanUid}) from data/admins.json`
  );
  return { removedCount, admins, githubSync };
}

// ============================================================================
// Summaries & PDF Metadata CRUD (Turso + GitHub data/summaries.json)
// ============================================================================

function rowToStoredPdfSummary(row: Record<string, any>): StoredPdfSummaryRecord {
  const modeRaw = String(row.mode || 'executive');
  const mode: PdfSummaryMode = ['executive', 'sections', 'compliance', 'page_range'].includes(
    modeRaw
  )
    ? (modeRaw as PdfSummaryMode)
    : 'executive';
  const langRaw = String(row.language || 'ne');
  const language: PdfSummaryLanguage = ['ne', 'en', 'bilingual'].includes(langRaw)
    ? (langRaw as PdfSummaryLanguage)
    : 'ne';
  const inputMethodRaw = String(row.input_method || 'pdf-multimodal');
  const inputMethod = ['pdf-multimodal', 'files-api', 'text-extracted'].includes(inputMethodRaw)
    ? (inputMethodRaw as 'pdf-multimodal' | 'files-api' | 'text-extracted')
    : 'pdf-multimodal';

  return {
    docId: String(row.doc_id || ''),
    isPublic: Number(row.is_public ?? 1) !== 0,
    pdfPath: String(row.pdf_path || ''),
    pdfName: String(row.pdf_name || ''),
    folderId: String(row.folder_id || ''),
    folderName: String(row.folder_name || ''),
    mode,
    language,
    documentTitle: String(row.document_title || ''),
    overview: String(row.overview || ''),
    analyzedRange: String(row.analyzed_range || 'पूरा कागजात'),
    totalPages: Math.max(1, Number(row.total_pages || 1)),
    fileSizeBytes: Math.max(0, Number(row.file_size_bytes || 0)),
    keyPoints: parseJsonArray<string>(row.key_points_json),
    importantSections: parseJsonArray<PdfSummarySectionItem>(row.important_sections_json),
    complianceAndDeadlines: parseJsonArray<string>(row.compliance_json),
    schedulesOverview: parseJsonArray<string>(row.schedules_json),
    inputMethod,
    modelUsed: String(row.model_used || 'gemini-4-hydrogen'),
    updatedByUid: String(row.updated_by_uid || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function rowToStoredDafaSummary(row: Record<string, any>): StoredDafaSummaryRecord {
  return {
    docId: String(row.doc_id || ''),
    isPublic: Number(row.is_public ?? 1) !== 0,
    pdfPath: String(row.pdf_path || ''),
    pdfName: String(row.pdf_name || ''),
    folderId: String(row.folder_id || ''),
    sectionId: String(row.section_id || ''),
    titleName: String(row.title_name || ''),
    titlePage: String(row.title_page || ''),
    recordType: String(row.record_type || 'दफा'),
    anusuchiId: String(row.anusuchi_id || ''),
    anusuchiTitle: String(row.anusuchi_title || ''),
    summaryNepali: String(row.summary_nepali || ''),
    keyObligations: parseJsonArray<string>(row.key_obligations_json),
    modelUsed: String(row.model_used || 'gemini-4-hydrogen'),
    updatedByUid: String(row.updated_by_uid || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function rowToPdfMetadata(row: Record<string, any>): TursoPdfMetadataRecord {
  return {
    path: String(row.path || ''),
    folderId: String(row.folder_id || ''),
    folderName: String(row.folder_name || ''),
    subfolderId: String(row.subfolder_id || ''),
    subfolderName: String(row.subfolder_name || ''),
    filename: String(row.filename || ''),
    size: Math.max(0, Number(row.size || 0)),
    category: String(row.category || ''),
    totalSections: Math.max(0, Number(row.total_sections || 0)),
    totalSchedules: Math.max(0, Number(row.total_schedules || 0)),
    totalRows: Math.max(0, Number(row.total_rows || 0)),
    description: String(row.description || ''),
    amendmentLabel: String(row.amendment_label || ''),
    issueDateBs: String(row.issue_date_bs || ''),
    sourceUrl: String(row.source_url || ''),
    submissionId: String(row.submission_id || ''),
    submissionType: row.submission_type === 'new_version' ? 'new_version' : 'new_pdf',
    approvedAtIso: String(row.approved_at_iso || ''),
    githubSha: String(row.github_sha || ''),
    updatedByUid: String(row.updated_by_uid || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
    repoSynced: true,
  };
}

export async function readAllSummariesFromTurso(options?: {
  type?: 'all' | 'pdf' | 'dafa' | 'metadata';
  docId?: string;
  pdfPath?: string;
}): Promise<{
  tursoConfigured: boolean;
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> {
  const type = options?.type || 'all';
  const docId = String(options?.docId || '').trim();
  const pdfPath = String(options?.pdfPath || '').trim();

  if (!isTursoConfigured()) {
    const fallback = await readFallbackJsonFromGitHubOrLocal<{
      pdfSummaries?: StoredPdfSummaryRecord[];
      dafaSummaries?: StoredDafaSummaryRecord[];
      pdfMetadata?: TursoPdfMetadataRecord[];
    }>('data/summaries.json');
    let pdfs = Array.isArray(fallback?.pdfSummaries) ? fallback.pdfSummaries : [];
    let dafas = Array.isArray(fallback?.dafaSummaries) ? fallback.dafaSummaries : [];
    let metas = Array.isArray(fallback?.pdfMetadata) ? fallback.pdfMetadata : [];
    if (docId) {
      pdfs = pdfs.filter(p => p.docId === docId);
      dafas = dafas.filter(d => d.docId === docId);
    }
    if (pdfPath) {
      pdfs = pdfs.filter(p => p.pdfPath === pdfPath);
      dafas = dafas.filter(d => d.pdfPath === pdfPath);
      metas = metas.filter(m => m.path === pdfPath);
    }
    return {
      tursoConfigured: false,
      pdfSummaries: type === 'dafa' || type === 'metadata' ? [] : pdfs,
      dafaSummaries: type === 'pdf' || type === 'metadata' ? [] : dafas,
      pdfMetadata: type === 'pdf' || type === 'dafa' ? [] : metas,
    };
  }

  const client = await ensureTursoSchema();
  let pdfSummaries: StoredPdfSummaryRecord[] = [];
  let dafaSummaries: StoredDafaSummaryRecord[] = [];
  let pdfMetadata: TursoPdfMetadataRecord[] = [];

  if (type === 'all' || type === 'pdf') {
    const rs = docId
      ? await client.execute({
          sql: `SELECT * FROM pdf_summaries WHERE doc_id = ? LIMIT 1`,
          args: [docId],
        })
      : pdfPath
        ? await client.execute({
            sql: `SELECT * FROM pdf_summaries WHERE pdf_path = ?`,
            args: [pdfPath],
          })
        : await client.execute(`SELECT * FROM pdf_summaries WHERE is_public = 1`);
    pdfSummaries = rs.rows.map(r => rowToStoredPdfSummary(r as Record<string, any>));
  }

  if (type === 'all' || type === 'dafa') {
    const rs = docId
      ? await client.execute({
          sql: `SELECT * FROM dafa_summaries WHERE doc_id = ? LIMIT 1`,
          args: [docId],
        })
      : pdfPath
        ? await client.execute({
            sql: `SELECT * FROM dafa_summaries WHERE pdf_path = ?`,
            args: [pdfPath],
          })
        : await client.execute(`SELECT * FROM dafa_summaries WHERE is_public = 1`);
    dafaSummaries = rs.rows.map(r => rowToStoredDafaSummary(r as Record<string, any>));
  }

  if (type === 'all' || type === 'metadata') {
    const rs = pdfPath
      ? await client.execute({
          sql: `SELECT * FROM pdf_metadata WHERE path = ? LIMIT 1`,
          args: [pdfPath],
        })
      : await client.execute(`SELECT * FROM pdf_metadata`);
    pdfMetadata = rs.rows.map(r => rowToPdfMetadata(r as Record<string, any>));
  }

  return {
    tursoConfigured: true,
    pdfSummaries,
    dafaSummaries,
    pdfMetadata,
  };
}

export async function syncSummariesToGitHub(
  commitMessage = 'Sync summaries & PDF metadata to data/summaries.json'
): Promise<GitHubSyncResult> {
  const all = await readAllSummariesFromTurso({ type: 'all' });
  return commitJsonFileToGitHub(
    'data/summaries.json',
    {
      updatedAt: new Date().toISOString(),
      source: 'Turso LibSQL + Nepal Legal Portal',
      totalPdfSummaries: all.pdfSummaries.length,
      totalDafaSummaries: all.dafaSummaries.length,
      totalPdfMetadata: all.pdfMetadata.length,
      pdfSummaries: all.pdfSummaries,
      dafaSummaries: all.dafaSummaries,
      pdfMetadata: all.pdfMetadata,
    },
    commitMessage
  );
}

function coerceIsoTimestamp(val: unknown, fallbackIso: string): string {
  if (!val) return fallbackIso;
  if (typeof val === 'string' && val.trim()) return val.trim().slice(0, 64);
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>;
    if (typeof obj.seconds === 'number') {
      return new Date(obj.seconds * 1000).toISOString();
    }
    if (typeof obj._seconds === 'number') {
      return new Date(obj._seconds * 1000).toISOString();
    }
  }
  return fallbackIso;
}

export async function upsertSummariesAndMetadataToTursoAndGitHub(params: {
  actorUid: string;
  pdfSummaries?: Array<Partial<StoredPdfSummaryRecord>>;
  dafaSummaries?: Array<Partial<StoredDafaSummaryRecord & DafaSummaryItem>>;
  pdfMetadata?: Array<Partial<TursoPdfMetadataRecord>>;
  skipGitHubSync?: boolean;
  commitMessage?: string;
}): Promise<{
  savedPdfCount: number;
  savedDafaCount: number;
  savedMetadataCount: number;
  savedPdfs: StoredPdfSummaryRecord[];
  savedDafas: StoredDafaSummaryRecord[];
  savedMetadata: TursoPdfMetadataRecord[];
  githubSync?: GitHubSyncResult;
}> {
  const client = await ensureTursoSchema();
  const nowIso = new Date().toISOString();
  const actorUid = clampStr(params.actorUid, 128);

  const savedPdfs: StoredPdfSummaryRecord[] = [];
  const pdfStmts: InStatement[] = [];
  for (const raw of params.pdfSummaries || []) {
    const docId = clampStr(raw?.docId, 128);
    const pdfPath = clampStr(raw?.pdfPath, 500);
    if (!docId || !/^[a-zA-Z0-9_\-]{3,128}$/.test(docId) || !pdfPath) continue;

    const modeRaw = String(raw?.mode || 'executive');
    const mode: PdfSummaryMode = ['executive', 'sections', 'compliance', 'page_range'].includes(
      modeRaw
    )
      ? (modeRaw as PdfSummaryMode)
      : 'executive';
    const langRaw = String(raw?.language || 'ne');
    const language: PdfSummaryLanguage = ['ne', 'en', 'bilingual'].includes(langRaw)
      ? (langRaw as PdfSummaryLanguage)
      : 'ne';
    const inputMethodRaw = String(raw?.inputMethod || 'pdf-multimodal');
    const inputMethod = ['pdf-multimodal', 'files-api', 'text-extracted'].includes(
      inputMethodRaw
    )
      ? (inputMethodRaw as 'pdf-multimodal' | 'files-api' | 'text-extracted')
      : 'pdf-multimodal';

    const rec: StoredPdfSummaryRecord = {
      docId,
      isPublic: raw?.isPublic !== false,
      pdfPath,
      pdfName: clampStr(raw?.pdfName || pdfPath.split('/').pop() || 'document.pdf', 300),
      folderId: clampStr(raw?.folderId, 30),
      folderName: clampStr(raw?.folderName, 200),
      mode,
      language,
      analyzedRange: clampStr(raw?.analyzedRange || 'पूरा कागजात', 150),
      totalPages: Math.max(1, Math.min(10000, Math.trunc(Number(raw?.totalPages) || 1))),
      fileSizeBytes: Math.max(0, Math.min(200000000, Math.trunc(Number(raw?.fileSizeBytes) || 0))),
      documentTitle: clampStr(raw?.documentTitle || raw?.pdfName || 'कानुनी कागजात', 500),
      overview: clampStr(raw?.overview || 'सारांश उपलब्ध छ।', 20000),
      keyPoints: (Array.isArray(raw?.keyPoints) ? raw.keyPoints : [])
        .slice(0, 40)
        .map(s => clampStr(s, 1000)),
      importantSections: (Array.isArray(raw?.importantSections) ? raw.importantSections : [])
        .slice(0, 60)
        .map(sec => ({
          reference: clampStr(sec?.reference, 120),
          title: clampStr(sec?.title, 300),
          summary: clampStr(sec?.summary, 1500),
          page: clampStr(sec?.page, 30),
        })),
      complianceAndDeadlines: (
        Array.isArray(raw?.complianceAndDeadlines) ? raw.complianceAndDeadlines : []
      )
        .slice(0, 40)
        .map(s => clampStr(s, 1000)),
      schedulesOverview: (Array.isArray(raw?.schedulesOverview) ? raw.schedulesOverview : [])
        .slice(0, 40)
        .map(s => clampStr(s, 1000)),
      inputMethod,
      modelUsed: clampStr(raw?.modelUsed || 'gemini-4-hydrogen', 100),
      updatedByUid: clampStr(raw?.updatedByUid || actorUid, 128),
      createdAt: coerceIsoTimestamp(raw?.createdAt, nowIso),
      updatedAt: coerceIsoTimestamp(raw?.updatedAt, nowIso),
    };

    savedPdfs.push(rec);
    pdfStmts.push({
      sql: `INSERT INTO pdf_summaries (
              doc_id, pdf_path, pdf_name, folder_id, folder_name, mode, language,
              document_title, overview, analyzed_range, total_pages, file_size_bytes,
              key_points_json, important_sections_json, compliance_json, schedules_json,
              input_method, model_used, updated_by_uid, is_public, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(doc_id) DO UPDATE SET
              pdf_path = excluded.pdf_path,
              pdf_name = excluded.pdf_name,
              folder_id = excluded.folder_id,
              folder_name = excluded.folder_name,
              mode = excluded.mode,
              language = excluded.language,
              document_title = excluded.document_title,
              overview = excluded.overview,
              analyzed_range = excluded.analyzed_range,
              total_pages = excluded.total_pages,
              file_size_bytes = excluded.file_size_bytes,
              key_points_json = excluded.key_points_json,
              important_sections_json = excluded.important_sections_json,
              compliance_json = excluded.compliance_json,
              schedules_json = excluded.schedules_json,
              input_method = excluded.input_method,
              model_used = excluded.model_used,
              updated_by_uid = excluded.updated_by_uid,
              is_public = excluded.is_public,
              updated_at = excluded.updated_at`,
      args: [
        rec.docId,
        rec.pdfPath,
        rec.pdfName,
        rec.folderId,
        rec.folderName,
        rec.mode,
        rec.language,
        rec.documentTitle,
        rec.overview,
        rec.analyzedRange,
        rec.totalPages,
        rec.fileSizeBytes,
        JSON.stringify(rec.keyPoints),
        JSON.stringify(rec.importantSections),
        JSON.stringify(rec.complianceAndDeadlines),
        JSON.stringify(rec.schedulesOverview),
        rec.inputMethod,
        rec.modelUsed,
        rec.updatedByUid,
        rec.isPublic ? 1 : 0,
        String(rec.createdAt),
        nowIso,
      ],
    });
  }

  const savedDafas: StoredDafaSummaryRecord[] = [];
  const dafaStmts: InStatement[] = [];
  for (const raw of params.dafaSummaries || []) {
    const docId = clampStr(raw?.docId, 128);
    const pdfPath = clampStr(raw?.pdfPath, 500);
    if (!docId || !/^[a-zA-Z0-9_\-]{3,128}$/.test(docId) || !pdfPath) continue;

    const rec: StoredDafaSummaryRecord = {
      docId,
      isPublic: raw?.isPublic !== false,
      pdfPath,
      pdfName: clampStr(raw?.pdfName || pdfPath.split('/').pop() || 'document.pdf', 300),
      folderId: clampStr(raw?.folderId, 30),
      sectionId: clampStr(raw?.sectionId, 120),
      titleName: clampStr(raw?.titleName, 600),
      titlePage: clampStr(raw?.titlePage, 30),
      recordType: clampStr(raw?.recordType || 'दफा', 60),
      anusuchiId: clampStr(raw?.anusuchiId, 120),
      anusuchiTitle: clampStr(raw?.anusuchiTitle, 600),
      summaryNepali: clampStr(raw?.summaryNepali || 'सारांश उपलब्ध छ।', 5000),
      keyObligations: (Array.isArray(raw?.keyObligations) ? raw.keyObligations : [])
        .slice(0, 20)
        .map(s => clampStr(s, 500)),
      modelUsed: clampStr(raw?.modelUsed || 'gemini-4-hydrogen', 100),
      updatedByUid: clampStr(raw?.updatedByUid || actorUid, 128),
      createdAt: coerceIsoTimestamp(raw?.createdAt, nowIso),
      updatedAt: coerceIsoTimestamp(raw?.updatedAt, nowIso),
    };

    savedDafas.push(rec);
    dafaStmts.push({
      sql: `INSERT INTO dafa_summaries (
              doc_id, pdf_path, pdf_name, folder_id, section_id, title_name, title_page,
              record_type, anusuchi_id, anusuchi_title, summary_nepali, key_obligations_json,
              model_used, updated_by_uid, is_public, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(doc_id) DO UPDATE SET
              pdf_path = excluded.pdf_path,
              pdf_name = excluded.pdf_name,
              folder_id = excluded.folder_id,
              section_id = excluded.section_id,
              title_name = excluded.title_name,
              title_page = excluded.title_page,
              record_type = excluded.record_type,
              anusuchi_id = excluded.anusuchi_id,
              anusuchi_title = excluded.anusuchi_title,
              summary_nepali = excluded.summary_nepali,
              key_obligations_json = excluded.key_obligations_json,
              model_used = excluded.model_used,
              updated_by_uid = excluded.updated_by_uid,
              is_public = excluded.is_public,
              updated_at = excluded.updated_at`,
      args: [
        rec.docId,
        rec.pdfPath,
        rec.pdfName,
        rec.folderId,
        rec.sectionId,
        rec.titleName,
        rec.titlePage,
        rec.recordType,
        rec.anusuchiId,
        rec.anusuchiTitle,
        rec.summaryNepali,
        JSON.stringify(rec.keyObligations),
        rec.modelUsed,
        rec.updatedByUid,
        rec.isPublic ? 1 : 0,
        String(rec.createdAt),
        nowIso,
      ],
    });
  }

  const savedMetadata: TursoPdfMetadataRecord[] = [];
  const metaStmts: InStatement[] = [];
  for (const raw of params.pdfMetadata || []) {
    const pPath = clampStr(raw?.path, 500);
    if (!pPath) continue;
    const rec: TursoPdfMetadataRecord = {
      path: pPath,
      folderId: clampStr(raw?.folderId, 30),
      folderName: clampStr(raw?.folderName, 200),
      subfolderId: clampStr(raw?.subfolderId, 30),
      subfolderName: clampStr(raw?.subfolderName, 200),
      filename: clampStr(raw?.filename || pPath.split('/').pop() || 'document.pdf', 300),
      size: Math.max(0, Math.trunc(Number(raw?.size) || 0)),
      category: clampStr(raw?.category || raw?.folderName, 200),
      totalSections: Math.max(0, Math.trunc(Number(raw?.totalSections) || 0)),
      totalSchedules: Math.max(0, Math.trunc(Number(raw?.totalSchedules) || 0)),
      totalRows: Math.max(0, Math.trunc(Number(raw?.totalRows) || 0)),
      description: clampStr(raw?.description, 2000),
      amendmentLabel: clampStr(raw?.amendmentLabel, 120),
      issueDateBs: clampStr(raw?.issueDateBs, 30),
      sourceUrl: clampStr(raw?.sourceUrl, 1000),
      submissionId: clampStr(raw?.submissionId, 128),
      submissionType: raw?.submissionType === 'new_version' ? 'new_version' : 'new_pdf',
      approvedAtIso: clampStr(raw?.approvedAtIso, 64),
      githubSha: clampStr(raw?.githubSha, 128),
      updatedByUid: clampStr(raw?.updatedByUid || actorUid, 128),
      createdAt: coerceIsoTimestamp(raw?.createdAt, nowIso),
      updatedAt: coerceIsoTimestamp(raw?.updatedAt, nowIso),
      repoSynced: true,
    };
    savedMetadata.push(rec);
    metaStmts.push({
      sql: `INSERT INTO pdf_metadata (
              path, folder_id, folder_name, subfolder_id, subfolder_name, filename,
              size, category, total_sections, total_schedules, total_rows,
              description, amendment_label, issue_date_bs, source_url, submission_id,
              submission_type, approved_at_iso, github_sha, updated_by_uid, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
              folder_id = excluded.folder_id,
              folder_name = excluded.folder_name,
              subfolder_id = excluded.subfolder_id,
              subfolder_name = excluded.subfolder_name,
              filename = excluded.filename,
              size = excluded.size,
              category = excluded.category,
              total_sections = excluded.total_sections,
              total_schedules = excluded.total_schedules,
              total_rows = excluded.total_rows,
              description = CASE WHEN excluded.description != '' THEN excluded.description ELSE pdf_metadata.description END,
              amendment_label = excluded.amendment_label,
              issue_date_bs = excluded.issue_date_bs,
              source_url = excluded.source_url,
              submission_id = excluded.submission_id,
              submission_type = excluded.submission_type,
              approved_at_iso = excluded.approved_at_iso,
              github_sha = CASE WHEN excluded.github_sha != '' THEN excluded.github_sha ELSE pdf_metadata.github_sha END,
              updated_by_uid = excluded.updated_by_uid,
              updated_at = excluded.updated_at`,
      args: [
        rec.path,
        rec.folderId,
        rec.folderName,
        rec.subfolderId,
        rec.subfolderName,
        rec.filename,
        rec.size,
        rec.category,
        rec.totalSections,
        rec.totalSchedules,
        rec.totalRows,
        rec.description || '',
        rec.amendmentLabel || '',
        rec.issueDateBs || '',
        rec.sourceUrl || '',
        rec.submissionId || '',
        rec.submissionType || 'new_pdf',
        rec.approvedAtIso || '',
        rec.githubSha || '',
        rec.updatedByUid || actorUid,
        String(rec.createdAt),
        nowIso,
      ],
    });
  }

  const allStmts = [...pdfStmts, ...dafaStmts, ...metaStmts];
  const CHUNK_SIZE = 80;
  for (let i = 0; i < allStmts.length; i += CHUNK_SIZE) {
    await client.batch(allStmts.slice(i, i + CHUNK_SIZE), 'write');
  }

  let githubSync: GitHubSyncResult | undefined;
  if (!params.skipGitHubSync && allStmts.length > 0) {
    githubSync = await syncSummariesToGitHub(
      params.commitMessage ||
        `Update data/summaries.json (PDF: ${savedPdfs.length}, Dafa: ${savedDafas.length}, Meta: ${savedMetadata.length})`
    );
  }

  return {
    savedPdfCount: savedPdfs.length,
    savedDafaCount: savedDafas.length,
    savedMetadataCount: savedMetadata.length,
    savedPdfs,
    savedDafas,
    savedMetadata,
    githubSync,
  };
}

export async function deleteSummaryOrMetadataFromTursoAndGitHub(params: {
  targetType: 'pdf' | 'dafa' | 'metadata' | 'pdf_all';
  docId?: string;
  pdfPath?: string;
}): Promise<{
  deletedCount: number;
  githubSync: GitHubSyncResult;
}> {
  const client = await ensureTursoSchema();
  const docId = clampStr(params.docId, 128);
  const pdfPath = clampStr(params.pdfPath, 500);
  let deletedCount = 0;

  if (params.targetType === 'pdf' && docId) {
    const res = await client.execute({
      sql: `DELETE FROM pdf_summaries WHERE doc_id = ?`,
      args: [docId],
    });
    deletedCount = res.rowsAffected;
  } else if (params.targetType === 'dafa' && docId) {
    const res = await client.execute({
      sql: `DELETE FROM dafa_summaries WHERE doc_id = ?`,
      args: [docId],
    });
    deletedCount = res.rowsAffected;
  } else if (params.targetType === 'metadata' && pdfPath) {
    const res = await client.execute({
      sql: `DELETE FROM pdf_metadata WHERE path = ?`,
      args: [pdfPath],
    });
    deletedCount = res.rowsAffected;
  } else if (params.targetType === 'pdf_all' && pdfPath) {
    const r1 = await client.execute({
      sql: `DELETE FROM pdf_summaries WHERE pdf_path = ?`,
      args: [pdfPath],
    });
    const r2 = await client.execute({
      sql: `DELETE FROM dafa_summaries WHERE pdf_path = ?`,
      args: [pdfPath],
    });
    const r3 = await client.execute({
      sql: `DELETE FROM pdf_metadata WHERE path = ?`,
      args: [pdfPath],
    });
    deletedCount = r1.rowsAffected + r2.rowsAffected + r3.rowsAffected;
  } else {
    throw new Error('डिलिट गर्नको लागि मान्य targetType र docId/pdfPath आवश्यक छ।');
  }

  const githubSync = await syncSummariesToGitHub(
    `Delete ${params.targetType} (${docId || pdfPath}) from data/summaries.json`
  );

  return { deletedCount, githubSync };
}
