import type { SabdakoshEntry } from '../types.js';

export const BRIHAT_SABDAKOSH_CATEGORY = 'नेपाली बृहत् शब्दकोश (प्रज्ञा-प्रतिष्ठान)';
export const BRIHAT_SABDAKOSH_REFERENCE = 'नेपाली बृहत् शब्दकोश (दसौँ संस्करण २०७५)';
export const BRIHAT_SABDAKOSH_PDF_NAME = 'नेपाली बृहत् शब्दकोश(दसौँ संस्करण २०७५),२०४०.pdf';
export const BRIHAT_SABDAKOSH_PDF_PATH =
  'pdfs/१०. कानुनी संगालो/१०.३. नेपाली बृहत् शब्दकोश नेपाल प्रज्ञा प्रिष्ठानद्वारा/नेपाली बृहत् शब्दकोश(दसौँ संस्करण २०७५),२०४०.pdf';

export function hydrateSabdakoshEntry(entry: SabdakoshEntry): SabdakoshEntry {
  if (!entry || !String(entry.id || '').startsWith('bhs_')) return entry;
  if (entry.pdfPath && entry.category && entry.referenceLaw) return entry;
  return {
    ...entry,
    category: entry.category || BRIHAT_SABDAKOSH_CATEGORY,
    referenceLaw: entry.referenceLaw || BRIHAT_SABDAKOSH_REFERENCE,
    pdfName: entry.pdfName || BRIHAT_SABDAKOSH_PDF_NAME,
    pdfPath: entry.pdfPath || BRIHAT_SABDAKOSH_PDF_PATH,
  };
}

export function hydrateSabdakoshEntries(entries: SabdakoshEntry[]): SabdakoshEntry[] {
  return entries.map(hydrateSabdakoshEntry);
}

export function dehydrateSabdakoshEntryForStorage(entry: SabdakoshEntry): SabdakoshEntry {
  if (!entry || !String(entry.id || '').startsWith('bhs_')) return entry;
  const out: SabdakoshEntry = {
    id: entry.id,
    word: entry.word,
    meaningNepali: entry.meaningNepali,
  };
  if (entry.romanized) out.romanized = entry.romanized;
  if (entry.englishTerm) out.englishTerm = entry.englishTerm;
  if (entry.page) out.page = entry.page;
  if (entry.category && entry.category !== BRIHAT_SABDAKOSH_CATEGORY) out.category = entry.category;
  if (entry.referenceLaw && entry.referenceLaw !== BRIHAT_SABDAKOSH_REFERENCE) out.referenceLaw = entry.referenceLaw;
  if (entry.pdfName && entry.pdfName !== BRIHAT_SABDAKOSH_PDF_NAME) out.pdfName = entry.pdfName;
  if (entry.pdfPath && entry.pdfPath !== BRIHAT_SABDAKOSH_PDF_PATH) out.pdfPath = entry.pdfPath;
  if (Array.isArray(entry.examples) && entry.examples.length > 0) out.examples = entry.examples;
  if (entry.updatedByUid) out.updatedByUid = entry.updatedByUid;
  if (entry.createdAt) out.createdAt = entry.createdAt;
  if (entry.updatedAt) out.updatedAt = entry.updatedAt;
  return out;
}
