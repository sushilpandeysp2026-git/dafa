import { getActiveAuthUser } from '../utils/googleAuthSession';
import type {
  ApprovedRepoDocumentEntry,
  DafaSummaryItem,
  DocumentSummary,
  LegalRow,
  PdfSummaryLanguage,
  PdfSummaryMode,
  PdfSummaryResult,
  PdfUpdafaInventoryRecord,
  SabdakoshDataset,
  SabdakoshEntry,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';
import { canonicalPdfKey, getPdfCandidateUrls } from '../utils/urlUtils';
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
import { hydrateSabdakoshEntries } from '../utils/sabdakoshSearch';
import { buildSabdakoshPromptTemplate } from '../utils/sabdakoshPromptTemplate';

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

const PDF_CACHE_TTL_MS = 15 * 60 * 1000;
const DAFA_CACHE_TTL_MS = 60 * 60 * 1000;
const DELTA_CHECK_MIN_INTERVAL_MS = 5 * 60 * 1000;
const TURSO_FALLBACK_COOLDOWN_MS = 10 * 60 * 1000;
const IDB_PDF_CACHE_KEY = 'turso_pdf_summaries_v1';
const IDB_DAFA_CACHE_KEY = 'turso_dafa_summaries_v1';
const IDB_META_CACHE_KEY = 'turso_pdf_metadata_v1';
const IDB_UPDAFA_INV_CACHE_KEY = 'turso_updafa_inventory_v1';
const IDB_SABDAKOSH_CACHE_KEY = 'turso_sabdakosh_v1';
const IDB_SNAPSHOT_META_KEY = 'turso_repo_snapshot_meta_v1';

interface RepoSnapshotMeta {
  watermarkIso: string;
  lastDeltaCheckAt: number;
  snapshotSignature?: string;
  lastStaticCheckAt?: number;
  lastTursoFallbackAt?: number;
}

let lastTursoFallbackMemoryAt = 0;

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
  const user = userOverride ?? getActiveAuthUser();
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
        credentials: 'include',
        headers: { Authorization: `Bearer ${idToken}` },
      });

      if ((!resp.ok || !resp.data?.success) && resp.status === 401) {
        try {
          idToken = await user.getIdToken(true);
          resp = await safeFetchJson('/api/admins', {
            credentials: 'include',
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
  const user = getActiveAuthUser();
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
  const user = getActiveAuthUser();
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
  const user = getActiveAuthUser();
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

function hasValidUpdafaPayload(
  rec: Pick<StoredDafaSummaryRecord, 'updafaSummary' | 'updafaItems'> | undefined | null
): boolean {
  if (!rec) return false;
  if (Array.isArray(rec.updafaItems)) {
    for (const it of rec.updafaItems) {
      if (String(it?.summaryNepali || '').trim().length >= 6) return true;
    }
  }
  return String(rec.updafaSummary || '').trim().length >= 15;
}

function hasValidMainDafaSummary(
  rec: Pick<StoredDafaSummaryRecord, 'summaryNepali'> | undefined | null
): boolean {
  if (!rec) return false;
  const s = String(rec.summaryNepali || '').trim();
  if (s.length < 15) return false;
  if (/^सारांश उपलब्ध छ[।.]?$/.test(s)) return false;
  return true;
}

function parseIsoTimestampMs(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function smartMergeSingleDafaRecord(
  existing: StoredDafaSummaryRecord,
  incoming: StoredDafaSummaryRecord
): StoredDafaSummaryRecord {
  const existingTs = parseIsoTimestampMs(existing.updatedAt);
  const incomingTs = parseIsoTimestampMs(incoming.updatedAt);
  const preferIncomingBase = incomingTs >= existingTs;
  const primary = preferIncomingBase ? incoming : existing;
  const secondary = preferIncomingBase ? existing : incoming;

  const summaryNepali = hasValidMainDafaSummary(primary)
    ? primary.summaryNepali
    : hasValidMainDafaSummary(secondary)
      ? secondary.summaryNepali
      : primary.summaryNepali || secondary.summaryNepali || '';

  const keyObligations =
    Array.isArray(primary.keyObligations) && primary.keyObligations.length > 0 && hasValidMainDafaSummary(primary)
      ? primary.keyObligations
      : Array.isArray(secondary.keyObligations) && secondary.keyObligations.length > 0
        ? secondary.keyObligations
        : primary.keyObligations || [];

  const primaryHasUpdafa = hasValidUpdafaPayload(primary);
  const secondaryHasUpdafa = hasValidUpdafaPayload(secondary);

  let updafaSummary = '';
  let updafaItems = primary.updafaItems || [];

  if (primaryHasUpdafa && secondaryHasUpdafa) {
    // Both have updafa: keep the primary (newer timestamp), or richer item list if same timestamp
    const primaryItemCount = Array.isArray(primary.updafaItems) ? primary.updafaItems.length : 0;
    const secondaryItemCount = Array.isArray(secondary.updafaItems) ? secondary.updafaItems.length : 0;
    if (incomingTs === existingTs && secondaryItemCount > primaryItemCount) {
      updafaSummary = secondary.updafaSummary || primary.updafaSummary || '';
      updafaItems = secondary.updafaItems || primary.updafaItems || [];
    } else {
      updafaSummary = primary.updafaSummary || secondary.updafaSummary || '';
      updafaItems =
        primaryItemCount > 0 ? primary.updafaItems || [] : secondary.updafaItems || [];
    }
  } else if (primaryHasUpdafa) {
    updafaSummary = primary.updafaSummary || secondary.updafaSummary || '';
    updafaItems =
      Array.isArray(primary.updafaItems) && primary.updafaItems.length > 0
        ? primary.updafaItems
        : secondary.updafaItems || [];
  } else if (secondaryHasUpdafa) {
    // Critical: never let a newer record without updafa erase existing clean updafa
    updafaSummary = secondary.updafaSummary || '';
    updafaItems = secondary.updafaItems || [];
  } else {
    updafaSummary = primary.updafaSummary || secondary.updafaSummary || '';
    updafaItems =
      Array.isArray(primary.updafaItems) && primary.updafaItems.length > 0
        ? primary.updafaItems
        : secondary.updafaItems || [];
  }

  return {
    ...secondary,
    ...primary,
    summaryNepali,
    keyObligations,
    updafaSummary,
    updafaItems,
    updatedAt:
      incomingTs >= existingTs
        ? incoming.updatedAt || existing.updatedAt
        : existing.updatedAt || incoming.updatedAt,
  };
}

export function smartMergeDafaRecords(
  ...lists: StoredDafaSummaryRecord[][]
): StoredDafaSummaryRecord[] {
  const map = new Map<string, StoredDafaSummaryRecord>();
  for (const list of lists) {
    for (const item of list) {
      if (!item || !item.docId) continue;
      const existing = map.get(item.docId);
      map.set(item.docId, existing ? smartMergeSingleDafaRecord(existing, item) : item);
    }
  }
  return Array.from(map.values());
}

export function smartMergePdfRecords(
  ...lists: StoredPdfSummaryRecord[][]
): StoredPdfSummaryRecord[] {
  const map = new Map<string, StoredPdfSummaryRecord>();
  for (const list of lists) {
    for (const item of list) {
      if (!item || !item.docId) continue;
      const existing = map.get(item.docId);
      if (!existing) {
        map.set(item.docId, item);
        continue;
      }
      const existingReady = Boolean(existing.overview && existing.overview.trim().length >= 80);
      const incomingReady = Boolean(item.overview && item.overview.trim().length >= 80);
      if (existingReady && !incomingReady) continue;
      if (!existingReady && incomingReady) {
        map.set(item.docId, item);
        continue;
      }
      const existingTs = parseIsoTimestampMs(existing.updatedAt);
      const incomingTs = parseIsoTimestampMs(item.updatedAt);
      map.set(item.docId, incomingTs >= existingTs ? item : existing);
    }
  }
  return Array.from(map.values());
}

function mergeByPath<T extends { path: string }>(...lists: T[][]): T[] {
  const map = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      if (item && item.path) {
        map.set(item.path, item);
      }
    }
  }
  return Array.from(map.values());
}

function countUpdafaRecords(list: StoredDafaSummaryRecord[]): number {
  let count = 0;
  for (const r of list) {
    if (hasValidUpdafaPayload(r)) count++;
  }
  return count;
}

function didDafaCollectionImprove(
  prev: StoredDafaSummaryRecord[],
  next: StoredDafaSummaryRecord[]
): boolean {
  if (next.length !== prev.length) return true;
  if (countUpdafaRecords(next) !== countUpdafaRecords(prev)) return true;
  const prevMax = computeMaxUpdatedIso([], prev, []);
  const nextMax = computeMaxUpdatedIso([], next, []);
  return nextMax > prevMax;
}

function didPdfCollectionImprove(
  prev: StoredPdfSummaryRecord[],
  next: StoredPdfSummaryRecord[]
): boolean {
  if (next.length !== prev.length) return true;
  const prevMax = computeMaxUpdatedIso(prev, [], []);
  const nextMax = computeMaxUpdatedIso(next, [], []);
  return nextMax > prevMax;
}

async function upsertCachedCollectionRecords<T extends { docId: string }>(
  cacheKey: string,
  newRecords: T[]
): Promise<void> {
  if (newRecords.length === 0) return;
  try {
    const existing = await idbGet<CachedCollectionPayload<T>>(cacheKey);
    const merged =
      cacheKey === IDB_DAFA_CACHE_KEY
        ? (smartMergeDafaRecords(
            (existing?.records || []) as unknown as StoredDafaSummaryRecord[],
            newRecords as unknown as StoredDafaSummaryRecord[]
          ) as unknown as T[])
        : (smartMergePdfRecords(
            (existing?.records || []) as unknown as StoredPdfSummaryRecord[],
            newRecords as unknown as StoredPdfSummaryRecord[]
          ) as unknown as T[]);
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

let coreSyncInFlight: Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> | null = null;

let dafaSyncInFlight: Promise<StoredDafaSummaryRecord[]> | null = null;

let staticSnapshotInFlight: Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  watermarkIso: string;
} | null> | null = null;

let deltaSyncInFlight: Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  changed: boolean;
}> | null = null;

const pendingPdfDeltaListeners = new Set<(records: StoredPdfSummaryRecord[]) => void>();
const pendingDafaDeltaListeners = new Set<(records: StoredDafaSummaryRecord[]) => void>();

function computeMaxUpdatedIso(
  pdfs: Array<{ updatedAt?: string }>,
  dafas: Array<{ updatedAt?: string }>,
  metas: Array<{ updatedAt?: string }>,
  fallbackIso = ''
): string {
  let maxIso = fallbackIso && /^\d{4}-\d{2}-\d{2}T/.test(fallbackIso) ? fallbackIso : '';
  const check = (val?: string) => {
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(val) && val > maxIso) {
      maxIso = val;
    }
  };
  for (const p of pdfs) check(p.updatedAt);
  for (const d of dafas) check(d.updatedAt);
  for (const m of metas) check(m.updatedAt);
  return maxIso;
}

async function persistBundleToIdb(params: {
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  watermarkIso?: string;
  lastDeltaCheckAt?: number;
  snapshotSignature?: string;
  lastStaticCheckAt?: number;
}): Promise<void> {
  const now = Date.now();
  const [prevPdfIdb, prevDafaIdb, prevMeta] = await Promise.all([
    idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY).catch(() => null),
    idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
    idbGet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY).catch(() => null),
  ]);
  const manifestUpdatedMs = parseIsoTimestampMs(params.watermarkIso);
  const isManifestChange = Boolean(
    params.snapshotSignature?.startsWith('manifest:') &&
      prevMeta?.snapshotSignature !== params.snapshotSignature
  );
  const filterStalePreManifest = <T extends { docId: string; updatedAt?: string }>(
    prevList: T[] | undefined,
    nextList: T[]
  ): T[] => {
    if (!prevList || prevList.length === 0) return [];
    if (!isManifestChange || !manifestUpdatedMs) return prevList;
    const nextIds = new Set(nextList.map(r => r.docId));
    return prevList.filter(
      r => nextIds.has(r.docId) || parseIsoTimestampMs(r.updatedAt) > manifestUpdatedMs
    );
  };
  const retainedPrevPdfs = filterStalePreManifest(prevPdfIdb?.records, params.pdfSummaries);
  const safePdfs =
    retainedPrevPdfs.length > 0 &&
    (isManifestChange || retainedPrevPdfs.length > params.pdfSummaries.length)
      ? smartMergePdfRecords(retainedPrevPdfs, params.pdfSummaries)
      : params.pdfSummaries;
  const retainedPrevDafas = filterStalePreManifest(prevDafaIdb?.records, params.dafaSummaries);
  const safeDafas =
    retainedPrevDafas.length > 0 &&
    (isManifestChange || retainedPrevDafas.length > params.dafaSummaries.length)
      ? smartMergeDafaRecords(retainedPrevDafas, params.dafaSummaries)
      : params.dafaSummaries;
  const watermark =
    params.watermarkIso ||
    computeMaxUpdatedIso(
      safePdfs,
      safeDafas,
      params.pdfMetadata,
      prevMeta?.watermarkIso || ''
    );
  await Promise.all([
    idbSet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY, {
      records: safePdfs,
      fetchedAt: now,
    }),
    idbSet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY, {
      records: safeDafas,
      fetchedAt: now,
    }),
    idbSet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY, {
      records: params.pdfMetadata,
      fetchedAt: now,
    }),
    idbSet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY, {
      watermarkIso: watermark,
      lastDeltaCheckAt:
        params.lastDeltaCheckAt !== undefined ? params.lastDeltaCheckAt : now,
      snapshotSignature:
        params.snapshotSignature !== undefined
          ? params.snapshotSignature
          : prevMeta?.snapshotSignature,
      lastStaticCheckAt:
        params.lastStaticCheckAt !== undefined
          ? params.lastStaticCheckAt
          : prevMeta?.lastStaticCheckAt,
    }),
  ]).catch(() => null);
}

