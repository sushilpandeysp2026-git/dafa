export default function handler(req: any, res: any) {
  const rawPath = String(req.query?.path || '').trim();
  if (!rawPath) {
    return res.status(400).send('Missing path parameter');
  }

  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const withPdfs = clean.startsWith('pdfs/') ? clean : `pdfs/${clean}`;
  const staticUrl = '/' + withPdfs.split('/').filter(Boolean).map(encodeURIComponent).join('/');

  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.redirect(307, staticUrl);
}
