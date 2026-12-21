import React, { useMemo, useState, useEffect } from 'react';
import {
  FileText,
  Scale,
  CheckSquare,
  Square,
  AlertTriangle,
  Eye,
  Columns,
  Sparkles,
  Search,
  RotateCcw,
  Download,
  BookOpen,
  ArrowRight,
  Landmark,
  ShieldAlert,
  Layers,
  Calculator,
  Copy,
  Check,
  GitBranch,
  Printer,
  Compass,
  Users,
} from 'lucide-react';
import type { DocumentSummary, LegalRow, StoredDafaSummaryRecord } from '../types';
import {
  HALSABIK_WORKFLOW_TRACKS,
  HALSABIK_RECORD_RECONCILIATION,
  HALSABIK_CROSS_LAW_GUARDRAILS,
  HALSABIK_ROLE_DUTIES,
  HALSABIK_ANUSUCHI_GUIDE,
  AMIN_HALSABIK_CHECKLIST,
  HALSABIK_LAW_INVENTORY,
  HALSABIK_LAW_HIERARCHY_NOTE,
  type HalsabikTrackId,
  type HalsabikCitationRef,
} from '../data/halsabikWorkflow';
import {
  canonicalPdfKey,
  devaDigitsToAscii,
  isAnusuchiRow,
  getDisplaySectionTitle,
  formatAnusuchiTitleClean,
} from '../utils/urlUtils';
import { buildDafaSummaryDocId } from '../utils/summaryDocIds';
import { isDirtyOrIncompleteDafaRecord } from '../utils/summarySanitizer';
import { buildRowSummarySearchText, matchesNormalizedAllTokens } from '../utils/legalSearch';
import { toDeva } from '../utils/markdownUtils';
import { FontSizeScope } from '../context/FontSizeContext';
import { FontSizeControls } from './FontSizeControls';

interface HalsabikPrakriyaViewProps {
  allRows: LegalRow[];
  documents: DocumentSummary[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  onOpenPdf: (path: string, page: string, highlightText?: string) => void;
  onOpenMdSync?: (filename: string, page?: string) => void;
  onOpenModal: (row: LegalRow, contextList?: LegalRow[]) => void;
  onJumpToFolder?: (folderId: string) => void;
  isAdminOrOwner?: boolean;
}

type SubViewTab = 'steps' | 'applications' | 'guardrails' | 'tools' | 'laws';
type AppFormKind = 'anu56_napi' | 'anu55_malpot' | 'anu46_trial';
type AreaUnitKind = 'rapd' | 'bkd' | 'sqm';
type BoundaryTypeKind = 'private' | 'public_adjacent' | 'rokka';

const STEPS_STORAGE_KEY = 'amin_halsabik_steps_v1';
const CHECKLIST_STORAGE_KEY = 'amin_halsabik_checklist_v1';

// Official Nepal Department of Survey metric equivalents
const SQM_PER_ROPANI = 508.737047;
const SQM_PER_AANA = SQM_PER_ROPANI / 16;
const SQM_PER_PAISA = SQM_PER_AANA / 4;
const SQM_PER_DAAM = SQM_PER_PAISA / 4;

const SQM_PER_BIGHA = 6772.631616;
const SQM_PER_KATTHA = SQM_PER_BIGHA / 20;
const SQM_PER_DHUR = SQM_PER_KATTHA / 20;

function normalizeToken(val: string): string {
  return devaDigitsToAscii((val || '').normalize('NFC'))
    .replace(/\s+/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
}

function parseNum(v: string): number {
  const clean = devaDigitsToAscii(v || '').replace(/[^0-9.]/g, '');
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function formatSqmToRapd(sqm: number): string {
  if (!Number.isFinite(sqm) || sqm <= 0) return '०-०-०-०';
  const totalDaam = Math.round(sqm / SQM_PER_DAAM);
  const ropani = Math.floor(totalDaam / 256);
  const rem1 = totalDaam % 256;
  const aana = Math.floor(rem1 / 16);
  const rem2 = rem1 % 16;
  const paisa = Math.floor(rem2 / 4);
  const daam = rem2 % 4;
  return `${toDeva(ropani)}-${toDeva(aana)}-${toDeva(paisa)}-${toDeva(daam)}`;
}

function formatSqmToBkd(sqm: number): string {
  if (!Number.isFinite(sqm) || sqm <= 0) return '०-०-०';
  const totalDhur = Math.round((sqm / SQM_PER_DHUR) * 10) / 10;
  const bigha = Math.floor(totalDhur / 400);
  const rem1 = totalDhur % 400;
  const kattha = Math.floor(rem1 / 20);
  const dhur = Math.round((rem1 % 20) * 10) / 10;
  return `${toDeva(bigha)}-${toDeva(kattha)}-${toDeva(dhur)}`;
}

export const HalsabikPrakriyaView: React.FC<HalsabikPrakriyaViewProps> = ({
  allRows,
  documents,
  cachedDafaMap,
  onOpenPdf,
  onOpenMdSync,
  onOpenModal,
  onJumpToFolder,
  isAdminOrOwner = false,
}) => {
  const [subView, setSubView] = useState<SubViewTab>('steps');
  const [selectedTrackId, setSelectedTrackId] = useState<HalsabikTrackId>('samanya-halsabik');
  const [stepSearch, setStepSearch] = useState<string>('');
  const [phaseFilter, setPhaseFilter] = useState<string>('all');
  const [expandedSummaryCitId, setExpandedSummaryCitId] = useState<string | null>(null);

  // Persisted step progress
  const [completedStepIds, setCompletedStepIds] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(STEPS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STEPS_STORAGE_KEY, JSON.stringify(completedStepIds));
    } catch {
      // Ignore quota errors
    }
  }, [completedStepIds]);

