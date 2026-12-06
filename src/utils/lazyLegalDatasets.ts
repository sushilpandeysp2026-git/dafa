import type {
  LegalRow,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';

export interface VerifiedSummaryRepairsBundle {
  pdfSummaries: StoredPdfSummaryRecord[];
  dafaSummaries: StoredDafaSummaryRecord[];
}

let allRowsPromise: Promise<LegalRow[]> | null = null;
let verifiedRepairsPromise: Promise<VerifiedSummaryRepairsBundle> | null = null;

export function loadAllRowsData(): Promise<LegalRow[]> {
  if (!allRowsPromise) {
    allRowsPromise = import('../data/all_rows.json')
      .then(mod => (Array.isArray(mod.default) ? (mod.default as LegalRow[]) : []))
      .catch(err => {
        allRowsPromise = null;
        throw err;
      });
  }
  return allRowsPromise;
}

export function loadVerifiedRepairsData(): Promise<VerifiedSummaryRepairsBundle> {
  if (!verifiedRepairsPromise) {
    verifiedRepairsPromise = import('../data/verified_summary_repairs.json')
      .then(mod => {
        const raw = (mod.default || {}) as Partial<VerifiedSummaryRepairsBundle>;
        return {
          pdfSummaries: Array.isArray(raw.pdfSummaries)
            ? (raw.pdfSummaries as StoredPdfSummaryRecord[])
            : [],
          dafaSummaries: Array.isArray(raw.dafaSummaries)
            ? (raw.dafaSummaries as StoredDafaSummaryRecord[])
            : [],
        };
      })
      .catch(err => {
        verifiedRepairsPromise = null;
        throw err;
      });
  }
  return verifiedRepairsPromise;
}
