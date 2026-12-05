import { auth } from '../firebase';
import type {
  ApprovedRepoDocumentEntry,
  DafaSummaryItem,
  DocumentSummary,
  LegalRow,
  PdfSummaryLanguage,
  PdfSummaryMode,
  PdfSummaryResult,
  PdfUpdafaInventoryRecord,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';
import { canonicalPdfKey } from '../utils/urlUtils';
import {
  idbGet,
  idbSet,
  type CachedCollectionPayload,
} from '../utils/indexedDbCache';
import { safeFetchJson } from '../utils/safeFetchJson';
import {
  buildDafaSummaryDocId,
  buildPdfSummaryDocId,
} from '../utils/summaryDocIds';

export interface ClientAuthRoleState {
  uid: string;
  email: string;
  displayName: string;
  isOwner: boolean;
  isAdmin: boolean;
  isAdminOrOwner: boolean;
  autoClaimedUid: boolean;
  tursoConfigured: boolean;
  ownerEmail?: string;
  ownerUidConfigured?: boolean;
  ownerEmailHint?: string;
  ownerSource?: string;
  githubRepo?: string;
  admins?: AdminDirectoryEntry[];
}

export interface AdminDirectoryEntry {
  email: string;
  uid: string;
  role?: 'admin';
  addedByEmail?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TursoPdfMetadataRecord extends ApprovedRepoDocumentEntry {
  description?: string;
  updatedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

const PDF_CACHE_TTL_MS = 10 * 60 * 1000;
const DAFA_CACHE_TTL_MS = 30 * 60 * 1000;
const IDB_PDF_CACHE_KEY = 'turso_pdf_summaries_v1';
const IDB_DAFA_CACHE_KEY = 'turso_dafa_summaries_v1';
const IDB_META_CACHE_KEY = 'turso_pdf_metadata_v1';
const IDB_UPDAFA_INV_CACHE_KEY = 'turso_updafa_inventory_v1';

let currentRoleState: ClientAuthRoleState | null = null;
let lastAuthRoleError = '';
let inFlightRoleFetch: { uid: string; promise: Promise<ClientAuthRoleState | null> } | null = null;

export function setClientAuthRole(state: ClientAuthRoleState | null): void {
  currentRoleState = state;
}

export function clearClientAuthRole(): void {
  currentRoleState = null;
  lastAuthRoleError = '';
  inFlightRoleFetch = null;
}

export function getLastAuthRoleError(): string {
  return lastAuthRoleError;
}

export function getClientAuthRole(): ClientAuthRoleState | null {
  return currentRoleState;
}

export function isCurrentUserOwner(uid?: string | null): boolean {
  if (!currentRoleState || !currentRoleState.isOwner) return false;
  if (uid && currentRoleState.uid !== uid) return false;
  return true;
}

export function isCurrentUserAdminOrOwner(uid?: string | null): boolean {
  if (!currentRoleState || !currentRoleState.isAdminOrOwner) return false;
  if (uid && currentRoleState.uid !== uid) return false;
  return true;
}

export async function fetchAuthRoleFromServer(
  userOverride?: {
    uid: string;
    email?: string | null;
    emailVerified?: boolean | null;
    getIdToken: (forceRefresh?: boolean) => Promise<string>;
  } | null,
  forceRefresh = false
): Promise<ClientAuthRoleState | null> {
  const user = userOverride ?? auth.currentUser;
  if (!user) {
    clearClientAuthRole();
    return null;
  }
  if (!user.emailVerified) {
    clearClientAuthRole();
    lastAuthRoleError =
      'तपाईंको Google खाताको इमेल प्रमाणित (Verified) नभएकोले एडमिन फोल्डर खोल्न सकिएन।';
    return null;
  }

  if (!forceRefresh && inFlightRoleFetch && inFlightRoleFetch.uid === user.uid) {
    return inFlightRoleFetch.promise;
  }

  const runPromise = (async (): Promise<ClientAuthRoleState | null> => {
    try {
      let idToken = await user.getIdToken(forceRefresh);
      let resp = await safeFetchJson('/api/admins', {
        headers: { Authorization: `Bearer ${idToken}` },
      });

      if ((!resp.ok || !resp.data?.success) && resp.status === 401) {
        try {
          idToken = await user.getIdToken(true);
          resp = await safeFetchJson('/api/admins', {
            headers: { Authorization: `Bearer ${idToken}` },
          });
        } catch {
          // ignore forced refresh failure and report below
        }
      }

      const { ok, status, data } = resp;
      if (!ok || !data?.success) {
        clearClientAuthRole();
        const serverErr = String(data?.error || '').trim();
        lastAuthRoleError =
          serverErr ||
          (status === 404
            ? 'सर्भरमा /api/admins रूट भेटिएन (Vercel मा नयाँ बिल्ड/रिडिप्लोय आवश्यक छ)।'
            : status >= 500
            ? `सर्भरमा /api/admins त्रुटि (HTTP ${status}) — Vercel Environment Variables र Function Logs जाँच गर्नुहोस्।`
            : `एडमिन/ओनर भूमिका प्रमाणित हुन सकेन (HTTP ${status || 0})।`);
        return null;
      }

      lastAuthRoleError = '';
      const roleState: ClientAuthRoleState = {
        uid: String(data.uid || user.uid),
        email: String(data.email || user.email || '').toLowerCase(),
        displayName: String(data.displayName || ''),
        isOwner: Boolean(data.isOwner),
        isAdmin: Boolean(data.isAdmin),
        isAdminOrOwner: Boolean(data.isAdminOrOwner),
        autoClaimedUid: Boolean(data.autoClaimedUid),
        tursoConfigured: Boolean(data.tursoConfigured),
        ownerEmail: data.ownerEmail ? String(data.ownerEmail) : undefined,
        ownerUidConfigured: Boolean(data.ownerUidConfigured),
        ownerEmailHint: data.ownerEmailHint ? String(data.ownerEmailHint) : undefined,
        ownerSource: data.ownerSource ? String(data.ownerSource) : undefined,
        githubRepo: data.githubRepo ? String(data.githubRepo) : undefined,
        admins: Array.isArray(data.admins) ? data.admins : undefined,
      };
      setClientAuthRole(roleState);
      return roleState;
    } catch (err: any) {
      clearClientAuthRole();
      lastAuthRoleError =
        String(err?.message || '').trim() ||
        'सर्भरसँग जडान हुन नसकेकोले एडमिन भूमिका जाँच असफल भयो।';
      return null;
    } finally {
      if (inFlightRoleFetch?.uid === user.uid) {
        inFlightRoleFetch = null;
      }
    }
  })();

  inFlightRoleFetch = { uid: user.uid, promise: runPromise };
  return runPromise;
}

export async function addAdminViaServer(params: {
  email: string;
  uid?: string;
}): Promise<{
  admin: AdminDirectoryEntry;
  admins: AdminDirectoryEntry[];
  messageNe: string;
  githubSynced: boolean;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('कृपया पहिले Owner खाताबाट Google Sign-In गर्नुहोस्।');
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/admins', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      email: params.email.trim(),
      uid: params.uid?.trim() || '',
    }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'एडमिन थप्न सकिएन।');
  }
  return {
    admin: data.admin,
    admins: Array.isArray(data.admins) ? data.admins : [],
    messageNe: String(data.messageNe || 'एडमिन थपियो।'),
    githubSynced: Boolean(data.githubSync?.synced),
  };
}