  // Persisted 16-point Amin checklist
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(checkedMap));
    } catch {
      // Ignore quota errors
    }
  }, [checkedMap]);

  // Live Application Builder State
  const [formKind, setFormKind] = useState<AppFormKind>('anu56_napi');
  const [appDistrict, setAppDistrict] = useState<string>('काठमाडौँ');
  const [appOwnerName, setAppOwnerName] = useState<string>('रामबहादुर थापा');
  const [appFatherName, setAppFatherName] = useState<string>('हरिबहादुर थापा');
  const [appGrandFatherName, setAppGrandFatherName] = useState<string>('नरबहादुर थापा');
  const [appCitizenship, setAppCitizenship] = useState<string>('२७-०१-७२-००१२३ (जारी जिल्ला: काठमाडौँ)');
  const [appAddress, setAppAddress] = useState<string>('नागार्जुन न.पा. वडा नं. ४');
  const [appPhone, setAppPhone] = useState<string>('९८४१XXXXXX');
  const [savikVdc, setSavikVdc] = useState<string>('सितापाइला');
  const [savikWard, setSavikWard] = useState<string>('३');
  const [savikSheet, setSavikSheet] = useState<string>('१०२-०९८२-०४');
  const [savikKitta, setSavikKitta] = useState<string>('१४५');
  const [savikArea, setSavikArea] = useState<string>('०-८-२-० (२७०.२७ व.मि.)');
  const [savikKisim, setSavikKisim] = useState<string>('रैकर (खेत / आवाद)');
  const [halPalika, setHalPalika] = useState<string>('नागार्जुन नगरपालिका');
  const [halWard, setHalWard] = useState<string>('४');
  const [halSheet, setHalSheet] = useState<string>('१०२-०९८२-१५');
  const [halKitta, setHalKitta] = useState<string>('२३८');
  const [halArea, setHalArea] = useState<string>('०-८-३-२ (२८२.१९ व.मि.)');
  const [halRemark, setHalRemark] = useState<string>('रोक्का नरहेको / बाटो साँध दुरुस्त');
  const [appDate, setAppDate] = useState<string>('२०८३-०७-१५');
  const [appCopied, setAppCopied] = useState<boolean>(false);
  const [showPrintAppModal, setShowPrintAppModal] = useState<boolean>(false);

  // Land Area Converter & Variance Checker State
  const [areaUnit, setAreaUnit] = useState<AreaUnitKind>('rapd');
  const [boundaryType, setBoundaryType] = useState<BoundaryTypeKind>('private');
  const [savikR, setSavikR] = useState('0');
  const [savikA, setSavikA] = useState('8');
  const [savikP, setSavikP] = useState('2');
  const [savikD, setSavikD] = useState('0');
  const [halR, setHalR] = useState('0');
  const [halA, setHalA] = useState('8');
  const [halP, setHalP] = useState('3');
  const [halD, setHalD] = useState('2');
  const [savikSqmInput, setSavikSqmInput] = useState('270.27');
  const [halSqmInput, setHalSqmInput] = useState('282.19');

  // Laws Filter State
  const [lawCategoryFilter, setLawCategoryFilter] = useState<
    'all' | 'प्राथमिक (ऐन/नियम)' | 'निर्देशिका (२०८१)' | 'परिपत्र र प्राविधिक विधि'
  >('all');
  const [lawSearch, setLawSearch] = useState<string>('');

  const activeTrack = useMemo(
    () => HALSABIK_WORKFLOW_TRACKS.find(t => t.id === selectedTrackId) || HALSABIK_WORKFLOW_TRACKS[0],
    [selectedTrackId]
  );

  // O(1) rowsByCanonMap
  const rowsByCanonMap = useMemo(() => {
    const map = new Map<string, LegalRow[]>();
    for (const r of allRows) {
      const key = canonicalPdfKey(r.pdf_name || r.pdf_path);
      if (!key) continue;
      let bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(r);
    }
    return map;
  }, [allRows]);

  const cleanDafaFallbackMap = useMemo(() => {
    const map = new Map<string, StoredDafaSummaryRecord>();
    if (!cachedDafaMap || cachedDafaMap.size === 0) return map;
    for (const rec of cachedDafaMap.values()) {
      if (isDirtyOrIncompleteDafaRecord(rec)) continue;
      const rCanon = canonicalPdfKey(rec.pdfName || rec.pdfPath);
      if (!rCanon) continue;
      const key = `${rCanon}||${(rec.sectionId || '').trim()}||${(rec.anusuchiId || '').trim()}`;
      if (!map.has(key)) map.set(key, rec);
    }
    return map;
  }, [cachedDafaMap]);

  // Document resolver prioritizing primary survey/malpot/directive folders
  const resolveDocumentByHint = useMemo(() => {
    const pickBest = (matches: DocumentSummary[]): DocumentSummary | undefined => {
      const nonSangalo = matches.filter(
        m => !(m.filename || '').includes('कार्यादेशको संगालो')
      );
      const pool = nonSangalo.length > 0 ? nonSangalo : matches;
      if (pool.length === 0) return undefined;
      return (
        pool.find(m => m.folderId === '५.') ||
        pool.find(m => m.folderId === '२.') ||
        pool.find(m => m.folderId === '४.') ||
        pool.find(m => m.folderId === '१२.') ||
        pool[0]
      );
    };

    return (docHint?: string): DocumentSummary | undefined => {
      if (!docHint) return undefined;
      const hintNorm = devaDigitsToAscii(docHint.normalize('NFC')).trim();
      const exactMatches = documents.filter(d => {
        const fname = devaDigitsToAscii((d.filename || '').normalize('NFC'));
        const fpath = devaDigitsToAscii((d.path || '').normalize('NFC'));
        return fname.includes(hintNorm) || fpath.includes(hintNorm);
      });
      if (exactMatches.length > 0) return pickBest(exactMatches);

      const words = hintNorm.split(/\s+/).filter(Boolean);
      if (words.length <= 1) return undefined;
      const wordMatches = documents.filter(d => {
        const combined = devaDigitsToAscii(`${d.filename || ''} ${d.path || ''}`.normalize('NFC'));
        return words.every(w => combined.includes(w));
      });
      return pickBest(wordMatches);
    };
  }, [documents]);

  const resolveCitation = useMemo(() => {
    return (
      cit: HalsabikCitationRef
    ): {
      doc?: DocumentSummary;
      row?: LegalRow;
      summary?: StoredDafaSummaryRecord;
      pdfPath: string;
      targetPage: string;
      highlightText: string;
    } => {
      const doc = resolveDocumentByHint(cit.docHint);
      const docCanon = doc ? canonicalPdfKey(doc.filename || doc.path) : '';

      let candidateRows = docCanon ? rowsByCanonMap.get(docCanon) || [] : [];
      if (candidateRows.length === 0 && cit.docHint) {
        const hintWords = devaDigitsToAscii(cit.docHint.normalize('NFC'))
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        candidateRows = allRows.filter(r => {
          const nameNorm = devaDigitsToAscii((r.pdf_name || '').normalize('NFC'));
          return hintWords.every(w => nameNorm.includes(w));
        });
      }

      const targetNorm = normalizeToken(cit.targetSectionOrAnu);
      const wantsAnu = cit.targetSectionOrAnu.includes('अनुसूची');

      const matchedRow =
        candidateRows.find(r => {
          if (wantsAnu) {
            return normalizeToken(r.anusuchi_id || '') === targetNorm;
          }
          return !isAnusuchiRow(r) && normalizeToken(r.section_id || '') === targetNorm;
        }) ||
        candidateRows.find(r => {
          if (wantsAnu) {
            return normalizeToken(r.anusuchi_id || '').includes(targetNorm);
          }
          const secNorm = normalizeToken(r.section_id || '');
          return (
            !isAnusuchiRow(r) &&
            (secNorm.startsWith(targetNorm) ||
              normalizeToken(r.title_name || '').startsWith(targetNorm))
          );
        });

      let summary: StoredDafaSummaryRecord | undefined;
      if (matchedRow && cachedDafaMap && cachedDafaMap.size > 0) {
        const direct = cachedDafaMap.get(buildDafaSummaryDocId(matchedRow));
        if (direct && !isDirtyOrIncompleteDafaRecord(direct)) {
          summary = direct;
        } else {
          const rCanon = canonicalPdfKey(matchedRow.pdf_name || matchedRow.pdf_path);
          if (rCanon) {
            const fbKey = `${rCanon}||${(matchedRow.section_id || '').trim()}||${(
              matchedRow.anusuchi_id || ''
            ).trim()}`;
            summary = cleanDafaFallbackMap.get(fbKey);
          }
        }
      }

      const pdfPath = doc?.path || matchedRow?.pdf_path || '';
      const targetPage =
        (matchedRow
          ? isAnusuchiRow(matchedRow)
            ? matchedRow.anusuchi_print_page || matchedRow.title_page
            : matchedRow.title_page
          : '') ||
        cit.fallbackPage ||
        '1';

      const highlightText = matchedRow
        ? isAnusuchiRow(matchedRow)
          ? matchedRow.anusuchi_id || matchedRow.anusuchi_title || cit.targetSectionOrAnu
          : matchedRow.title_name || matchedRow.section_id || cit.targetSectionOrAnu
        : cit.targetSectionOrAnu;

      return { doc, row: matchedRow, summary, pdfPath, targetPage, highlightText };
    };
  }, [allRows, rowsByCanonMap, cachedDafaMap, cleanDafaFallbackMap, resolveDocumentByHint]);

  const filteredSteps = useMemo(() => {
    const q = stepSearch.trim();
    return activeTrack.steps.filter(step => {
      if (phaseFilter !== 'all' && step.phase !== phaseFilter) return false;
      if (!q) return true;
      const linkedSummaries = [...step.formsAndSchedules, ...step.legalAuthorities].map(cit => {
        const res = resolveCitation(cit);
        return buildRowSummarySearchText(res.summary);
      });
      const haystack = [
        step.stepNo,
        step.phase,
        step.title,
        step.responsibleBody,
        step.whatToDo,
        step.aminActionTip,
        step.conflictGuard,
        ...step.requiredDocs,
        ...step.formsAndSchedules.map(f => f.label),
        ...step.legalAuthorities.map(a => a.label),
        ...linkedSummaries,
      ].join(' ');
      return matchesNormalizedAllTokens(haystack, q);
    });
  }, [activeTrack, phaseFilter, stepSearch, resolveCitation]);

  const uniquePhases = useMemo(
    () => Array.from(new Set(activeTrack.steps.map(s => s.phase))),
    [activeTrack]
  );

  const trackCompletionCount = useMemo(
    () => activeTrack.steps.filter(s => completedStepIds[s.id]).length,
    [activeTrack, completedStepIds]
  );

  const completedChecklistCount = useMemo(
    () => AMIN_HALSABIK_CHECKLIST.filter(item => checkedMap[item.sn]).length,
    [checkedMap]
  );

  // Compute area metrics for Area Calculator & Variance Checker
  const areaMetrics = useMemo(() => {
    let sSqm = 0;
    let hSqm = 0;
    if (areaUnit === 'rapd') {
      sSqm =
        parseNum(savikR) * SQM_PER_ROPANI +
        parseNum(savikA) * SQM_PER_AANA +
        parseNum(savikP) * SQM_PER_PAISA +
        parseNum(savikD) * SQM_PER_DAAM;
      hSqm =
        parseNum(halR) * SQM_PER_ROPANI +
        parseNum(halA) * SQM_PER_AANA +
        parseNum(halP) * SQM_PER_PAISA +
        parseNum(halD) * SQM_PER_DAAM;
    } else if (areaUnit === 'bkd') {
      sSqm =
        parseNum(savikR) * SQM_PER_BIGHA +
        parseNum(savikA) * SQM_PER_KATTHA +
        parseNum(savikP) * SQM_PER_DHUR;
      hSqm =
        parseNum(halR) * SQM_PER_BIGHA +
        parseNum(halA) * SQM_PER_KATTHA +
        parseNum(halP) * SQM_PER_DHUR;
    } else {
      sSqm = parseNum(savikSqmInput);
      hSqm = parseNum(halSqmInput);
    }

    const diffSqm = hSqm - sSqm;
    const pct = sSqm > 0 ? (diffSqm / sSqm) * 100 : 0;

    let legalGuidance = '';
    let statusTone: 'ok' | 'warn' | 'strict' = 'ok';
    if (boundaryType === 'public_adjacent') {
      if (diffSqm > 0.01) {
        statusTone = 'strict';
        legalGuidance =
          'सरकारी/सार्वजनिक जग्गा वा बाटो/कुलो साँध जोडिएकोमा क्षेत्रफल बढ्न आएको छ। जग्गा नापजाँच ऐन दफा ६ग र ७(२) तथा भूमि प्रशासन दफा २६७(१२) अनुसार साविक अभिलेख नभए वडा अध्यक्ष, कम्तीमा २ सँधियार र तोकिएको समितिको सिफारिस विना बढी क्षेत्रफल कायम गर्न मिल्दैन; सरकारी अंश कट्टा गरी अलग सरकारी कित्ता कायम गर्नुपर्छ।';
      } else {
        statusTone = 'ok';
        legalGuidance =
          'सरकारी/सार्वजनिक साँध जोडिएको भए पनि क्षेत्रफल नबढेको वा घटेको अवस्था छ। तैपनि सरकारी सिमाना कत्ति नमिचिएको ओभरल्याप स्केच र अनुसूची-१८ (छुटफरक) संलग्न गरी निर्णय पेश गर्नुहोस् (दफा ७(२) र बुँदा १८)।';
      }
    } else if (boundaryType === 'rokka') {
      statusTone = 'warn';
      legalGuidance =
        'रोक्का रहेको जग्गामा हालसाविक वा टायल चेक गर्दा भूमि प्रशासन दफा २६७(७), दफा १९० र दफा २२२(३) अनुसार रोक्का राख्ने बैंक/अदालत/निकायको लिखित सहमति पत्र अनिवार्य संलग्न गरी नयाँ कित्तामा यथावत् रोक्का सार्नुपर्छ। क्षेत्रफल बढी कायम भए खरिद/स्वामित्व वर्षदेखिको राजश्व समेत असुल हुन्छ (टायल चेक दफा २२२)।';
    } else {
      if (Math.abs(diffSqm) < 0.01) {
        statusTone = 'ok';
        legalGuidance =
          'साविक र हालको क्षेत्रफल शून्य अन्तरमा दुरुस्त मिलेको छ। प्रमाण संकेत, मोठ/रोक्का उतार र ओभरल्याप नक्सा संलग्न गरी सामान्य हालसाविक (दफा २६७) प्रक्रियाबाट सिधै निर्णय गर्न सकिन्छ।';
      } else if (diffSqm > 0) {
        statusTone = 'warn';
        legalGuidance =
          'चारैतिर निजी जग्गा मात्र साँध भई क्षेत्रफल बढेको देखिन्छ। पुनःनापी हालसाविक भए जग्गा नापजाँच ऐन दफा ७(१) अनुसार सँधियार सर्जमिन र अनुसूची-१८ (छुटफरक) सहित कायम गर्न सकिन्छ। तर नक्सा पहिले नै कायम रही टायल चेक (दफा २२२, अनुसूची-४६) बाट बढेको भए स्वामित्व प्राप्त वर्षदेखिको फरक मालपोत असुल गर्नुपर्छ।';
      } else {
        statusTone = 'ok';
        legalGuidance =
          'निजी-निजी साँधमा क्षेत्रफल घटी आएको छ। जग्गा नापजाँच ऐन दफा ७(१) र अनुसूची-१८ (छुटफरक) अनुसार जग्गाधनीको सहमति/जानकारी सहित हालको वास्तविक क्षेत्रफल कायम गरी दफा ७(४) बमोजिम मालपोत समायोजन गर्न सकिन्छ।';
      }
    }

    return {
      sSqm,
      hSqm,
      diffSqm,
      pct,
      legalGuidance,
      statusTone,
    };
  }, [areaUnit, boundaryType, savikR, savikA, savikP, savikD, halR, halA, halP, halD, savikSqmInput, halSqmInput]);

  // Official Draft Text Generator matching Anusuchi-56 / 55 / 46 verbatim structure
  const applicationDraftText = useMemo(() => {
    if (formKind === 'anu56_napi') {
      return [
        `अनुसूची-५६`,
        `(दफा २६७ को उपदफा (२) सँग सम्बन्धित — भूमि प्रशासन निर्देशिका, २०८१)`,
        ``,
        `पुनःनापी बमोजिमको जग्गा हालसाविक गरी जग्गाधनी दर्ता प्रमाणपुर्जा पाऊँ।`,
        ``,
        `श्रीमान् प्रमुख नापी अधिकृतज्यू,`,
        `नापी कार्यालय, ${appDistrict}।`,
        ``,
        `विषयः जग्गा हालसाविक गरी जग्गाधनी दर्ता प्रमाणपुर्जा पाऊँ।`,
        ``,
        `महोदय,`,
        `उपर्युक्त सम्बन्धमा मेरो नाममा दर्ता स्रेस्ता कायम रहेको साविक तपसिल बमोजिमको जग्गा पुनःनापी हुँदा हाल तपसिल बमोजिम कित्ता कायम भएकोले साविकको मोठ स्रेस्ता भिडाई हालसाविक गरी पुनःनापी बमोजिमको जग्गाधनी दर्ता प्रमाणपुर्जा पाउन देहायका प्रमाण कागजातहरू संलग्न राखी यो निवेदन पेश गरेको छु।`,
        ``,
        `क. साविक जग्गाको विवरणः`,
        `१. साविक गा.वि.स./न.पा.: ${savikVdc}      वडा नं.: ${savikWard}      सिट नं.: ${savikSheet}`,
        `२. कित्ता नं.: ${savikKitta}      क्षेत्रफल: ${savikArea}`,
        `३. जग्गाको किसिम/कैफियत (रैकर/गुठी/मोही): ${savikKisim}`,
        ``,
        `ख. हाल पुनःनापी बमोजिमको विवरणः`,
        `१. हाल महानगर/उपमहानगर/न.पा./गा.पा.: ${halPalika}      वडा नं.: ${halWard}`,
        `२. सिट नं.: ${halSheet}      कित्ता नं.: ${halKitta}      क्षेत्रफल: ${halArea}`,
        `३. अन्य विवरण / रोक्का वा साँध कैफियत: ${halRemark}`,
        ``,
        `संलग्न कागजातहरू (दफा २६७ र अनुसूची-५६ बमोजिम):`,
        `१. नेपाली नागरिकता प्रमाणपत्रको प्रतिलिपि (ना.प्र.नं.: ${appCitizenship})`,
        `२. साविक जग्गाधनी प्रमाणपुर्जाको सक्कल प्रति`,
        `३. चालु आ.व. को मालपोत / एकीकृत सम्पत्ति कर तिरेको रसिद`,
        `४. साविक नापनक्साको प्रिन्ट वा ट्रेस नक्सा प्रमाणित प्रतिलिपि`,
        `५. अन्य आवश्यक प्रमाण कागजात (रोक्का सहमति / नामसारी / अदालतको पत्र भएमा)`,
        ``,
        `लेखिएको व्यहोरा ठीक साँचो हो, फरक ठहरे कानुन बमोजिम सहुँला बुझाउँला।`,
        ``,
        `निवेदकः`,
        `दस्तखत / ल्याप्चे सहीछाप: ........................`,
        `नाम, थर: ${appOwnerName}`,
        `बाबु/पतिको नाम: ${appFatherName}      बाजे/ससुराको नाम: ${appGrandFatherName}`,
        `ठेगाना: ${appAddress}`,
        `सम्पर्क नं.: ${appPhone}`,
        `मिति: ${appDate}`,
      ].join('\n');
    }

    if (formKind === 'anu55_malpot') {
      return [
        `अनुसूची-५५`,
        `(दफा २६७ को उपदफा (१)/(५) सँग सम्बन्धित — भूमि प्रशासन निर्देशिका, २०८१)`,
        ``,
        `पुनःनापी बमोजिम जग्गाधनी दर्ता स्रेस्ता अद्यावधिक गरी पाऊँ।`,
        ``,
        `श्रीमान् मालपोत अधिकृतज्यू,`,
        `भूमिसुधार तथा मालपोत कार्यालय, ${appDistrict}।`,
        ``,
        `विषयः जग्गाधनी दर्ता स्रेस्ता अद्यावधिक गरी पाऊँ।`,
        ``,
        `महोदय,`,
        `उपर्युक्त सम्बन्धमा तपसिल बमोजिमको साविक जग्गा पुनःनापी हुँदा नापी कार्यालय/गोश्वाराबाट तपसिल बमोजिमको नयाँ कित्ता कायम भई जग्गाधनी दर्ता प्रमाणपुर्जा समेत प्राप्त भइसकेको हुँदा तहाँ कार्यालयमा रहेको साविक मोठ स्रेस्ता खारेज गरी भू-सूचना प्रणाली (LINFS) बमोजिम नयाँ जग्गाधनी दर्ता स्रेस्ता अद्यावधिक गरिदिनुहुन आवश्यक प्रमाण कागजात संलग्न राखी निवेदन पेश गरेको छु।`,
        ``,
        `क. साविक विवरणः ${savikVdc} वडा नं. ${savikWard}, सिट नं. ${savikSheet}, कि.नं. ${savikKitta}, क्षे.फ. ${savikArea} (${savikKisim})`,
        `ख. हाल पुनःनापी विवरणः ${halPalika} वडा नं. ${halWard}, सिट नं. ${halSheet}, कि.नं. ${halKitta}, क्षे.फ. ${halArea}`,
        `ग. कैफियत / प्रमाण संकेत विवरणः ${halRemark}`,
        ``,
        `संलग्न कागजातहरूः`,
        `१. पुनःनापीबाट प्राप्त जग्गाधनी दर्ता प्रमाणपुर्जाको प्रतिलिपि/सक्कल`,
        `२. साविक जग्गाधनी प्रमाणपुर्जा र नागरिकता प्रतिलिपि (${appCitizenship})`,
        `३. चालु आ.व. को मालपोत / सम्पत्ति कर तिरेको रसिद`,
        `४. नापी कार्यालयको हालसाविक निर्णय / क्षेत्रीय किताब प्रमाण संकेत उतार`,
        ``,
        `निवेदकः ${appOwnerName} (बाबु/पति: ${appFatherName}, बाजे: ${appGrandFatherName})`,
        `ठेगाना: ${appAddress}   सम्पर्क नं.: ${appPhone}   मिति: ${appDate}`,
      ].join('\n');
    }

    return [
      `अनुसूची-४६`,
      `(दफा २२२ सँग सम्बन्धित — भूमि प्रशासन निर्देशिका, २०८१)`,
      ``,
      `टायल चेक गरी सो अनुसारको क्षेत्रफल कायम गरी पाऊँ।`,
      ``,
      `श्रीमान् प्रमुख नापी अधिकृतज्यू / मालपोत अधिकृतज्यू,`,
      `नापी / मालपोत कार्यालय, ${appDistrict}।`,
      ``,
      `विषयः नक्सा अनुसार टायल चेक गरी क्षेत्रफल कायम गरी पाऊँ।`,
      ``,
      `महोदय,`,
      `मेरो नाममा दर्ता स्रेस्ता कायम रहेको ${halPalika} वडा नं. ${halWard}, सिट नं. ${halSheet}, कित्ता नं. ${halKitta} को जग्गाको हालको नक्सा र जग्गाधनी प्रमाणपुर्जा/स्रेस्तामा जनिएको क्षेत्रफल (साविक ${savikArea} र हाल ${halArea}) मा गणितीय अन्तर देखिएकोले सक्कल नक्सा अनुसार टायल चेक (छुटफरक यकिन) गरी सोही नक्सा बमोजिमको वास्तविक क्षेत्रफल कायम गरिपाऊँ भनी यो निवेदन पेश गरेको छु। टायल चेकबाट क्षेत्रफल बढ्न आएमा प्रचलित निर्देशिका दफा २२२ बमोजिम बुझाउनुपर्ने फरक राजश्व/मालपोत बुझाउन मञ्जुर छु।`,
      ``,
      `कैफियत / साँध अवस्था: ${halRemark}`,
      `संलग्नः १. नागरिकता (${appCitizenship}), २. सक्कल लालपुर्जा, ३. चालु आ.व. मालपोत रसिद, ४. रोक्का भए सहमति पत्र।`,
      ``,
      `निवेदकः ${appOwnerName} (बाबु/पति: ${appFatherName}, बाजे: ${appGrandFatherName})`,
      `ठेगाना: ${appAddress}   सम्पर्क: ${appPhone}   मिति: ${appDate}`,
    ].join('\n');
  }, [
    formKind,
    appDistrict,
    appOwnerName,
    appFatherName,
    appGrandFatherName,
    appCitizenship,
    appAddress,
    appPhone,
    savikVdc,
    savikWard,
    savikSheet,
    savikKitta,
    savikArea,
    savikKisim,
    halPalika,
    halWard,
    halSheet,
    halKitta,
    halArea,
    halRemark,
    appDate,
  ]);

  const filteredLaws = useMemo(() => {
    const q = lawSearch.trim();
    return HALSABIK_LAW_INVENTORY.filter(item => {
      if (lawCategoryFilter !== 'all' && item.priority !== lawCategoryFilter) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.roleInHalsabik} ${item.keySections}`;
      return matchesNormalizedAllTokens(hay, q);
    });
  }, [lawCategoryFilter, lawSearch]);

  const handleExportChecklistCsv = () => {
    if (!isAdminOrOwner) return;
    const header = ['क्र.सं.', 'श्रेणी', 'अमिन हालसाविक परीक्षण बुँदा', 'स्थिति'];
    const lines = [header.join(',')];
    for (const item of AMIN_HALSABIK_CHECKLIST) {
      const done = checkedMap[item.sn] ? 'रुजु पूरा' : 'बाँकी';
      lines.push([`"${item.sn}"`, `"${item.category}"`, `"${item.label.replace(/"/g, '""')}"`, `"${done}"`].join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Amin_Halsabik_16_Point_Checklist.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderCitationButton = (cit: HalsabikCitationRef, variant: 'schedule' | 'law') => {
    const resolved = resolveCitation(cit);
    const isExpanded = expandedSummaryCitId === cit.id;
    const canOpenPdf = Boolean(resolved.pdfPath);

    return (
      <div key={cit.id} className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canOpenPdf}
            onClick={() => {
              if (!resolved.pdfPath) return;
              onOpenPdf(resolved.pdfPath, resolved.targetPage, resolved.highlightText);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              variant === 'schedule'
                ? 'bg-amber-50 hover:bg-amber-100 text-amber-950 border-amber-200 disabled:opacity-50'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200 disabled:opacity-50'
            }`}
            title={
              resolved.doc
                ? `${resolved.doc.filename} (पृष्ठ ${toDeva(resolved.targetPage)}) खोल्नुहोस्`
                : 'PDF फाइल खोल्नुहोस्'
            }
          >
            <Eye className="w-3.5 h-3.5 shrink-0 text-slate-600" />
            <span>{cit.label}</span>
            <span className="text-[11px] text-slate-500 tabular-nums">
              · पृ. {toDeva(resolved.targetPage)}
            </span>
          </button>

          {resolved.summary && (
            <button
              type="button"
              onClick={() => setExpandedSummaryCitId(isExpanded ? null : cit.id)}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                isExpanded
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white hover:bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>{isExpanded ? 'सारांश लुकाउनुहोस्' : 'सारांश'}</span>
            </button>
          )}

          {resolved.row && (
            <button
              type="button"
              onClick={() => onOpenModal(resolved.row!, allRows)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
              title="१०-स्तम्भ विवरण खोल्नुहोस्"
            >
              <BookOpen className="w-3 h-3 shrink-0" />
              <span>१०-स्तम्भ</span>
            </button>
          )}
        </div>

        {isExpanded && resolved.summary && (
          <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 text-xs text-slate-800 space-y-1.5">
            <div className="font-semibold text-emerald-950 flex items-center justify-between gap-2">
              <span>
                {resolved.summary.sectionId || resolved.summary.anusuchiId}
                {resolved.row && !isAnusuchiRow(resolved.row)
                  ? ` — ${getDisplaySectionTitle(resolved.row)}`
                  : resolved.row && isAnusuchiRow(resolved.row)
                  ? ` — ${formatAnusuchiTitleClean(resolved.row.anusuchi_title)}`
                  : ''}
              </span>
              <span className="text-[11px] text-emerald-700 font-normal">
                {resolved.doc?.filename}
              </span>
            </div>
            {resolved.summary.summaryNepali && (
              <p className="leading-relaxed text-slate-700 whitespace-pre-line">
                {resolved.summary.summaryNepali}
              </p>
            )}
            {resolved.summary.keyObligations && resolved.summary.keyObligations.length > 0 && (
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-slate-700">
                {resolved.summary.keyObligations.slice(0, 4).map((ob, idx) => (
                  <li key={idx}>{ob}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <FontSizeScope windowId="folder-14" className="space-y-4">
      {/* Header Banner */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-cyan-800 font-semibold">
              <Compass className="w-4 h-4 text-cyan-700" />
              <span>फोल्डर १४ · अमिन / सर्भेक्षक र नापी–मालपोत हालसाविक गाइड</span>
              <span className="px-2 py-0.5 rounded bg-cyan-50 border border-cyan-200 text-cyan-900">
                दफा २६७ · दफा ४५ · १९ बुँदे परिपत्र
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              १४. हालसाविक गर्ने प्रक्रिया (अमिन कार्यविधि, निवेदन, अभिलेख भिडान र कानुनी सुरक्षा)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-4xl">
              पुनःनापी भई नयाँ नक्सा-स्रेस्ता लागू भएका जग्गाको अनुसूची-५६ / ५५ / ४६ निवेदन लिने, मालपोत मोठ/रोक्का ↔ साविक ट्रेस ↔ फिल्डबुक प्रमाण संकेत ↔ Control Point ओभरल्याप नक्सा भिडाउने, क्षेत्रफल/गुठी/बाटो-कुलो छिनोफानो गर्ने र ऐन-नियम-निर्देशिका नबाझिने गरी स्रेस्ता/पुर्जा सम्पन्न गर्ने सम्पूर्ण मार्गदर्शन।
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <FontSizeControls variant="light" />
            {onJumpToFolder && (
              <>
                <button
                  type="button"
                  onClick={() => onJumpToFolder('folder-12')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-cyan-50 hover:bg-cyan-100 text-cyan-950 border border-cyan-200 cursor-pointer"
                >
                  <span>१२. मालपोत नापी</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToFolder('folder-5')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 cursor-pointer"
                >
                  <span>५. निर्देशिका</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToFolder('folder-13')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-200 cursor-pointer"
                >
                  <span>१३. पुर्जा प्रक्रिया</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Statutory Hierarchy Banner */}
        <div className="p-3 rounded-lg bg-slate-900 text-slate-100 text-xs leading-relaxed flex items-start gap-2.5">
          <Scale className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold text-emerald-300">ऐन-नियम-निर्देशिका नबाझिने प्राथमिकता सिद्धान्त: </span>
            <span>{HALSABIK_LAW_HIERARCHY_NOTE}</span>
          </div>
        </div>

        {/* Sub-Tabs Navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
          {[
            { id: 'steps' as const, label: '१. भिडाउने र अमिन कार्यविधि', icon: GitBranch },
            { id: 'applications' as const, label: '२. निवेदन र कागजात (अनुसूची-५६/५५/४६)', icon: FileText },
            { id: 'guardrails' as const, label: '३. ऐन-नियम नबाझिने सुरक्षा नियम (८)', icon: ShieldAlert },
            { id: 'tools' as const, label: '४. क्षेत्रफल क्यालकुलेटर र १६ बुँदे चेकलिस्ट', icon: Calculator },
            { id: 'laws' as const, label: `५. सम्बन्धित ऐन, नियम र निर्देशिका (${toDeva(HALSABIK_LAW_INVENTORY.length)})`, icon: BookOpen },
          ].map(tab => {
            const Icon = tab.icon;
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* SUBVIEW 1: TRACKS + 5-LAYER RECORD RECONCILIATION + OFFICER ROLES */}
      {subView === 'steps' && (
        <div className="space-y-4">
          {/* 4-Track Selector */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  हालसाविक अवस्था अनुसारको कार्यप्रवाह छान्नुहोस् (४ प्रमुख अवस्था)
                </h3>
                <p className="text-xs text-slate-500">
                  तपाईँको निवेदन र जग्गाको प्रकृति अनुसार मिल्ने ट्र्याक छान्नुहोस् र प्रत्येक चरणको PDF दफा र अमिन टिप्स हेर्नुहोस्।
                </p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200 shrink-0 tabular-nums">
                प्रगति: {toDeva(trackCompletionCount)} / {toDeva(activeTrack.steps.length)} चरण पूरा
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {HALSABIK_WORKFLOW_TRACKS.map(track => {
                const isSelected = track.id === selectedTrackId;
                const doneCnt = track.steps.filter(s => completedStepIds[s.id]).length;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      setSelectedTrackId(track.id);
                      setPhaseFilter('all');
                    }}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                        : 'bg-slate-50/70 hover:bg-slate-100 text-slate-800 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-bold">
                      <span className={isSelected ? 'text-cyan-300' : 'text-cyan-800'}>
                        {track.shortTitle}
                      </span>
                      <span className="tabular-nums opacity-80">
                        {toDeva(doneCnt)}/{toDeva(track.steps.length)}
                      </span>
                    </div>
                    <div className="text-xs font-semibold leading-snug line-clamp-2">
                      {track.title}
                    </div>
                    <div className={`text-[11px] line-clamp-1 ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                      {track.targetOffice}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Track Summary + Search */}
            <div className="p-3.5 rounded-lg bg-cyan-50/60 border border-cyan-200 space-y-1 text-xs">
              <div className="font-bold text-cyan-950">{activeTrack.title}</div>
              <div className="text-slate-700 leading-relaxed">{activeTrack.summary}</div>
              <div className="text-[11px] text-cyan-900 font-medium pt-0.5">
                कानुनी आधार: {activeTrack.legalBasis} · सम्बन्धित निकाय: {activeTrack.targetOffice}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={stepSearch}
                  onChange={e => setStepSearch(e.target.value)}
                  placeholder="चरण, अनुसूची, मोठ, टायल चेक, गुठी, रोक्का वा दफा खोज्नुहोस्..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setPhaseFilter('all')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap ${
                    phaseFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  सबै ({toDeva(activeTrack.steps.length)})
                </button>
                {uniquePhases.map(ph => (
                  <button
                    key={ph}
                    type="button"
                    onClick={() => setPhaseFilter(ph === phaseFilter ? 'all' : ph)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap ${
                      phaseFilter === ph
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {ph}
                  </button>
                ))}
              </div>
            </div>

            {/* Step Cards */}
            <div className="space-y-3">
              {filteredSteps.map(step => {
                const isDone = Boolean(completedStepIds[step.id]);
                return (
                  <article
                    key={step.id}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      isDone
                        ? 'bg-emerald-50/40 border-emerald-300'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-bold tabular-nums">
                            चरण {step.stepNo}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-cyan-50 text-cyan-900 font-semibold border border-cyan-200">
                            {step.phase}
                          </span>
                          <span className="text-slate-500">{step.deadlineOrLimit}</span>
                        </div>
                        <h4 className="text-sm sm:text-base font-bold text-slate-900">
                          {step.title}
                        </h4>
                        <div className="text-xs text-slate-600">
                          जिम्मेवार निकाय: <span className="font-semibold text-slate-800">{step.responsibleBody}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setCompletedStepIds(prev => ({ ...prev, [step.id]: !prev[step.id] }))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer shrink-0 ${
                          isDone
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {isDone ? (
                          <CheckSquare className="w-3.5 h-3.5" />
                        ) : (
                          <Square className="w-3.5 h-3.5" />
                        )}
                        <span>{isDone ? 'सम्पन्न' : 'पूरा चिन्ह'}</span>
                      </button>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      {step.whatToDo}
                    </p>

                    <div className="p-3 rounded-lg bg-cyan-50/70 border border-cyan-200 text-xs text-cyan-950 leading-relaxed">
                      <span className="font-bold">अमिन / सर्भेक्षक कार्य टिप्स: </span>
                      <span>{step.aminActionTip}</span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1.5">
                        <div className="font-bold text-slate-900">आवश्यक कागजात तथा प्रमाण:</div>
                        <ul className="list-disc list-inside space-y-1 text-slate-700">
                          {step.requiredDocs.map((docItem, idx) => (
                            <li key={idx}>{docItem}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="p-3 rounded-lg bg-amber-50/50 border border-amber-200/80 space-y-1.5">
                        <div className="font-bold text-amber-950 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>कानुन नबाझिने र त्रुटि रोकथाम शर्त:</span>
                        </div>
                        <p className="text-amber-950/90 leading-relaxed">{step.conflictGuard}</p>
                      </div>
                    </div>

                    {/* Citations */}
                    <div className="space-y-2 pt-1">
                      {step.formsAndSchedules.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-bold text-slate-500">
                            अनुसूची र प्राविधिक फारम (PDF):
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {step.formsAndSchedules.map(c => renderCitationButton(c, 'schedule'))}
                          </div>
                        </div>
                      )}
                      {step.legalAuthorities.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-bold text-slate-500">
                            ऐन, नियमावली र निर्देशिका दफा (PDF):
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {step.legalAuthorities.map(c => renderCitationButton(c, 'law'))}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* 5-Layer Cross-Check Reconciliation Matrix */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-800">
                <Layers className="w-4 h-4 text-indigo-700" />
                <span>कार्यालयमा अभिलेख कसरी भिडाउने? (अमिनको ५-तह क्रस-चेक)</span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                मोठ/रोक्का ↔ साविक ट्रेस ↔ क्षेत्रीय किताब ↔ ओभरल्याप ↔ सरकारी/गुठी भिडान तालिका
              </h3>
              <p className="text-xs text-slate-600">
                कुनै पनि हालसाविक मिसिलमा टिप्पणी पेश गर्नुअघि अमिनले तलका ५ वटै तह क्रमैसँग भिडाउनुपर्छ।
              </p>
            </div>

            <div className="space-y-3">
              {HALSABIK_RECORD_RECONCILIATION.map(layer => (
                <article
                  key={layer.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pb-2 border-b border-slate-200/70">
                    <div>
                      <span className="text-xs font-bold text-indigo-800 mr-1.5">
                        {layer.layerNo}:
                      </span>
                      <span className="text-sm font-bold text-slate-900">{layer.title}</span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500">
                      स्रोत: {layer.officeSource}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-slate-800">अमिनले के-के जाँच्ने र भिडाउने:</div>
                    <ul className="list-disc list-inside space-y-1 text-slate-700 leading-relaxed">
                      {layer.whatAminChecks.map((chk, idx) => (
                        <li key={idx}>{chk}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-emerald-50/80 border border-emerald-200 text-emerald-950">
                      <span className="font-bold">फरक वा अस्पष्ट भेटिए के गर्ने: </span>
                      <span>{layer.ifMismatchAction}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-rose-50/80 border border-rose-200 text-rose-950">
                      <span className="font-bold">कदापि नगर्ने गल्ती: </span>
                      <span>{layer.neverDoRule}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {layer.citations.map(c => renderCitationButton(c, 'law'))}
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Role & Jurisdiction Matrix */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Users className="w-4 h-4 text-slate-600" />
                <span>दफा २६७(१३) अधिकार क्षेत्र र कार्यालय समन्वय</span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                अमिन, नापी अधिकृत, मालपोत कार्यालय र निवेदक/वडाको भूमिका
              </h3>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {HALSABIK_ROLE_DUTIES.map(role => (
                <div
                  key={role.id}
                  className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-white"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900">{role.titleNe}</div>
                    <div className="text-xs font-medium text-cyan-800">{role.officeNe}</div>
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="font-semibold text-slate-800">मुख्य काम र कर्तव्य:</div>
                    <ul className="list-disc list-inside space-y-1 text-slate-700 leading-relaxed">
                      {role.coreDuties.map((d, idx) => (
                        <li key={idx}>{d}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1 text-xs">
                    <div className="font-semibold text-slate-900">निर्णयपूर्व रूजु प्रश्न:</div>
                    {role.verificationPoints.map((v, idx) => (
                      <div key={idx} className="text-slate-700 flex items-start gap-1.5">
                        <span className="text-emerald-700 font-bold">✓</span>
                        <span>{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="text-[11px] text-slate-500">कानुनी आधार: {role.legalBasis}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SUBVIEW 2: ANUSUCHI DECISION MATRIX + INTERACTIVE APPLICATION BUILDER */}
      {subView === 'applications' && (
        <div className="space-y-4">
          {/* Anusuchi Comparison Guide */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                कुन कार्यालयमा कुन अनुसूची/निवेदन दिने? (स्पष्ट मार्गदर्शन)
              </h3>
              <p className="text-xs text-slate-600">
                भूमि प्रशासन निर्देशिका, २०८१ (दफा २६७ र दफा २२२) तथा स्रेस्ता अद्यावधिक निर्देशिका, २०८१ बमोजिम सही कार्यालय र सही अनुसूची छनोट गर्नुहोस्।
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {HALSABIK_ANUSUCHI_GUIDE.map(item => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 p-4 space-y-2.5 bg-slate-50/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-950 border border-amber-200 mb-1">
                        {item.scheduleNo}
                      </span>
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-900 text-white shrink-0">
                      {item.whereToSubmit}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{item.whenUsed}</p>
                  <div className="text-xs space-y-1">
                    <div className="font-semibold text-slate-800">संलग्न हुनुपर्ने प्रमाण:</div>
                    <ul className="space-y-0.5 text-slate-600">
                      {item.requiredAttachments.map((att, idx) => (
                        <li key={idx}>{att}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="pt-1">
                    {renderCitationButton(
                      {
                        id: `guide-${item.id}`,
                        label: `सक्कल PDF अनुसूची हेर्नुहोस्`,
                        docHint: item.docHint,
                        targetSectionOrAnu: item.targetSectionOrAnu,
                        fallbackPage: item.fallbackPage,
                      },
                      'schedule'
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Interactive Official Application Builder */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  लाइभ हालसाविक निवेदन ढाँचा जेनेरेटर (अनुसूची-५६ / ५५ / ४६)
                </h3>
                <p className="text-xs text-slate-600">
                  जग्गाधनी र कित्ताको विवरण भर्नुहोस्—आधिकारिक ढाँचा अनुसारको निवेदन तुरुन्त Copy वा Print गर्नुहोस्।
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: 'anu56_napi' as const, label: 'अनुसूची-५६ (नापी)' },
                  { id: 'anu55_malpot' as const, label: 'अनुसूची-५५ (मालपोत)' },
                  { id: 'anu46_trial' as const, label: 'अनुसूची-४६ (टायल चेक)' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormKind(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      formKind === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Input Form */}
              <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="sm:col-span-2 font-bold text-slate-900 border-b border-slate-200 pb-1">
                  निवेदक र कार्यालय विवरण
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">कार्यालय जिल्ला</label>
                  <input
                    type="text"
                    value={appDistrict}
                    onChange={e => setAppDistrict(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">निवेदन मिति</label>
                  <input
                    type="text"
                    value={appDate}
                    onChange={e => setAppDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">निवेदकको नाम</label>
                  <input
                    type="text"
                    value={appOwnerName}
                    onChange={e => setAppOwnerName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">बाबु/पतिको नाम</label>
                  <input
                    type="text"
                    value={appFatherName}
                    onChange={e => setAppFatherName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">बाजे/ससुराको नाम</label>
                  <input
                    type="text"
                    value={appGrandFatherName}
                    onChange={e => setAppGrandFatherName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">नागरिकता नं. / जिल्ला</label>
                  <input
                    type="text"
                    value={appCitizenship}
                    onChange={e => setAppCitizenship(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">ठेगाना</label>
                  <input
                    type="text"
                    value={appAddress}
                    onChange={e => setAppAddress(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">सम्पर्क नं.</label>
                  <input
                    type="text"
                    value={appPhone}
                    onChange={e => setAppPhone(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2 font-bold text-slate-900 border-b border-slate-200 pb-1 pt-2">
                  साविक र हालको कित्ता विवरण
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">साविक गा.वि.स./न.पा.</label>
                  <input
                    type="text"
                    value={savikVdc}
                    onChange={e => setSavikVdc(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">साविक वडा / सिट नं.</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={savikWard}
                      onChange={e => setSavikWard(e.target.value)}
                      placeholder="वडा"
                      className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                    />
                    <input
                      type="text"
                      value={savikSheet}
                      onChange={e => setSavikSheet(e.target.value)}
                      placeholder="सिट"
                      className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">साविक कित्ता नं.</label>
                  <input
                    type="text"
                    value={savikKitta}
                    onChange={e => setSavikKitta(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">साविक क्षेत्रफल</label>
                  <input
                    type="text"
                    value={savikArea}
                    onChange={e => setSavikArea(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-0.5">साविक किसिम (रैकर/गुठी/मोही)</label>
                  <input
                    type="text"
                    value={savikKisim}
                    onChange={e => setSavikKisim(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">हाल पालिका</label>
                  <input
                    type="text"
                    value={halPalika}
                    onChange={e => setHalPalika(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">हाल वडा / सिट नं.</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={halWard}
                      onChange={e => setHalWard(e.target.value)}
                      placeholder="वडा"
                      className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                    />
                    <input
                      type="text"
                      value={halSheet}
                      onChange={e => setHalSheet(e.target.value)}
                      placeholder="सिट"
                      className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">हाल कित्ता नं.</label>
                  <input
                    type="text"
                    value={halKitta}
                    onChange={e => setHalKitta(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-0.5">हाल क्षेत्रफल</label>
                  <input
                    type="text"
                    value={halArea}
                    onChange={e => setHalArea(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-0.5">कैफियत / रोक्का / साँध</label>
                  <input
                    type="text"
                    value={halRemark}
                    onChange={e => setHalRemark(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900"
                  />
                </div>
              </div>

              {/* Live Preview */}
              <div className="lg:col-span-7 flex flex-col space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    निवेदन ड्राफ्ट पूर्वावलोकन
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(applicationDraftText);
                        setAppCopied(true);
                        setTimeout(() => setAppCopied(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                    >
                      {appCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{appCopied ? 'कपी भयो' : 'निवेदन Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPrintAppModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>प्रिन्ट</span>
                    </button>
                  </div>
                </div>

                <pre className="flex-1 p-4 rounded-xl bg-amber-50/40 border border-amber-200 text-xs text-slate-900 whitespace-pre-wrap font-sans leading-relaxed max-h-[520px] overflow-y-auto">
                  {applicationDraftText}
                </pre>
              </div>
            </div>

            {showPrintAppModal && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70">
                <div className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                    <span className="font-bold text-sm text-slate-900">प्रिन्ट पूर्वावलोकन</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 text-white cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>छाप्नुहोस्</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPrintAppModal(false)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        बन्द गर्नुहोस्
                      </button>
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-900 leading-relaxed bg-slate-50 p-5 rounded-xl border border-slate-200">
                    {applicationDraftText}
                  </pre>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUBVIEW 3: 8 CROSS-LAW NON-CONFLICTING GUARDRAILS */}
      {subView === 'guardrails' && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-800">
              <ShieldAlert className="w-4 h-4 text-rose-700" />
              <span>ऐन, नियमावली, निर्देशिका र परिपत्र बीचको नबाझिने स्पष्ट व्याख्या</span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900">
              हालसाविक गर्दा ऐन-नियम नबाझिने ८ अनिवार्य कानुनी सुरक्षा नियम
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              कुनै पनि परिपत्र वा पुरानो अभ्यास मूल ऐन (जग्गा नापजाँच ऐन २०१९ र मालपोत ऐन २०३४) तथा भूमि प्रशासन निर्देशिका २०८१ (दफा २६७) सँग बाझिएमा तलको प्रचलित र उच्च प्राथमिकता नियम मात्र लागू हुन्छ।
            </p>
          </div>

          <div className="space-y-3">
            {HALSABIK_CROSS_LAW_GUARDRAILS.map(item => (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm sm:text-base font-bold text-slate-900">{item.topic}</h4>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded border ${
                      item.severity === 'mandatory'
                        ? 'bg-rose-50 text-rose-900 border-rose-200'
                        : item.severity === 'override'
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : 'bg-cyan-50 text-cyan-900 border-cyan-200'
                    }`}
                  >
                    {item.severity === 'mandatory'
                      ? 'कठोर कानुनी निषेध'
                      : item.severity === 'override'
                      ? 'उच्च कानुन प्रभावी'
                      : 'प्राविधिक र कानुनी समन्वय'}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-1">
                    <div className="font-bold text-slate-500">पुरानो / अन्योल पार्ने बुझाइ:</div>
                    <p className="text-slate-700 leading-relaxed">{item.olderOrConfusingPractice}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1">
                    <div className="font-bold text-emerald-950">प्रचलित र बाध्यकारी कानुन:</div>
                    <p className="text-emerald-950/90 leading-relaxed">{item.prevailingLaw}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-1">
                    <div className="font-bold text-indigo-950">अमिनले फाइलमा गर्ने समाधान:</div>
                    <p className="text-indigo-950/90 leading-relaxed">{item.aminResolutionRule}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {item.citations.map(c => renderCitationButton(c, 'law'))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* SUBVIEW 4: AREA CONVERTER / VARIANCE CHECKER + 16-POINT AMIN CHECKLIST */}
      {subView === 'tools' && (
        <div className="space-y-4">
          {/* Interactive Area Converter & Statutory Variance Checker */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-cyan-800">
                  <Calculator className="w-4 h-4 text-cyan-700" />
                  <span>अमिन क्षेत्रफल रूपान्तरण र घटबढ कानुनी परीक्षण</span>
                </div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  साविक vs हाल क्षेत्रफल गणक (रोपनी / बिघा ↔ वर्गमिटर) र ऐन दफा ७ जाँच
                </h3>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: 'rapd' as const, label: 'रोपनी-आना-पैसा-दाम' },
                  { id: 'bkd' as const, label: 'बिघा-कट्ठा-धुर' },
                  { id: 'sqm' as const, label: 'वर्गमिटर (m²)' },
                ].map(u => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setAreaUnit(u.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                      areaUnit === u.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              {/* Savik Area */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="font-bold text-slate-900">साविक दर्ता स्रेस्ताको क्षेत्रफल</div>
                {areaUnit === 'rapd' && (
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { label: 'रोपनी', val: savikR, set: setSavikR },
                      { label: 'आना', val: savikA, set: setSavikA },
                      { label: 'पैसा', val: savikP, set: setSavikP },
                      { label: 'दाम', val: savikD, set: setSavikD },
                    ].map(f => (
                      <div key={f.label}>
                        <label className="block text-slate-600 mb-0.5">{f.label}</label>
                        <input
                          type="text"
                          value={f.val}
                          onChange={e => f.set(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
                {areaUnit === 'bkd' && (
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'बिघा', val: savikR, set: setSavikR },
                      { label: 'कट्ठा', val: savikA, set: setSavikA },
                      { label: 'धुर', val: savikP, set: setSavikP },
                    ].map(f => (
                      <div key={f.label}>
                        <label className="block text-slate-600 mb-0.5">{f.label}</label>
                        <input
                          type="text"
                          value={f.val}
                          onChange={e => f.set(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
                {areaUnit === 'sqm' && (
                  <div>
                    <label className="block text-slate-600 mb-0.5">साविक वर्गमिटर (m²)</label>
                    <input
                      type="text"
                      value={savikSqmInput}
                      onChange={e => setSavikSqmInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                    />
                  </div>
                )}
                <div className="text-slate-700 font-mono pt-1">
                  = {toDeva(areaMetrics.sSqm.toFixed(2))} व.मि. | R-A-P-D: {formatSqmToRapd(areaMetrics.sSqm)} | B-K-D: {formatSqmToBkd(areaMetrics.sSqm)}
                </div>
              </div>

              {/* Hal Area */}
              <div className="p-3.5 rounded-xl bg-cyan-50/40 border border-cyan-200 space-y-2.5">
                <div className="font-bold text-slate-900">हाल पुनःनापी / डिजिटल नक्सा क्षेत्रफल</div>
                {areaUnit === 'rapd' && (
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { label: 'रोपनी', val: halR, set: setHalR },
                      { label: 'आना', val: halA, set: setHalA },
                      { label: 'पैसा', val: halP, set: setHalP },
                      { label: 'दाम', val: halD, set: setHalD },
                    ].map(f => (
                      <div key={f.label}>
                        <label className="block text-slate-600 mb-0.5">{f.label}</label>
                        <input
                          type="text"
                          value={f.val}
                          onChange={e => f.set(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
                {areaUnit === 'bkd' && (
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'बिघा', val: halR, set: setHalR },
                      { label: 'कट्ठा', val: halA, set: setHalA },
                      { label: 'धुर', val: halP, set: setHalP },
                    ].map(f => (
                      <div key={f.label}>
                        <label className="block text-slate-600 mb-0.5">{f.label}</label>
                        <input
                          type="text"
                          value={f.val}
                          onChange={e => f.set(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
                {areaUnit === 'sqm' && (
                  <div>
                    <label className="block text-slate-600 mb-0.5">हाल वर्गमिटर (m²)</label>
                    <input
                      type="text"
                      value={halSqmInput}
                      onChange={e => setHalSqmInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-900 font-mono"
                    />
                  </div>
                )}
                <div className="text-slate-700 font-mono pt-1">
                  = {toDeva(areaMetrics.hSqm.toFixed(2))} व.मि. | R-A-P-D: {formatSqmToRapd(areaMetrics.hSqm)} | B-K-D: {formatSqmToBkd(areaMetrics.hSqm)}
                </div>
              </div>
            </div>

            {/* Boundary selector + Statutory evaluation */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-700">साँध तथा कानूनी अवस्था छान्नुहोस्:</span>
              {[
                { id: 'private' as const, label: 'निजी-निजी साँध मात्र (ऐन दफा ७(१))' },
                { id: 'public_adjacent' as const, label: 'सरकारी/सार्वजनिक/बाटो जोडिएको (दफा ७(२))' },
                { id: 'rokka' as const, label: 'बैंक/अदालत रोक्का छ (दफा २२२ / २६७(७))' },
              ].map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBoundaryType(b.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                    boundaryType === b.id
                      ? 'bg-indigo-900 text-white border-indigo-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div
              className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                areaMetrics.statusTone === 'strict'
                  ? 'bg-rose-50 border-rose-300 text-rose-950'
                  : areaMetrics.statusTone === 'warn'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-sm">
                <span>
                  छुटफरक (अन्तर):{' '}
                  {areaMetrics.diffSqm >= 0 ? '+' : ''}
                  {toDeva(areaMetrics.diffSqm.toFixed(2))} व.मि. (
                  {areaMetrics.pct >= 0 ? '+' : ''}
                  {toDeva(areaMetrics.pct.toFixed(2))}%)
                </span>
                <span className="text-xs">
                  {areaMetrics.diffSqm > 0.01
                    ? 'क्षेत्रफल बढी'
                    : areaMetrics.diffSqm < -0.01
                    ? 'क्षेत्रफल घटी'
                    : 'दुरुस्त बराबर'}
                </span>
              </div>
              <p className="leading-relaxed">{areaMetrics.legalGuidance}</p>
            </div>
          </section>

          {/* 16-Point Amin Checklist */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  १६ बुँदे अमिन हालसाविक पूर्व-परीक्षण चेकलिस्ट
                </h3>
                <p className="text-xs text-slate-600">
                  नापी अधिकृत समक्ष हालसाविक निर्णय टिप्पणी पेश गर्नुअघि प्रत्येक बुँदा रुजु गर्नुहोस् (ब्राउजरमा सुरक्षित रहन्छ)।
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 tabular-nums">
                  {toDeva(completedChecklistCount)} / {toDeva(AMIN_HALSABIK_CHECKLIST.length)} पूरा
                </span>
                {isAdminOrOwner && (
                  <button
                    type="button"
                    onClick={handleExportChecklistCsv}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCheckedMap({})}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>रिसेट</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {AMIN_HALSABIK_CHECKLIST.map(item => {
                const checked = Boolean(checkedMap[item.sn]);
                return (
                  <button
                    key={item.sn}
                    type="button"
                    onClick={() => setCheckedMap(prev => ({ ...prev, [item.sn]: !prev[item.sn] }))}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      checked
                        ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                        : 'bg-slate-50/60 border-slate-200 hover:bg-slate-100 text-slate-800'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5 text-xs">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <span>{item.category}</span>
                        {item.critical && (
                          <span className="px-1.5 py-0.2 bg-rose-100 text-rose-800 rounded">
                            अनिवार्य
                          </span>
                        )}
                      </div>
                      <div className="font-semibold leading-snug">
                        <span className="mr-1 tabular-nums">{item.sn}.</span>
                        <span>{item.label}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SUBVIEW 5: RELATED REPOSITORY LAWS (PDF) */}
      {subView === 'laws' && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <Landmark className="w-4 h-4 text-emerald-700" />
                <span>पोर्टलमै उपलब्ध आधिकारिक ऐन, नियमावली, निर्देशिका र परिपत्र PDF</span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                हालसाविकसँग सम्बन्धित सम्पूर्ण कानुनी स्रोत ({toDeva(HALSABIK_LAW_INVENTORY.length)} दस्तावेज)
              </h3>
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={lawSearch}
                onChange={e => setLawSearch(e.target.value)}
                placeholder="कानुन, दफा वा विषय खोज्नुहोस्..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-100">
            {(
              [
                'all',
                'प्राथमिक (ऐन/नियम)',
                'निर्देशिका (२०८१)',
                'परिपत्र र प्राविधिक विधि',
              ] as const
            ).map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setLawCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  lawCategoryFilter === cat
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {cat === 'all' ? 'सबै' : cat}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-100">
            {filteredLaws.map(item => {
              const doc = resolveDocumentByHint(item.docHint);
              const docCanon = doc ? canonicalPdfKey(doc.filename || doc.path) : '';
              const matchedCount = docCanon ? rowsByCanonMap.get(docCanon)?.length || 0 : 0;
              return (
                <div
                  key={item.id}
                  className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-cyan-800">{item.priority}</span>
                      <span>·</span>
                      <span className="text-slate-700 font-medium">{item.keySections}</span>
                      {matchedCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-mono tabular-nums text-emerald-700">
                            {toDeva(matchedCount)} दफा/अनुसूची
                          </span>
                        </>
                      )}
                      {doc?.folderId && (
                        <>
                          <span>·</span>
                          <span>फोल्डर {doc.folderId}</span>
                        </>
                      )}
                    </div>
                    <div className="text-sm font-bold text-slate-900">{item.title}</div>
                    <p className="text-xs text-slate-600 leading-relaxed">{item.roleInHalsabik}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {doc && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenPdf(doc.path, '1')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>PDF खोल्नुहोस्</span>
                        </button>
                        {onOpenMdSync && (
                          <button
                            type="button"
                            onClick={() => onOpenMdSync(doc.filename, '1')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                          >
                            <Columns className="w-3.5 h-3.5" />
                            <span>MD + PDF</span>
                          </button>
                        )}
                        {onJumpToFolder && doc.folderId && (
                          <button
                            type="button"
                            onClick={() => {
                              const fid =
                                doc.folderId === '२.'
                                  ? 'folder-2'
                                  : doc.folderId === '४.'
                                  ? 'folder-4'
                                  : doc.folderId === '५.'
                                  ? 'folder-5'
                                  : 'folder-12';
                              onJumpToFolder(fid);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>फोल्डर खोल्नुहोस्</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </FontSizeScope>
  );
};
