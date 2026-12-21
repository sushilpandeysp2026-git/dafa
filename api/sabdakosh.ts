import path from 'path';
import * as pdfjsLib from '../src/services/pdfjsServerLoader.js';
import { resolvePdfBuffer } from '../src/services/pdfResolver.js';
import {
  readSabdakoshFromTurso,
  upsertSabdakoshEntriesToTursoAndGitHub,
  deleteSabdakoshEntryFromTursoAndGitHub,
  syncSabdakoshToGitHub,
  verifyFirebaseTokenAndResolveRole,
} from '../src/services/tursoGitHubStore.js';
import type { SabdakoshEntry } from '../src/types.js';

import { convertPreetiSegment, isLikelyPreetiText } from '../src/services/preetiToUnicode.js';
import { parseSabdakoshInput } from '../src/utils/sabdakoshTextParser.js';
import { dehydrateSabdakoshEntryForStorage } from '../src/utils/sabdakoshStorage.js';
import { buildSabdakoshPromptTemplate } from '../src/utils/sabdakoshPromptTemplate.js';

async function extractPdfPageTextRange(
  pdfPathRelative: string,
  startPage: number,
  endPage: number,
  maxPages = 35,
  outputFormat: 'text' | 'json' = 'text'
): Promise<{
  totalPages: number;
  extractedPages: Array<{ pageNumber: number; text: string }>;
  promptTemplate: string;
}> {
  const cleanRel = pdfPathRelative.replace(/^\/+/, '');
  const withPdfs = cleanRel.startsWith('pdfs/') ? cleanRel : `pdfs/${cleanRel}`;
  const { buffer } = await resolvePdfBuffer(withPdfs);

  const buf = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: buf,
    useSystemFonts: true,
    useWorkerFetch: false,
  });
  const doc = await loadingTask.promise;

  try {
    const totalPages = doc.numPages;
    const safeStart = Math.max(1, Math.min(totalPages, startPage || 1));
    const safeEnd = Math.max(safeStart, Math.min(totalPages, endPage || safeStart + 10));
    const clampedEnd = Math.min(safeEnd, safeStart + maxPages - 1);

    const extractedPages: Array<{ pageNumber: number; text: string }> = [];

    for (let p = safeStart; p <= clampedEnd; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const styles = (tc.styles || {}) as Record<string, any>;
      const items = tc.items as any[];

      const rawJoined = items.map((it: any) => it.str || '').join(' ');
      const preetiPage = isLikelyPreetiText(rawJoined);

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
          const cleaned = convertPreetiSegment(
            s.replace(/…([^…Ú\n]{1,60})Ú/g, (_, inner) => `‘${inner}’`).replace(/Ù/g, '@@SEMI@@')
          ).replace(/@@SEMI@@/g, ';');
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

    const pdfBaseName = path.basename(withPdfs);
    const promptTemplate = buildSabdakoshPromptTemplate({
      pdfBaseName,
      withPdfs,
      startPage: safeStart,
      endPage: clampedEnd,
      extractedPages,
      outputFormat,
    });

    return {
      totalPages,
      extractedPages,
      promptTemplate,
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

export default async function handler(req: any, res: any) {
  const method = String(req?.method || 'GET').toUpperCase();

  try {
    if (method === 'GET') {
      const fresh = String(req?.query?.fresh || '') === '1';
      const tursoOnly = String(req?.query?.tursoOnly || '') === '1';
      const metaOnly = String(req?.query?.metaOnly || '') === '1';
      const rawLimit = req?.query?.limit !== undefined ? Number(req.query.limit) : undefined;
      const rawOffset = req?.query?.offset !== undefined ? Number(req.query.offset) : undefined;
      const limit = Number.isFinite(rawLimit) ? rawLimit : undefined;
      const offset = Number.isFinite(rawOffset) ? rawOffset : undefined;
      res.setHeader(
        'Cache-Control',
        fresh ? 'no-store' : 'public, max-age=180, s-maxage=600, stale-while-revalidate=86400'
      );
      const data = await readSabdakoshFromTurso({ tursoOnly, metaOnly, limit, offset });
      return res.status(200).json({
        success: true,
        ...data,
        entries: Array.isArray(data.entries)
          ? data.entries.map(dehydrateSabdakoshEntryForStorage)
          : [],
      });
    }

    if (method === 'POST') {
      res.setHeader('Cache-Control', 'no-store');
      const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
      const caller = await verifyFirebaseTokenAndResolveRole(
        typeof authHeader === 'string' ? authHeader : undefined
      );
      if (!caller.isAdminOrOwner) {
        return res.status(403).json({
          success: false,
          error: 'शब्दकोश व्यवस्थापन गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
        });
      }

      const body = req?.body && typeof req.body === 'object' ? req.body : {};
      const action = String(body.action || '').trim();

      // 1. Extract text from Sabdakosh PDF pages & build External AI prompt
      if (action === 'extract-pages') {
        const pdfPath = String(
          body.pdfPath ||
            'pdfs/१०. कानुनी संगालो/१०.३. भूमि शब्दकोश २०७७/भूमि शब्दकोश(तेस्रो संसोधन २०७७), २०७०-१०-०१.pdf'
        );
        const startPage = parseInt(body.startPage, 10) || 14;
        const endPage = parseInt(body.endPage, 10) || startPage + 9;
        const maxPages = Math.min(40, Math.max(1, parseInt(body.maxPages, 10) || 15));
        const outputFormat: 'text' | 'json' =
          String(body.outputFormat || '').toLowerCase() === 'json' ? 'json' : 'text';

        const extracted = await extractPdfPageTextRange(
          pdfPath,
          startPage,
          endPage,
          maxPages,
          outputFormat
        );
        return res.status(200).json({
          success: true,
          pdfPath,
          outputFormat,
          ...extracted,
        });
      }

      // 2. Delete entry
      if (action === 'delete') {
        const id = String(body.id || '').trim();
        if (!id) {
          return res.status(400).json({ success: false, error: 'प्रविष्टि ID आवश्यक छ।' });
        }
        const result = await deleteSabdakoshEntryFromTursoAndGitHub(id, {
          skipGitHubSync: Boolean(body.skipGitHubSync),
        });
        return res.status(200).json({ success: true, ...result });
      }

      // 3. Explicit sync to GitHub
      if (action === 'sync-github') {
        const syncResult = await syncSabdakoshToGitHub(body.commitMessage);
        const current = await readSabdakoshFromTurso();
        return res.status(200).json({
          success: true,
          githubSync: syncResult,
          totalEntries: current.totalEntries,
        });
      }

      // 4. Default: Upsert/Import Sabdakosh entries (JSON or Text-to-Text format)
      let entries: Partial<SabdakoshEntry>[] = [];
      if (Array.isArray(body.entries)) {
        entries = body.entries;
      } else if (body.entry && typeof body.entry === 'object') {
        entries = [body.entry];
      } else if (typeof body.rawText === 'string' && body.rawText.trim()) {
        entries = parseSabdakoshInput(body.rawText).entries;
      }

      if (entries.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'कुनै शब्दकोश प्रविष्टि (entries वा Text ढाँचा) फेला परेन।',
        });
      }

      const upsertResult = await upsertSabdakoshEntriesToTursoAndGitHub(entries, {
        sourcePdfName: body.sourcePdfName ? String(body.sourcePdfName) : undefined,
        sourcePdfPath: body.sourcePdfPath ? String(body.sourcePdfPath) : undefined,
        updatedByUid: caller.uid,
        skipGitHubSync: Boolean(body.skipGitHubSync),
        commitMessage: body.commitMessage ? String(body.commitMessage) : undefined,
      });

      return res.status(200).json({
        success: true,
        ...upsertResult,
      });
    }

    if (method === 'DELETE') {
      res.setHeader('Cache-Control', 'no-store');
      const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
      const caller = await verifyFirebaseTokenAndResolveRole(
        typeof authHeader === 'string' ? authHeader : undefined
      );
      if (!caller.isAdminOrOwner) {
        return res.status(403).json({
          success: false,
          error: 'शब्दकोश मेटाउने अधिकार Owner वा Admin लाई मात्र छ।',
        });
      }
      const id = String(req?.query?.id || '').trim();
      if (!id) {
        return res.status(400).json({ success: false, error: 'प्रविष्टि ID आवश्यक छ।' });
      }
      const result = await deleteSabdakoshEntryFromTursoAndGitHub(id);
      return res.status(200).json({ success: true, ...result });
    }

    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  } catch (err: any) {
    const msg = err?.message || 'शब्दकोश API असफल भयो।';
    const status =
      msg.includes('Sign-In') || msg.includes('टोकन') || msg.includes('प्रमाणीकरण')
        ? 401
        : 500;
    return res.status(status).json({
      success: false,
      error: msg,
    });
  }
}