export async function removeAdminViaServer(params: {
  email?: string;
  uid?: string;
}): Promise<{
  admins: AdminDirectoryEntry[];
  messageNe: string;
  githubSynced: boolean;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('कृपया पहिले Owner खाताबाट Google Sign-In गर्नुहोस्।');
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/admins', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      email: params.email?.trim() || '',
      uid: params.uid?.trim() || '',
    }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'एडमिन हटाउन सकिएन।');
  }
  return {
    admins: Array.isArray(data.admins) ? data.admins : [],
    messageNe: String(data.messageNe || 'एडमिन हटाइयो।'),
    githubSynced: Boolean(data.githubSync?.synced),
  };
}

export async function migrateAdminsViaServer(
  entries: Array<{ email?: string; uid?: string; createdAt?: unknown }>
): Promise<{
  importedCount: number;
  admins: AdminDirectoryEntry[];
  githubSynced: boolean;
  githubError?: string;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('कृपया पहिले Owner खाताबाट Google Sign-In गर्नुहोस्।');
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/admins', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      mode: 'migrate',
      admins: entries,
    }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'Admin सूची माइग्रेट गर्न सकिएन।');
  }
  return {
    importedCount: Number(data.importedCount || 0),
    admins: Array.isArray(data.admins) ? data.admins : [],
    githubSynced: Boolean(data.githubSync?.synced),
    githubError: data.githubSync?.error,
  };
}

// ============================================================================
// Summaries & PDF Metadata Reads (Turso API + IndexedDB SWR Cache)
// ============================================================================

function mergeByDocId<T extends { docId: string }>(...lists: T[][]): T[] {
  const map = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      if (item && item.docId) {
        map.set(item.docId, item);
      }
    }
  }
  return Array.from(map.values());
}