export interface SummaryShardEntry {
  id: string;
  file: string;
  pdfKey: string;
  pdfPath: string;
  pdfName: string;
  count: number;
  bytes: number;
  hash: string;
  sections: string[];
}

export interface SummaryShardManifest {
  version: number;
  updatedAt: string;
  contentHash: string;
  totalDafa: number;
  totalPdf: number;
  totalMeta: number;
  shardCount: number;
  pdfCatalogFile: string;
  pdfCatalogHash: string;
  shards: SummaryShardEntry[];
}

const SHARD_LRU_MAX = 20;
const shardMemoryLru = new Map<string, StoredDafaSummaryRecord[]>();
const shardInFlight = new Map<string, Promise<StoredDafaSummaryRecord[]>>();
let cachedShardManifest: SummaryShardManifest | null = null;
let manifestInFlight: Promise<SummaryShardManifest | null> | null = null;
let idleHydrationActive = false;

function scheduleIdleTask(fn: () => void, timeoutMs = 600): void {
  if (typeof window === 'undefined') return;
  const ric = (window as any).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(fn, { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, 16);
  }
}

function setShardLru(shardId: string, records: StoredDafaSummaryRecord[]): void {
  if (shardMemoryLru.has(shardId)) {
    shardMemoryLru.delete(shardId);
  } else if (shardMemoryLru.size >= SHARD_LRU_MAX) {
    const oldest = shardMemoryLru.keys().next().value;
    if (oldest) shardMemoryLru.delete(oldest);
  }
  shardMemoryLru.set(shardId, records);
}

export async function fetchSummaryShardManifest(force = false): Promise<SummaryShardManifest | null> {
  if (typeof window === 'undefined') return null;
  if (!force && cachedShardManifest) return cachedShardManifest;
  if (!force && manifestInFlight) return manifestInFlight;

  const run = (async () => {
    try {
      const res = await fetch('/data/summary-shards/manifest.json', {
        headers: { Accept: 'application/json' },
        cache: 'no-cache',
      });
      if (!res.ok) return null;
      const json = (await res.json()) as SummaryShardManifest;
      if (!json || !Array.isArray(json.shards) || !json.contentHash) return null;
      cachedShardManifest = json;
      return json;
    } catch {
      return null;
    }
  })().finally(() => {
    manifestInFlight = null;
  });

  manifestInFlight = run;
  return run;
}

