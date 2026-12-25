import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  deleteSearchLearningRuleFromTursoAndGitHub,
  ensureTursoSchema,
  getOwnerConfig,
  isTursoConfigured,
  readSearchLearningRulesFromTurso,
  readSearchQaLogsFromTurso,
  recordSearchQaLogToTurso,
  syncSearchLearningRulesToGitHub,
  syncSummariesToGitHub,
  upsertSearchLearningRuleToTursoAndGitHub,
  verifyFirebaseTokenAndResolveRole,
} from '../src/services/tursoGitHubStore.js';
import { resolveGitHubToken } from '../src/services/githubAuthHelper.js';
import {
  dismissGitHubDiffAlert,
  importOfficialPdfToRepo,
  listServerStagingQueue,
  modifyRepoPdf,
  readApprovedUploadsManifest,
  readRepoLiveState,
  removeRepoPdf,
  resolveStagedPdfPath,
  resolveStagedScreenshotBuffer,
  resolveStagedScreenshotPath,
  reviewPdfSubmissionOnServer,
  saveActiveGitHubRepoConfig,
  saveCustomLegalRowsForPdf,
  scanGitHubRepoPdfDiffs,
  stageUserUploadedPdf,
  syncGitHubPdfToPortal,
  verifyBearerFirebaseUser,
} from '../src/services/pdfSubmissionServer.js';
import {
  checkOfficialNepalLegalSources,
  markOfficialSourcesSeen,
} from '../src/services/officialSourcesMonitor.js';

function readJsonSafe(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function fileMd5Short(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex').slice(0, 10);
  } catch {
    return null;
  }
}