async function upsertCachedCollectionRecords<T extends { docId: string }>(
  cacheKey: string,
  newRecords: T[]
): Promise<void> {
  if (newRecords.length === 0) return;
  try {
    const existing = await idbGet<CachedCollectionPayload<T>>(cacheKey);
    const merged = mergeByDocId(existing?.records || [], newRecords);
    await idbSet<CachedCollectionPayload<T>>(cacheKey, {
      records: merged,
      fetchedAt: existing?.fetchedAt || Date.now(),
    });
  } catch {
    // Non-fatal client cache error
  }
}

async function removeCachedCollectionRecord(cacheKey: string, docId: string): Promise<void> {
  if (!docId) return;
  try {
    const existing = await idbGet<CachedCollectionPayload<{ docId: string }>>(cacheKey);
    if (!existing?.records) return;
    await idbSet(cacheKey, {
      records: existing.records.filter(r => r.docId !== docId),
      fetchedAt: existing.fetchedAt,
    });
  } catch {
    // ignore
  }
}

let allSyncInFlight: Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> | null = null;

async function fetchSummariesBundleFromServer(forceFresh = false): Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> {
  if (allSyncInFlight && !forceFresh) return allSyncInFlight;
  const run = (async () => {
    let pdfSummaries: StoredPdfSummaryRecord[] = [];
    let dafaSummaries: StoredDafaSummaryRecord[] = [];
    let pdfMetadata: TursoPdfMetadataRecord[] = [];
    let loadedFromFastStatic = false;

    if (!forceFresh && typeof window !== 'undefined') {
      try {
        const staticRes = await fetch('/data/summaries.json', {
          headers: { Accept: 'application/json' },
        });
        if (staticRes.ok) {
          const contentType = staticRes.headers.get('content-type') || '';
          if (contentType.includes('application/json') || contentType.includes('text/plain')) {
            const staticJson = (await staticRes.json()) as any;
            const sPdfs = Array.isArray(staticJson?.pdfSummaries)
              ? (staticJson.pdfSummaries as StoredPdfSummaryRecord[])
              : [];
            const sDafas = Array.isArray(staticJson?.dafaSummaries)
              ? (staticJson.dafaSummaries as StoredDafaSummaryRecord[])
              : [];
            const sMetas = Array.isArray(staticJson?.pdfMetadata)
              ? (staticJson.pdfMetadata as TursoPdfMetadataRecord[])
              : [];
            if (sPdfs.length > 0 || sDafas.length > 0 || sMetas.length > 0) {
              pdfSummaries = sPdfs;
              dafaSummaries = sDafas;
              pdfMetadata = sMetas;
              loadedFromFastStatic = true;
            }
          }
        }
      } catch {
        // Ignore missing static /data/summaries.json and fall back to Turso API
      }
    }

    if (!loadedFromFastStatic) {
      const url = forceFresh ? '/api/get-summaries?type=all&fresh=1' : '/api/get-summaries?type=all';
      const { ok, data } = await safeFetchJson(url);
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Turso सारांश लोड गर्न सकिएन।');
      }
      pdfSummaries = Array.isArray(data.pdfSummaries)
        ? (data.pdfSummaries as StoredPdfSummaryRecord[])
        : [];
      dafaSummaries = Array.isArray(data.dafaSummaries)
        ? (data.dafaSummaries as StoredDafaSummaryRecord[])
        : [];
      pdfMetadata = Array.isArray(data.pdfMetadata)
        ? (data.pdfMetadata as TursoPdfMetadataRecord[])
        : [];
    } else {
      // Quietly refresh from Turso in background so newer edits appear smoothly
      void safeFetchJson('/api/get-summaries?type=all')
        .then(async ({ ok, data }) => {
          if (!ok || !data?.success) return;
          const freshPdfs = Array.isArray(data.pdfSummaries)
            ? (data.pdfSummaries as StoredPdfSummaryRecord[])
            : [];
          const freshDafas = Array.isArray(data.dafaSummaries)
            ? (data.dafaSummaries as StoredDafaSummaryRecord[])
            : [];
          const freshMetas = Array.isArray(data.pdfMetadata)
            ? (data.pdfMetadata as TursoPdfMetadataRecord[])
            : [];
          const ts = Date.now();
          await Promise.all([
            idbSet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY, {
              records: freshPdfs,
              fetchedAt: ts,
            }),
            idbSet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY, {
              records: freshDafas,
              fetchedAt: ts,
            }),
            idbSet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY, {
              records: freshMetas,
              fetchedAt: ts,
            }),
          ]).catch(() => null);
        })
        .catch(() => null);
    }

    const now = Date.now();
    await Promise.all([
      idbSet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY, {
        records: pdfSummaries,
        fetchedAt: now,
      }),
      idbSet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY, {
        records: dafaSummaries,
        fetchedAt: now,
      }),
      idbSet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY, {
        records: pdfMetadata,
        fetchedAt: now,
      }),
    ]).catch(() => null);

    return { pdfSummaries, dafaSummaries, pdfMetadata };
  })().finally(() => {
    allSyncInFlight = null;
  });

  allSyncInFlight = run;
  return run;
}

