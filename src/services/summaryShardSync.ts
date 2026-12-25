import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  fetchGitHubWithSmartAuth,
  resolveGitHubToken,
} from './githubAuthHelper.js';
import type {
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types.js';
import type {
  GitHubSyncResult,
  TursoPdfMetadataRecord,
} from './tursoGitHubStore.js';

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

export interface BuiltSummaryShardsDataset {
  updatedAt: string;
  contentHash: string;
  manifest: SummaryShardManifest;
  manifestJson: string;
  pdfCatalogJson: string;
  shardFiles: Array<{
    entry: SummaryShardEntry;
    serializedJson: string;
  }>;
}

export interface SyncSummaryShardsResult extends GitHubSyncResult {
  shardCount: number;
  uploadedShards: number;
  deletedShards: number;
  contentHash: string;
  monolithSynced: boolean;
  monolithSkippedReason?: string;
  commitSha?: string;
}

const MONOLITH_GITHUB_MAX_BYTES = 28 * 1024 * 1024; // Keep under 28MB so 200+ PDFs never stall serverless or GitHub Contents API

export function normalizeShardText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeShardPdfKey(pdfPath?: string, pdfName?: string): string {
  return normalizeShardText(pdfPath || pdfName || 'unknown').toLowerCase();
}

export function sha256ShortHex(input: string, len = 12): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex').slice(0, len);
}

export function computeShardIdForPdf(pdfPath?: string, pdfName?: string): string {
  const key = normalizeShardPdfKey(pdfPath, pdfName);
  return `s_${sha256ShortHex(key, 12)}`;
}

function resolveInsideShardDir(baseDir: string, fileName: string): string {
  const cleanName = path.basename(String(fileName || '').trim());
  if (!cleanName || cleanName !== fileName || cleanName.includes('..')) {
    throw new Error(`अमान्य shard फाइल नाम: ${fileName}`);
  }
  const resolved = path.resolve(baseDir, cleanName);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error(`असुरक्षित shard पथ अस्वीकृत गरियो: ${fileName}`);
  }
  return resolved;
}

export function buildSummaryShardsDataset(params: {
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
  pdfMetadata: TursoPdfMetadataRecord[];
  updatedAt?: string;
}): BuiltSummaryShardsDataset {
  const updatedAt = params.updatedAt || new Date().toISOString();

  const sortedPdfs = [...params.pdfSummaries].sort((a, b) =>
    String(a.docId || '').localeCompare(String(b.docId || ''))
  );
  const sortedDafas = [...params.dafaSummaries].sort((a, b) =>
    String(a.docId || '').localeCompare(String(b.docId || ''))
  );
  const sortedMeta = [...params.pdfMetadata].sort((a, b) =>
    String(a.path || '').localeCompare(String(b.path || ''))
  );

  const byPdf = new Map<
    string,
    {
      pdfKey: string;
      pdfPath: string;
      pdfName: string;
      items: StoredDafaSummaryRecord[];
    }
  >();

  for (const item of sortedDafas) {
    const pdfKey = normalizeShardPdfKey(item.pdfPath, item.pdfName);
    if (!byPdf.has(pdfKey)) {
      byPdf.set(pdfKey, {
        pdfKey,
        pdfPath: normalizeShardText(item.pdfPath),
        pdfName: normalizeShardText(item.pdfName),
        items: [],
      });
    }
    byPdf.get(pdfKey)!.items.push(item);
  }

  const shardFiles: Array<{ entry: SummaryShardEntry; serializedJson: string }> = [];
  for (const group of byPdf.values()) {
    const id = `s_${sha256ShortHex(group.pdfKey, 12)}`;
    const file = `${id}.json`;
    const serializedJson = JSON.stringify(group.items);
    const secSet = new Set<string>();
    for (const d of group.items) {
      if (d.sectionId) secSet.add(d.sectionId);
      else if (d.anusuchiId) secSet.add(d.anusuchiId);
    }
    shardFiles.push({
      entry: {
        id,
        file,
        pdfKey: group.pdfKey,
        pdfPath: group.pdfPath,
        pdfName: group.pdfName,
        count: group.items.length,
        bytes: Buffer.byteLength(serializedJson, 'utf8'),
        hash: sha256ShortHex(serializedJson, 8),
        sections: Array.from(secSet),
      },
      serializedJson,
    });
  }

  shardFiles.sort((a, b) => a.entry.id.localeCompare(b.entry.id));

  // Streaming deterministic hash so 200+ PDFs never require cloning a huge monolith string just to hash
  const hashBuilder = crypto.createHash('sha256');
  const catalogCoreJson = JSON.stringify({
    pdfSummaries: sortedPdfs,
    pdfMetadata: sortedMeta,
  });
  hashBuilder.update(catalogCoreJson, 'utf8');
  for (const s of shardFiles) {
    hashBuilder.update(`|${s.entry.id}:${s.entry.hash}:${s.entry.count}`, 'utf8');
  }
  const contentHash = hashBuilder.digest('hex').slice(0, 16);

  const pdfCatalogJson = JSON.stringify({
    updatedAt,
    contentHash,
    pdfSummaries: sortedPdfs,
    pdfMetadata: sortedMeta,
  });
  const pdfCatalogHash = sha256ShortHex(pdfCatalogJson, 8);

  const manifest: SummaryShardManifest = {
    version: 1,
    updatedAt,
    contentHash,
    totalDafa: sortedDafas.length,
    totalPdf: sortedPdfs.length,
    totalMeta: sortedMeta.length,
    shardCount: shardFiles.length,
    pdfCatalogFile: 'pdf-summaries.json',
    pdfCatalogHash,
    shards: shardFiles.map(s => s.entry),
  };
  const manifestJson = JSON.stringify(manifest);

  return {
    updatedAt,
    contentHash,
    manifest,
    manifestJson,
    pdfCatalogJson,
    shardFiles,
  };
}

