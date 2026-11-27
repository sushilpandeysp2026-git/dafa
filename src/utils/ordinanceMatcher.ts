import { LegalRow, StoredDafaSummaryRecord } from '../types';
import { canonicalPdfKey, isAnusuchiRow } from './urlUtils';
import { buildDafaSummaryDocId } from '../services/firestoreSummaryStore';
import { isDirtyOrIncompleteDafaRecord } from '../utils/summarySanitizer';

export interface OrdinanceMatchInfo {
  ordinancePdfName: string;
  ordinancePdfPath: string;
  amendedActName: string;
  amendmentTitle: string;
  summaryText: string;
  page: string;
}

/**
 * Dynamically scans Folder 3 (अध्यादेश) and custom rows/summaries
 * to find any amending ordinances that apply to a given target PDF or section.
 */
export function findApplicableOrdinances(params: {
  targetPdfName: string;
  targetSectionId?: string;
  allRows: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
}): OrdinanceMatchInfo[] {
  const { targetPdfName, targetSectionId, allRows, cachedDafaMap } = params;
  if (!targetPdfName) return [];

  const targetCanon = canonicalPdfKey(targetPdfName);
  const results: OrdinanceMatchInfo[] = [];
  const seenOrdinanceNames = new Set<string>();

  // Folder 3 rows have folder_id === '३.' or folder_name contains 'अध्यादेश'
  const ordinanceRows = allRows.filter(
    r => r.folder_id === '३.' || (r.folder_name && r.folder_name.includes('अध्यादेश'))
  );

  for (const row of ordinanceRows) {
    const pdfName = row.pdf_name || '';
    if (!pdfName || seenOrdinanceNames.has(pdfName)) continue;

    const lowerPdf = pdfName.toLowerCase();
    const title = (row.title_name || row.anusuchi_title || '').toLowerCase();
    const subfolder = (row.subfolder_name || '').toLowerCase();

    // Check if ordinance targets targetPdfName or general Acts
    let isMatch = false;
    let amendedAct = 'केही नेपाल ऐन / सामान्य अध्यादेश';

    if (lowerPdf.includes('भूमि') || subfolder.includes('भुमि') || subfolder.includes('भूमि')) {
      if (targetCanon.includes('भूमि') || targetCanon.includes('जग्गा') || targetCanon.includes('मालपोत') || targetCanon.includes('भूउपयोग')) {
        isMatch = true;
        amendedAct = 'भूमि सम्बन्धी ऐन / नियम';
      }
    } else if (lowerPdf.includes('वन') || subfolder.includes('वन')) {
      if (targetCanon.includes('वन') || targetCanon.includes('निकुञ्ज')) {
        isMatch = true;
        amendedAct = 'वन सम्बन्धी ऐन';
      }
    } else {
      // General amendment ordinance applies across acts unless specific
      isMatch = true;
      amendedAct = 'सम्बन्धित प्रचलित ऐन';
    }

    if (isMatch) {
      seenOrdinanceNames.add(pdfName);
      const dafaRec = cachedDafaMap?.get(buildDafaSummaryDocId(row));
      const summary = dafaRec && !isDirtyOrIncompleteDafaRecord(dafaRec)
        ? dafaRec.summaryNepali
        : row.title_name || 'यस अध्यादेशले प्रचलित कानुनका व्यवस्थामा संशोधन तथा परिमार्जन गर्दछ।';

      results.push({
        ordinancePdfName: pdfName,
        ordinancePdfPath: row.pdf_path,
        amendedActName: amendedAct,
        amendmentTitle: row.title_name || row.pdf_name,
        summaryText: summary,
        page: row.title_page || row.anusuchi_print_page || '१',
      });
    }
  }

  return results;
}