export async function getCachedPdfSummary(
  docId: string
): Promise<StoredPdfSummaryRecord | null> {
  if (!docId) return null;
  try {
    const cachedIdb = await idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY);
    const localHit = cachedIdb?.records?.find(r => r.docId === docId);
    if (localHit) return localHit;
  } catch {
    // ignore
  }
  try {
    const { ok, data } = await safeFetchJson(
      `/api/get-summaries?type=pdf&docId=${encodeURIComponent(docId)}`
    );
    if (ok && data?.success && Array.isArray(data.pdfSummaries) && data.pdfSummaries[0]) {
      return data.pdfSummaries[0] as StoredPdfSummaryRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getCachedDafaSummary(
  dafaId: string
): Promise<StoredDafaSummaryRecord | null> {
  if (!dafaId) return null;
  try {
    const cachedIdb = await idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY);
    const localHit = cachedIdb?.records?.find(r => r.docId === dafaId);
    if (localHit) return localHit;
  } catch {
    // ignore
  }
  try {
    const { ok, data } = await safeFetchJson(
      `/api/get-summaries?type=dafa&docId=${encodeURIComponent(dafaId)}`
    );
    if (ok && data?.success && Array.isArray(data.dafaSummaries) && data.dafaSummaries[0]) {
      return data.dafaSummaries[0] as StoredDafaSummaryRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export async function listAllCachedPdfSummaries(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (records: StoredPdfSummaryRecord[]) => void;
}): Promise<StoredPdfSummaryRecord[]> {
  const cachedIdb = await idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY);
  const hasCached = Boolean(cachedIdb && Array.isArray(cachedIdb.records));
  const isFresh = Boolean(
    hasCached && cachedIdb && Date.now() - cachedIdb.fetchedAt < PDF_CACHE_TTL_MS
  );

  if (!options?.forceRefresh && hasCached && cachedIdb?.records && cachedIdb.records.length > 0) {
    if (!isFresh) {
      void fetchSummariesBundleFromServer(false)
        .then(fresh => {
          options?.onBackgroundUpdate?.(fresh.pdfSummaries);
        })
        .catch(() => null);
    }
    return cachedIdb.records;
  }

  try {
    const bundle = await fetchSummariesBundleFromServer(Boolean(options?.forceRefresh));
    return bundle.pdfSummaries;
  } catch {
    return cachedIdb?.records || [];
  }
}

export async function listAllCachedDafaSummaries(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (records: StoredDafaSummaryRecord[]) => void;
}): Promise<StoredDafaSummaryRecord[]> {
  const cachedIdb = await idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY);
  const hasCached = Boolean(cachedIdb && Array.isArray(cachedIdb.records));
  const isFresh = Boolean(
    hasCached && cachedIdb && Date.now() - cachedIdb.fetchedAt < DAFA_CACHE_TTL_MS
  );

  if (!options?.forceRefresh && hasCached && cachedIdb?.records && cachedIdb.records.length > 0) {
    if (!isFresh) {
      void fetchSummariesBundleFromServer(false)
        .then(fresh => {
          options?.onBackgroundUpdate?.(fresh.dafaSummaries);
        })
        .catch(() => null);
    }
    return cachedIdb.records;
  }

  try {
    const bundle = await fetchSummariesBundleFromServer(Boolean(options?.forceRefresh));
    return bundle.dafaSummaries;
  } catch {
    return cachedIdb?.records || [];
  }
}

export async function listAllCachedPdfMetadata(options?: {
  forceRefresh?: boolean;
}): Promise<TursoPdfMetadataRecord[]> {
  const cachedIdb = await idbGet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY);
  if (!options?.forceRefresh && cachedIdb?.records && cachedIdb.records.length > 0) {
    return cachedIdb.records;
  }
  try {
    const bundle = await fetchSummariesBundleFromServer(Boolean(options?.forceRefresh));
    return bundle.pdfMetadata;
  } catch {
    return cachedIdb?.records || [];
  }
}

