import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import {
  findSangaloByPdfPathOrName,
  MASTER_SANGALO_CANDIDATE_PATHS,
} from '../src/data/sangaloCatalog.js';
import { verifyFirebaseTokenAndResolveRole } from '../src/services/tursoGitHubStore.js';

function encodeStaticSegments(relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const withPdfs = clean.startsWith('pdfs/') ? clean : `pdfs/${clean}`;
  return '/' + withPdfs.split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

let cachedMasterSangaloDocPromise: Promise<PDFDocument | null> | null = null;

async function loadMasterSangaloBuffer(req: any): Promise<Buffer | null> {
  // 1. Check local filesystem first (when bundled or running locally)
  for (const cand of MASTER_SANGALO_CANDIDATE_PATHS) {
    const abs = path.resolve(process.cwd(), 'public', cand);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return fs.promises.readFile(abs);
    }
  }

  // 2. Fetch from Vercel static origin or GitHub Raw
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').trim();
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').trim();
  const urls: string[] = [];

  if (host) {
    urls.push(`${proto}://${host}${encodeStaticSegments(MASTER_SANGALO_CANDIDATE_PATHS[0])}`);
  }
  const repo = (process.env.GITHUB_PDF_REPO || 'sushilpandeysp2026-git/dafa').trim();
  const branch = (process.env.GITHUB_PDF_BRANCH || 'main').trim();
  const ghSegs = MASTER_SANGALO_CANDIDATE_PATHS[0]
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  urls.push(`https://raw.githubusercontent.com/${repo}/${branch}/public/${ghSegs}`);
  urls.push(`https://raw.githubusercontent.com/${repo}/${branch}/${ghSegs}`);

  for (const url of urls) {
    try {
      const headers: Record<string, string> = {};
      if (url.includes('githubusercontent.com') && process.env.GITHUB_TOKEN) {
        headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      }
      const r = await fetch(url, { headers });
      if (r.ok) {
        const ab = await r.arrayBuffer();
        if (ab.byteLength > 1000) return Buffer.from(ab);
      }
    } catch {
      // try next URL
    }
  }
  return null;
}

async function getCachedMasterSangaloDoc(req: any): Promise<PDFDocument | null> {
  if (!cachedMasterSangaloDocPromise) {
    cachedMasterSangaloDocPromise = (async () => {
      const masterBuf = await loadMasterSangaloBuffer(req);
      if (!masterBuf) return null;
      return PDFDocument.load(masterBuf, {
        ignoreEncryption: true,
        updateMetadata: false,
      });
    })().catch(() => {
      cachedMasterSangaloDocPromise = null;
      return null;
    });
  }
  const doc = await cachedMasterSangaloDocPromise;
  if (!doc) {
    cachedMasterSangaloDocPromise = null;
  }
  return doc;
}

