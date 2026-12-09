import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  readSabdakoshFromTurso,
  upsertSabdakoshEntriesToTursoAndGitHub,
  deleteSabdakoshEntryFromTursoAndGitHub,
  syncSabdakoshToGitHub,
  verifyFirebaseTokenAndResolveRole,
} from '../src/services/tursoGitHubStore.js';
import type { SabdakoshEntry } from '../src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function extractPdfPageTextRange(
  pdfPathRelative: string,
  startPage: number,
  endPage: number,
  maxPages = 35
): Promise<{
  totalPages: number;
  extractedPages: Array<{ pageNumber: number; text: string }>;
  promptTemplate: string;
}> {
  const rootDir = path.resolve(__dirname, '..');
  const fullPath = path.resolve(rootDir, 'public', pdfPathRelative.replace(/^\/+/, ''));
  if (!fs.existsSync(fullPath)) {
    throw new Error(`PDF फाइल फेला परेन: ${pdfPathRelative}`);
  }

  const buf = new Uint8Array(fs.readFileSync(fullPath));
  const doc = await pdfjsLib.getDocument({
    data: buf,
    useSystemFonts: true,
  }).promise;

  const totalPages = doc.numPages;
  const safeStart = Math.max(1, Math.min(totalPages, startPage || 1));
  const safeEnd = Math.max(safeStart, Math.min(totalPages, endPage || safeStart + 10));
  const clampedEnd = Math.min(safeEnd, safeStart + maxPages - 1);

  const extractedPages: Array<{ pageNumber: number; text: string }> = [];

  for (let p = safeStart; p <= clampedEnd; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rawText = tc.items
      .map((it: any) => it.str || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    extractedPages.push({ pageNumber: p, text: rawText });
    page.cleanup();
  }

  const combinedSample = extractedPages
    .map(p => `--- पृष्ठ ${p.pageNumber} ---\n${p.text}`)
    .join('\n\n');

  const pdfBaseName = path.basename(pdfPathRelative);

  const promptTemplate = `तपाईं नेपालको भूमि व्यवस्था, मालपोत, नापी र कानुन सम्बन्धी एक विज्ञ कानुनी शब्दकोश विश्लेषक हुनुहुन्छ।

तल "${pdfBaseName}" (पृष्ठ ${safeStart} देखि ${clampedEnd}) बाट निकालिएको पाठ दिइएको छ। यो पाठबाट प्रत्येक शब्दको आधिकारिक परिभाषा र विवरण पहिचान गरी केवल तलको JSON ढाँचामा रूपान्तरण गर्नुहोस्।

【अनिवार्य निर्देशनहरू】:
१. कुनै भूमिका वा markdown ब्याख्या बिना केवल शुद्ध JSON ढाँचामा उत्तर दिनुहोस्।
२. यदि स्रोत पाठमा Preeti फन्टको विकृत अक्षर (उदा. cs/, cv8f) छ भने त्यसलाई शुद्ध नेपाली युनिकोड शब्द (उदा. "अकर", "अखडा") र त्यसको परिभाषामा रूपान्तरण गर्नुहोस्।
३. प्रत्येक शब्दका लागि निम्न कीहरू (Keys) अनिवार्य भर्नुहोस्:
   - "word": शुद्ध नेपाली शब्द (उदा. "अव्यवस्थित बसोबासी", "मोहियानी हक", "कित्ताकाट")
   - "romanized": अंग्रेजी रोमन हिज्जे (उदा. "abyabasthit basobasi")
   - "englishTerm": मिल्ने अंग्रेजी कानुनी/प्रशासनिक शब्द (उदा. "Unorganized Settler")
   - "meaningNepali": स्पष्ट र आधिकारिक नेपाली अर्थ/परिभाषा (१-३ वाक्य)
   - "category": वर्ग (उदा. "भूमि व्यवस्थापन" / "मालपोत प्रशासन" / "नापी" / "कानुन")
   - "referenceLaw": सम्बन्धित नेपाल कानुन वा दफा (थाहा भएमा, अन्यथा "भूमि शब्दकोश २०७७")
   - "page": PDF को पुस्तक वा पृष्ठ नम्बर (उदा. "${safeStart}")
   - "examples": शब्द प्रयोग वा उदाहरणका बुँदाहरू (array)

【अपेक्षित JSON ढाँचा】:
{
  "sourcePdfName": "${pdfBaseName}",
  "sourcePdfPath": "${pdfPathRelative}",
  "entries": [
    {
      "word": "...",
      "romanized": "...",
      "englishTerm": "...",
      "meaningNepali": "...",
      "category": "...",
      "referenceLaw": "...",
      "page": "...",
      "examples": ["..."]
    }
  ]
}

【स्रोत पाठ】:
${combinedSample.slice(0, 45000)}
`;

  return {
    totalPages,
    extractedPages,
    promptTemplate,
  };
}

export default async function handler(req: any, res: any) {
  const method = String(req?.method || 'GET').toUpperCase();

  try {
    if (method === 'GET') {
      const fresh = String(req?.query?.fresh || '') === '1';
      res.setHeader(
        'Cache-Control',
        fresh ? 'no-store' : 'public, max-age=180, s-maxage=600, stale-while-revalidate=86400'
      );
      const data = await readSabdakoshFromTurso();
      return res.status(200).json({
        success: true,
        ...data,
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
            'pdfs/१०. कानुनी संगालो/१०.२. भूमि शब्दकोश २०७७/भूमि शब्दकोश(तेस्रो संसोधन २०७७), २०७०-१०-०१.pdf'
        );
        const startPage = parseInt(body.startPage, 10) || 14;
        const endPage = parseInt(body.endPage, 10) || startPage + 9;
        const maxPages = Math.min(40, Math.max(1, parseInt(body.maxPages, 10) || 15));

        const extracted = await extractPdfPageTextRange(pdfPath, startPage, endPage, maxPages);
        return res.status(200).json({
          success: true,
          pdfPath,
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

      // 4. Default: Upsert/Import Sabdakosh entries
      let entries: Partial<SabdakoshEntry>[] = [];
      if (Array.isArray(body.entries)) {
        entries = body.entries;
      } else if (body.entry && typeof body.entry === 'object') {
        entries = [body.entry];
      }

      if (entries.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'कुनै शब्दकोश प्रविष्टि (entries) फेला परेन।',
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
