/**
 * Precomputes quantized int8 embeddings for all unique legal worker items using
 * Xenova/paraphrase-multilingual-MiniLM-L12-v2 (dtype='q8', 118 MB) so user browsers
 * load the complete vector matrix in ~50-100ms instead of burning CPU on-device.
 *
 * Designed to stay lightweight in memory (BATCH_SIZE=16, single-threaded ONNX,
 * length-sorted batching, resumable binary checkpointing).
 */
import fs from 'fs';
import path from 'path';
import { pipeline, env } from '@huggingface/transformers';
import { buildWorkerIndexItemsForDataset } from '../src/utils/localSemanticBrain';
import { mirrorRepeatedDocumentSummaries } from '../src/utils/summarySanitizer';
import type { DocumentSummary, LegalRow, StoredDafaSummaryRecord, StoredPdfSummaryRecord } from '../src/types';

const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const DTYPE = 'q8';
const BATCH_SIZE = 16;
const CHECKPOINT_EVERY = 512;

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, 'public/data');
const OUT_BIN = path.join(OUT_DIR, 'semantic-vectors-v1.bin');
const OUT_META = path.join(OUT_DIR, 'semantic-vectors-v1.meta.json');
const CHECKPOINT_BIN = '/tmp/semantic-vectors-v1.ckpt.bin';
const CHECKPOINT_META = '/tmp/semantic-vectors-v1.ckpt.json';

env.allowLocalModels = false;
env.cacheDir = '/tmp/hf-cache';
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
}

function readJsonIfExists<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function loadAllDafaSummaries(): Map<string, StoredDafaSummaryRecord> {
  const map = new Map<string, StoredDafaSummaryRecord>();
  const shardsDir = path.resolve(ROOT, 'public/data/summary-shards');
  if (!fs.existsSync(shardsDir)) return map;
  const manifest = readJsonIfExists<{
    pdfShards?: Record<string, { dafaShardFile?: string; file?: string }>;
    shards?: Array<{ dafaShardFile?: string; file?: string }>;
  }>(path.join(shardsDir, 'manifest.json'), {});
  const files = new Set<string>();
  for (const name of fs.readdirSync(shardsDir)) {
    if (name.endsWith('.json') && name !== 'manifest.json' && name !== 'pdf-summaries.json' && name !== 'pdf_summaries.json') {
      files.add(name);
    }
  }
  if (manifest.pdfShards) {
    for (const v of Object.values(manifest.pdfShards)) {
      if (v.dafaShardFile) files.add(path.basename(v.dafaShardFile));
      if (v.file) files.add(path.basename(v.file));
    }
  }
  for (const file of files) {
    const data = readJsonIfExists<unknown>(path.join(shardsDir, file), null);
    const items: StoredDafaSummaryRecord[] = Array.isArray(data)
      ? (data as StoredDafaSummaryRecord[])
      : data && typeof data === 'object' && Array.isArray((data as { items?: unknown[] }).items)
      ? ((data as { items: StoredDafaSummaryRecord[] }).items)
      : [];
    for (const rec of items) {
      if (rec && rec.docId) {
        map.set(rec.docId, rec);
      }
    }
  }
  return map;
}

function loadPdfSummaries(): StoredPdfSummaryRecord[] {
  const p = path.resolve(ROOT, 'public/data/summary-shards/pdf-summaries.json');
  const raw = readJsonIfExists<unknown>(p, []);
  if (Array.isArray(raw)) return raw as StoredPdfSummaryRecord[];
  if (raw && typeof raw === 'object') {
    const obj = raw as { pdfSummaries?: unknown[]; items?: unknown[] };
    if (Array.isArray(obj.pdfSummaries)) return obj.pdfSummaries as StoredPdfSummaryRecord[];
    if (Array.isArray(obj.items)) return obj.items as StoredPdfSummaryRecord[];
  }
  return [];
}

function quantizeNormalizedToInt8(vec: ArrayLike<number>, offset: number, dim: number, dst: Int8Array, dstOffset: number) {
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    const v = Number(vec[offset + d] || 0);
    normSq += v * v;
  }
  const inv = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
  for (let d = 0; d < dim; d++) {
    const q = Math.round(Number(vec[offset + d] || 0) * inv * 127);
    dst[dstOffset + d] = Math.max(-127, Math.min(127, q));
  }
}