async function fetchSingleSummaryShard(
  entry: SummaryShardEntry,
  manifestHash: string,
  options?: { skipIdbShardCache?: boolean }
): Promise<StoredDafaSummaryRecord[]> {
  const memHit = shardMemoryLru.get(entry.id);
  if (memHit) {
    setShardLru(entry.id, memHit);
    return memHit;
  }
  const existing = shardInFlight.get(entry.id);
  if (existing) return existing;

  const skipIdb = Boolean(options?.skipIdbShardCache);
  const idbKey = `summary_shard_${entry.id}_${entry.hash || manifestHash}`;
  const run = (async () => {
    if (!skipIdb) {
      const cached = await idbGet<StoredDafaSummaryRecord[]>(idbKey).catch(() => null);
      if (Array.isArray(cached) && cached.length > 0) {
        setShardLru(entry.id, cached);
        return cached;
      }
    }
    const res = await fetch(`/data/summary-shards/${encodeURIComponent(entry.file)}?v=${encodeURIComponent(entry.hash || manifestHash)}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const items = (await res.json()) as StoredDafaSummaryRecord[];
    if (!Array.isArray(items)) return [];
    setShardLru(entry.id, items);
    if (!skipIdb) {
      void idbSet(idbKey, items).catch(() => {});
    }
    return items;
  })()
    .catch(() => [] as StoredDafaSummaryRecord[])
    .finally(() => {
      shardInFlight.delete(entry.id);
    });

  shardInFlight.set(entry.id, run);
  return run;
}

/**
 * Loads a single PDF's dafa summary shard on demand (median ~142 KB raw / ~25 KB gzip)
 * so opening any law renders its summaries within milliseconds before full idle prefetch finishes.
 */
export async function ensurePdfDafaShardLoaded(pdfPathOrName: string): Promise<StoredDafaSummaryRecord[]> {
  const needle = String(pdfPathOrName || '').trim().toLowerCase();
  if (!needle) return [];
  const manifest = await fetchSummaryShardManifest(false);
  if (!manifest) return [];
  const entry = manifest.shards.find(
    s =>
      s.pdfKey === needle ||
      s.pdfPath.toLowerCase() === needle ||
      s.pdfName.toLowerCase() === needle ||
      (needle.length > 8 && (s.pdfKey.includes(needle) || needle.includes(s.pdfName.toLowerCase())))
  );
  if (!entry) return [];
  const items = await fetchSingleSummaryShard(entry, manifest.contentHash);
  if (items.length > 0) {
    // Persist viewed PDF shards into the merged IDB cache so repeat opens stay instant
    void upsertCachedCollectionRecords(IDB_DAFA_CACHE_KEY, items).catch(() => {});
  }
  return items;
}

function shouldSkipEagerBulkShardHydration(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  if (nav.connection?.saveData === true) return true;
  const eff = String(nav.connection?.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return true;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) return true;
  if (typeof window !== 'undefined' && window.innerWidth < 768) return true;
  return false;
}

export function hydrateRemainingShardsOnDemand(
  manifest: SummaryShardManifest,
  pdfSummaries: StoredPdfSummaryRecord[],
  pdfMetadata: TursoPdfMetadataRecord[],
  initialDafas: StoredDafaSummaryRecord[],
  alreadyLoadedIds: Set<string>
): void {
  if (idleHydrationActive || typeof window === 'undefined') return;
  if (shouldSkipEagerBulkShardHydration()) return;
  const remaining = manifest.shards.filter(s => !alreadyLoadedIds.has(s.id));
  if (remaining.length === 0) return;

  idleHydrationActive = true;
  // O(1) incremental Map merge avoids O(N^2) array re-merging and UI hangs
  const collectedMap = new Map<string, StoredDafaSummaryRecord>();
  for (const r of initialDafas) {
    if (r && r.docId) collectedMap.set(r.docId, r);
  }
  const BATCH_SIZE = 4;
  let cursor = 0;

  const processNextBatch = () => {
    if (cursor >= remaining.length) {
      idleHydrationActive = false;
      const mergedFinal = Array.from(collectedMap.values());
      const snapshotIso =
        manifest.updatedAt ||
        computeMaxUpdatedIso(pdfSummaries, mergedFinal, pdfMetadata);
      const signature = `manifest:${manifest.contentHash}|d:${mergedFinal.length}|p:${pdfSummaries.length}`;
      try {
        window.dispatchEvent(
          new CustomEvent('nepal_legal_shards_hydrated_v1', {
            detail: { pdfSummaries, dafaSummaries: mergedFinal, pdfMetadata },
          })
        );
      } catch {
        // ignore dispatch error
      }
      void persistBundleToIdb({
        pdfSummaries,
        dafaSummaries: mergedFinal,
        pdfMetadata,
        watermarkIso: snapshotIso,
        lastDeltaCheckAt: Date.now(),
        snapshotSignature: signature,
        lastStaticCheckAt: Date.now(),
      }).catch(() => null);
      return;
    }

    const batch = remaining.slice(cursor, cursor + BATCH_SIZE);
    cursor += BATCH_SIZE;
    void Promise.all(
      batch.map(entry =>
        fetchSingleSummaryShard(entry, manifest.contentHash, { skipIdbShardCache: true })
      )
    )
      .then(results => {
        for (const items of results) {
          for (const rec of items) {
            if (!rec || !rec.docId) continue;
            const prev = collectedMap.get(rec.docId);
            collectedMap.set(
              rec.docId,
              prev ? smartMergeSingleDafaRecord(prev, rec) : rec
            );
          }
        }
        window.setTimeout(() => scheduleIdleTask(processNextBatch, 1200), 400);
      })
      .catch(() => {
        window.setTimeout(() => scheduleIdleTask(processNextBatch, 1500), 800);
      });
  };

  window.setTimeout(() => scheduleIdleTask(processNextBatch, 1200), 1500);
}

function buildManifestSignature(contentHash: string, totalPdf: number): string {
  return `manifest:${contentHash}|p:${totalPdf}`;
}

async function probeStaticSnapshotSignature(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const manifest = await fetchSummaryShardManifest(false);
  if (manifest?.contentHash) {
    return buildManifestSignature(manifest.contentHash, manifest.totalPdf);
  }
  try {
    const res = await fetch('/data/summaries.json', {
      method: 'HEAD',
      cache: 'no-cache',
    });
    if (!res.ok) return null;
    const etag = res.headers.get('etag') || '';
    const lastMod = res.headers.get('last-modified') || '';
    const len = res.headers.get('content-length') || '';
    if (etag || lastMod || len) {
      return `${etag}|${lastMod}|${len}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchStaticRepoSummariesSnapshot(): Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  watermarkIso: string;
} | null> {
  if (typeof window === 'undefined') return null;
  if (staticSnapshotInFlight) return staticSnapshotInFlight;

  const run = (async () => {
    // Primary fast path: load lightweight manifest + pdf-summaries catalog + core Constitution/Muluki shards.
    // Remaining ~230 shards (~48 MB) load strictly on-demand via ensurePdfDafaShardLoaded() so startup never hangs.
    try {
      const manifest = await fetchSummaryShardManifest(false);
      if (manifest && manifest.shards.length > 0) {
        const catalogRes = await fetch(
          `/data/summary-shards/${encodeURIComponent(manifest.pdfCatalogFile || 'pdf-summaries.json')}?v=${encodeURIComponent(manifest.pdfCatalogHash || manifest.contentHash)}`,
          { headers: { Accept: 'application/json' } }
        );
        if (catalogRes.ok) {
          const catalog = (await catalogRes.json()) as any;
          const pdfSummaries = Array.isArray(catalog?.pdfSummaries)
            ? (catalog.pdfSummaries as StoredPdfSummaryRecord[])
            : [];
          const pdfMetadata = Array.isArray(catalog?.pdfMetadata)
            ? (catalog.pdfMetadata as TursoPdfMetadataRecord[])
            : [];

          // Warm Folder 1 priority shards immediately (Constitution & Muluki Codes); all other PDFs load on demand
          const priorityShards = manifest.shards.filter(
            s =>
              s.pdfPath.startsWith('pdfs/१.') ||
              /संविधान|संबिधान|मुलुकी/.test(s.pdfName)
          );
          const initialChunks = await Promise.all(
            priorityShards.map(s => fetchSingleSummaryShard(s, manifest.contentHash))
          );
          const initialDafas = initialChunks.flat();

          const snapshotIso =
            typeof manifest.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(manifest.updatedAt)
              ? manifest.updatedAt
              : computeMaxUpdatedIso(pdfSummaries, initialDafas, pdfMetadata);
          const signature = buildManifestSignature(manifest.contentHash, manifest.totalPdf || pdfSummaries.length);

          // Persist priority snapshot immediately so repeat visits never re-fetch shards or trigger bulk hydration
          void persistBundleToIdb({
            pdfSummaries,
            dafaSummaries: initialDafas,
            pdfMetadata,
            watermarkIso: snapshotIso,
            lastDeltaCheckAt: 0,
            snapshotSignature: signature,
            lastStaticCheckAt: Date.now(),
          }).catch(() => null);

          return {
            pdfSummaries,
            dafaSummaries: initialDafas,
            pdfMetadata,
            watermarkIso: snapshotIso,
          };
        }
      }
    } catch {
      // Fall through cleanly to monolithic snapshot fallback
    }

    try {
      const res = await fetch('/data/summaries.json', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json') && !ct.includes('text/plain')) {
        return null;
      }
      const etag = res.headers.get('etag') || '';
      const lastMod = res.headers.get('last-modified') || '';
      const len = res.headers.get('content-length') || '';
      const json = (await res.json()) as any;
      const pdfSummaries = Array.isArray(json?.pdfSummaries)
        ? (json.pdfSummaries as StoredPdfSummaryRecord[])
        : [];
      const dafaSummaries = Array.isArray(json?.dafaSummaries)
        ? (json.dafaSummaries as StoredDafaSummaryRecord[])
        : [];
      const pdfMetadata = Array.isArray(json?.pdfMetadata)
        ? (json.pdfMetadata as TursoPdfMetadataRecord[])
        : [];

      if (pdfSummaries.length === 0 && dafaSummaries.length === 0) {
        return null;
      }

      const [existingPdfIdb, existingDafaIdb, existingMetaIdb] = await Promise.all([
        idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY).catch(() => null),
        idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
        idbGet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY).catch(() => null),
      ]);

      const mergedPdfs = smartMergePdfRecords(existingPdfIdb?.records || [], pdfSummaries);
      const mergedDafas = smartMergeDafaRecords(existingDafaIdb?.records || [], dafaSummaries);
      const mergedMetas = mergeByPath(existingMetaIdb?.records || [], pdfMetadata);

      const snapshotIso =
        typeof json?.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(json.updatedAt)
          ? json.updatedAt
          : computeMaxUpdatedIso(pdfSummaries, dafaSummaries, pdfMetadata);
      const signature =
        etag || lastMod || len
          ? `${etag}|${lastMod}|${len}`
          : `v:${snapshotIso}|d:${dafaSummaries.length}|u:${countUpdafaRecords(dafaSummaries)}`;

      await persistBundleToIdb({
        pdfSummaries: mergedPdfs,
        dafaSummaries: mergedDafas,
        pdfMetadata: mergedMetas,
        watermarkIso: snapshotIso,
        lastDeltaCheckAt: 0,
        snapshotSignature: signature,
        lastStaticCheckAt: Date.now(),
      });

      return {
        pdfSummaries: mergedPdfs,
        dafaSummaries: mergedDafas,
        pdfMetadata: mergedMetas,
        watermarkIso: snapshotIso,
      };
    } catch {
      return null;
    }
  })().finally(() => {
    staticSnapshotInFlight = null;
  });

  staticSnapshotInFlight = run;
  return run;
}

async function fetchPaginatedDafaChunksFromServer(forceFresh = false): Promise<StoredDafaSummaryRecord[]> {
  const PAGE_SIZE = 1000;
  const freshParam = forceFresh ? '&fresh=1' : '';
  const firstResp = await safeFetchJson(`/api/get-summaries?type=dafa&offset=0&limit=${PAGE_SIZE}${freshParam}`);
  if (!firstResp.ok || !firstResp.data?.success) {
    throw new Error(firstResp.data?.error || 'Turso दफा सारांश लोड गर्न सकिएन।');
  }

  const firstChunk = Array.isArray(firstResp.data.dafaSummaries)
    ? (firstResp.data.dafaSummaries as StoredDafaSummaryRecord[])
    : [];
  const collected: StoredDafaSummaryRecord[] = [...firstChunk];
  if (!firstResp.data.hasMore || firstChunk.length === 0) {
    return collected;
  }

  const total = Number(firstResp.data.totalDafas || 0);
  if (total > collected.length) {
    const offsets: number[] = [];
    const step = firstChunk.length;
    for (let off = step; off < total && off < 50000; off += step) {
      offsets.push(off);
    }
    const CONCURRENCY = 4;
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const wave = offsets.slice(i, i + CONCURRENCY);
      const resps = await Promise.all(
        wave.map(off =>
          safeFetchJson(`/api/get-summaries?type=dafa&offset=${off}&limit=${PAGE_SIZE}${freshParam}`)
        )
      );
      for (const r of resps) {
        if (r.ok && r.data?.success && Array.isArray(r.data.dafaSummaries)) {
          collected.push(...(r.data.dafaSummaries as StoredDafaSummaryRecord[]));
        }
      }
    }
    return collected;
  }

  let offset =
    typeof firstResp.data.nextOffset === 'number' && firstResp.data.nextOffset > 0
      ? firstResp.data.nextOffset
      : firstChunk.length;
  while (offset > 0 && offset <= 50000) {
    const r = await safeFetchJson(`/api/get-summaries?type=dafa&offset=${offset}&limit=${PAGE_SIZE}${freshParam}`);
    if (!r.ok || !r.data?.success) break;
    const chunk = Array.isArray(r.data.dafaSummaries)
      ? (r.data.dafaSummaries as StoredDafaSummaryRecord[])
      : [];
    collected.push(...chunk);
    if (!r.data.hasMore || chunk.length === 0) break;
    offset = typeof r.data.nextOffset === 'number' && r.data.nextOffset > offset ? r.data.nextOffset : offset + chunk.length;
  }

  return collected;
}

interface DeltaHeadPayload {
  totalPdf: number;
  maxPdfUpdatedAt: string;
  totalDafa: number;
  maxDafaUpdatedAt: string;
  totalMeta: number;
  maxMetaUpdatedAt: string;
  totalUpdafaInventory: number;
  maxUpdafaUpdatedAt: string;
  totalSabdakosh: number;
  maxSabdakoshUpdatedAt: string;
  maxUpdatedAt: string;
}

let lastUpdafaBgCheckAt = 0;
let lastSabdakoshBgCheckAt = 0;