export async function listCachedUpdafaInventory(options?: {
  forceRefresh?: boolean;
}): Promise<PdfUpdafaInventoryRecord[]> {
  const cachedIdb = await idbGet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
    IDB_UPDAFA_INV_CACHE_KEY
  );

  if (!options?.forceRefresh && cachedIdb?.records && cachedIdb.records.length > 0) {
    const isFresh = Date.now() - cachedIdb.fetchedAt < DAFA_CACHE_TTL_MS;
    if (!isFresh) {
      void safeFetchJson('/api/updafa-inventory')
        .then(async ({ ok, data }) => {
          if (ok && data?.success && Array.isArray(data.records)) {
            await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
              IDB_UPDAFA_INV_CACHE_KEY,
              { records: data.records, fetchedAt: Date.now() }
            );
          }
        })
        .catch(() => null);
    }
    return cachedIdb.records;
  }

  if (!options?.forceRefresh && typeof window !== 'undefined') {
    try {
      const staticRes = await fetch('/data/updafa_inventory.json', {
        headers: { Accept: 'application/json' },
      });
      if (staticRes.ok) {
        const ct = staticRes.headers.get('content-type') || '';
        if (ct.includes('application/json') || ct.includes('text/plain')) {
          const json = (await staticRes.json()) as any;
          if (Array.isArray(json?.records) && json.records.length > 0) {
            await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
              IDB_UPDAFA_INV_CACHE_KEY,
              { records: json.records, fetchedAt: Date.now() }
            ).catch(() => null);
            return json.records as PdfUpdafaInventoryRecord[];
          }
        }
      }
    } catch {
      // fall through to API
    }
  }

  try {
    const url = options?.forceRefresh
      ? '/api/updafa-inventory?fresh=1'
      : '/api/updafa-inventory';
    const { ok, data } = await safeFetchJson(url);
    if (ok && data?.success && Array.isArray(data.records)) {
      const records = data.records as PdfUpdafaInventoryRecord[];
      await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
        IDB_UPDAFA_INV_CACHE_KEY,
        { records, fetchedAt: Date.now() }
      ).catch(() => null);
      return records;
    }
  } catch {
    // ignore
  }
  return cachedIdb?.records || [];
}

export async function triggerUpdafaInventoryScan(options?: {
  targetPdfPath?: string;
}): Promise<{
  records: PdfUpdafaInventoryRecord[];
  scannedDocsCount: number;
  extractedTextDocsCount: number;
  ocrNeededDocsCount: number;
  totalDetectedUpdafas: number;
  githubSynced: boolean;
}> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserAdminOrOwner(user.uid)) {
    throw new Error('उपदफा संख्या स्क्यान गर्ने अनुमति Owner वा Admin लाई मात्र छ।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/updafa-inventory/scan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      targetPdfPath: options?.targetPdfPath,
    }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'PDF उपदफा स्क्यान गर्न सकिएन।');
  }
  const records = Array.isArray(data.records)
    ? (data.records as PdfUpdafaInventoryRecord[])
    : [];
  await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
    IDB_UPDAFA_INV_CACHE_KEY,
    { records, fetchedAt: Date.now() }
  ).catch(() => null);
  return {
    records,
    scannedDocsCount: Number(data.scannedDocsCount || 0),
    extractedTextDocsCount: Number(data.extractedTextDocsCount || 0),
    ocrNeededDocsCount: Number(data.ocrNeededDocsCount || 0),
    totalDetectedUpdafas: Number(data.totalDetectedUpdafas || 0),
    githubSynced: Boolean(data.githubSynced),
  };
}

// ============================================================================
// Admin / Owner Writes to Turso + GitHub data/summaries.json
// ============================================================================

async function postSummariesToServer(payload: {
  pdfSummaries?: Array<Partial<StoredPdfSummaryRecord>>;
  dafaSummaries?: Array<Partial<StoredDafaSummaryRecord & DafaSummaryItem>>;
  pdfMetadata?: Array<Partial<TursoPdfMetadataRecord>>;
  skipGitHubSync?: boolean;
  commitMessage?: string;
}): Promise<{
  savedPdfs: StoredPdfSummaryRecord[];
  savedDafas: StoredDafaSummaryRecord[];
  savedMetadata: TursoPdfMetadataRecord[];
  githubSynced: boolean;
  githubError?: string;
}> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserAdminOrOwner(user.uid)) {
    throw new Error('Turso मास्टर स्टोरमा सेभ गर्ने अनुमति Owner वा Admin लाई मात्र छ।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/save-summary', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'Turso मा सारांश सेभ गर्न सकिएन।');
  }

  const savedPdfs = Array.isArray(data.savedPdfs)
    ? (data.savedPdfs as StoredPdfSummaryRecord[])
    : [];
  const savedDafas = Array.isArray(data.savedDafas)
    ? (data.savedDafas as StoredDafaSummaryRecord[])
    : [];
  const savedMetadata = Array.isArray(data.savedMetadata)
    ? (data.savedMetadata as TursoPdfMetadataRecord[])
    : [];

  await Promise.all([
    upsertCachedCollectionRecords(IDB_PDF_CACHE_KEY, savedPdfs),
    upsertCachedCollectionRecords(IDB_DAFA_CACHE_KEY, savedDafas),
  ]);

  return {
    savedPdfs,
    savedDafas,
    savedMetadata,
    githubSynced: Boolean(data.githubSync?.synced),
    githubError: data.githubSync?.error,
  };
}