export function writeSummaryShardsToLocalAndPublic(
  dataset: BuiltSummaryShardsDataset,
  options?: { alsoWriteMonolithIfSmall?: { serializedMonolith: string | null } }
): { wroteLocal: boolean; wrotePublic: boolean } {
  if (process.env.VERCEL) return { wroteLocal: false, wrotePublic: false };
  const cwdFn = process['cwd'].bind(process);
  const root = cwdFn();
  const shardsDir = ['summary', 'shards'].join('-');
  const roots = [
    path.resolve(/* turbopackIgnore: true */ root, ['da', 'ta'].join(''), shardsDir),
    path.resolve(
      /* turbopackIgnore: true */ root,
      ['pub', 'lic'].join(''),
      ['da', 'ta'].join(''),
      shardsDir
    ),
  ];
  const expectedFiles = new Set<string>([
    'manifest.json',
    'pdf-summaries.json',
    ...dataset.shardFiles.map(s => s.entry.file),
  ]);

  let wroteLocal = false;
  let wrotePublic = false;

  for (let i = 0; i < roots.length; i++) {
    const dir = roots[i];
    try {
      fs.mkdirSync(dir, { recursive: true });
      const existing = fs.readdirSync(dir);
      for (const fname of existing) {
        if (/^s_[a-f0-9]+\.json$/i.test(fname) && !expectedFiles.has(fname)) {
          try {
            fs.unlinkSync(resolveInsideShardDir(dir, fname));
          } catch {
            // ignore unlink race
          }
        }
      }
      for (const shard of dataset.shardFiles) {
        const dest = resolveInsideShardDir(dir, shard.entry.file);
        let needsWrite = true;
        try {
          if (fs.existsSync(dest)) {
            const cur = fs.readFileSync(dest, 'utf8');
            if (cur === shard.serializedJson) needsWrite = false;
          }
        } catch {
          needsWrite = true;
        }
        if (needsWrite) {
          fs.writeFileSync(dest, shard.serializedJson, 'utf8');
        }
      }
      fs.writeFileSync(
        resolveInsideShardDir(dir, 'pdf-summaries.json'),
        dataset.pdfCatalogJson,
        'utf8'
      );
      fs.writeFileSync(
        resolveInsideShardDir(dir, 'manifest.json'),
        dataset.manifestJson,
        'utf8'
      );
      if (i === 0) wroteLocal = true;
      else wrotePublic = true;
    } catch {
      // Read-only filesystem on Vercel serverless is expected
    }
  }

  const monolithTargets = [
    path.resolve(/* turbopackIgnore: true */ root, ['da', 'ta'].join(''), 'summaries.json'),
    path.resolve(
      /* turbopackIgnore: true */ root,
      ['pub', 'lic'].join(''),
      ['da', 'ta'].join(''),
      'summaries.json'
    ),
  ];
  if (options?.alsoWriteMonolithIfSmall?.serializedMonolith) {
    const mono = options.alsoWriteMonolithIfSmall.serializedMonolith;
    for (const rel of monolithTargets) {
      try {
        fs.mkdirSync(path.dirname(rel), { recursive: true });
        fs.writeFileSync(rel, mono, 'utf8');
      } catch {
        // Read-only filesystem on Vercel serverless is expected
      }
    }
  } else if (options?.alsoWriteMonolithIfSmall) {
    // Once sharded dataset exceeds monolith threshold, remove stale monolith files so fallbacks never read outdated snapshots
    for (const rel of monolithTargets) {
      try {
        if (fs.existsSync(rel)) {
          fs.unlinkSync(rel);
        }
      } catch {
        // ignore read-only fs
      }
    }
  }

  return { wroteLocal, wrotePublic };
}