interface DeltaHeadResult {
  deltaHead: DeltaHeadPayload | null;
  fallbackUsed: boolean;
  tursoConfigured: boolean;
  source?: string;
}

async function fetchDeltaHeadFromServer(): Promise<DeltaHeadResult> {
  try {
    const { ok, data } = await safeFetchJson('/api/get-summaries?type=delta-head&fresh=1');
    if (ok && data?.success && data.deltaHead) {
      const fallbackUsed = Boolean(data.fallbackUsed || data.source !== 'turso');
      if (fallbackUsed) {
        lastTursoFallbackMemoryAt = Date.now();
      }
      return {
        deltaHead: data.deltaHead as DeltaHeadPayload,
        fallbackUsed,
        tursoConfigured: Boolean(data.tursoConfigured),
        source: typeof data.source === 'string' ? data.source : undefined,
      };
    }
    lastTursoFallbackMemoryAt = Date.now();
    return { deltaHead: null, fallbackUsed: true, tursoConfigured: false };
  } catch {
    lastTursoFallbackMemoryAt = Date.now();
    return { deltaHead: null, fallbackUsed: true, tursoConfigured: false };
  }
}

async function syncTursoDeltaSince(sinceIso?: string): Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  changed: boolean;
}> {
  if (deltaSyncInFlight) return deltaSyncInFlight;
  if (idleHydrationActive) {
    // Wait briefly rather than racing with cold shard hydration
    return {
      pdfSummaries: [],
      dafaSummaries: [],
      pdfMetadata: [],
      changed: false,
    };
  }

  const run = (async () => {
    const [snapMeta, existingPdfIdb, existingDafaIdb, existingMetaIdb] = await Promise.all([
      idbGet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY).catch(() => null),
      idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY).catch(() => null),
      idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
      idbGet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY).catch(() => null),
    ]);

    const prevPdfs = existingPdfIdb?.records || [];
    const prevDafas = existingDafaIdb?.records || [];
    const prevMetas = existingMetaIdb?.records || [];

    const now = Date.now();
    const shouldCheckStatic =
      !snapMeta?.snapshotSignature ||
      prevDafas.length === 0 ||
      !snapMeta?.lastStaticCheckAt ||
      now - snapMeta.lastStaticCheckAt >= DELTA_CHECK_MIN_INTERVAL_MS;

    let currentPdfs = prevPdfs;
    let currentDafas = prevDafas;
    let currentMetas = prevMetas;
    let effectiveSince = sinceIso || snapMeta?.watermarkIso || computeMaxUpdatedIso(prevPdfs, prevDafas, prevMetas);
    let staticUpdated = false;

    if (shouldCheckStatic) {
      const headSig = await probeStaticSnapshotSignature();
      const prevHashPrefix =
        snapMeta?.snapshotSignature?.startsWith('manifest:')
          ? snapMeta.snapshotSignature.split('|')[0]
          : null;
      const headHashPrefix =
        headSig?.startsWith('manifest:') ? headSig.split('|')[0] : null;
      const sameManifest = Boolean(prevHashPrefix && headHashPrefix && prevHashPrefix === headHashPrefix);
      const needsStaticDownload =
        !snapMeta?.snapshotSignature ||
        prevDafas.length === 0 ||
        (headSig !== null && !sameManifest && headSig !== snapMeta.snapshotSignature);

      if (needsStaticDownload) {
        const snap = await fetchStaticRepoSummariesSnapshot().catch(() => null);
        if (snap) {
          const mergedSnapPdfs = smartMergePdfRecords(currentPdfs, snap.pdfSummaries);
          const mergedSnapDafas = smartMergeDafaRecords(currentDafas, snap.dafaSummaries);
          staticUpdated =
            didPdfCollectionImprove(currentPdfs, mergedSnapPdfs) ||
            didDafaCollectionImprove(currentDafas, mergedSnapDafas);
          currentPdfs = mergedSnapPdfs;
          currentDafas = mergedSnapDafas;
          currentMetas = mergeByPath(currentMetas, snap.pdfMetadata);
          if (!effectiveSince || snap.watermarkIso > effectiveSince) {
            effectiveSince = snap.watermarkIso;
          }
        }
      } else {
        await idbSet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY, {
          watermarkIso: effectiveSince,
          lastDeltaCheckAt: snapMeta?.lastDeltaCheckAt || 0,
          snapshotSignature: snapMeta?.snapshotSignature,
          lastStaticCheckAt: now,
          lastTursoFallbackAt: snapMeta?.lastTursoFallbackAt,
        }).catch(() => null);
      }
    }

    // Wait if shard hydration is active
    if (idleHydrationActive) {
      return {
        pdfSummaries: currentPdfs,
        dafaSummaries: currentDafas,
        pdfMetadata: currentMetas,
        changed: staticUpdated,
      };
    }

    // Respect fallback cooldown (10 min) and normal delta cooldown (5 min)
    const lastFallbackAt = Math.max(
      lastTursoFallbackMemoryAt,
      snapMeta?.lastTursoFallbackAt || 0
    );
    if (
      lastFallbackAt > 0 &&
      Date.now() - lastFallbackAt < TURSO_FALLBACK_COOLDOWN_MS &&
      (currentPdfs.length > 0 || currentDafas.length > 0)
    ) {
      return {
        pdfSummaries: currentPdfs,
        dafaSummaries: currentDafas,
        pdfMetadata: currentMetas,
        changed: staticUpdated,
      };
    }

    if (
      !staticUpdated &&
      snapMeta?.lastDeltaCheckAt &&
      Date.now() - snapMeta.lastDeltaCheckAt < DELTA_CHECK_MIN_INTERVAL_MS
    ) {
      return {
        pdfSummaries: currentPdfs,
        dafaSummaries: currentDafas,
        pdfMetadata: currentMetas,
        changed: false,
      };
    }

    // 1. Ultra-fast ~300-byte Turso count & max-timestamp probe (always fresh=1, bypasses CDN cache)
    const headResp = await fetchDeltaHeadFromServer();
    const head = headResp.deltaHead;

    // Never trigger a full-bundle fetch storm when Turso is offline/quota-blocked (fallbackUsed: true)
    if (headResp.fallbackUsed || !head) {
      const fbNow = Date.now();
      await idbSet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY, {
        watermarkIso: effectiveSince || head?.maxUpdatedAt || '',
        lastDeltaCheckAt: fbNow,
        snapshotSignature: snapMeta?.snapshotSignature,
        lastStaticCheckAt: now,
        lastTursoFallbackAt: fbNow,
      }).catch(() => null);
      return {
        pdfSummaries: currentPdfs,
        dafaSummaries: currentDafas,
        pdfMetadata: currentMetas,
        changed: staticUpdated,
      };
    }

    const headHasNewerTimestamp = Boolean(
      head?.maxUpdatedAt && (!effectiveSince || head.maxUpdatedAt > effectiveSince)
    );
    const headCountMismatch = Boolean(
      head &&
        (head.totalDafa !== currentDafas.length ||
          head.totalPdf !== currentPdfs.length ||
          (head.totalMeta > 0 && head.totalMeta !== currentMetas.length))
    );

    if (head && !headHasNewerTimestamp && !headCountMismatch && !staticUpdated) {
      await idbSet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY, {
        watermarkIso: effectiveSince || head.maxUpdatedAt,
        lastDeltaCheckAt: Date.now(),
        snapshotSignature: snapMeta?.snapshotSignature,
        lastStaticCheckAt: now,
        lastTursoFallbackAt: 0,
      }).catch(() => null);
      return {
        pdfSummaries: currentPdfs,
        dafaSummaries: currentDafas,
        pdfMetadata: currentMetas,
        changed: false,
      };
    }

    // 2. If watermark missing or count mismatches beyond timestamp (e.g. deleted/backfilled items), pull fresh paginated Turso bundle
    let mergedPdfs = currentPdfs;
    let mergedDafas = currentDafas;
    let mergedMetas = currentMetas;
    let deltaPdfs: StoredPdfSummaryRecord[] = [];
    let deltaDafas: StoredDafaSummaryRecord[] = [];
    let deltaMetas: TursoPdfMetadataRecord[] = [];

    if (!effectiveSince || !/^\d{4}-\d{2}-\d{2}T/.test(effectiveSince)) {
      const bundle = await fetchSummariesBundleFromServer(true);
      mergedPdfs = bundle.pdfSummaries;
      mergedDafas = bundle.dafaSummaries;
      mergedMetas = bundle.pdfMetadata;
    } else {
      try {
        const { ok, data } = await safeFetchJson(
          `/api/get-summaries?type=all&since=${encodeURIComponent(effectiveSince)}&limit=1000&fresh=1`
        );
        if (ok && data?.success) {
          deltaPdfs = Array.isArray(data.pdfSummaries)
            ? (data.pdfSummaries as StoredPdfSummaryRecord[])
            : [];
          deltaDafas = Array.isArray(data.dafaSummaries)
            ? (data.dafaSummaries as StoredDafaSummaryRecord[])
            : [];
          deltaMetas = Array.isArray(data.pdfMetadata)
            ? (data.pdfMetadata as TursoPdfMetadataRecord[])
            : [];

          let nextOffset =
            data.hasMore && typeof data.nextOffset === 'number' ? data.nextOffset : null;
          while (nextOffset !== null && nextOffset > 0 && nextOffset < 50000) {
            const pageResp = await safeFetchJson(
              `/api/get-summaries?type=dafa&since=${encodeURIComponent(effectiveSince)}&offset=${nextOffset}&limit=1000&fresh=1`
            );
            if (!pageResp.ok || !pageResp.data?.success) break;
            const more = Array.isArray(pageResp.data.dafaSummaries)
              ? (pageResp.data.dafaSummaries as StoredDafaSummaryRecord[])
              : [];
            if (more.length === 0) break;
            deltaDafas.push(...more);
            nextOffset =
              pageResp.data.hasMore && typeof pageResp.data.nextOffset === 'number'
                ? pageResp.data.nextOffset
                : null;
          }
        }
      } catch {
        // ignore transient delta error when static snapshot already loaded
      }

      mergedPdfs = smartMergePdfRecords(currentPdfs, deltaPdfs);
      mergedDafas = smartMergeDafaRecords(currentDafas, deltaDafas);
      mergedMetas = mergeByPath(currentMetas, deltaMetas);

      // Reconcile if Turso has extra records whose timestamps weren't strictly newer than watermark
      if (head && (head.totalDafa > mergedDafas.length || head.totalPdf > mergedPdfs.length)) {
        try {
          const full = await fetchSummariesBundleFromServer(true);
          mergedPdfs = full.pdfSummaries;
          mergedDafas = full.dafaSummaries;
          mergedMetas = full.pdfMetadata;
        } catch {
          // keep delta merge
        }
      }
    }

    const nextWatermark = computeMaxUpdatedIso(
      deltaPdfs.length > 0 ? deltaPdfs : mergedPdfs,
      deltaDafas.length > 0 ? deltaDafas : mergedDafas,
      deltaMetas.length > 0 ? deltaMetas : mergedMetas,
      head?.maxUpdatedAt || effectiveSince
    );

    const pdfChanged = didPdfCollectionImprove(prevPdfs, mergedPdfs);
    const dafaChanged = didDafaCollectionImprove(prevDafas, mergedDafas);
    const changed = staticUpdated || pdfChanged || dafaChanged || deltaMetas.length > 0;

    await persistBundleToIdb({
      pdfSummaries: mergedPdfs,
      dafaSummaries: mergedDafas,
      pdfMetadata: mergedMetas,
      watermarkIso: nextWatermark,
      lastDeltaCheckAt: Date.now(),
      lastStaticCheckAt: Date.now(),
    });

    if (pdfChanged) {
      for (const cb of pendingPdfDeltaListeners) cb(mergedPdfs);
    }
    if (dafaChanged) {
      for (const cb of pendingDafaDeltaListeners) cb(mergedDafas);
    }
    if (changed && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('nepal_legal_shards_hydrated_v1', {
            detail: { pdfSummaries: mergedPdfs, dafaSummaries: mergedDafas, pdfMetadata: mergedMetas },
          })
        );
      } catch {
        // ignore
      }
    }

    return {
      pdfSummaries: mergedPdfs,
      dafaSummaries: mergedDafas,
      pdfMetadata: mergedMetas,
      changed,
    };
  })().finally(() => {
    deltaSyncInFlight = null;
    pendingPdfDeltaListeners.clear();
    pendingDafaDeltaListeners.clear();
  });

  deltaSyncInFlight = run;
  return run;
}