export default async function handler(req: any, res: any) {
  const rawPath = String(req.query?.path || '').trim();
  if (!rawPath) {
    return res.status(400).send('Missing path parameter');
  }

  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.split('/').some(s => s === '..')) {
    return res.status(400).send('Invalid path');
  }

  const isDownload = String(req.query?.download || '') === '1';
  if (isDownload) {
    const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
    if (!authHeader) {
      return res
        .status(403)
        .send('मूल PDF डाउनलोड गर्न Owner वा Admin अनुमति आवश्यक छ। कृपया रेन्डर दृश्यबाट डाउनलोड गर्नुहोस्।');
    }
    const caller = await verifyFirebaseTokenAndResolveRole(authHeader).catch(() => null);
    if (!caller?.isAdminOrOwner) {
      return res
        .status(403)
        .send('मूल PDF डाउनलोड गर्न Owner वा Admin अनुमति आवश्यक छ। कृपया रेन्डर दृश्यबाट डाउनलोड गर्नुहोस्।');
    }
  }

  const sangaloSpec = findSangaloByPdfPathOrName(clean);
  if (sangaloSpec) {
    try {
      const srcDoc = await getCachedMasterSangaloDoc(req);
      if (!srcDoc) {
        return res.status(404).send('Master Sangalo PDF not found');
      }
      const total = srcDoc.getPageCount();
      const indices: number[] = [];
      for (
        let p = sangaloSpec.masterPdfStart;
        p <= sangaloSpec.masterPdfEnd && p <= total;
        p++
      ) {
        indices.push(p - 1);
      }
      const dstDoc = await PDFDocument.create();
      const copied = await dstDoc.copyPages(srcDoc, indices);
      copied.forEach(page => dstDoc.addPage(page));
      const outBytes = Buffer.from(await dstDoc.save({ useObjectStreams: true }));

      const downloadName = path.basename(clean).replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        isDownload
          ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
          : 'inline'
      );
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
      res.setHeader('Content-Length', String(outBytes.byteLength));
      return res.status(200).send(outBytes);
    } catch (err: any) {
      return res.status(500).send(err?.message || 'Failed to slice Sangalo PDF');
    }
  }

  const resolveAliasPath = (p: string): string => {
    let out = p;
    if (out.includes('१२.८.')) {
      return 'pdfs/५. निर्देशिका/५.२. जग्गा नापजाँच तथा नक्सा स्रेस्ता अध्यावधिक सम्बन्धि निर्देशिका, २०८१/जग्गा नापजाँच तथा नक्सा स्रेस्ता अध्यावधिक सम्बन्धि निर्देशिका, २०८१.pdf';
    }
    if (out.includes('वन नियमावली')) {
      return 'pdfs/११. जोड्नु पर्ने कानुन/११.१. भुमि आयोग हाल/वन नियमावली (तेस्रो संसोधन २०८२) २०७९, २०८२-१०-०८.pdf';
    }
    if (out.includes('१०.२. भूमि शब्दकोश') || out.includes('१०.३. भूमि शब्दकोश')) {
      return 'pdfs/१०. कानुनी संगालो/१०.३. भूमि शब्दकोश २०७७/भूमि शब्दकोश(तेस्रो संसोधन २०७७), २०७०-१०-०१.pdf';
    }
    if (out.includes('१०.३. नेपाली बृहत् शब्दकोश') || out.includes('१०.४. नेपाली बृहत् शब्दकोश')) {
      return 'pdfs/१०. कानुनी संगालो/१०.४. नेपाली बृहत् शब्दकोश नेपाल प्रज्ञा प्रिष्ठानद्वारा/नेपाली बृहत् शब्दकोश(दसौँ संस्करण २०७५),२०४०.pdf';
    }
    if (out.includes('अख्तियार दुरूपयोग अनुसन्धान आयोग') && out.includes('नियमावली २०५९')) {
      return 'pdfs/८. आयोग/८.१. आयोग ऐन/८.१.१. संवैधानिक आयोग ऐन/अख्तियार दुरूपयोग अनुसन्धान आयोग (पाँचौं संसोधन२०८३) नियमावली २०५९, २०८३-०६-२८.pdf';
    }
    out = out.replace(
      /^pdfs\/१\.\s*(?:नेपालको संबिधान र मुलुकी ऐन|संबिधान र मुलुकी संहिता)\//,
      'pdfs/१. नेपालको संबिधान र मुलुकी संहिता/'
    );
    out = out.replace(
      '१.१. नेपालको संबिधान (२०७२-०६-०३).pdf',
      '१.१. नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf'
    );
    out = out.replace(
      '१.२. मुलुकी देबानी संहिता २०७४.pdf',
      '१.२. मुलुकी देवानी संहिता २०७४, २०७५-०५-०१.pdf'
    );
    out = out.replace(
      '१.४.१. मुलुकी फौजदारी कार्यविधि संहिता २०७४ अनुसूची-१.pdf',
      '१.४.१. मुलुकी फौजदारी कार्यविधि संहिता २०७४,को अनसुूची-१.pdf'
    );
    return out;
  };

  const resolvedAlias = resolveAliasPath(clean);
  const staticUrl = encodeStaticSegments(resolvedAlias);
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').trim();
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').trim();

  if (host) {
    try {
      const headCtrl = new AbortController();
      const headTimer = setTimeout(() => headCtrl.abort(), 2500);
      const headResp = await fetch(`${proto}://${host}${staticUrl}`, {
        method: 'HEAD',
        signal: headCtrl.signal,
      }).finally(() => clearTimeout(headTimer));
      if (headResp.ok) {
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
        return res.redirect(307, staticUrl);
      }
    } catch {
      // Static file probe timed out or missed; fall back to GitHub Raw below
    }
  }

  const repo = (process.env.GITHUB_PDF_REPO || 'sushilpandeysp2026-git/dafa').trim();
  const branch = (process.env.GITHUB_PDF_BRANCH || 'main').trim();
  const ghHeaders: Record<string, string> = {};
  if (process.env.GITHUB_TOKEN) {
    ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const ghBasePath = resolvedAlias
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  const ghUrls = [
    `https://raw.githubusercontent.com/${repo}/${branch}/public/${ghBasePath}`,
    `https://raw.githubusercontent.com/${repo}/${branch}/${ghBasePath}`,
  ];

  for (const ghUrl of ghUrls) {
    try {
      const ghResp = await fetch(ghUrl, { headers: ghHeaders });
      if (!ghResp.ok) continue;
      const buf = Buffer.from(await ghResp.arrayBuffer());
      if (buf.byteLength < 64) continue;
      const downloadName = path.basename(resolvedAlias).replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        isDownload
          ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
          : 'inline'
      );
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000');
      res.setHeader('Content-Length', String(buf.byteLength));
      return res.status(200).send(buf);
    } catch {
      // Try next GitHub URL
    }
  }

  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.redirect(307, staticUrl);
}