async function fetchRemoteShardManifest(
  repo: string,
  branch: string,
  token: string,
  relDir: 'data/summary-shards' | 'public/data/summary-shards'
): Promise<SummaryShardManifest | null> {
  try {
    const url = `https://api.github.com/repos/${repo}/contents/${relDir}/manifest.json?ref=${encodeURIComponent(
      branch
    )}`;
    const res = await fetchGitHubWithSmartAuth(url, {
      tokenOverride: token,
      extraHeaders: { Accept: 'application/vnd.github.raw+json' },
    });
    if (!res.ok) return null;
    const parsed = (await res.json()) as SummaryShardManifest;
    if (!parsed || !Array.isArray(parsed.shards)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function createGitHubBlobUtf8(
  repo: string,
  token: string,
  content: string
): Promise<string> {
  const res = await fetchGitHubWithSmartAuth(
    `https://api.github.com/repos/${repo}/git/blobs`,
    {
      method: 'POST',
      tokenOverride: token,
      extraHeaders: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        encoding: 'utf-8',
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub Blob सिर्जना HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  const json = (await res.json()) as { sha?: string };
  if (!json?.sha) {
    throw new Error('GitHub Blob SHA प्राप्त भएन।');
  }
  return String(json.sha);
}

export async function syncSummaryShardsToGitHub(params: {
  repo: string;
  branch: string;
  dataset: BuiltSummaryShardsDataset;
  commitMessage: string;
  touchedPdfPaths?: string[];
  monolithJsonIfEligible?: string | null;
}): Promise<SyncSummaryShardsResult> {
  const { repo, branch, dataset, commitMessage, monolithJsonIfEligible } = params;
  const { token } = resolveGitHubToken();
  const monolithBytes = monolithJsonIfEligible
    ? Buffer.byteLength(monolithJsonIfEligible, 'utf8')
    : 0;
  const monolithEligible = Boolean(
    monolithJsonIfEligible && monolithBytes <= MONOLITH_GITHUB_MAX_BYTES
  );
  const monolithSkippedReason = monolithJsonIfEligible
    ? monolithEligible
      ? undefined
      : `data/summaries.json (${(monolithBytes / (1024 * 1024)).toFixed(
          1
        )} MB) 28 MB भन्दा ठूलो भएकाले शार्ड-मात्र सिंक गरियो।`
    : undefined;

  if (!token) {
    return {
      synced: false,
      path: 'data/summary-shards/manifest.json',
      repo,
      branch,
      error: 'GITHUB_TOKEN सेट नभएकाले GitHub रिपो सिंक छोडियो।',
      shardCount: dataset.shardFiles.length,
      uploadedShards: 0,
      deletedShards: 0,
      contentHash: dataset.contentHash,
      monolithSynced: false,
      monolithSkippedReason,
    };
  }

  // Inspect existing remote manifests in parallel to upload ONLY changed/added shards + remove deleted shards
  const [remoteDataManifest, remotePublicManifest] = await Promise.all([
    fetchRemoteShardManifest(repo, branch, token, 'data/summary-shards'),
    fetchRemoteShardManifest(repo, branch, token, 'public/data/summary-shards'),
  ]);

  const remoteDataHashMap = new Map<string, string>();
  const remotePublicHashMap = new Map<string, string>();
  if (remoteDataManifest) {
    for (const s of remoteDataManifest.shards) {
      remoteDataHashMap.set(s.file, s.hash);
    }
  }
  if (remotePublicManifest) {
    for (const s of remotePublicManifest.shards) {
      remotePublicHashMap.set(s.file, s.hash);
    }
  }

  const touchedShardIds = new Set<string>();
  if (Array.isArray(params.touchedPdfPaths)) {
    for (const p of params.touchedPdfPaths) {
      if (p && p.trim()) {
        touchedShardIds.add(computeShardIdForPdf(p));
      }
    }
  }

  const changedShards = dataset.shardFiles.filter(({ entry }) => {
    if (!remoteDataManifest || !remotePublicManifest) return true;
    if (touchedShardIds.has(entry.id)) return true;
    return (
      remoteDataHashMap.get(entry.file) !== entry.hash ||
      remotePublicHashMap.get(entry.file) !== entry.hash
    );
  });

  const newShardFileSet = new Set(dataset.shardFiles.map(s => s.entry.file));
  const deletedShardFiles = new Set<string>();
  for (const f of remoteDataHashMap.keys()) {
    if (!newShardFileSet.has(f)) deletedShardFiles.add(f);
  }
  for (const f of remotePublicHashMap.keys()) {
    if (!newShardFileSet.has(f)) deletedShardFiles.add(f);
  }

  const catalogChanged =
    !remoteDataManifest ||
    !remotePublicManifest ||
    remoteDataManifest.pdfCatalogHash !== dataset.manifest.pdfCatalogHash ||
    remotePublicManifest.pdfCatalogHash !== dataset.manifest.pdfCatalogHash;

  const manifestChanged =
    !remoteDataManifest ||
    !remotePublicManifest ||
    remoteDataManifest.contentHash !== dataset.contentHash ||
    remotePublicManifest.contentHash !== dataset.contentHash;

  // Nothing changed on GitHub at all
  if (
    changedShards.length === 0 &&
    deletedShardFiles.size === 0 &&
    !catalogChanged &&
    !manifestChanged
  ) {
    return {
      synced: true,
      path: 'data/summary-shards/manifest.json',
      repo,
      branch,
      shardCount: dataset.shardFiles.length,
      uploadedShards: 0,
      deletedShards: 0,
      contentHash: dataset.contentHash,
      monolithSynced: false,
      monolithSkippedReason,
    };
  }

  // Upload blobs once per unique file content (shared between data/ and public/data/ in one atomic commit!)
  const filesToBlob: Array<{ relFile: string; content: string }> = [];
  for (const s of changedShards) {
    filesToBlob.push({ relFile: s.entry.file, content: s.serializedJson });
  }
  if (catalogChanged) {
    filesToBlob.push({ relFile: 'pdf-summaries.json', content: dataset.pdfCatalogJson });
  }
  if (manifestChanged || catalogChanged || changedShards.length > 0 || deletedShardFiles.size > 0) {
    filesToBlob.push({ relFile: 'manifest.json', content: dataset.manifestJson });
  }

  const blobResults = await runWithConcurrency(filesToBlob, 6, async item => {
    const sha = await createGitHubBlobUtf8(repo, token, item.content);
    return { relFile: item.relFile, sha };
  });

  let monolithBlobSha: string | null = null;
  if (monolithEligible && monolithJsonIfEligible) {
    try {
      monolithBlobSha = await createGitHubBlobUtf8(repo, token, monolithJsonIfEligible);
    } catch {
      monolithBlobSha = null;
    }
  }

  const treeEntries: Array<{
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string | null;
  }> = [];

  for (const b of blobResults) {
    treeEntries.push({
      path: `data/summary-shards/${b.relFile}`,
      mode: '100644',
      type: 'blob',
      sha: b.sha,
    });
    treeEntries.push({
      path: `public/data/summary-shards/${b.relFile}`,
      mode: '100644',
      type: 'blob',
      sha: b.sha,
    });
  }

  for (const delFile of deletedShardFiles) {
    if (remoteDataHashMap.has(delFile)) {
      treeEntries.push({
        path: `data/summary-shards/${delFile}`,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }
    if (remotePublicHashMap.has(delFile)) {
      treeEntries.push({
        path: `public/data/summary-shards/${delFile}`,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }
  }

  if (monolithBlobSha) {
    treeEntries.push(
      {
        path: 'data/summaries.json',
        mode: '100644',
        type: 'blob',
        sha: monolithBlobSha,
      },
      {
        path: 'public/data/summaries.json',
        mode: '100644',
        type: 'blob',
        sha: monolithBlobSha,
      }
    );
  }

  const commitTreeAttempt = async (): Promise<string> => {
    const refRes = await fetchGitHubWithSmartAuth(
      `https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
      { tokenOverride: token }
    );
    if (!refRes.ok) {
      throw new Error(`GitHub ref पढ्न असफल HTTP ${refRes.status}`);
    }
    const refJson = (await refRes.json()) as any;
    const baseCommitSha = String(refJson?.object?.sha || '');
    if (!baseCommitSha) throw new Error('GitHub HEAD commit SHA भेटिएन।');

    const commitRes = await fetchGitHubWithSmartAuth(
      `https://api.github.com/repos/${repo}/git/commits/${baseCommitSha}`,
      { tokenOverride: token }
    );
    if (!commitRes.ok) {
      throw new Error(`GitHub commit पढ्न असफल HTTP ${commitRes.status}`);
    }
    const commitJson = (await commitRes.json()) as any;
    const baseTreeSha = String(commitJson?.tree?.sha || '');
    if (!baseTreeSha) throw new Error('GitHub base tree SHA भेटिएन।');

    const treeRes = await fetchGitHubWithSmartAuth(
      `https://api.github.com/repos/${repo}/git/trees`,
      {
        method: 'POST',
        tokenOverride: token,
        extraHeaders: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_tree: baseTreeSha,
          tree: treeEntries,
        }),
      }
    );
    if (!treeRes.ok) {
      const errText = await treeRes.text().catch(() => '');
      throw new Error(`GitHub tree सिर्जना HTTP ${treeRes.status}: ${errText.slice(0, 140)}`);
    }
    const treeJson = (await treeRes.json()) as any;
    const newTreeSha = String(treeJson?.sha || '');
    if (!newTreeSha) throw new Error('GitHub नयाँ tree SHA प्राप्त भएन।');

    const newCommitRes = await fetchGitHubWithSmartAuth(
      `https://api.github.com/repos/${repo}/git/commits`,
      {
        method: 'POST',
        tokenOverride: token,
        extraHeaders: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMessage,
          tree: newTreeSha,
          parents: [baseCommitSha],
        }),
      }
    );
    if (!newCommitRes.ok) {
      const errText = await newCommitRes.text().catch(() => '');
      throw new Error(`GitHub commit सिर्जना HTTP ${newCommitRes.status}: ${errText.slice(0, 140)}`);
    }
    const newCommitJson = (await newCommitRes.json()) as any;
    const newCommitSha = String(newCommitJson?.sha || '');
    if (!newCommitSha) throw new Error('GitHub नयाँ commit SHA प्राप्त भएन।');

    const patchRes = await fetchGitHubWithSmartAuth(
      `https://api.github.com/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
      {
        method: 'PATCH',
        tokenOverride: token,
        extraHeaders: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sha: newCommitSha,
          force: false,
        }),
      }
    );
    if (!patchRes.ok) {
      const errText = await patchRes.text().catch(() => '');
      const err = new Error(`GitHub branch update HTTP ${patchRes.status}: ${errText.slice(0, 140)}`);
      (err as any).status = patchRes.status;
      throw err;
    }
    return newCommitSha;
  };

  try {
    let commitSha: string;
    try {
      commitSha = await commitTreeAttempt();
    } catch (firstErr: any) {
      if (firstErr?.status === 409 || firstErr?.status === 422) {
        commitSha = await commitTreeAttempt();
      } else {
        throw firstErr;
      }
    }

    return {
      synced: true,
      path: 'data/summary-shards/manifest.json',
      repo,
      branch,
      shardCount: dataset.shardFiles.length,
      uploadedShards: changedShards.length,
      deletedShards: deletedShardFiles.size,
      contentHash: dataset.contentHash,
      monolithSynced: Boolean(monolithBlobSha),
      monolithSkippedReason,
      commitSha,
    };
  } catch (err: any) {
    return {
      synced: false,
      path: 'data/summary-shards/manifest.json',
      repo,
      branch,
      error: err?.message || 'GitHub shard सिंक गर्दा त्रुटि भयो।',
      shardCount: dataset.shardFiles.length,
      uploadedShards: 0,
      deletedShards: 0,
      contentHash: dataset.contentHash,
      monolithSynced: false,
      monolithSkippedReason,
    };
  }
}