let backgroundDeltaSyncTimer: number | null = null;

function scheduleBackgroundDeltaSync(options?: {
  watermarkIso?: string;
  onPdfUpdate?: (records: StoredPdfSummaryRecord[]) => void;
  onDafaUpdate?: (records: StoredDafaSummaryRecord[]) => void;
}): void {
  if (options?.onPdfUpdate) pendingPdfDeltaListeners.add(options.onPdfUpdate);
  if (options?.onDafaUpdate) pendingDafaDeltaListeners.add(options.onDafaUpdate);
  if (deltaSyncInFlight || typeof window === 'undefined') {
    void syncTursoDeltaSince(options?.watermarkIso).catch(() => null);
    return;
  }
  if (backgroundDeltaSyncTimer !== null) return;
  backgroundDeltaSyncTimer = window.setTimeout(() => {
    backgroundDeltaSyncTimer = null;
    const run = () => {
      void syncTursoDeltaSince(options?.watermarkIso).catch(() => null);
    };
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(run, { timeout: 2500 });
    } else {
      run();
    }
  }, 1600);
}

async function fetchCoreSummariesFromServer(forceFresh = false): Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> {
  if (coreSyncInFlight && !forceFresh) return coreSyncInFlight;
  const run = (async () => {
    const url = forceFresh ? '/api/get-summaries?type=core&fresh=1' : '/api/get-summaries?type=core';
    const { ok, data } = await safeFetchJson(url);
    if (!ok || !data?.success) {
      throw new Error(data?.error || 'Turso PDF सारांश लोड गर्न सकिएन।');
    }
    const existingPdfIdb = await idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(
      IDB_PDF_CACHE_KEY
    ).catch(() => null);
    const pdfSummaries = smartMergePdfRecords(
      existingPdfIdb?.records || [],
      Array.isArray(data.pdfSummaries) ? (data.pdfSummaries as StoredPdfSummaryRecord[]) : []
    );
    const pdfMetadata = Array.isArray(data.pdfMetadata)
      ? (data.pdfMetadata as TursoPdfMetadataRecord[])
      : [];
    const now = Date.now();
    await Promise.all([
      idbSet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY, {
        records: pdfSummaries,
        fetchedAt: now,
      }),
      idbSet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY, {
        records: pdfMetadata,
        fetchedAt: now,
      }),
    ]).catch(() => null);
    return { pdfSummaries, pdfMetadata };
  })().finally(() => {
    coreSyncInFlight = null;
  });
  coreSyncInFlight = run;
  return run;
}

async function fetchDafaSummariesFromServer(forceFresh = false): Promise<StoredDafaSummaryRecord[]> {
  if (dafaSyncInFlight && !forceFresh) return dafaSyncInFlight;
  const run = (async () => {
    const [existingIdb, fetched] = await Promise.all([
      idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
      fetchPaginatedDafaChunksFromServer(forceFresh),
    ]);
    const merged = smartMergeDafaRecords(existingIdb?.records || [], fetched);
    await idbSet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY, {
      records: merged,
      fetchedAt: Date.now(),
    }).catch(() => null);
    return merged;
  })().finally(() => {
    dafaSyncInFlight = null;
  });
  dafaSyncInFlight = run;
  return run;
}

async function fetchSummariesBundleFromServer(forceFresh = false): Promise<{
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
}> {
  if (allSyncInFlight && !forceFresh) return allSyncInFlight;
  const run = (async () => {
    const [core, dafas, existingPdfIdb, existingDafaIdb, existingMetaIdb] = await Promise.all([
      fetchCoreSummariesFromServer(forceFresh),
      fetchPaginatedDafaChunksFromServer(forceFresh),
      idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY).catch(() => null),
      idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
      idbGet<CachedCollectionPayload<TursoPdfMetadataRecord>>(IDB_META_CACHE_KEY).catch(() => null),
    ]);

    const pdfSummaries = smartMergePdfRecords(existingPdfIdb?.records || [], core.pdfSummaries);
    const dafaSummaries = smartMergeDafaRecords(existingDafaIdb?.records || [], dafas);
    const pdfMetadata = mergeByPath(existingMetaIdb?.records || [], core.pdfMetadata);

    await persistBundleToIdb({
      pdfSummaries,
      dafaSummaries,
      pdfMetadata,
      lastDeltaCheckAt: Date.now(),
    });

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
  return null;
}

export async function getCachedDafaSummary(
  dafaId: string
): Promise<StoredDafaSummaryRecord | null> {
  if (!dafaId) return null;
  try {
    const cachedIdb = await idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY);
    const localHit = cachedIdb?.records?.find(r => r.docId === dafaId);
    return localHit || null;
  } catch {
    return null;
  }
}

let staticManifestCheckInFlight = false;

function scheduleStaticManifestRefreshIfChanged(
  prevSignature: string | undefined,
  _cachedDafaCount?: number,
  cachedPdfCount?: number
): void {
  if (staticManifestCheckInFlight || idleHydrationActive || typeof window === 'undefined') return;
  staticManifestCheckInFlight = true;
  scheduleIdleTask(() => {
    void fetchSummaryShardManifest(true)
      .then(manifest => {
        if (!manifest?.contentHash) return;
        const expectedPrefix = `manifest:${manifest.contentHash}|`;
        const hashChanged = !prevSignature || !prevSignature.startsWith(expectedPrefix);
        const missingPdfCatalog =
          typeof cachedPdfCount === 'number' &&
          manifest.totalPdf > 0 &&
          cachedPdfCount === 0;
        if (hashChanged || missingPdfCatalog) {
          void fetchStaticRepoSummariesSnapshot().then(snap => {
            if (!snap) return;
            try {
              window.dispatchEvent(
                new CustomEvent('nepal_legal_shards_hydrated_v1', {
                  detail: snap,
                })
              );
            } catch {
              // ignore
            }
          });
        }
      })
      .catch(() => null)
      .finally(() => {
        staticManifestCheckInFlight = false;
      });
  }, 800);
}

export async function listAllCachedPdfSummaries(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (records: StoredPdfSummaryRecord[]) => void;
}): Promise<StoredPdfSummaryRecord[]> {
  const [cachedIdb, snapMeta] = await Promise.all([
    idbGet<CachedCollectionPayload<StoredPdfSummaryRecord>>(IDB_PDF_CACHE_KEY).catch(() => null),
    idbGet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY).catch(() => null),
  ]);
  const hasCached = Boolean(cachedIdb && Array.isArray(cachedIdb.records) && cachedIdb.records.length > 0);

  if (!options?.forceRefresh && hasCached && cachedIdb?.records) {
    scheduleStaticManifestRefreshIfChanged(
      snapMeta?.snapshotSignature,
      undefined,
      cachedIdb.records.length
    );
    scheduleBackgroundDeltaSync({
      watermarkIso: snapMeta?.watermarkIso,
      onPdfUpdate: options?.onBackgroundUpdate,
    });
    return cachedIdb.records;
  }

  try {
    if (!options?.forceRefresh) {
      const staticSnap = await fetchStaticRepoSummariesSnapshot();
      if (staticSnap && staticSnap.pdfSummaries.length > 0) {
        scheduleBackgroundDeltaSync({
          watermarkIso: staticSnap.watermarkIso,
          onPdfUpdate: options?.onBackgroundUpdate,
        });
        return staticSnap.pdfSummaries;
      }
      if (hasCached && cachedIdb?.records) return cachedIdb.records;
      return [];
    }
    const bundle = await fetchSummariesBundleFromServer(true);
    return bundle.pdfSummaries;
  } catch {
    return cachedIdb?.records || [];
  }
}