export async function savePdfSummaryToTurso(params: {
  docId: string;
  docInfo?: DocumentSummary;
  pdfPath: string;
  mode: PdfSummaryMode;
  language: PdfSummaryLanguage;
  summary: PdfSummaryResult;
}): Promise<StoredPdfSummaryRecord> {
  const { docId, docInfo, pdfPath, mode, language, summary } = params;
  const payload: Partial<StoredPdfSummaryRecord> = {
    docId,
    isPublic: true,
    pdfPath,
    pdfName: docInfo?.filename || pdfPath.split('/').pop() || 'document.pdf',
    folderId: docInfo?.folderId || '',
    folderName: docInfo?.folderName || '',
    mode,
    language,
    analyzedRange: summary.analyzedRange || 'पूरा कागजात',
    totalPages: Math.max(1, Math.trunc(summary.totalPages || 1)),
    fileSizeBytes: Math.max(0, Math.trunc(docInfo?.size || 0)),
    documentTitle: summary.documentTitle || docInfo?.filename || 'कानुनी कागजात',
    overview: summary.overview || 'सारांश उपलब्ध छ।',
    keyPoints: summary.keyPoints || [],
    importantSections: summary.importantSections || [],
    complianceAndDeadlines: summary.complianceAndDeadlines || [],
    schedulesOverview: summary.schedulesOverview || [],
    inputMethod: summary.inputMethod || 'pdf-multimodal',
    modelUsed: summary.modelUsed || 'gemini-4-hydrogen',
  };

  const res = await postSummariesToServer({ pdfSummaries: [payload] });
  if (res.savedPdfs[0]) return res.savedPdfs[0];
  throw new Error('PDF सारांश सेभ प्रतिक्रिया प्राप्त भएन।');
}

export async function savePdfSummaryAcrossFoldersToTurso(params: {
  docId: string;
  docInfo?: DocumentSummary;
  pdfPath: string;
  mode: PdfSummaryMode;
  language: PdfSummaryLanguage;
  startPage?: number;
  endPage?: number;
  summary: PdfSummaryResult;
  allDocuments: DocumentSummary[];
}): Promise<StoredPdfSummaryRecord[]> {
  const {
    docId,
    docInfo,
    pdfPath,
    mode,
    language,
    startPage,
    endPage,
    summary,
    allDocuments,
  } = params;

  const targetKey = canonicalPdfKey(docInfo?.filename || pdfPath);
  const payloads: Array<Partial<StoredPdfSummaryRecord>> = [];
  const seenPaths = new Set<string>();

  const pushEntry = (dId: string, dPath: string, dInfo?: DocumentSummary) => {
    seenPaths.add(dPath);
    payloads.push({
      docId: dId,
      isPublic: true,
      pdfPath: dPath,
      pdfName: dInfo?.filename || dPath.split('/').pop() || 'document.pdf',
      folderId: dInfo?.folderId || '',
      folderName: dInfo?.folderName || '',
      mode,
      language,
      analyzedRange: summary.analyzedRange || 'पूरा कागजात',
      totalPages: Math.max(1, Math.trunc(summary.totalPages || 1)),
      fileSizeBytes: Math.max(0, Math.trunc(dInfo?.size || 0)),
      documentTitle: summary.documentTitle || dInfo?.filename || 'कानुनी कागजात',
      overview: summary.overview || 'सारांश उपलब्ध छ।',
      keyPoints: summary.keyPoints || [],
      importantSections: summary.importantSections || [],
      complianceAndDeadlines: summary.complianceAndDeadlines || [],
      schedulesOverview: summary.schedulesOverview || [],
      inputMethod: summary.inputMethod || 'pdf-multimodal',
      modelUsed: summary.modelUsed || 'gemini-4-hydrogen',
    });
  };

  pushEntry(docId, pdfPath, docInfo);

  if (targetKey && allDocuments && allDocuments.length > 0) {
    for (const sibling of allDocuments) {
      if (!sibling.path || seenPaths.has(sibling.path)) continue;
      if (canonicalPdfKey(sibling.filename || sibling.path) !== targetKey) continue;
      const siblingDocId = buildPdfSummaryDocId(
        sibling.path,
        mode,
        language,
        startPage,
        endPage
      );
      pushEntry(siblingDocId, sibling.path, sibling);
    }
  }

  const res = await postSummariesToServer({ pdfSummaries: payloads });
  return res.savedPdfs;
}