async function main() {
  const t0 = Date.now();
  console.log('[semantic-vectors] Loading catalog, rows, and summary shards...');
  const rawRows = readJsonIfExists<LegalRow[]>(path.resolve(ROOT, 'public/data/all_rows.json'), []);
  const rawPdfCatalog = readJsonIfExists<unknown>(path.resolve(ROOT, 'public/data/pdfs.json'), []);
  const pdfCatalog: DocumentSummary[] = Array.isArray(rawPdfCatalog)
    ? (rawPdfCatalog as DocumentSummary[])
    : rawPdfCatalog && typeof rawPdfCatalog === 'object' && Array.isArray((rawPdfCatalog as { pdfs?: unknown[] }).pdfs)
    ? ((rawPdfCatalog as { pdfs: DocumentSummary[] }).pdfs)
    : [];
  if (rawRows.length === 0) {
    throw new Error('public/data/all_rows.json is empty or missing');
  }
  const rawDafaMap = loadAllDafaSummaries();
  const rawPdfSummaries = loadPdfSummaries();
  const mirrored = mirrorRepeatedDocumentSummaries(
    pdfCatalog,
    rawRows,
    rawPdfSummaries,
    Array.from(rawDafaMap.values())
  );
  const dafaMap = new Map<string, StoredDafaSummaryRecord>();
  for (const rec of mirrored.dafas) {
    if (rec && rec.docId) dafaMap.set(rec.docId, rec);
  }

  const { datasetKey, workerItems } = buildWorkerIndexItemsForDataset(
    rawRows,
    dafaMap,
    mirrored.pdfs
  );
  const count = workerItems.length;
  console.log(
    `[semantic-vectors] Built ${count} unique worker items (datasetKey=${datasetKey}, rawRows=${rawRows.length}, rawDafas=${rawDafaMap.size}, mirroredDafas=${dafaMap.size})`
  );

  // Length-sort indices to minimize padding overhead & RAM spikes during ONNX inference
  const order = workerItems
    .map((item, origIdx) => ({ origIdx, len: (item.searchText || item.text || '').length }))
    .sort((a, b) => a.len - b.len);

  const dim = 384;
  let int8All = new Int8Array(count * dim);
  let startOrderIdx = 0;

  if (fs.existsSync(CHECKPOINT_META) && fs.existsSync(CHECKPOINT_BIN)) {
    const ckpt = readJsonIfExists<{ datasetKey?: string; nextOrderIdx?: number; count?: number; dim?: number }>(
      CHECKPOINT_META,
      {}
    );
    if (
      ckpt.datasetKey === datasetKey &&
      ckpt.count === count &&
      ckpt.dim === dim &&
      typeof ckpt.nextOrderIdx === 'number' &&
      ckpt.nextOrderIdx > 0 &&
      ckpt.nextOrderIdx < count
    ) {
      const buf = fs.readFileSync(CHECKPOINT_BIN);
      if (buf.byteLength === count * dim) {
        int8All = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        startOrderIdx = ckpt.nextOrderIdx;
        console.log(`[semantic-vectors] Resuming from checkpoint ${startOrderIdx}/${count}`);
      }
    }
  }

  console.log(`[semantic-vectors] Loading ${MODEL_ID} (dtype=${DTYPE}, batch=${BATCH_SIZE})...`);
  const extractor = await pipeline('feature-extraction', MODEL_ID, { dtype: DTYPE });
  let doneSinceLastLog = 0;

  for (let i = startOrderIdx; i < count; i += BATCH_SIZE) {
    const slice = order.slice(i, i + BATCH_SIZE);
    const texts = slice.map(s => (workerItems[s.origIdx].searchText || workerItems[s.origIdx].text || '').slice(0, 1200));
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    const data = out?.data as Float32Array | number[];
    const dimsArr: number[] = Array.isArray(out?.dims) ? out.dims : [slice.length, dim];
    const actualDim = dimsArr[dimsArr.length - 1] || dim;
    if (actualDim !== dim) {
      throw new Error(`Unexpected embedding dim ${actualDim} (expected ${dim})`);
    }
    for (let j = 0; j < slice.length; j++) {
      quantizeNormalizedToInt8(data, j * dim, dim, int8All, slice[j].origIdx * dim);
    }

    const done = Math.min(count, i + BATCH_SIZE);
    doneSinceLastLog += slice.length;
    if (done === slice.length || doneSinceLastLog >= CHECKPOINT_EVERY || done === count) {
      doneSinceLastLog = 0;
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`[semantic-vectors] Encoded ${done}/${count} (${elapsed}s)`);
      fs.writeFileSync(CHECKPOINT_BIN, Buffer.from(int8All.buffer, int8All.byteOffset, int8All.byteLength));
      fs.writeFileSync(
        CHECKPOINT_META,
        JSON.stringify({ datasetKey, nextOrderIdx: done, count, dim })
      );
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_BIN, Buffer.from(int8All.buffer, int8All.byteOffset, int8All.byteLength));
  fs.writeFileSync(
    OUT_META,
    JSON.stringify({
      version: 1,
      modelId: MODEL_ID,
      dtype: DTYPE,
      datasetKey,
      dim,
      count,
      quantization: 'int8',
      scale: 1 / 127,
      generatedAt: new Date().toISOString(),
      ids: workerItems.map(it => it.id),
    })
  );

  try {
    fs.unlinkSync(CHECKPOINT_BIN);
    fs.unlinkSync(CHECKPOINT_META);
  } catch {
    // ignore
  }

  const sizeMb = (fs.statSync(OUT_BIN).size / (1024 * 1024)).toFixed(2);
  console.log(`[semantic-vectors] DONE in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${OUT_BIN} (${sizeMb} MB)`);
}

main().catch(err => {
  console.error('[semantic-vectors] FAILED:', err);
  process.exit(1);
});