export async function listAllCachedDafaSummaries(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (records: StoredDafaSummaryRecord[]) => void;
}): Promise<StoredDafaSummaryRecord[]> {
  const [cachedIdb, snapMeta] = await Promise.all([
    idbGet<CachedCollectionPayload<StoredDafaSummaryRecord>>(IDB_DAFA_CACHE_KEY).catch(() => null),
    idbGet<RepoSnapshotMeta>(IDB_SNAPSHOT_META_KEY).catch(() => null),
  ]);
  const hasCached = Boolean(cachedIdb && Array.isArray(cachedIdb.records) && cachedIdb.records.length > 0);

  if (!options?.forceRefresh && hasCached && cachedIdb?.records) {
    scheduleStaticManifestRefreshIfChanged(
      snapMeta?.snapshotSignature,
      cachedIdb.records.length
    );
    scheduleBackgroundDeltaSync({
      watermarkIso: snapMeta?.watermarkIso,
      onDafaUpdate: options?.onBackgroundUpdate,
    });
    return cachedIdb.records;
  }

  try {
    if (!options?.forceRefresh) {
      const staticSnap = await fetchStaticRepoSummariesSnapshot();
      if (staticSnap && staticSnap.dafaSummaries.length > 0) {
        if (!idleHydrationActive) {
          scheduleBackgroundDeltaSync({
            watermarkIso: staticSnap.watermarkIso,
            onDafaUpdate: options?.onBackgroundUpdate,
          });
        }
        return staticSnap.dafaSummaries;
      }
      if (hasCached && cachedIdb?.records) return cachedIdb.records;
      return [];
    }
    const bundle = await fetchSummariesBundleFromServer(true);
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
    if (!options?.forceRefresh) {
      const staticSnap = await fetchStaticRepoSummariesSnapshot();
      if (staticSnap && staticSnap.pdfMetadata.length > 0) {
        return staticSnap.pdfMetadata;
      }
      return cachedIdb?.records || [];
    }
    const bundle = await fetchSummariesBundleFromServer(true);
    return bundle.pdfMetadata;
  } catch {
    return cachedIdb?.records || [];
  }
}

async function fetchStaticUpdafaInventorySnapshot(): Promise<PdfUpdafaInventoryRecord[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const staticRes = await fetch('/data/updafa_inventory.json', {
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    });
    if (!staticRes.ok) return null;
    const ct = staticRes.headers.get('content-type') || '';
    if (!ct.includes('application/json') && !ct.includes('text/plain')) return null;
    const json = (await staticRes.json()) as any;
    if (Array.isArray(json?.records) && json.records.length > 0) {
      await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
        IDB_UPDAFA_INV_CACHE_KEY,
        { records: json.records, fetchedAt: Date.now() }
      ).catch(() => null);
      return json.records as PdfUpdafaInventoryRecord[];
    }
    return null;
  } catch {
    return null;
  }
}

function scheduleBackgroundUpdafaSync(
  currentRecords: PdfUpdafaInventoryRecord[],
  onBackgroundUpdate?: (records: PdfUpdafaInventoryRecord[]) => void
): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastUpdafaBgCheckAt < DELTA_CHECK_MIN_INTERVAL_MS) return;
  lastUpdafaBgCheckAt = now;
  scheduleIdleTask(() => {
    void safeFetchJson('/api/updafa-inventory?fresh=1')
      .then(async ({ ok, data }) => {
        if (!ok || !data?.success || !Array.isArray(data.records)) return;
        const freshRecords = data.records as PdfUpdafaInventoryRecord[];
        const prevMax = computeMaxUpdatedIso([], [], currentRecords);
        const nextMax = computeMaxUpdatedIso([], [], freshRecords);
        const changed =
          freshRecords.length !== currentRecords.length ||
          (nextMax && nextMax > prevMax);
        if (changed) {
          await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
            IDB_UPDAFA_INV_CACHE_KEY,
            { records: freshRecords, fetchedAt: Date.now() }
          ).catch(() => null);
          onBackgroundUpdate?.(freshRecords);
        }
      })
      .catch(() => null);
  }, 1500);
}

export async function listCachedUpdafaInventory(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (records: PdfUpdafaInventoryRecord[]) => void;
}): Promise<PdfUpdafaInventoryRecord[]> {
  const cachedIdb = await idbGet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
    IDB_UPDAFA_INV_CACHE_KEY
  ).catch(() => null);

  if (!options?.forceRefresh && cachedIdb?.records && cachedIdb.records.length > 0) {
    scheduleBackgroundUpdafaSync(cachedIdb.records, options?.onBackgroundUpdate);
    return cachedIdb.records;
  }

  if (!options?.forceRefresh) {
    const staticInv = await fetchStaticUpdafaInventorySnapshot();
    if (staticInv && staticInv.length > 0) {
      scheduleBackgroundUpdafaSync(staticInv, options?.onBackgroundUpdate);
      return staticInv;
    }
    return cachedIdb?.records || [];
  }

  try {
    const { ok, data } = await safeFetchJson('/api/updafa-inventory?fresh=1');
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
  documentsList?: DocumentSummary[];
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
  onProgressDetail?: (info: { current: number; total: number; label: string }) => void;
}): Promise<{
  records: PdfUpdafaInventoryRecord[];
  scannedDocsCount: number;
  extractedTextDocsCount: number;
  ocrNeededDocsCount: number;
  totalDetectedUpdafas: number;
  githubSynced: boolean;
}> {
  const user = getActiveAuthUser();
  if (!user || !isCurrentUserAdminOrOwner(user.uid)) {
    throw new Error('उपदफा संख्या स्क्यान गर्ने अनुमति Owner वा Admin लाई मात्र छ।');
  }

  const uniqueDocs: DocumentSummary[] = [];
  if (!options?.targetPdfPath && Array.isArray(options?.documentsList) && options.documentsList.length > 0) {
    const seenKeys = new Set<string>();
    for (const doc of options.documentsList) {
      const k = canonicalPdfKey(doc.filename || doc.path);
      if (!k || seenKeys.has(k)) continue;
      seenKeys.add(k);
      uniqueDocs.push(doc);
    }
  }

  const callScan = async (scanBody: {
    targetPdfPath?: string;
    targetPdfPaths?: string[];
    skipGitHubSync?: boolean;
  }) => {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const idToken = await user.getIdToken();
    const { ok, data } = await safeFetchJson('/api/updafa-inventory/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(scanBody),
      signal: options?.signal,
    });
    if (!ok || !data?.success) {
      throw new Error(data?.error || 'PDF उपदफा स्क्यान गर्न सकिएन।');
    }
    return {
      records: Array.isArray(data.records) ? (data.records as PdfUpdafaInventoryRecord[]) : [],
      scannedDocsCount: Number(data.scannedDocsCount || 0),
      extractedTextDocsCount: Number(data.extractedTextDocsCount || 0),
      ocrNeededDocsCount: Number(data.ocrNeededDocsCount || 0),
      totalDetectedUpdafas: Number(data.totalDetectedUpdafas || 0),
      githubSynced: Boolean(data.githubSynced),
    };
  };

  if (uniqueDocs.length > 1) {
    const BATCH_SIZE = 8;
    let latestRecords: PdfUpdafaInventoryRecord[] = [];
    let totalScanned = 0;
    let totalExtracted = 0;
    let totalOcrNeeded = 0;
    let latestTotalUpdafas = 0;
    let githubSynced = false;

    for (let i = 0; i < uniqueDocs.length; i += BATCH_SIZE) {
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const batch = uniqueDocs.slice(i, i + BATCH_SIZE);
      const batchEnd = Math.min(i + BATCH_SIZE, uniqueDocs.length);
      const label = batch[0]?.filename || `ब्याच ${batchEnd}/${uniqueDocs.length}`;
      options?.onProgress?.(`उपदफा स्क्यान हुँदै: ${label} (${batchEnd}/${uniqueDocs.length})`);
      options?.onProgressDetail?.({
        current: i,
        total: uniqueDocs.length,
        label,
      });

      const isLast = batchEnd >= uniqueDocs.length;
      const chunkRes = await callScan({
        targetPdfPaths: batch.map(d => d.path),
        skipGitHubSync: !isLast,
      });
      latestRecords = chunkRes.records;
      totalScanned += chunkRes.scannedDocsCount;
      totalExtracted += chunkRes.extractedTextDocsCount;
      totalOcrNeeded += chunkRes.ocrNeededDocsCount;
      latestTotalUpdafas = chunkRes.totalDetectedUpdafas;
      if (isLast) githubSynced = chunkRes.githubSynced;

      options?.onProgressDetail?.({
        current: batchEnd,
        total: uniqueDocs.length,
        label: batch[batch.length - 1]?.filename || label,
      });
    }

    await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
      IDB_UPDAFA_INV_CACHE_KEY,
      { records: latestRecords, fetchedAt: Date.now() }
    ).catch(() => null);

    return {
      records: latestRecords,
      scannedDocsCount: totalScanned,
      extractedTextDocsCount: totalExtracted,
      ocrNeededDocsCount: totalOcrNeeded,
      totalDetectedUpdafas: latestTotalUpdafas,
      githubSynced,
    };
  }

  const singleRes = await callScan({
    targetPdfPath: options?.targetPdfPath,
  });
  await idbSet<CachedCollectionPayload<PdfUpdafaInventoryRecord>>(
    IDB_UPDAFA_INV_CACHE_KEY,
    { records: singleRes.records, fetchedAt: Date.now() }
  ).catch(() => null);
  return singleRes;
}

// ============================================================================
// Admin / Owner Writes to Turso + GitHub data/summaries.json
// ============================================================================