export async function saveDafaSummariesBatchToTurso(
  items: DafaSummaryItem[],
  existingMap?: Map<string, StoredDafaSummaryRecord>,
  options?: { skipGitHubSync?: boolean }
): Promise<StoredDafaSummaryRecord[]> {
  if (items.length === 0) return [];
  const mergedItems = items.map(item => {
    const prev = existingMap?.get(item.docId);
    if (!prev) return item;
    return {
      ...item,
      summaryNepali:
        item.summaryNepali && item.summaryNepali !== 'सारांश उपलब्ध छ।'
          ? item.summaryNepali
          : prev.summaryNepali || item.summaryNepali,
      keyObligations:
        item.keyObligations && item.keyObligations.length > 0
          ? item.keyObligations
          : prev.keyObligations || [],
      updafaSummary: item.updafaSummary || prev.updafaSummary || '',
      updafaItems:
        item.updafaItems && item.updafaItems.length > 0
          ? item.updafaItems
          : prev.updafaItems || [],
    };
  });
  const savedAll: StoredDafaSummaryRecord[] = [];
  const CHUNK_SIZE = 200;
  for (let i = 0; i < mergedItems.length; i += CHUNK_SIZE) {
    const chunk = mergedItems.slice(i, i + CHUNK_SIZE);
    const isLast = i + CHUNK_SIZE >= mergedItems.length;
    const res = await postSummariesToServer({
      dafaSummaries: chunk,
      skipGitHubSync: options?.skipGitHubSync ?? !isLast,
    });
    savedAll.push(...res.savedDafas);
  }
  return savedAll;
}

export async function saveDafaSummariesAcrossFoldersToTurso(params: {
  items: DafaSummaryItem[];
  allRows: LegalRow[];
  existingMap?: Map<string, StoredDafaSummaryRecord>;
}): Promise<StoredDafaSummaryRecord[]> {
  const { items, allRows, existingMap } = params;
  if (items.length === 0) return [];

  const rowsByCanonical = new Map<string, LegalRow[]>();
  for (const r of allRows) {
    const cKey = canonicalPdfKey(r.pdf_name || r.pdf_path);
    if (!cKey) continue;
    if (!rowsByCanonical.has(cKey)) rowsByCanonical.set(cKey, []);
    rowsByCanonical.get(cKey)!.push(r);
  }

  const expandedMap = new Map<string, DafaSummaryItem>();
  for (const item of items) {
    expandedMap.set(item.docId, item);
    const cKey = canonicalPdfKey(item.pdfName || item.pdfPath);
    const candidateRows = cKey ? rowsByCanonical.get(cKey) || [] : [];
    const itemSec = (item.sectionId || '').trim();
    const itemAnu = (item.anusuchiId || '').trim();
    const itemPage = (item.titlePage || '').trim();
    const itemTitle = (item.titleName || '').trim();

    for (const r of candidateRows) {
      const rSec = (r.section_id || '').trim();
      const rAnu = (r.anusuchi_id || '').trim();
      const rPage = (r.title_page || r.anusuchi_print_page || '').trim();
      const rTitle = (r.title_name || '').trim();

      const matchesSection =
        itemSec || itemAnu
          ? rSec === itemSec && rAnu === itemAnu && (!itemPage || !rPage || rPage === itemPage)
          : rTitle === itemTitle && (!itemPage || !rPage || rPage === itemPage);

      if (!matchesSection) continue;

      const siblingDocId = buildDafaSummaryDocId(r);
      if (expandedMap.has(siblingDocId)) continue;

      expandedMap.set(siblingDocId, {
        ...item,
        docId: siblingDocId,
        pdfPath: r.pdf_path,
        pdfName: r.pdf_name,
        folderId: r.folder_id,
        sectionId: r.section_id || item.sectionId,
        titleName: r.title_name || item.titleName,
        titlePage: r.title_page || r.anusuchi_print_page || item.titlePage,
        recordType: r.type || item.recordType,
        anusuchiId: r.anusuchi_id || item.anusuchiId,
        anusuchiTitle: r.anusuchi_title || item.anusuchiTitle,
      });
    }
  }

  return saveDafaSummariesBatchToTurso(Array.from(expandedMap.values()), existingMap);
}