function stripQuotes(v: unknown): string {
  const s = String(v || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

async function readJsonBodySafe(req: any, maxBytes = 12 * 1024 * 1024): Promise<Record<string, any>> {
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
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function resolveSubRoute(req: any): { group: string; actionPath: string } {
  const rawRoute = req?.query?.__route;
  const rawAction = req?.query?.__action;
  if (typeof rawRoute === 'string' && rawRoute) {
    const actionPath = Array.isArray(rawAction)
      ? rawAction.map(s => String(s || '')).filter(Boolean).join('/')
      : String(rawAction || '').replace(/^\/+|\/+$/g, '');
    return { group: rawRoute.trim(), actionPath };
  }
  const rawUrl = String(req?.url || '').split('?')[0];
  const m = rawUrl.match(/^\/api\/(repo-pdfs|pdf-submissions|official-sources)\/(.+)$/);
  if (m) {
    return { group: m[1], actionPath: m[2].replace(/^\/+|\/+$/g, '') };
  }
  return { group: '', actionPath: '' };
}

function resolveAuthHttpStatus(msg: string, fallback = 400): number {
  if (
    msg.includes('Sign-In') ||
    msg.includes('टोकन') ||
    msg.includes('प्रमाणीकरण') ||
    msg.includes('प्रमाणित')
  ) {
    return 401;
  }
  return fallback;
}

async function handleSubRoute(
  req: any,
  res: any,
  method: string,
  group: string,
  actionPath: string
): Promise<boolean> {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  const authStr = typeof authHeader === 'string' ? authHeader : undefined;

  if (group === 'repo-pdfs') {
    if (method === 'GET' && actionPath === 'state') {
      try {
        const state = await readRepoLiveState();
        const gh = resolveGitHubToken();
        res.status(200).json({
          success: true,
          ...state,
          githubAuth: {
            hasToken: Boolean(gh.token),
            sourceVar: gh.sourceVar,
            tokenType: gh.tokenType,
          },
        });
      } catch (e: any) {
        res.status(200).json({
          success: true,
          approvedUploads: [],
          removedPaths: [],
          customRows: [],
          err: e?.message,
        });
      }
      return true;
    }

    if (method === 'GET' && actionPath === 'scan-github') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'GitHub रिपो स्क्यान गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const result = await scanGitHubRepoPdfDiffs();
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'GitHub रिपो स्क्यान असफल भयो।';
        res.status(resolveAuthHttpStatus(msg, 500)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'github-config') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'GitHub रिपो सेटिङ परिवर्तन गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const saved = await saveActiveGitHubRepoConfig({
          reviewer,
          repo: String(body?.repo || ''),
          branch: body?.branch ? String(body.branch) : 'main',
        });
        const scanResult = await scanGitHubRepoPdfDiffs();
        res.status(200).json({
          success: true,
          messageNe: saved.messageNe,
          ...scanResult,
        });
      } catch (err: any) {
        const msg = err?.message || 'GitHub रिपो सेटिङ सेभ गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'sync-github') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'GitHub PDF सिंक गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const { items, githubPath, sha, size, folderId, folderName, subfolderName, pdfName } = body || {};
        if (Array.isArray(items) && items.length > 0) {
          const results = [];
          for (const it of items) {
            const r = await syncGitHubPdfToPortal({
              reviewer,
              githubPath: String(it.path || it.githubPath || ''),
              sha: String(it.sha || ''),
              size: Number(it.size || 0),
              folderId: it.folderId ? String(it.folderId) : undefined,
              folderName: it.folderName ? String(it.folderName) : undefined,
              subfolderName: it.subfolderName !== undefined ? String(it.subfolderName) : undefined,
              pdfName: it.filename || it.pdfName ? String(it.filename || it.pdfName) : undefined,
            });
            results.push(r.approvedEntry);
          }
          res.status(200).json({
            success: true,
            approvedEntries: results,
            messageNe: `${results.length} वटा GitHub PDF सफलतापूर्वक पोर्टलमा जोडिए!`,
          });
          return true;
        }
        const result = await syncGitHubPdfToPortal({
          reviewer,
          githubPath: String(githubPath || ''),
          sha: String(sha || ''),
          size: Number(size || 0),
          folderId: folderId ? String(folderId) : undefined,
          folderName: folderName ? String(folderName) : undefined,
          subfolderName: subfolderName !== undefined ? String(subfolderName) : undefined,
          pdfName: pdfName ? String(pdfName) : undefined,
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'GitHub PDF सिंक गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'dismiss-github-diff') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'GitHub अलर्ट बन्द गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const result = await dismissGitHubDiffAlert({
          reviewer,
          githubPath: String(body?.githubPath || ''),
          sha: body?.sha ? String(body.sha) : undefined,
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'GitHub अलर्ट बन्द गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'modify') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'PDF परिमार्जन गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const result = await modifyRepoPdf({
          reviewer,
          currentPath: String(body?.currentPath || ''),
          folderId: String(body?.folderId || ''),
          folderName: String(body?.folderName || ''),
          subfolderName: body?.subfolderName ? String(body.subfolderName) : '',
          pdfName: String(body?.pdfName || ''),
          submissionType: body?.submissionType === 'new_version' ? 'new_version' : 'new_pdf',
          amendmentLabel: body?.amendmentLabel ? String(body.amendmentLabel) : undefined,
          issueDateBs: body?.issueDateBs ? String(body.issueDateBs) : undefined,
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'PDF परिमार्जन गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'remove') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isOwner) {
          res.status(403).json({
            success: false,
            error: 'PDF हटाउने अधिकार स्थायी Owner लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const result = await removeRepoPdf({
          reviewer,
          pdfPath: String(body?.pdfPath || ''),
          sha: body?.sha ? String(body.sha) : undefined,
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'PDF हटाउन सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'save-rows') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: '१०-स्तम्भ डेटा सेभ गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req, 15 * 1024 * 1024);
        const result = await saveCustomLegalRowsForPdf({
          reviewer,
          pdfPath: String(body?.pdfPath || ''),
          pdfName: String(body?.pdfName || ''),
          folderId: String(body?.folderId || ''),
          folderName: String(body?.folderName || ''),
          subfolderName: body?.subfolderName ? String(body.subfolderName) : '',
          mode: body?.mode === 'append' ? 'append' : 'replace',
          rawRows: Array.isArray(body?.rows) ? body.rows : [],
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || '१०-स्तम्भ डेटा सेभ गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    res.status(404).json({ success: false, error: `अमान्य repo-pdfs रूट: ${actionPath}` });
    return true;
  }

  if (group === 'pdf-submissions') {
    if (method === 'GET' && actionPath === 'approved') {
      try {
        const items = await readApprovedUploadsManifest();
        res.status(200).json({ success: true, items });
      } catch {
        res.status(200).json({ success: true, items: [] });
      }
      return true;
    }

    if (method === 'GET' && actionPath === 'pending-queue') {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        const all = await listServerStagingQueue();
        const visible = user.isAdminOrOwner
          ? all
          : all.filter(item => item.submittedByUid === user.uid || item.status === 'approved');
        res.status(200).json({ success: true, items: visible });
      } catch (err: any) {
        res.status(401).json({
          success: false,
          error: err?.message || 'पहुँच अस्वीकृत गरियो।',
        });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'upload') {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        const body = await readJsonBodySafe(req, 38 * 1024 * 1024);
        const { record } = await stageUserUploadedPdf({
          user,
          folderId: String(body?.folderId || ''),
          folderName: String(body?.folderName || ''),
          subfolderName: body?.subfolderName ? String(body.subfolderName) : '',
          pdfName: String(body?.pdfName || ''),
          submissionType: body?.submissionType === 'new_version' ? 'new_version' : 'new_pdf',
          base64Pdf: String(body?.base64Pdf || ''),
          headingScreenshotBase64: String(body?.headingScreenshotBase64 || ''),
        });
        res.status(200).json({ success: true, record });
      } catch (err: any) {
        const msg = err?.message || 'PDF अपलोड गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'review') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'स्वीकृत वा अस्वीकृत गर्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const result = await reviewPdfSubmissionOnServer({
          reviewer,
          submissionId: String(body?.submissionId || ''),
          stagingId: String(body?.stagingId || ''),
          action: body?.action === 'reject' ? 'reject' : 'approve',
          submissionType: body?.submissionType === 'new_version' ? 'new_version' : 'new_pdf',
          folderId: String(body?.folderId || ''),
          folderName: String(body?.folderName || ''),
          subfolderName: body?.subfolderName ? String(body.subfolderName) : '',
          pdfName: String(body?.pdfName || ''),
          reviewNote: body?.reviewNote ? String(body.reviewNote) : '',
          fallbackRecord: body?.fallbackRecord,
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'समीक्षा पूरा गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'GET' && actionPath.startsWith('screenshot/')) {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        const stagingId = decodeURIComponent(actionPath.slice('screenshot/'.length)).trim();
        const all = await listServerStagingQueue();
        const queueItem = all.find(r => r.stagingId === stagingId);
        if (!user.isAdminOrOwner && queueItem?.submittedByUid !== user.uid) {
          res.status(403).json({ success: false, error: 'यो स्क्रिनशट हेर्ने अनुमति छैन।' });
          return true;
        }
        const shot = await resolveStagedScreenshotBuffer(stagingId);
        res.setHeader('Content-Type', shot.mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=300');
        if (shot.buffer) {
          res.status(200).send(shot.buffer);
          return true;
        }
        const filePath = shot.filePath || resolveStagedScreenshotPath(stagingId).filePath;
        res.status(200).send(fs.readFileSync(filePath));
      } catch (err: any) {
        res.status(404).json({
          success: false,
          error: err?.message || 'हेडिङ स्क्रिनशट फेला परेन।',
        });
      }
      return true;
    }

    if (method === 'GET' && actionPath.startsWith('staging-file/')) {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        const stagingId = decodeURIComponent(actionPath.slice('staging-file/'.length)).trim();
        const all = await listServerStagingQueue();
        const queueItem = all.find(r => r.stagingId === stagingId);
        if (!user.isAdminOrOwner && queueItem?.submittedByUid !== user.uid) {
          res.status(403).json({ success: false, error: 'यो फाइल हेर्ने अनुमति छैन।' });
          return true;
        }
        const filePath = resolveStagedPdfPath(stagingId);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(200).send(fs.readFileSync(filePath));
      } catch (err: any) {
        res.status(404).json({
          success: false,
          error: err?.message || 'PDF फाइल फेला परेन।',
        });
      }
      return true;
    }

    res.status(404).json({ success: false, error: `अमान्य pdf-submissions रूट: ${actionPath}` });
    return true;
  }

  if (group === 'official-sources') {
    if (method === 'GET' && actionPath === 'check-new-pdfs') {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        if (!user.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'आधिकारिक स्रोत जाँच गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const result = await checkOfficialNepalLegalSources();
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'आधिकारिक स्रोत जाँच गर्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 500)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'mark-seen') {
      try {
        const user = await verifyBearerFirebaseUser(authStr);
        if (!user.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'यो कार्य गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const urls = Array.isArray(body?.urls)
          ? body.urls.map((u: unknown) => String(u || ''))
          : undefined;
        const out = await markOfficialSourcesSeen(urls);
        res.status(200).json({ success: true, ...out });
      } catch (err: any) {
        const msg = err?.message || 'चिन्ह लगाउन सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    if (method === 'POST' && actionPath === 'import-to-repo') {
      try {
        const reviewer = await verifyBearerFirebaseUser(authStr);
        if (!reviewer.isAdminOrOwner) {
          res.status(403).json({
            success: false,
            error: 'आधिकारिक PDF रिपोमा तान्ने अधिकार Owner वा Admin लाई मात्र छ।',
          });
          return true;
        }
        const body = await readJsonBodySafe(req);
        const result = await importOfficialPdfToRepo({
          reviewer,
          sourceUrl: String(body?.sourceUrl || ''),
          folderId: String(body?.folderId || ''),
          folderName: String(body?.folderName || ''),
          subfolderName: body?.subfolderName ? String(body.subfolderName) : '',
          pdfName: String(body?.pdfName || ''),
          submissionType: body?.submissionType === 'new_version' ? 'new_version' : 'new_pdf',
        });
        res.status(200).json({ success: true, ...result });
      } catch (err: any) {
        const msg = err?.message || 'आधिकारिक PDF रिपोमा तान्न सकिएन।';
        res.status(resolveAuthHttpStatus(msg, 400)).json({ success: false, error: msg });
      }
      return true;
    }

    res.status(404).json({ success: false, error: `अमान्य official-sources रूट: ${actionPath}` });
    return true;
  }

  return false;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const method = String(req?.method || 'GET').toUpperCase();

  const { group, actionPath } = resolveSubRoute(req);
  if (group) {
    const handled = await handleSubRoute(req, res, method, group, actionPath);
    if (handled) return;
  }

  // Public shared active learning rules read (safe, non-PII)
  if (method === 'GET' && String(req?.query?.mode || '').trim() === 'qa-rules') {
    try {
      const data = await readSearchLearningRulesFromTurso();
      return res.status(200).json({
        success: true,
        tursoConfigured: data.tursoConfigured,
        totalRules: data.rules.length,
        rules: data.rules,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'सुधार नियम लोड गर्न सकिएन।',
      });
    }
  }

  // Admin QA logs + rules dashboard read
  if (method === 'GET' && String(req?.query?.mode || '').trim() === 'qa-admin') {
    let verified;
    try {
      verified = await verifyFirebaseTokenAndResolveRole(req?.headers?.authorization);
    } catch (err: any) {
      return res.status(401).json({
        success: false,
        error: err?.message || 'प्रमाणीकरण आवश्यक छ।',
      });
    }
    if (!verified.isAdminOrOwner) {
      return res.status(403).json({
        success: false,
        error: 'Search Quality Lab पहुँच अनुमति Owner वा Admin लाई मात्र छ।',
      });
    }
    try {
      const [rulesRes, logs] = await Promise.all([
        readSearchLearningRulesFromTurso(),
        readSearchQaLogsFromTurso(250),
      ]);
      return res.status(200).json({
        success: true,
        tursoConfigured: rulesRes.tursoConfigured,
        rules: rulesRes.rules,
        logs,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'QA विवरण लोड गर्न सकिएन।',
      });
    }
  }

  // POST endpoints for logging search quality, user feedback, and Admin learning rule CRUD
  if (method === 'POST') {
    const body = await readJsonBodySafe(req);
    const action = String(body.action || '').trim();

    if (action === 'log-qa' || action === 'submit-feedback') {
      try {
        const logEntry = body.log || body.entry;
        const saved = await recordSearchQaLogToTurso(logEntry || {});
        let promotedCount = 0;

        // Only verified Admin/Owner may auto-promote shared learning rules directly to Turso + GitHub
        if (
          Array.isArray(body.promoteRules) &&
          body.promoteRules.length > 0 &&
          req?.headers?.authorization
        ) {
          try {
            const verified = await verifyFirebaseTokenAndResolveRole(req.headers.authorization);
            if (verified.isAdminOrOwner) {
              for (let i = 0; i < body.promoteRules.length; i++) {
                const isLast = i === body.promoteRules.length - 1;
                const upRes = await upsertSearchLearningRuleToTursoAndGitHub(body.promoteRules[i], {
                  skipGitHubSync: !isLast,
                });
                if (upRes.rule) promotedCount++;
              }
            }
          } catch {
            // Non-admin feedback still safely saves the QA log locally & in Turso for Admin review
          }
        }

        return res.status(200).json({
          success: true,
          saved: saved.saved,
          id: saved.id,
          promotedCount,
        });
      } catch (err: any) {
        const msg = String(err?.message || 'प्रतिक्रिया सुरक्षित गर्न सकिएन।');
        const isTursoDown = /blocked|quota|timeout|timed out|fetch failed|turso|forbidden|402|429|503/i.test(msg);
        if (isTursoDown) {
          return res.status(200).json({
            success: true,
            saved: false,
            deferred: true,
            reason: 'turso_unavailable',
          });
        }
        return res.status(400).json({
          success: false,
          error: msg,
        });
      }
    }

    if (
      action === 'upsert-rule' ||
      action === 'delete-rule' ||
      action === 'sync-rules-github'
    ) {
      let verified;
      try {
        verified = await verifyFirebaseTokenAndResolveRole(req?.headers?.authorization);
      } catch (err: any) {
        return res.status(401).json({
          success: false,
          error: err?.message || 'प्रमाणीकरण आवश्यक छ।',
        });
      }
      if (!verified.isAdminOrOwner) {
        return res.status(403).json({
          success: false,
          error: 'सुधार नियम परिमार्जन गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
        });
      }

      try {
        if (action === 'upsert-rule') {
          const result = await upsertSearchLearningRuleToTursoAndGitHub(body.rule || {});
          return res.status(200).json({ success: true, ...result });
        }
        if (action === 'delete-rule') {
          const result = await deleteSearchLearningRuleFromTursoAndGitHub(String(body.ruleId || ''));
          return res.status(200).json({ success: true, ...result });
        }
        const githubSync = await syncSearchLearningRulesToGitHub(
          body.commitMessage ? String(body.commitMessage) : undefined
        );
        return res.status(200).json({ success: true, githubSync });
      } catch (err: any) {
        return res.status(500).json({
          success: false,
          error: err?.message || 'सुधार नियम प्रक्रिया असफल भयो।',
        });
      }
    }

    if (action === 'sync-shards-github') {
      let verified;
      try {
        verified = await verifyFirebaseTokenAndResolveRole(req?.headers?.authorization);
      } catch (err: any) {
        return res.status(401).json({
          success: false,
          error: err?.message || 'प्रमाणीकरण आवश्यक छ।',
        });
      }
      if (!verified.isAdminOrOwner) {
        return res.status(403).json({
          success: false,
          error: 'Summary shards GitHub मा सिंक गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
        });
      }
      try {
        const shardSync = await syncSummariesToGitHub(
          `Manual shard sync via parity panel (${new Date().toISOString().slice(0, 10)})`
        );
        return res.status(200).json({
          success: shardSync.synced,
          shardSync,
          messageNe: shardSync.synced
            ? `${shardSync.shardCount} वटा शार्ड (${shardSync.uploadedShards} अपडेट) GitHub मा सिंक भए!`
            : shardSync.error || 'GitHub शार्ड सिंक हुन सकेन।',
        });
      } catch (err: any) {
        return res.status(500).json({
          success: false,
          error: err?.message || 'Summary shards सिंक असफल भयो।',
        });
      }
    }

    return res.status(400).json({ success: false, error: 'अमान्य action।' });
  }

  if (method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  let verified;
  try {
    verified = await verifyFirebaseTokenAndResolveRole(req?.headers?.authorization);
  } catch (err: any) {
    return res.status(401).json({
      success: false,
      error: err?.message || 'प्रमाणीकरण आवश्यक छ।',
    });
  }

  if (!verified.isAdminOrOwner) {
    return res.status(403).json({
      success: false,
      error: '3-Way सिंक समानता जाँच गर्ने अनुमति Owner वा Admin लाई मात्र छ।',
    });
  }

  const root = process['cwd'].bind(process)();
  const dataDir = path.join(/* turbopackIgnore: true */ root, ['da', 'ta'].join(''));
  const pubDataDir = path.join(
    /* turbopackIgnore: true */ root,
    ['pub', 'lic'].join(''),
    ['da', 'ta'].join('')
  );

  const manifest = readJsonSafe(path.join(pubDataDir, 'summary-shards', 'manifest.json'));
  const dataManifestHash = fileMd5Short(path.join(dataDir, 'summary-shards', 'manifest.json'));
  const pubManifestHash = fileMd5Short(path.join(pubDataDir, 'summary-shards', 'manifest.json'));
  const cleanupReport = readJsonSafe(path.join(pubDataDir, 'cleanup-report.json'));
  const dataSumHash = fileMd5Short(path.join(dataDir, 'summaries.json'));
  const pubSumHash = fileMd5Short(path.join(pubDataDir, 'summaries.json'));
  const dataPdfHash = fileMd5Short(path.join(dataDir, 'pdfs.json'));
  const pubPdfHash = fileMd5Short(path.join(pubDataDir, 'pdfs.json'));
  const sabdakoshLocal = fs.existsSync(path.join(pubDataDir, 'sabdakosh.json'));
  const pdfVoiceIndexLocal = fs.existsSync(path.join(pubDataDir, 'pdf_voice_index.json'));
  const pdfsJson = readJsonSafe(path.join(pubDataDir, 'pdfs.json'));

  const localStatus = {
    configured: Boolean(manifest || pubSumHash),
    dafaSummaries: Number(manifest?.totalDafa ?? 0),
    pdfSummaries: Number(manifest?.totalPdf ?? 0),
    pdfMetadata: Number(manifest?.totalMeta ?? 0),
    catalogPdfs: Array.isArray(pdfsJson?.pdfs) ? pdfsJson.pdfs.length : 0,
    shardCount: Number(manifest?.shardCount ?? 0),
    contentHash: String(manifest?.contentHash || pubSumHash || ''),
    updatedAt: String(manifest?.updatedAt || ''),
    dataAndPublicIdentical:
      (Boolean(dataManifestHash && pubManifestHash && dataManifestHash === pubManifestHash) ||
        Boolean(dataSumHash && pubSumHash && dataSumHash === pubSumHash)) &&
      (!dataPdfHash || dataPdfHash === pubPdfHash),
    sabdakoshLocalPresent: sabdakoshLocal,
    pdfVoiceIndexPresent: pdfVoiceIndexLocal,
  };

  // Turso live count check (never fails the entire endpoint if unset or offline)
  const tursoConfigured = isTursoConfigured();
  const tursoStatus: Record<string, any> = {
    configured: tursoConfigured,
    reachable: false,
    dafaSummaries: null,
    pdfSummaries: null,
    pdfMetadata: null,
    admins: null,
    sabdakoshEntries: null,
    error: null,
  };

  if (tursoConfigured) {
    try {
      const client = await ensureTursoSchema();
      const safeCount = async (table: string): Promise<number | null> => {
        try {
          const rs = await client.execute(`SELECT COUNT(*) AS cnt FROM ${table}`);
          return Number(rs.rows?.[0]?.cnt ?? 0);
        } catch {
          return null;
        }
      };
      const [dafa, pdf, meta, admins, sabda] = await Promise.all([
        safeCount('dafa_summaries'),
        safeCount('pdf_summaries'),
        safeCount('pdf_metadata'),
        safeCount('admins'),
        safeCount('sabdakosh_entries'),
      ]);
      tursoStatus.reachable = true;
      tursoStatus.dafaSummaries = dafa;
      tursoStatus.pdfSummaries = pdf;
      tursoStatus.pdfMetadata = meta;
      tursoStatus.admins = admins;
      tursoStatus.sabdakoshEntries = sabda;
    } catch (err: any) {
      tursoStatus.error = String(err?.message || 'Turso जडान असफल भयो।').slice(0, 180);
    }
  } else {
    tursoStatus.error = 'TURSO_DATABASE_URL वा TURSO_AUTH_TOKEN सेट गरिएको छैन।';
  }

  // GitHub remote manifest check (uses resolveGitHubToken() if configured; read-only)
  const ghRepo = stripQuotes(
    process.env.GITHUB_REPO || process.env.GITHUB_PDF_REPO || 'sushilpandeysp2026-git/dafa'
  );
  const ghBranch = stripQuotes(
    process.env.GITHUB_BRANCH || process.env.GITHUB_PDF_BRANCH || 'main'
  );
  const ghToken = resolveGitHubToken().token;
  const githubStatus: Record<string, any> = {
    configured: Boolean(ghToken),
    repo: ghRepo,
    branch: ghBranch,
    reachable: false,
    hasShardsManifest: false,
    dafaSummaries: null,
    pdfSummaries: null,
    contentHash: null,
    updatedAt: null,
    error: null,
  };

  try {
    const rawHeaders: Record<string, string> = {
      Accept: 'application/vnd.github.raw+json',
      'User-Agent': 'nepal-legal-portal-parity-check',
    };
    if (ghToken) {
      rawHeaders.Authorization = `Bearer ${ghToken}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const manifestUrl = `https://api.github.com/repos/${ghRepo}/contents/data/summary-shards/manifest.json?ref=${encodeURIComponent(ghBranch)}`;
      const mRes = await fetch(manifestUrl, { headers: rawHeaders, signal: controller.signal });
      if (mRes.ok) {
        const remoteManifest = (await mRes.json()) as any;
        githubStatus.reachable = true;
        githubStatus.hasShardsManifest = true;
        githubStatus.dafaSummaries = Number(remoteManifest?.totalDafa ?? 0);
        githubStatus.pdfSummaries = Number(remoteManifest?.totalPdf ?? 0);
        githubStatus.contentHash = String(remoteManifest?.contentHash || '');
        githubStatus.updatedAt = String(remoteManifest?.updatedAt || '');
      } else {
        const metaUrl = `https://api.github.com/repos/${ghRepo}/contents/data/summaries.json?ref=${encodeURIComponent(ghBranch)}`;
        const headRes = await fetch(metaUrl, {
          method: 'HEAD',
          headers: rawHeaders,
          signal: controller.signal,
        });
        githubStatus.reachable = headRes.ok;
        githubStatus.hasShardsManifest = false;
        if (!headRes.ok) {
          githubStatus.error =
            headRes.status === 404
              ? 'रिमोट रिपोमा फाइल भेटिएन वा रिपो private छ (GITHUB_TOKEN आवश्यक)।'
              : `GitHub प्रतिक्रिया HTTP ${headRes.status}`;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    githubStatus.error = ghToken
      ? 'GitHub सँग जडान समय सकियो।'
      : 'GITHUB_TOKEN सेट गरिएको छैन (सार्वजनिक पहुँच अनुपलब्ध)।';
  }

  const ownerCfg = getOwnerConfig();
  const inSyncLocalTurso =
    tursoStatus.reachable &&
    tursoStatus.dafaSummaries === localStatus.dafaSummaries &&
    tursoStatus.pdfSummaries === localStatus.pdfSummaries;
  const inSyncLocalGithub =
    githubStatus.reachable &&
    githubStatus.hasShardsManifest &&
    githubStatus.contentHash === localStatus.contentHash;

  return res.status(200).json({
    success: true,
    checkedAt: new Date().toISOString(),
    local: localStatus,
    turso: tursoStatus,
    github: githubStatus,
    parity: {
      dataAndPublicMatch: localStatus.dataAndPublicIdentical,
      localAndTursoMatch: tursoStatus.reachable ? inSyncLocalTurso : null,
      localAndGithubMatch: githubStatus.reachable ? inSyncLocalGithub : null,
    },
    cleanupReport: cleanupReport
      ? {
          before: cleanupReport.before,
          after: cleanupReport.after,
          actions: cleanupReport.actions,
          contentHash: cleanupReport.contentHash,
        }
      : null,
    ownerEmailsConfigured: ownerCfg.ownerEmails,
    ownerSource: ownerCfg.ownerSource,
  });
}
