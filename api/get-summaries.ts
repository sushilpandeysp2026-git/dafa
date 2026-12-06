import { readAllSummariesFromTurso } from '../src/services/tursoGitHubStore.js';

export default async function handler(req: any, res: any) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  try {
    const rawType = String(req?.query?.type || 'all').trim();
    const type: 'all' | 'core' | 'pdf' | 'dafa' | 'metadata' =
      rawType === 'core' || rawType === 'pdf' || rawType === 'dafa' || rawType === 'metadata'
        ? rawType
        : 'all';
    const docId = req?.query?.docId ? String(req.query.docId) : undefined;
    const pdfPath = req?.query?.pdfPath ? String(req.query.pdfPath) : undefined;
    const fresh = String(req?.query?.fresh || '') === '1';

    if (fresh) {
      res.setHeader('Cache-Control', 'no-store');
    } else {
      res.setHeader(
        'Cache-Control',
        'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'
      );
    }

    const data = await readAllSummariesFromTurso({ type, docId, pdfPath });
    return res.status(200).json({
      success: true,
      ...data,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'सारांश डेटा लोड गर्न सकिएन।',
    });
  }
}