export async function migrateSummariesAndMetadataToTurso(params: {
  pdfSummaries: Array<Partial<StoredPdfSummaryRecord>>;
  dafaSummaries: Array<Partial<StoredDafaSummaryRecord>>;
  pdfMetadata: Array<Partial<TursoPdfMetadataRecord>>;
  onProgress?: (msg: string) => void;
}): Promise<{
  savedPdfCount: number;
  savedDafaCount: number;
  savedMetadataCount: number;
  githubSynced: boolean;
  githubError?: string;
}> {
  let savedPdfCount = 0;
  let savedDafaCount = 0;
  let savedMetadataCount = 0;
  let githubSynced = false;
  let githubError: string | undefined;

  const CHUNK_PDF = 80;
  const CHUNK_DAFA = 250;
  const CHUNK_META = 150;

  type BatchTask = {
    pdfSummaries?: Array<Partial<StoredPdfSummaryRecord>>;
    dafaSummaries?: Array<Partial<StoredDafaSummaryRecord>>;
    pdfMetadata?: Array<Partial<TursoPdfMetadataRecord>>;
    label: string;
  };
  const tasks: BatchTask[] = [];

  for (let i = 0; i < params.pdfSummaries.length; i += CHUNK_PDF) {
    tasks.push({
      pdfSummaries: params.pdfSummaries.slice(i, i + CHUNK_PDF),
      label: `PDF सारांश (${Math.min(i + CHUNK_PDF, params.pdfSummaries.length)}/${params.pdfSummaries.length})`,
    });
  }
  for (let i = 0; i < params.dafaSummaries.length; i += CHUNK_DAFA) {
    tasks.push({
      dafaSummaries: params.dafaSummaries.slice(i, i + CHUNK_DAFA),
      label: `दफा सारांश (${Math.min(i + CHUNK_DAFA, params.dafaSummaries.length)}/${params.dafaSummaries.length})`,
    });
  }
  for (let i = 0; i < params.pdfMetadata.length; i += CHUNK_META) {
    tasks.push({
      pdfMetadata: params.pdfMetadata.slice(i, i + CHUNK_META),
      label: `PDF विवरण (${Math.min(i + CHUNK_META, params.pdfMetadata.length)}/${params.pdfMetadata.length})`,
    });
  }

  if (tasks.length === 0) {
    return { savedPdfCount: 0, savedDafaCount: 0, savedMetadataCount: 0, githubSynced: false };
  }

  for (let idx = 0; idx < tasks.length; idx++) {
    const t = tasks[idx];
    const isLast = idx === tasks.length - 1;
    params.onProgress?.(`Turso मा सार्दै: ${t.label}...`);
    const res = await postSummariesToServer({
      pdfSummaries: t.pdfSummaries,
      dafaSummaries: t.dafaSummaries,
      pdfMetadata: t.pdfMetadata,
      skipGitHubSync: !isLast,
      commitMessage: isLast
        ? `Sync all old data to data/summaries.json & data/pdfs.json`
        : undefined,
    });
    savedPdfCount += res.savedPdfs.length;
    savedDafaCount += res.savedDafas.length;
    savedMetadataCount += res.savedMetadata.length;
    if (isLast) {
      githubSynced = res.githubSynced;
      githubError = res.githubError;
    }
  }

  return {
    savedPdfCount,
    savedDafaCount,
    savedMetadataCount,
    githubSynced,
    githubError,
  };
}

// ============================================================================
// Owner-Only Delete Operations
// ============================================================================

export async function deleteSummaryFromTurso(params: {
  targetType: 'pdf' | 'dafa' | 'metadata' | 'pdf_all';
  docId?: string;
  pdfPath?: string;
}): Promise<{ deletedCount: number; githubSynced: boolean; messageNe: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserOwner(user.uid)) {
    throw new Error('सारांश वा PDF डिलिट गर्ने अधिकार स्थायी Owner लाई मात्र छ।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/save-summary', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'डिलिट गर्न सकिएन।');
  }

  if (params.targetType === 'pdf' && params.docId) {
    await removeCachedCollectionRecord(IDB_PDF_CACHE_KEY, params.docId);
  } else if (params.targetType === 'dafa' && params.docId) {
    await removeCachedCollectionRecord(IDB_DAFA_CACHE_KEY, params.docId);
  } else if (params.targetType === 'pdf_all') {
    await fetchSummariesBundleFromServer(true).catch(() => null);
  }

  return {
    deletedCount: Number(data.deletedCount || 0),
    githubSynced: Boolean(data.githubSync?.synced),
    messageNe: String(data.messageNe || 'डिलिट गरियो।'),
  };
}

export async function triggerDailyBackupViaServer(): Promise<{
  backedUpAt: string;
  dateStr: string;
  allFilesSynced: boolean;
  counts: {
    pdfSummaries: number;
    dafaSummaries: number;
    pdfMetadata: number;
    admins: number;
  };
}> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserOwner(user.uid)) {
    throw new Error('दैनिक ब्याकअप चलाउने अधिकार स्थायी Owner लाई मात्र छ।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/daily-backup', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'दैनिक ब्याकअप चलाउन सकिएन।');
  }
  return {
    backedUpAt: String(data.backedUpAt || ''),
    dateStr: String(data.dateStr || ''),
    allFilesSynced: Boolean(data.allFilesSynced),
    counts: data.counts || {
      pdfSummaries: 0,
      dafaSummaries: 0,
      pdfMetadata: 0,
      admins: 0,
    },
  };
}