async function postSummariesToServer(
  payload: {
    pdfSummaries?: Array<Partial<StoredPdfSummaryRecord>>;
    dafaSummaries?: Array<Partial<StoredDafaSummaryRecord & DafaSummaryItem>>;
    pdfMetadata?: Array<Partial<TursoPdfMetadataRecord>>;
    skipGitHubSync?: boolean;
    commitMessage?: string;
  },
  options?: { signal?: AbortSignal }
): Promise<{
  savedPdfs: StoredPdfSummaryRecord[];
  savedDafas: StoredDafaSummaryRecord[];
  savedMetadata: TursoPdfMetadataRecord[];
  githubSynced: boolean;
  githubError?: string;
}> {
  if (options?.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const user = getActiveAuthUser();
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
    signal: options?.signal,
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
          : prev?.summaryNepali && prev.summaryNepali !== 'सारांश उपलब्ध छ।'
          ? prev.summaryNepali
          : item.updafaSummary || prev?.updafaSummary || item.summaryNepali || '',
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
  const CHUNK_SIZE = 50;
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
          ? rSec === itemSec && rAnu === itemAnu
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
  onProgressDetail?: (info: { current: number; total: number; label: string }) => void;
  signal?: AbortSignal;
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

  const CHUNK_PDF = 40;
  const CHUNK_DAFA = 60;
  const CHUNK_META = 100;

  type BatchTask = {
    pdfSummaries?: Array<Partial<StoredPdfSummaryRecord>>;
    dafaSummaries?: Array<Partial<StoredDafaSummaryRecord>>;
    pdfMetadata?: Array<Partial<TursoPdfMetadataRecord>>;
    itemCount: number;
    label: string;
  };
  const tasks: BatchTask[] = [];

  for (let i = 0; i < params.pdfSummaries.length; i += CHUNK_PDF) {
    const slice = params.pdfSummaries.slice(i, i + CHUNK_PDF);
    tasks.push({
      pdfSummaries: slice,
      itemCount: slice.length,
      label: `PDF सारांश (${Math.min(i + CHUNK_PDF, params.pdfSummaries.length)}/${params.pdfSummaries.length})`,
    });
  }
  for (let i = 0; i < params.dafaSummaries.length; i += CHUNK_DAFA) {
    const slice = params.dafaSummaries.slice(i, i + CHUNK_DAFA);
    tasks.push({
      dafaSummaries: slice,
      itemCount: slice.length,
      label: `दफा सारांश (${Math.min(i + CHUNK_DAFA, params.dafaSummaries.length)}/${params.dafaSummaries.length})`,
    });
  }
  for (let i = 0; i < params.pdfMetadata.length; i += CHUNK_META) {
    const slice = params.pdfMetadata.slice(i, i + CHUNK_META);
    tasks.push({
      pdfMetadata: slice,
      itemCount: slice.length,
      label: `PDF विवरण (${Math.min(i + CHUNK_META, params.pdfMetadata.length)}/${params.pdfMetadata.length})`,
    });
  }

  const totalItems =
    params.pdfSummaries.length + params.dafaSummaries.length + params.pdfMetadata.length;

  if (tasks.length === 0) {
    return { savedPdfCount: 0, savedDafaCount: 0, savedMetadataCount: 0, githubSynced: false };
  }

  let completedItems = 0;
  for (let idx = 0; idx < tasks.length; idx++) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const t = tasks[idx];
    const isLast = idx === tasks.length - 1;
    params.onProgress?.(`Turso मा सार्दै: ${t.label}...`);
    params.onProgressDetail?.({
      current: completedItems,
      total: Math.max(1, totalItems),
      label: t.label,
    });
    const res = await postSummariesToServer(
      {
        pdfSummaries: t.pdfSummaries,
        dafaSummaries: t.dafaSummaries,
        pdfMetadata: t.pdfMetadata,
        skipGitHubSync: !isLast,
        commitMessage: isLast
          ? `Sync all old data to data/summaries.json & data/pdfs.json`
          : undefined,
      },
      { signal: params.signal }
    );
    completedItems += t.itemCount;
    params.onProgressDetail?.({
      current: Math.min(totalItems, completedItems),
      total: Math.max(1, totalItems),
      label: t.label,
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
  const user = getActiveAuthUser();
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
  const user = getActiveAuthUser();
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

// ---------------------------------------------------------------------------
// Sabdakosh Dictionary Client Store (Turso + GitHub Sync + IDB Cache)
// ---------------------------------------------------------------------------

const SABDAKOSH_STATIC_SIG_KEY = 'sabdakosh_static_sig_v2';

function mergeSabdakoshWithTursoDelta(
  baseEntries: SabdakoshEntry[],
  tursoEntries: SabdakoshEntry[]
): SabdakoshEntry[] {
  if (!tursoEntries || tursoEntries.length === 0) return baseEntries;
  const byId = new Map<string, SabdakoshEntry>();
  for (const b of baseEntries) {
    if (b?.id) byId.set(b.id, b);
  }
  for (const t of tursoEntries) {
    if (t?.id) byId.set(t.id, t);
  }
  return hydrateSabdakoshEntries(Array.from(byId.values()));
}

async function fetchStaticSabdakoshSnapshot(): Promise<SabdakoshEntry[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const staticRes = await fetch('/data/sabdakosh.json', {
      headers: { Accept: 'application/json' },
    });
    if (!staticRes.ok) return null;
    const ct = staticRes.headers.get('content-type') || '';
    if (!ct.includes('application/json') && !ct.includes('text/plain')) return null;
    const json = (await staticRes.json()) as SabdakoshDataset;
    if (Array.isArray(json?.entries) && json.entries.length > 0) {
      const hydrated = hydrateSabdakoshEntries(json.entries);
      const sig = `${json.totalEntries || hydrated.length}:${json.updatedAt || ''}`;
      try {
        localStorage.setItem(SABDAKOSH_STATIC_SIG_KEY, sig);
      } catch {
        // ignore storage quota
      }
      await idbSet<CachedCollectionPayload<SabdakoshEntry>>(IDB_SABDAKOSH_CACHE_KEY, {
        records: hydrated,
        fetchedAt: Date.now(),
      }).catch(() => null);
      return hydrated;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchPaginatedSabdakoshFromServer(options: {
  tursoOnly?: boolean;
  forceFresh?: boolean;
  onChunk?: (accumulated: SabdakoshEntry[]) => void;
}): Promise<{
  entries: SabdakoshEntry[];
  source: 'turso' | 'github';
  totalEntries: number;
  latestUpdatedAt?: string;
  sourcePdfName?: string;
  sourcePdfPath?: string;
}> {
  const PAGE_SIZE = 3500;
  const freshParam = options.forceFresh ? '&fresh=1' : '';
  const tursoParam = options.tursoOnly ? '&tursoOnly=1' : '';

  const metaResp = await safeFetchJson(
    `/api/sabdakosh?metaOnly=1${tursoParam}${freshParam}`
  );
  const totalFromMeta =
    metaResp.ok && metaResp.data?.success ? Number(metaResp.data.totalEntries || 0) : 0;
  const latestUpdatedAt = String(metaResp.data?.latestUpdatedAt || '');
  const metaSource: 'turso' | 'github' =
    metaResp.data?.source === 'github' ? 'github' : 'turso';

  const collected: SabdakoshEntry[] = [];
  let sourcePdfName: string | undefined;
  let sourcePdfPath: string | undefined;

  if (totalFromMeta > 0) {
    const offsets: number[] = [];
    for (let off = 0; off < totalFromMeta; off += PAGE_SIZE) {
      offsets.push(off);
    }

    const CONCURRENCY = 3;
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const batchOffsets = offsets.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(
        batchOffsets.map(off =>
          safeFetchJson(
            `/api/sabdakosh?limit=${PAGE_SIZE}&offset=${off}${tursoParam}${freshParam}`
          ).catch(() => ({ ok: false, status: 0, data: null }))
        )
      );
      for (const pageResp of batchResults) {
        if (!pageResp.ok || !pageResp.data?.success) continue;
        if (!sourcePdfName && pageResp.data.sourcePdfName) {
          sourcePdfName = String(pageResp.data.sourcePdfName);
        }
        if (!sourcePdfPath && pageResp.data.sourcePdfPath) {
          sourcePdfPath = String(pageResp.data.sourcePdfPath);
        }
        if (Array.isArray(pageResp.data.entries) && pageResp.data.entries.length > 0) {
          collected.push(...hydrateSabdakoshEntries(pageResp.data.entries));
        }
      }
      if (collected.length > 0 && i === 0) {
        options.onChunk?.(collected.slice());
      }
    }

    return {
      entries: collected,
      source: metaSource,
      totalEntries: collected.length || totalFromMeta,
      latestUpdatedAt,
      sourcePdfName,
      sourcePdfPath,
    };
  }

  // Fallback cursor loop if metaOnly returned 0 or was unsupported
  let offset = 0;
  while (true) {
    const pageResp = await safeFetchJson(
      `/api/sabdakosh?limit=${PAGE_SIZE}&offset=${offset}${tursoParam}${freshParam}`
    );
    if (!pageResp.ok || !pageResp.data?.success) break;
    const rawChunk = Array.isArray(pageResp.data.entries) ? pageResp.data.entries : [];
    if (rawChunk.length === 0) break;
    if (!sourcePdfName && pageResp.data.sourcePdfName) {
      sourcePdfName = String(pageResp.data.sourcePdfName);
    }
    if (!sourcePdfPath && pageResp.data.sourcePdfPath) {
      sourcePdfPath = String(pageResp.data.sourcePdfPath);
    }
    collected.push(...hydrateSabdakoshEntries(rawChunk));
    if (!pageResp.data.hasMore) break;
    offset =
      typeof pageResp.data.nextOffset === 'number' && pageResp.data.nextOffset > offset
        ? pageResp.data.nextOffset
        : offset + rawChunk.length;
    if (offset > 500000) break;
  }

  return {
    entries: collected,
    source: metaSource,
    totalEntries: collected.length,
    latestUpdatedAt,
    sourcePdfName,
    sourcePdfPath,
  };
}

export async function fetchSabdakoshFromTursoOrStatic(options?: {
  forceRefresh?: boolean;
  onBackgroundUpdate?: (entries: SabdakoshEntry[]) => void;
}): Promise<{
  entries: SabdakoshEntry[];
  source: 'turso' | 'github';
  totalEntries: number;
  sourcePdfName?: string;
  sourcePdfPath?: string;
}> {
  const cachedIdb = await idbGet<CachedCollectionPayload<SabdakoshEntry>>(
    IDB_SABDAKOSH_CACHE_KEY
  ).catch(() => null);

  let prevSig = '';
  try {
    prevSig = localStorage.getItem(SABDAKOSH_STATIC_SIG_KEY) || '';
  } catch {
    prevSig = '';
  }

  // On normal page loads, return IDB/static immediately while checking Turso delta-head silently in background
  if (!options?.forceRefresh) {
    const scheduleSabdaBg = (baseEntries: SabdakoshEntry[]) => {
      if (typeof window === 'undefined' || !options?.onBackgroundUpdate) return;
      const now = Date.now();
      if (lastTursoFallbackMemoryAt > 0 && now - lastTursoFallbackMemoryAt < TURSO_FALLBACK_COOLDOWN_MS) {
        return;
      }
      if (now - lastSabdakoshBgCheckAt < DELTA_CHECK_MIN_INTERVAL_MS) return;
      lastSabdakoshBgCheckAt = now;
      scheduleIdleTask(() => {
        void fetchDeltaHeadFromServer()
          .then(async headResp => {
            if (headResp.fallbackUsed || !headResp.deltaHead) return;
            const head = headResp.deltaHead;
            if (head.totalSabdakosh > baseEntries.length || (head.totalSabdakosh > 0 && baseEntries.length === 0)) {
              const refreshed = await fetchSabdakoshFromTursoOrStatic({ forceRefresh: true });
              if (refreshed.entries.length > baseEntries.length) {
                options.onBackgroundUpdate?.(refreshed.entries);
              }
            }
          })
          .catch(() => null);
      }, 2200);
    };

    if (cachedIdb?.records && cachedIdb.records.length > 0) {
      const hydratedCached = hydrateSabdakoshEntries(cachedIdb.records);
      scheduleSabdaBg(hydratedCached);
      return {
        entries: hydratedCached,
        source: 'github',
        totalEntries: hydratedCached.length,
      };
    }
    const staticData = await fetchStaticSabdakoshSnapshot();
    const entries = staticData || [];
    scheduleSabdaBg(entries);
    return {
      entries,
      source: 'github',
      totalEntries: entries.length,
    };
  }

  // Manual/Admin refresh (forceRefresh: true): fetch from static + Turso delta
  const staticData = await fetchStaticSabdakoshSnapshot();
  try {
    const fetched = await fetchPaginatedSabdakoshFromServer({
      tursoOnly: Boolean(staticData && staticData.length > 0),
      forceFresh: true,
      onChunk:
        !staticData || staticData.length === 0 ? options?.onBackgroundUpdate : undefined,
    });
    const finalEntries =
      staticData && staticData.length > 0
        ? mergeSabdakoshWithTursoDelta(staticData, fetched.entries)
        : fetched.entries;
    if (finalEntries.length > 0) {
      try {
        localStorage.setItem(
          SABDAKOSH_STATIC_SIG_KEY,
          `${finalEntries.length}:${fetched.latestUpdatedAt || 'turso'}`
        );
      } catch {
        // ignore storage quota
      }
      await idbSet<CachedCollectionPayload<SabdakoshEntry>>(IDB_SABDAKOSH_CACHE_KEY, {
        records: finalEntries,
        fetchedAt: Date.now(),
      }).catch(() => null);
      return {
        entries: finalEntries,
        source: fetched.source || 'turso',
        totalEntries: finalEntries.length,
        sourcePdfName: fetched.sourcePdfName,
        sourcePdfPath: fetched.sourcePdfPath,
      };
    }
  } catch {
    // Fall back to static/cached
  }

  const fallbackEntries = staticData || cachedIdb?.records || [];
  return {
    entries: fallbackEntries,
    source: 'github',
    totalEntries: fallbackEntries.length,
  };
}

export async function saveSabdakoshEntriesViaServer(payload: {
  entries: Partial<SabdakoshEntry>[];
  sourcePdfName?: string;
  sourcePdfPath?: string;
  commitMessage?: string;
}): Promise<{
  savedCount: number;
  totalEntries: number;
  githubSynced: boolean;
}> {
  const user = getActiveAuthUser();
  if (!user) {
    throw new Error('प्रमाणीकरण आवश्यक छ। कृपया पहिले Google Sign-In गर्नुहोस्।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/sabdakosh', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'शब्दकोश सेभ गर्न सकिएन।');
  }

  // Refresh local IDB cache
  void fetchSabdakoshFromTursoOrStatic({ forceRefresh: true });

  return {
    savedCount: Number(data.savedCount || 0),
    totalEntries: Number(data.totalEntries || 0),
    githubSynced: Boolean(data.githubSync?.synced),
  };
}

export async function deleteSabdakoshEntryViaServer(id: string): Promise<{
  deleted: boolean;
  totalEntries: number;
  githubSynced: boolean;
}> {
  const user = getActiveAuthUser();
  if (!user) {
    throw new Error('प्रमाणीकरण आवश्यक छ। कृपया पहिले Google Sign-In गर्नुहोस्।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/sabdakosh', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ action: 'delete', id }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'शब्दकोश मेटाउन सकिएन।');
  }

  void fetchSabdakoshFromTursoOrStatic({ forceRefresh: true });

  return {
    deleted: Boolean(data.deleted),
    totalEntries: Number(data.totalEntries || 0),
    githubSynced: Boolean(data.githubSync?.synced),
  };
}

export async function syncSabdakoshGitHubViaServer(): Promise<{
  synced: boolean;
  totalEntries: number;
  message?: string;
}> {
  const user = getActiveAuthUser();
  if (!user) {
    throw new Error('प्रमाणीकरण आवश्यक छ। कृपया पहिले Google Sign-In गर्नुहोस्।');
  }
  const idToken = await user.getIdToken();
  const { ok, data } = await safeFetchJson('/api/sabdakosh', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ action: 'sync-github' }),
  });
  if (!ok || !data?.success) {
    throw new Error(data?.error || 'GitHub सिंक गर्न सकिएन।');
  }
  return {
    synced: Boolean(data.githubSync?.synced),
    totalEntries: Number(data.totalEntries || 0),
    message: data.githubSync?.error || 'GitHub सिंक सफल भयो।',
  };
}

async function extractSabdakoshPagesInBrowserFallback(params: {
  pdfPath: string;
  startPage: number;
  endPage: number;
  maxPages: number;
  outputFormat: 'text' | 'json';
}): Promise<{
  totalPages: number;
  extractedPages: Array<{ pageNumber: number; text: string }>;
  promptTemplate: string;
} | null> {
  if (typeof window === 'undefined') return null;

  const cleanRel = params.pdfPath.replace(/^\/+/, '');
  const withPdfs = cleanRel.startsWith('pdfs/') ? cleanRel : `pdfs/${cleanRel}`;
  const pdfBaseName = withPdfs.split('/').pop() || 'sabdakosh.pdf';

  try {
    const [pdfjsLib, workerMod, preetiMod] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      import('./preetiToUnicode'),
    ]);
    if (workerMod?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }

    const candidates = getPdfCandidateUrls(withPdfs);
    for (const url of candidates) {
      let loadingTask: any = null;
      try {
        loadingTask = pdfjsLib.getDocument({
          url,
          disableAutoFetch: true,
          disableStream: false,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          wasmUrl: '/pdfjs/wasm/',
        });
        const pdfDoc = await loadingTask.promise;
        const totalPages = Number(pdfDoc.numPages || 0);
        if (totalPages <= 0) {
          await loadingTask.destroy().catch(() => {});
          continue;
        }

        const safeStart = Math.max(1, Math.min(totalPages, params.startPage || 1));
        const safeEnd = Math.max(safeStart, Math.min(totalPages, params.endPage || safeStart + 10));
        const clampedEnd = Math.min(safeEnd, safeStart + params.maxPages - 1);

        const extractedPages: Array<{ pageNumber: number; text: string }> = [];
        for (let p = safeStart; p <= clampedEnd; p++) {
          const page = await pdfDoc.getPage(p);
          const tc = await page.getTextContent();
          const styles = (tc.styles || {}) as Record<string, any>;
          const items = (tc.items || []) as any[];

          const rawJoined = items.map((it: any) => it?.str || '').join(' ');
          const preetiPage = preetiMod.isLikelyPreetiText(rawJoined);

          const decodedChunks: string[] = [];
          for (const it of items) {
            const s = String(it?.str || '');
            if (!s) continue;
            const st = styles[it.fontName];
            const isEnglishSerif = Boolean(st && (st.fontFamily === 'serif' || (st.ascent || 0) > 0.85));
            const isAsciiNumHeader = Boolean(
              st && Math.abs((st.ascent || 0) - 1.081) < 0.03 && /^\d+$/.test(s.trim())
            );

            if (/[\u0900-\u097F]/.test(s) || isEnglishSerif || isAsciiNumHeader || !preetiPage) {
              decodedChunks.push(s);
            } else {
              const cleaned = preetiMod
                .convertPreetiSegment(
                  s.replace(/…([^…Ú\n]{1,60})Ú/g, (_, inner) => `‘${inner}’`).replace(/Ù/g, '@@SEMI@@')
                )
                .replace(/@@SEMI@@/g, ';');
              decodedChunks.push(cleaned);
            }
          }

          const cleanText = decodedChunks
            .join(' ')
            .replace(/([ुू])ृ/g, '$1')
            .replace(/ृ([ुू])/g, '$1')
            .replace(/\s+([,।;:?])/g, '$1')
            .replace(/\s+/g, ' ')
            .trim();

          extractedPages.push({ pageNumber: p, text: cleanText });
          page.cleanup();
        }

        await loadingTask.destroy().catch(() => {});

        const promptTemplate = buildSabdakoshPromptTemplate({
          pdfBaseName,
          withPdfs,
          startPage: safeStart,
          endPage: clampedEnd,
          extractedPages,
          outputFormat: params.outputFormat,
        });

        return { totalPages, extractedPages, promptTemplate };
      } catch {
        if (loadingTask) {
          await loadingTask.destroy().catch(() => {});
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function extractSabdakoshPdfPagesViaServer(params: {
  pdfPath?: string;
  startPage?: number;
  endPage?: number;
  maxPages?: number;
  outputFormat?: 'text' | 'json';
}): Promise<{
  totalPages: number;
  extractedPages: Array<{ pageNumber: number; text: string }>;
  promptTemplate: string;
}> {
  const user = getActiveAuthUser();
  if (!user) {
    throw new Error('प्रमाणीकरण आवश्यक छ। कृपया पहिले Google Sign-In गर्नुहोस्।');
  }

  let serverError = '';
  try {
    const idToken = await user.getIdToken();
    const { ok, data } = await safeFetchJson('/api/sabdakosh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'extract-pages', ...params }),
    });
    if (ok && data?.success) {
      return {
        totalPages: Number(data.totalPages || 0),
        extractedPages: Array.isArray(data.extractedPages) ? data.extractedPages : [],
        promptTemplate: String(data.promptTemplate || ''),
      };
    }
    serverError = data?.error || '';
  } catch (err: any) {
    serverError = err?.message || '';
  }

  const defaultPdfPath =
    params.pdfPath ||
    'pdfs/१०. कानुनी संगालो/१०.३. भूमि शब्दकोश २०७७/भूमि शब्दकोश(तेस्रो संसोधन २०७७), २०७०-१०-०१.pdf';
  const startPage = Math.max(1, Number(params.startPage) || 14);
  const endPage = Math.max(startPage, Number(params.endPage) || startPage + 9);
  const maxPages = Math.min(40, Math.max(1, Number(params.maxPages) || 15));
  const outputFormat: 'text' | 'json' = params.outputFormat === 'json' ? 'json' : 'text';

  const browserResult = await extractSabdakoshPagesInBrowserFallback({
    pdfPath: defaultPdfPath,
    startPage,
    endPage,
    maxPages,
    outputFormat,
  });
  if (browserResult) {
    return browserResult;
  }

  throw new Error(serverError || 'PDF पृष्ठ निकाल्न सकिएन।');
}

