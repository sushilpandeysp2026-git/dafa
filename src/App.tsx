import React, { useState, useMemo, useEffect, useCallback, useRef, Suspense, startTransition } from 'react';
import {
  onAuthStateChanged,
  signOut,
  User,
} from 'firebase/auth';
import { auth } from './firebase';
import firebaseConfig from '../firebase-applet-config.json';
import { Navbar } from './components/Navbar';
import { UnifiedFolderView, ThemeColor } from './components/UnifiedFolderView';
import type { AdminSubWindow } from './components/AdminFolderView';
import type { ActiveChatContext } from './components/LegalChatbotDrawer';
import { LegalDisclaimerNotice } from './components/LegalDisclaimerNotice';
import { QuickFinderBar } from './components/QuickFinderBar';
import { AdSlot } from './components/AdSlot';
import {
  FloatingAiAssistantWidget,
  type VoiceActionPayload,
} from './components/FloatingAiAssistantWidget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { Analytics } from '@vercel/analytics/react';

const JillaSamitiPurjaPrakriyaView = lazyWithRetry(() =>
  import('./components/JillaSamitiPurjaPrakriyaView').then(m => ({
    default: m.JillaSamitiPurjaPrakriyaView,
  }))
);
const HalsabikPrakriyaView = lazyWithRetry(() =>
  import('./components/HalsabikPrakriyaView').then(m => ({
    default: m.HalsabikPrakriyaView,
  }))
);
const TenColumnTable = lazyWithRetry(() =>
  import('./components/TenColumnTable').then(m => ({ default: m.TenColumnTable }))
);
const PdfUploadView = lazyWithRetry(() =>
  import('./components/PdfUploadView').then(m => ({ default: m.PdfUploadView }))
);
const AdminFolderView = lazyWithRetry(() =>
  import('./components/AdminFolderView').then(m => ({ default: m.AdminFolderView }))
);
const MarkdownPdfSyncView = lazyWithRetry(() =>
  import('./components/MarkdownPdfSyncView').then(m => ({ default: m.MarkdownPdfSyncView }))
);
const CompareView = lazyWithRetry(() =>
  import('./components/CompareView').then(m => ({ default: m.CompareView }))
);
const TenColumnModal = lazyWithRetry(() =>
  import('./components/TenColumnModal').then(m => ({ default: m.TenColumnModal }))
);
const PdfViewerModal = lazyWithRetry(() =>
  import('./components/PdfViewerModal').then(m => ({ default: m.PdfViewerModal }))
);
const PdfSummaryModal = lazyWithRetry(() =>
  import('./components/PdfSummaryModal').then(m => ({ default: m.PdfSummaryModal }))
);
const MasterSummaryHubModal = lazyWithRetry(() =>
  import('./components/MasterSummaryHubModal').then(m => ({ default: m.MasterSummaryHubModal }))
);
const LegalChatbotDrawer = lazyWithRetry(() =>
  import('./components/LegalChatbotDrawer').then(m => ({ default: m.LegalChatbotDrawer }))
);
const PrivacyPolicyModal = lazyWithRetry(() =>
  import('./components/PrivacyPolicyModal').then(m => ({ default: m.PrivacyPolicyModal }))
);
const TermsOfUseModal = lazyWithRetry(() =>
  import('./components/TermsOfUseModal').then(m => ({ default: m.TermsOfUseModal }))
);
const ExternalAiPromptModal = lazyWithRetry(() =>
  import('./components/ExternalAiPromptModal').then(m => ({ default: m.ExternalAiPromptModal }))
);
const LegalReportAndAnalyzerModal = lazyWithRetry(() =>
  import('./components/LegalReportAndAnalyzerModal').then(m => ({
    default: m.LegalReportAndAnalyzerModal,
  }))
);
import type { LegalToolInitialSeed } from './components/LegalReportAndAnalyzerModal';

const LazyViewFallback: React.FC = () => (
  <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs sm:text-sm text-slate-600 animate-pulse">
    डेटा र इन्टरफेस लोड हुँदैछ...
  </div>
);
import {
  LegalRow,
  DocumentSummary,
  StoredPdfSummaryRecord,
  StoredDafaSummaryRecord,
  PdfSubmissionRecord,
  PdfUpdafaInventoryRecord,
  OfficialSourcesMonitorResponse,
  GitHubRepoPdfDiffItem,
  ApprovedRepoDocumentEntry,
  ExternalAiModalTarget,
  SabdakoshEntry,
  BatchProgressState,
} from './types';
import {
  canonicalDedupDocKey,
  canonicalPdfKey,
  getDisplaySectionId,
  getDisplaySectionTitle,
  isAnusuchiRow,
  isLinkingCompendiumFolder,
} from './utils/urlUtils';
import { toDeva } from './utils/markdownUtils';
import { buildDafaSummaryDocId, findBestDafaRecordForRow } from './utils/summaryDocIds';
import { buildSectionSpokenNepali } from './utils/cleanSpokenNepali';
import { groupPortalSearchMatchesByDocument } from './utils/localVoiceAssistant';
import {
  scheduleSilentAiPreload,
  syncRowsWithSemanticBrain,
} from './utils/localSemanticBrain';
import {
  clearClientAuthRole,
  ensurePdfDafaShardLoaded,
  fetchAuthRoleFromServer,
  getLastAuthRoleError,
  listAllCachedDafaSummaries,
  listAllCachedPdfSummaries,
  listCachedUpdafaInventory,
  migrateSummariesAndMetadataToTurso,
  triggerUpdafaInventoryScan,
  fetchSabdakoshFromTursoOrStatic,
} from './services/tursoSummaryStore';
import {
  buildRowSummarySearchText,
  canonicalizeRomanToken,
  foldNepaliPhonetic,
  normalizeSearchText,
  prepareLegalQuery,
} from './utils/legalSearch';
import {
  computePendingFirestoreSyncRecords,
  mergeDafaSummariesWithRepairs,
  mergePdfSummariesWithRepairs,
  mirrorRepeatedDocumentSummaries,
} from './utils/summarySanitizer';
import { computeSummaryCoverage, toDevaDigits } from './utils/summaryCoverage';
import { useAppBackNavigation } from './utils/useAppBackNavigation';
import { safeFetchJson } from './utils/safeFetchJson';
import {
  AUTH_ERROR_EVENT,
  attemptSilentGoogleSessionRestore,
  consumePendingGoogleRedirectResult,
  signInWithGoogleUnified,
} from './utils/userGeminiKeySession';
import {
  clearInMemoryGoogleSession,
  clearServerAuthSessionCookie,
  getActiveAuthUser,
  subscribeActiveAuthUser,
} from './utils/googleAuthSession';
import {
  filterUnsyncedGithubDiffs,
  markGithubPdfSyncedInStorage,
  seedSyncedGithubStorageFromApproved,
  markGithubPdfDismissedInStorage,
  canonicalDocPathKey,
  canonicalFilenameKey,
} from './utils/githubSyncStorage';
import {
  subscribeActiveSpeechState,
  stopAllVoicePlayback,
  type ActiveSpeechState,
} from './utils/voiceAudioPlayer';
import { triggerTapHaptic } from './utils/hapticFeedback';

// Lightweight 72 KB document index for instant first paint; large datasets hydrate asynchronously
import documentsSummaryData from './data/documents_summary.json';
import { loadAllRowsData } from './utils/lazyLegalDatasets';

let repoSubmissionsEndpointsMissing = false;

import {
  BookOpen,
  Database,
  FilePlus2,
  CheckCircle2,
  GitCompare,
  ShieldCheck,
  BellRing,
  X,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Square,
} from 'lucide-react';

interface FolderConfig {
  id: string;
  folderId: string;
  folderName: string;
  shortLabel: string;
  themeColor: ThemeColor;
  description: string;
}

const FOLDERS_CONFIG: FolderConfig[] = [
  {
    id: 'folder-1',
    folderId: '१.',
    folderName: '१. नेपालको संबिधान र मुलुकी संहिता',
    shortLabel: '१. संबिधान र संहिता',
    themeColor: 'red',
    description: 'नेपालको संविधान (दोस्रो संशोधन २०७७), मुलुकी देवानी संहिता २०७४, मुलुकी अपराध संहिता २०७४ तथा फौजदारी कार्यविधि संहिता र नियमावलीका मूल संवैधानिक तथा संहितागत दस्तावेजहरू।',
  },
  {
    id: 'folder-2',
    folderId: '२.',
    folderName: '२. ऐन',
    shortLabel: '२. ऐन',
    themeColor: 'blue',
    description: 'जग्गा नापजाँच ऐन २०१९, भूमि सम्बन्धी ऐन २०२१, भूउपयोग ऐन २०७६ र मालपोत ऐन २०३४ सम्बन्धी प्रमुख संघीय ऐनहरू।',
  },
  {
    id: 'folder-3',
    folderId: '३.',
    folderName: '३. अध्यादेश',
    shortLabel: '३. अध्यादेश',
    themeColor: 'emerald',
    description: 'केही नेपाल ऐन संशोधन, वन सम्बन्धी संशोधन र भूमि सम्बन्धी संशोधन अध्यादेश २०८३ का अध्यादेशगत व्यवस्थाहरू।',
  },
  {
    id: 'folder-4',
    folderId: '४.',
    folderName: '४. नियमावली',
    shortLabel: '४. नियमावली',
    themeColor: 'orange',
    description: 'उखडा सम्बन्धी नियमहरू २०२१, जग्गा नापजाँच नियमावली २०५८, भूउपयोग नियमावली २०७९ र मालपोत नियमावली २०३६ का नियमगत प्रावधानहरू।',
  },
  {
    id: 'folder-5',
    folderId: '५.',
    folderName: '५. निर्देशिका',
    shortLabel: '५. निर्देशिका',
    themeColor: 'teal',
    description: '५.१. भूमि प्रशासन (तेस्रो संशोधन २०८२) निर्देशिका २०८१, ५.२. जग्गा नापजाँच तथा नक्सा स्रेस्ता अद्यावधिक निर्देशिका २०८१ र ५.३.१., ५.३.३.–५.३.७. (संगालो–५ तथा ७ देखि ११ सम्मका ६ स्वतन्त्र निर्देशिका र कार्यविधिहरू)।',
  },
  {
    id: 'folder-7',
    folderId: '७.',
    folderName: '७. अदालत',
    shortLabel: '७. अदालत',
    themeColor: 'purple',
    description: 'सर्वोच्च अदालत ऐन २०४८, प्रशासकीय अदालत ऐन २०७६, राज्य अदालत उन्मूलन ऐन २०१७ तथा सैनिक अदालत नियमावली २०६४।',
  },
  {
    id: 'folder-8',
    folderId: '८.',
    folderName: '८. आयोग',
    shortLabel: '८. आयोग',
    themeColor: 'indigo',
    description: 'अख्तियार दुरुपयोग अनुसन्धान आयोग, लोक सेवा, निर्वाचन, मानव अधिकार, महिला, दलित, थारु, मधेशी, मुस्लिम, आदिवासी जनजाति, समावेशी, प्राकृतिक स्रोत तथा वित्त र अन्य आयोगका ऐन तथा नियमावलीहरू।',
  },
  {
    id: 'folder-9',
    folderId: '९.',
    folderName: '९. भुमि समस्या समाधान समिति',
    shortLabel: '९. भुमि समस्या समिति',
    themeColor: 'rose',
    description: 'भूमि समस्या समाधान आयोग गठन आदेश, जग्गा उपलब्ध गराउने कार्यविधि, लगत निर्देशिका तथा भूमिहीन व्यवस्थापन मापदण्डहरू।',
  },
  {
    id: 'folder-10',
    folderId: '१०.',
    folderName: '१०. कानुनी संगालो',
    shortLabel: '१०. कानुनी संगालो',
    themeColor: 'amber',
    description: '१०.१. सुकुम्बासी समस्या समाधान आयोगका कार्यादेशहरू, १०.२. कानुनी सङ्गालो तथा गाउँब्लक निर्देशिका, १०.३. भूमि शब्दकोश (तेस्रो संशोधन २०७७) तथा १०.४. नेपाली बृहत् शब्दकोश (नेपाल प्रज्ञा-प्रतिष्ठानद्वारा प्रकाशित)।',
  },
  {
    id: 'folder-11',
    folderId: '११.',
    folderName: '११. जोड्नु पर्ने कानुन',
    shortLabel: '११. जोड्नु पर्ने कानुन',
    themeColor: 'purple',
    description: 'भूमि समस्या समाधान आयोगसँग सम्बन्धित पूरक ऐन, अध्यादेश, निर्देशिका, गठन आदेश र कार्यविधिहरूको एकीकृत संग्रह।',
  },
  {
    id: 'folder-12',
    folderId: '१२.',
    folderName: '१२. मालपोत नापी सम्बन्धि ऐन नियम निर्देशिका कार्यविधि',
    shortLabel: '१२. मालपोत नापी',
    themeColor: 'cyan',
    description: 'मालपोत र नापी कार्यालयको दैनिक सेवा प्रवाहसँग सम्बन्धित ऐन, नियमावली, भूउपयोग र प्रशासनिक निर्देशिकाहरू।',
  },
];

const ACTIVE_TAB_STORAGE_KEY = 'nepal_legal_active_tab_v1';
const VALID_WORKSPACE_TABS = new Set<string>([
  ...FOLDERS_CONFIG.map(f => f.id),
  'folder-13',
  'folder-14',
  'all',
  'md-sync',
  'compare',
  'upload',
  'admin-folder',
]);

function getInitialWorkspaceTab(): string {
  if (typeof window === 'undefined') return 'folder-1';
  try {
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (rawHash.startsWith('tab=')) {
      const candidate = decodeURIComponent(rawHash.slice(4));
      if (VALID_WORKSPACE_TABS.has(candidate)) {
        return candidate;
      }
    }
    const saved = window.sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (saved && VALID_WORKSPACE_TABS.has(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage/hash read errors
  }
  return 'folder-1';
}

function isAbortError(err: any): boolean {
  return err?.name === 'AbortError' || err?.message === 'Aborted';
}

export default function App() {
  const [baseRows, setBaseRows] = useState<LegalRow[]>([]);
  const baseDocuments: DocumentSummary[] = documentsSummaryData as DocumentSummary[];
  const [approvedUploads, setApprovedUploads] = useState<ApprovedRepoDocumentEntry[]>([]);
  const [removedPaths, setRemovedPaths] = useState<string[]>([]);
  const [customRows, setCustomRows] = useState<LegalRow[]>([]);
  const [submissions, setSubmissions] = useState<PdfSubmissionRecord[]>([]);
  const [adminSubWindow, setAdminSubWindow] = useState<AdminSubWindow>('new-version');
  const [officialMonitor, setOfficialMonitor] = useState<OfficialSourcesMonitorResponse | null>(
    null
  );
  const [checkingOfficial, setCheckingOfficial] = useState<boolean>(false);
  const [autoMonitorOfficial, setAutoMonitorOfficial] = useState<boolean>(true);
  const [githubDiffs, setGithubDiffs] = useState<GitHubRepoPdfDiffItem[]>([]);
  const [githubRepoInfo, setGithubRepoInfo] = useState<{ repo: string; branch: string }>({
    repo: 'sushilpandeysp2026-git/dafa',
    branch: 'main',
  });
  const [githubScanError, setGithubScanError] = useState<string>('');
  const [githubScanWarning, setGithubScanWarning] = useState<string>('');
  const [githubHasToken, setGithubHasToken] = useState<boolean>(false);
  const [githubTokenSourceVar, setGithubTokenSourceVar] = useState<string | null>(null);
  const [githubAuthLogin, setGithubAuthLogin] = useState<string>('');
  const [githubPublicRepos, setGithubPublicRepos] = useState<
    Array<{ fullName: string; defaultBranch: string; isPrivate?: boolean }>
  >([]);
  const [scanningGithub, setScanningGithub] = useState<boolean>(false);
  const [externalAiModalOpen, setExternalAiModalOpen] = useState<boolean>(false);
  const [externalAiTarget, setExternalAiTarget] = useState<ExternalAiModalTarget | null>(null);
  const [authErrorMessage, setAuthErrorMessage] = useState<string>('');
  const [liveToastAlert, setLiveToastAlert] = useState<{
    id: string;
    title: string;
    subtitle: string;
    targetSubWindow: AdminSubWindow;
  } | null>(null);
  const knownPendingIdsRef = useRef<Set<string> | null>(null);
  const knownOfficialIdsRef = useRef<Set<string> | null>(null);
  const knownGithubIdsRef = useRef<Set<string> | null>(null);
  const githubScanSeqRef = useRef<number>(0);
  const syncedGithubShaMapRef = useRef<Map<string, string>>(new Map());
  const stagedBlobUrlRef = useRef<string | null>(null);

  const removedPathsSet = useMemo(() => new Set(removedPaths), [removedPaths]);

  const documents: DocumentSummary[] = useMemo(() => {
    const byPath = new Map<string, DocumentSummary>();
    for (const d of baseDocuments) {
      if (d?.path && !removedPathsSet.has(d.path)) {
        byPath.set(d.path, d);
      }
    }
    for (const extra of approvedUploads) {
      if (extra?.path && !removedPathsSet.has(extra.path)) {
        byPath.set(extra.path, extra);
      }
    }
    return Array.from(byPath.values());
  }, [baseDocuments, approvedUploads, removedPathsSet]);

  const allRows: LegalRow[] = useMemo(() => {
    const activeCustomRows = customRows.filter(r => !removedPathsSet.has(r.pdf_path));
    const customPdfPathsSet = new Set(activeCustomRows.map(r => r.pdf_path));
    const keptBase =
      removedPathsSet.size === 0 && activeCustomRows.length === 0
        ? baseRows
        : baseRows.filter(
            r => !removedPathsSet.has(r.pdf_path) && !customPdfPathsSet.has(r.pdf_path)
          );
    const combined = [...keptBase, ...activeCustomRows];
    if (combined.length === 0 || documents.length === 0) return combined;

    const rowsByPath = new Map<string, LegalRow[]>();
    const rowsByCanon = new Map<string, LegalRow[]>();
    for (const r of combined) {
      if (r.pdf_path) {
        if (!rowsByPath.has(r.pdf_path)) rowsByPath.set(r.pdf_path, []);
        rowsByPath.get(r.pdf_path)!.push(r);
      }
      const cKey = canonicalPdfKey(r.pdf_name || r.pdf_path);
      if (cKey) {
        if (!rowsByCanon.has(cKey)) rowsByCanon.set(cKey, []);
        rowsByCanon.get(cKey)!.push(r);
      }
    }

    const synthesizedRows: LegalRow[] = [];
    for (const doc of documents) {
      const direct = rowsByPath.get(doc.path);
      if (!direct || direct.length === 0) {
        const cKey = canonicalPdfKey(doc.filename || doc.path);
        const siblings = rowsByCanon.get(cKey);
        if (siblings && siblings.length > 0) {
          const seenSec = new Set<string>();
          for (const s of siblings) {
            const secKey = `${(s.section_id || '').trim()}||${(s.anusuchi_id || '').trim()}||${(s.title_page || '').trim()}`;
            if (seenSec.has(secKey)) continue;
            seenSec.add(secKey);
            synthesizedRows.push({
              ...s,
              pdf_path: doc.path,
              pdf_name: doc.filename,
              folder_id: doc.folderId,
              folder_name: doc.folderName,
            });
          }
        }
      }
    }

    return synthesizedRows.length > 0 ? [...combined, ...synthesizedRows] : combined;
  }, [baseRows, customRows, removedPathsSet, documents]);

  const effectiveGithubDiffs = useMemo(
    () => filterUnsyncedGithubDiffs(githubDiffs, approvedUploads, documents),
    [githubDiffs, approvedUploads, documents]
  );

  const { totalSectionCount, totalScheduleCount } = useMemo(() => {
    if (allRows.length > 0) {
      let sections = 0;
      let schedules = 0;
      for (const r of allRows) {
        if (isAnusuchiRow(r)) schedules++;
        else if (r.section_id) sections++;
      }
      return { totalSectionCount: sections, totalScheduleCount: schedules };
    }
    let sections = 0;
    let schedules = 0;
    for (const d of documents) {
      sections += Number(d.totalSections) || 0;
      schedules += Number(d.totalSchedules) || 0;
    }
    return { totalSectionCount: sections, totalScheduleCount: schedules };
  }, [allRows, documents]);

  // Navigation tab state - restored from URL hash / sessionStorage so refreshes preserve active folder/view
  const [activeTab, setActiveTab] = useState<string>(() => getInitialWorkspaceTab());
  const [visualTab, setVisualTab] = useState<string>(() => getInitialWorkspaceTab());
  const switchTab = useCallback((tab: string) => {
    setVisualTab(tab);
    startTransition(() => {
      setActiveTab(tab);
    });
    try {
      window.sessionStorage.setItem(ACTIVE_TAB_STORAGE_KEY, tab);
      const curHash = (window.location.hash || '').toLowerCase();
      if (curHash !== '#voice-mic' && curHash !== '#mic') {
        const nextHash = `#tab=${encodeURIComponent(tab)}`;
        if (window.location.hash !== nextHash) {
          window.history.replaceState(null, '', nextHash);
        }
      }
    } catch {
      // Ignore storage/history limits
    }
  }, []);
  const folderStripRef = useRef<HTMLDivElement>(null);
  const [folderScrollState, setFolderScrollState] = useState<{ canLeft: boolean; canRight: boolean }>({
    canLeft: false,
    canRight: false,
  });
  const updateFolderStripScroll = useCallback(() => {
    const el = folderStripRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > 8;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 8;
    setFolderScrollState(prev =>
      prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }
    );
  }, []);
  const scrollFolderStripBy = useCallback((deltaX: number) => {
    const el = folderStripRef.current;
    if (!el) return;
    triggerTapHaptic('tab', 20);
    el.scrollBy({ left: deltaX, behavior: 'smooth' });
  }, []);

  // Unified global TTS ("Now Speaking...") state
  const [activeSpeech, setActiveSpeech] = useState<ActiveSpeechState>({
    isSpeaking: false,
    label: '',
  });
  useEffect(() => {
    return subscribeActiveSpeechState(setActiveSpeech);
  }, []);

  // Inline download toast confirmation
  const [downloadToast, setDownloadToast] = useState<string>('');
  const downloadToastTimerRef = useRef<number | null>(null);
  const showDownloadToast = useCallback((msg: string) => {
    if (downloadToastTimerRef.current) {
      window.clearTimeout(downloadToastTimerRef.current);
    }
    setDownloadToast(msg);
    triggerTapHaptic('confirm');
    downloadToastTimerRef.current = window.setTimeout(() => {
      setDownloadToast('');
      downloadToastTimerRef.current = null;
    }, 4500);
  }, []);
  useEffect(() => {
    return () => {
      if (downloadToastTimerRef.current) {
        window.clearTimeout(downloadToastTimerRef.current);
      }
    };
  }, []);

  const [compareInitialRow, setCompareInitialRow] = useState<LegalRow | null>(null);

  // Gemini PDF Summary state
  const [pdfSummaryOpen, setPdfSummaryOpen] = useState(false);
  const [summaryDocPath, setSummaryDocPath] = useState('pdfs/१. नेपालको संबिधान र मुलुकी संहिता/१.१. नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf');
  const [summaryPage, setSummaryPage] = useState('');

  // MD + PDF Sync navigation context
  const [mdSyncDoc, setMdSyncDoc] = useState<string>('१.१. नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf');
  const [mdSyncPage, setMdSyncPage] = useState<string>('३');
  const [mdSyncReturnTab, setMdSyncReturnTab] = useState<string>('folder-1');

  // Modal inspection state
  const [activeModalRow, setActiveModalRow] = useState<LegalRow | null>(null);
  const [modalRowIndex, setModalRowIndex] = useState<number>(-1);
  const [activeRowsContext, setActiveRowsContext] = useState<LegalRow[]>(allRows);

  // PDF Viewer state
  const [pdfViewerOpen, setPdfViewerOpen] = useState(false);
  const [currentPdfPath, setCurrentPdfPath] = useState('');
  const [currentPdfName, setCurrentPdfName] = useState('');
  const [currentPdfPage, setCurrentPdfPage] = useState('1');
  const [currentPdfHighlight, setCurrentPdfHighlight] = useState('');
  const [livePdfPage, setLivePdfPage] = useState<number>(1);
  const [voiceSearchTrigger] = useState<{ text: string; seq: number } | null>(null);
  const [highlightedVoiceRow] = useState<{
    row: LegalRow;
    key: string;
    seq: number;
  } | null>(null);
  const [voiceTurnSeed, setVoiceTurnSeed] = useState<{
    id: string;
    userPrompt?: string;
    assistantReply?: string;
  } | null>(null);

  // Silent background AI brain preload after initial page & PDFs settle (deferred automatically on mobile/slow networks)
  useEffect(() => {
    return scheduleSilentAiPreload(8000);
  }, []);

  // Pre-selected document filter when user clicks from Directory
  const [selectedDocFilter, setSelectedDocFilter] = useState<string>('all');

  // Firebase Auth & Turso + GitHub Master Summary Store state
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isOwner, setIsOwner] = useState<boolean>(false);
  const [isAdminOrOwner, setIsAdminOrOwner] = useState<boolean>(false);
  const [ownerInfo, setOwnerInfo] = useState<{
    ownerEmail?: string;
    ownerUidConfigured?: boolean;
    ownerEmailHint?: string;
    ownerSource?: string;
    githubRepo?: string;
    tursoConfigured?: boolean;
  }>({});
  const [masterHubOpen, setMasterHubOpen] = useState<boolean>(false);
  const [privacyOpen, setPrivacyOpen] = useState<boolean>(false);
  const [termsOpen, setTermsOpen] = useState<boolean>(false);
  const [reportToolsOpen, setReportToolsOpen] = useState<boolean>(false);
  const [reportToolsSeed, setReportToolsSeed] = useState<LegalToolInitialSeed | null>(null);
  const [chatOpen, setChatOpen] = useState<boolean>(false);
  const [chatHasOpened, setChatHasOpened] = useState<boolean>(false);
  const [chatInitialTab, setChatInitialTab] = useState<'chat' | 'search'>('chat');
  const [chatInitialSearchQuery, setChatInitialSearchQuery] = useState<string>('');
  const [chatContext, setChatContext] = useState<ActiveChatContext | null>(null);
  useEffect(() => {
    if (chatOpen) setChatHasOpened(true);
  }, [chatOpen]);

  const handleOpenReportTools = useCallback((seed?: Omit<LegalToolInitialSeed, 'seq'>) => {
    setReportToolsSeed(seed ? { ...seed, seq: Date.now() } : { tab: 'analyze', seq: Date.now() });
    setReportToolsOpen(true);
  }, []);

  const { notifyUiClose } = useAppBackNavigation({
    activeTab,
    onSwitchTab: switchTab,
    chatOpen,
    onCloseChat: () => setChatOpen(false),
    reportToolsOpen,
    onCloseReportTools: () => setReportToolsOpen(false),
    externalAiModalOpen,
    onCloseExternalAiModal: () => setExternalAiModalOpen(false),
    privacyOpen,
    onClosePrivacy: () => setPrivacyOpen(false),
    termsOpen,
    onCloseTerms: () => setTermsOpen(false),
    masterHubOpen,
    onCloseMasterHub: () => setMasterHubOpen(false),
    pdfSummaryOpen,
    onClosePdfSummary: () => setPdfSummaryOpen(false),
    pdfViewerOpen,
    onClosePdfViewer: () => setPdfViewerOpen(false),
    activeModalRow,
    onCloseModalRow: () => setActiveModalRow(null),
  });

  // Global Escape key handler to close topmost open modal/drawer cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (activeModalRow) {
        e.preventDefault();
        setActiveModalRow(null);
        notifyUiClose('row-modal');
      } else if (pdfViewerOpen) {
        e.preventDefault();
        setPdfViewerOpen(false);
        notifyUiClose('pdf-viewer');
      } else if (pdfSummaryOpen) {
        e.preventDefault();
        setPdfSummaryOpen(false);
        notifyUiClose('pdf-summary');
      } else if (masterHubOpen) {
        e.preventDefault();
        setMasterHubOpen(false);
        notifyUiClose('master-hub');
      } else if (externalAiModalOpen) {
        e.preventDefault();
        setExternalAiModalOpen(false);
        notifyUiClose('ext-ai');
      } else if (reportToolsOpen) {
        e.preventDefault();
        setReportToolsOpen(false);
        notifyUiClose('report-tools');
      } else if (privacyOpen) {
        e.preventDefault();
        setPrivacyOpen(false);
        notifyUiClose('privacy');
      } else if (termsOpen) {
        e.preventDefault();
        setTermsOpen(false);
        notifyUiClose('terms');
      } else if (chatOpen) {
        e.preventDefault();
        setChatOpen(false);
        notifyUiClose('chat');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeModalRow,
    pdfViewerOpen,
    pdfSummaryOpen,
    masterHubOpen,
    externalAiModalOpen,
    reportToolsOpen,
    privacyOpen,
    termsOpen,
    chatOpen,
    notifyUiClose,
  ]);
  const [repairedPdfs, setRepairedPdfs] = useState<StoredPdfSummaryRecord[]>([]);
  const [repairedDafas, setRepairedDafas] = useState<StoredDafaSummaryRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadAllRowsData()
        .then(rows => {
          if (!cancelled) setBaseRows(rows);
        })
        .catch(() => null);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const [rawFirestorePdfSummaries, setRawFirestorePdfSummaries] = useState<StoredPdfSummaryRecord[]>([]);
  const [rawFirestoreDafaSummaries, setRawFirestoreDafaSummaries] = useState<StoredDafaSummaryRecord[]>([]);
  const [updafaInventory, setUpdafaInventory] = useState<PdfUpdafaInventoryRecord[]>([]);
  const [sabdakoshEntries, setSabdakoshEntries] = useState<SabdakoshEntry[]>([]);
  const [scanningUpdafaInventory, setScanningUpdafaInventory] = useState<boolean>(false);
  const [syncingToFirestore, setSyncingToFirestore] = useState<boolean>(false);
  const [recoveringFromFirestore, setRecoveringFromFirestore] = useState<boolean>(false);
  const [firestoreSyncStatus, setFirestoreSyncStatus] = useState<string>('');
  const [batchProgress, setBatchProgress] = useState<BatchProgressState | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const handleCancelBatchOperation = useCallback(() => {
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
    triggerTapHaptic('button');
    setFirestoreSyncStatus('प्रयोगकर्ताद्वारा चालु ब्याच प्रक्रिया रद्द गरिँदैछ...');
  }, []);

  const rawMergedPdfSummaries = useMemo(
    () => mergePdfSummariesWithRepairs(rawFirestorePdfSummaries, repairedPdfs),
    [rawFirestorePdfSummaries, repairedPdfs]
  );

  const rawMergedDafaSummaries = useMemo(
    () => mergeDafaSummariesWithRepairs(rawFirestoreDafaSummaries, repairedDafas),
    [rawFirestoreDafaSummaries, repairedDafas]
  );

  const mirroredSummaries = useMemo(
    () =>
      mirrorRepeatedDocumentSummaries(
        documents,
        allRows,
        rawMergedPdfSummaries,
        rawMergedDafaSummaries
      ),
    [documents, allRows, rawMergedPdfSummaries, rawMergedDafaSummaries]
  );

  const cachedPdfSummaries = mirroredSummaries.pdfs;
  const cachedDafaSummaries = mirroredSummaries.dafas;

  const cachedDafaMap = useMemo(() => {
    const map = new Map<string, StoredDafaSummaryRecord>();
    for (const item of cachedDafaSummaries) {
      map.set(item.docId, item);
    }
    return map;
  }, [cachedDafaSummaries]);

  useEffect(() => {
    if (allRows.length === 0) return;
    let cancelled = false;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;
    let timerId: number | null = null;
    const run = () => {
      if (!cancelled) {
        syncRowsWithSemanticBrain(allRows, cachedDafaMap, cachedPdfSummaries);
      }
    };
    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(run, { timeout: 600 });
    } else {
      timerId = window.setTimeout(run, 80);
    }
    return () => {
      cancelled = true;
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [allRows, cachedDafaMap, cachedPdfSummaries]);

  const summaryCoverage = useMemo(
    () =>
      computeSummaryCoverage(
        documents,
        allRows,
        cachedPdfSummaries,
        cachedDafaSummaries,
        updafaInventory
      ),
    [documents, allRows, cachedPdfSummaries, cachedDafaSummaries, updafaInventory]
  );

  const refreshMasterStore = useCallback(async (forceRefresh: boolean = false) => {
    try {
      const [pdfs, dafas, inventory, sabdakoshRes] = await Promise.all([
        listAllCachedPdfSummaries({
          forceRefresh,
          onBackgroundUpdate: updatedPdfs =>
            startTransition(() => setRawFirestorePdfSummaries(updatedPdfs)),
        }),
        listAllCachedDafaSummaries({
          forceRefresh,
          onBackgroundUpdate: updatedDafas =>
            startTransition(() => setRawFirestoreDafaSummaries(updatedDafas)),
        }),
        listCachedUpdafaInventory({
          forceRefresh,
          onBackgroundUpdate: updatedInv =>
            startTransition(() => setUpdafaInventory(updatedInv)),
        }),
        fetchSabdakoshFromTursoOrStatic({
          forceRefresh,
          onBackgroundUpdate: updatedEntries =>
            startTransition(() => setSabdakoshEntries(updatedEntries)),
        }),
      ]);

      startTransition(() => {
        setRawFirestorePdfSummaries(pdfs);
        setRawFirestoreDafaSummaries(dafas);
        setUpdafaInventory(inventory);
        setSabdakoshEntries(sabdakoshRes.entries);
      });

      return {
        pdfsCount: pdfs.length,
        dafasCount: dafas.length,
        sabdakoshCount: sabdakoshRes.entries.length,
      };
    } catch {
      // Gracefully ignore offline/initial transient read failures
      return null;
    }
  }, []);

  const handleScanUpdafaInventory = useCallback(
    async (opts?: { includeOcrWithAi?: boolean; targetPdfPath?: string }) => {
      if (scanningUpdafaInventory) return null;
      const controller = new AbortController();
      batchAbortRef.current = controller;
      setScanningUpdafaInventory(true);
      setFirestoreSyncStatus(
        opts?.includeOcrWithAi
          ? 'सबै PDF र स्क्यान PDF हरूमा उपदफा संख्या (AI सहित) गणना गरिँदैछ...'
          : 'सबै PDF बाट वास्तविक उपदफा संख्या निकालिँदैछ...'
      );
      if (!opts?.targetPdfPath) {
        setBatchProgress({
          active: true,
          taskType: 'updafa-scan',
          title: 'PDF उपदफा संख्या स्क्यान',
          current: 0,
          total: Math.max(1, documents.length),
          itemLabel: 'PDF सूची तयार गरिँदै...',
        });
      }
      try {
        const res = await triggerUpdafaInventoryScan({
          targetPdfPath: opts?.targetPdfPath,
          documentsList: !opts?.targetPdfPath ? documents : undefined,
          signal: controller.signal,
          onProgress: msg => {
            if (isMountedRef.current) setFirestoreSyncStatus(msg);
          },
          onProgressDetail: detail => {
            if (isMountedRef.current) {
              setBatchProgress({
                active: true,
                taskType: 'updafa-scan',
                title: 'PDF उपदफा संख्या स्क्यान',
                current: detail.current,
                total: detail.total,
                itemLabel: detail.label,
              });
            }
          },
        });
        setUpdafaInventory(res.records);
        setFirestoreSyncStatus(
          `उपदफा संख्या निकालियो ✅ कुल ${toDevaDigits(res.scannedDocsCount)} PDF मध्ये ${toDevaDigits(res.extractedTextDocsCount)} PDF बाट ${toDevaDigits(res.totalDetectedUpdafas)} उपदफा भेटिए${res.ocrNeededDocsCount > 0 ? ` (${toDevaDigits(res.ocrNeededDocsCount)} स्क्यान PDF बाँकी)` : ''}।`
        );
        return res;
      } catch (err: any) {
        if (isAbortError(err)) {
          setFirestoreSyncStatus('उपदफा संख्या स्क्यान प्रयोगकर्ताद्वारा रद्द गरियो।');
          return null;
        }
        setFirestoreSyncStatus(`उपदफा स्क्यान त्रुटि: ${err?.message || 'असफल भयो'}`);
        return null;
      } finally {
        if (batchAbortRef.current === controller) {
          batchAbortRef.current = null;
        }
        if (isMountedRef.current) {
          setBatchProgress(null);
          setScanningUpdafaInventory(false);
        }
      }
    },
    [scanningUpdafaInventory, documents]
  );

  const handleRecoverFromFirestore = useCallback(async () => {
    if (recoveringFromFirestore) return;
    setRecoveringFromFirestore(true);
    setFirestoreSyncStatus('Turso + GitHub बाट सबै PDF, दफा र शब्दकोश सारांश रिकभर हुँदैछ...');
    try {
      const res = await refreshMasterStore(true);
      if (res) {
        setFirestoreSyncStatus(
          `Turso + GitHub बाट ${toDevaDigits(res.pdfsCount)} PDF सारांश, ${toDevaDigits(res.dafasCount)} दफा सारांश र ${toDevaDigits(res.sabdakoshCount)} शब्दकोश शब्द सफलतापूर्वक रिकभर गरियो!`
        );
      } else {
        setFirestoreSyncStatus('Turso + GitHub बाट सारांश रिकभर गर्न सकिएन — कृपया एकछिन पछि पुन: प्रयास गर्नुहोस्।');
      }
    } finally {
      setRecoveringFromFirestore(false);
    }
  }, [recoveringFromFirestore, refreshMasterStore]);

  const refreshSubmissionsAndApproved = useCallback(
    async (userOverride?: User | null, _adminOverride?: boolean) => {
      if (repoSubmissionsEndpointsMissing) return;
      const targetUser = userOverride !== undefined ? userOverride : currentUser;
      try {
        const [repoStateSettled, approvedSettled] = await Promise.allSettled([
          safeFetchJson('/api/repo-pdfs/state'),
          safeFetchJson('/api/pdf-submissions/approved'),
        ]);

        const repoStateResp =
          repoStateSettled.status === 'fulfilled'
            ? repoStateSettled.value
            : { ok: false, status: 0, data: null };
        const approvedResp =
          approvedSettled.status === 'fulfilled'
            ? approvedSettled.value
            : { ok: false, status: 0, data: null };

        if (repoStateResp.status === 404 && approvedResp.status === 404) {
          repoSubmissionsEndpointsMissing = true;
          return;
        }

        if (repoStateResp.ok && repoStateResp.data?.success) {
          if (Array.isArray(repoStateResp.data.approvedUploads)) {
            const apps = repoStateResp.data.approvedUploads as ApprovedRepoDocumentEntry[];
            setApprovedUploads(apps);
            seedSyncedGithubStorageFromApproved(apps);
            setGithubDiffs(prev => filterUnsyncedGithubDiffs(prev, apps, baseDocuments));
          }
          if (Array.isArray(repoStateResp.data.removedPaths)) {
            setRemovedPaths(repoStateResp.data.removedPaths as string[]);
          }
          if (Array.isArray(repoStateResp.data.customRows)) {
            setCustomRows(repoStateResp.data.customRows as LegalRow[]);
          }
          if (repoStateResp.data.githubAuth) {
            setGithubHasToken(Boolean(repoStateResp.data.githubAuth.hasToken));
            setGithubTokenSourceVar(repoStateResp.data.githubAuth.sourceVar || null);
          }
        } else if (approvedResp.ok && Array.isArray(approvedResp.data?.items)) {
          const apps = approvedResp.data.items as ApprovedRepoDocumentEntry[];
          setApprovedUploads(apps);
          seedSyncedGithubStorageFromApproved(apps);
          setGithubDiffs(prev => filterUnsyncedGithubDiffs(prev, apps, baseDocuments));
        }

        const mergedMap = new Map<string, PdfSubmissionRecord>();

        if (targetUser) {
          const idToken = await targetUser.getIdToken();
          const queueResp = await safeFetchJson('/api/pdf-submissions/pending-queue', {
            headers: { Authorization: `Bearer ${idToken}` },
          }).catch(() => ({ ok: false, status: 0, data: null }));

          if (queueResp.ok && Array.isArray(queueResp.data?.items)) {
            for (const rec of queueResp.data.items as PdfSubmissionRecord[]) {
              if (rec?.submissionId) {
                mergedMap.set(rec.submissionId, rec);
              }
            }
          }
        }

        setSubmissions(Array.from(mergedMap.values()));
      } catch {
        // Non-fatal submission refresh error
      }
    },
    [currentUser]
  );

  const checkOfficialSourcesNow = useCallback(
    async (userOverride?: User | null, adminOverride?: boolean) => {
      const targetUser = userOverride !== undefined ? userOverride : currentUser;
      const targetAdmin = adminOverride !== undefined ? adminOverride : isAdminOrOwner;
      if (!targetUser || !targetAdmin) return;
      setCheckingOfficial(true);
      try {
        const idToken = await targetUser.getIdToken();
        const { ok, data } = await safeFetchJson('/api/official-sources/check-new-pdfs', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (ok && data?.success) {
          const monitorRes: OfficialSourcesMonitorResponse = {
            checkedAtIso: data.checkedAtIso,
            totalNewOfficialPdfs: data.totalNewOfficialPdfs || 0,
            agencies: Array.isArray(data.agencies) ? data.agencies : [],
          };
          setOfficialMonitor(monitorRes);

          const allNewPdfs = monitorRes.agencies.flatMap(a => a.pdfs.filter(p => p.isNew));
          const currentIds = new Set(allNewPdfs.map(p => p.id));
          if (knownOfficialIdsRef.current !== null) {
            const newlyArrived = allNewPdfs.find(p => !knownOfficialIdsRef.current!.has(p.id));
            if (newlyArrived) {
              setLiveToastAlert({
                id: newlyArrived.id,
                title: `${newlyArrived.agencyName} मा नयाँ PDF भेटियो!`,
                subtitle: newlyArrived.title,
                targetSubWindow: 'new-version',
              });
            }
          }
          knownOfficialIdsRef.current = currentIds;
        }
      } catch {
        // Ignore transient network errors when external gov portals sleep
      } finally {
        setCheckingOfficial(false);
      }
    },
    [currentUser, isAdminOrOwner]
  );

  const handleMarkOfficialSeen = useCallback(async () => {
    if (!currentUser || !isAdminOrOwner) return;
    try {
      const idToken = await currentUser.getIdToken();
      const urls =
        officialMonitor?.agencies.flatMap(a => a.pdfs.map(p => p.url)) || [];
      const { ok } = await safeFetchJson('/api/official-sources/mark-seen', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ urls }),
      });
      if (ok) {
        setOfficialMonitor(prev =>
          prev
            ? {
                ...prev,
                totalNewOfficialPdfs: 0,
                agencies: prev.agencies.map(a => ({
                  ...a,
                  newCount: 0,
                  pdfs: a.pdfs.map(p => ({ ...p, isNew: false })),
                })),
              }
            : prev
        );
        knownOfficialIdsRef.current = new Set();
      }
    } catch {
      // Ignore transient error
    }
  }, [currentUser, isAdminOrOwner, officialMonitor]);

  const scanGithubNow = useCallback(
    async (userOverride?: User | null, adminOverride?: boolean) => {
      const targetUser = userOverride !== undefined ? userOverride : currentUser;
      const targetAdmin = adminOverride !== undefined ? adminOverride : isAdminOrOwner;
      if (!targetUser || !targetAdmin) return;
      const reqSeq = ++githubScanSeqRef.current;
      setScanningGithub(true);
      setGithubScanError('');
      setGithubScanWarning('');
      try {
        const idToken = await targetUser.getIdToken();
        const { ok, data } = await safeFetchJson('/api/repo-pdfs/scan-github', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        // Discard stale scan results if a newer scan or sync ran while this request was in flight
        if (reqSeq !== githubScanSeqRef.current) return;
        if (ok && data?.success) {
          const rawDiffs: GitHubRepoPdfDiffItem[] = Array.isArray(data.diffs) ? data.diffs : [];
          const diffs = filterUnsyncedGithubDiffs(rawDiffs, approvedUploads, baseDocuments);
          setGithubDiffs(diffs);
          if (data.repo && data.branch) {
            setGithubRepoInfo({ repo: String(data.repo), branch: String(data.branch) });
          }
          setGithubScanWarning(data.warningMessage ? String(data.warningMessage) : '');
          setGithubHasToken(Boolean(data.hasToken));
          setGithubTokenSourceVar(data.tokenSourceVar ? String(data.tokenSourceVar) : null);
          setGithubAuthLogin(data.authenticatedLogin ? String(data.authenticatedLogin) : '');
          setGithubPublicRepos(
            Array.isArray(data.availablePublicRepos) ? data.availablePublicRepos : []
          );
          const currentIds = new Set(diffs.map(d => d.id));
          if (diffs.length === 0) {
            const prevIds = knownGithubIdsRef.current;
            setLiveToastAlert(prev =>
              prev && prevIds?.has(prev.id) ? null : prev
            );
          } else if (knownGithubIdsRef.current === null && diffs.length > 0) {
            // Do not pop up unsolicited toast on initial load when user has not added anything
          } else if (knownGithubIdsRef.current !== null) {
            const newlyDetected = diffs.find(d => !knownGithubIdsRef.current!.has(d.id));
            if (newlyDetected) {
              setLiveToastAlert({
                id: newlyDetected.id,
                title:
                  newlyDetected.changeType === 'modified'
                    ? 'GitHub रिपोमा PDF अद्यावधिक भेटियो!'
                    : 'GitHub रिपोमा नयाँ PDF भेटियो!',
                subtitle: `${newlyDetected.filename} (${newlyDetected.folderName}${newlyDetected.subfolderName ? ` → ${newlyDetected.subfolderName}` : ''})`,
                targetSubWindow: 'new-version',
              });
            }
          }
          knownGithubIdsRef.current = currentIds;
        } else {
          setGithubScanError(data?.error || 'GitHub रिपो स्क्यान गर्न सकिएन।');
        }
      } catch (err: any) {
        if (reqSeq === githubScanSeqRef.current) {
          setGithubScanError(err?.message || 'GitHub रिपो स्क्यान गर्दा नेटवर्क त्रुटि भयो।');
        }
      } finally {
        if (reqSeq === githubScanSeqRef.current) {
          setScanningGithub(false);
        }
      }
    },
    [currentUser, isAdminOrOwner, approvedUploads, baseDocuments]
  );

  const handleSaveGithubRepoConfig = useCallback(
    async (repo: string, branch: string): Promise<{ ok: boolean; message: string }> => {
      if (!currentUser || !isAdminOrOwner) {
        return { ok: false, message: 'Owner वा Admin लगइन आवश्यक छ।' };
      }
      setScanningGithub(true);
      setGithubScanError('');
      try {
        const idToken = await currentUser.getIdToken();
        const { ok, data } = await safeFetchJson('/api/repo-pdfs/github-config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ repo, branch }),
        });
        if (!ok || !data?.success) {
          const msg = data?.error || 'GitHub रिपो सेटिङ सेभ गर्न सकिएन।';
          setGithubScanError(msg);
          return { ok: false, message: msg };
        }
        const rawDiffs: GitHubRepoPdfDiffItem[] = Array.isArray(data.diffs) ? data.diffs : [];
        const diffs = filterUnsyncedGithubDiffs(rawDiffs, approvedUploads, baseDocuments);
        setGithubDiffs(diffs);
        if (data.repo && data.branch) {
          setGithubRepoInfo({ repo: String(data.repo), branch: String(data.branch) });
        }
        setGithubScanWarning(data.warningMessage ? String(data.warningMessage) : '');
        setGithubHasToken(Boolean(data.hasToken));
        setGithubTokenSourceVar(data.tokenSourceVar ? String(data.tokenSourceVar) : null);
        setGithubAuthLogin(data.authenticatedLogin ? String(data.authenticatedLogin) : '');
        setGithubPublicRepos(
          Array.isArray(data.availablePublicRepos) ? data.availablePublicRepos : []
        );
        knownGithubIdsRef.current = new Set(diffs.map(d => d.id));
        return { ok: true, message: String(data.messageNe || 'रिपो सेटिङ अपडेट भयो।') };
      } catch (err: any) {
        const msg = err?.message || 'GitHub रिपो सेटिङ सेभ गर्दा त्रुटि भयो।';
        setGithubScanError(msg);
        return { ok: false, message: msg };
      } finally {
        setScanningGithub(false);
      }
    },
    [currentUser, isAdminOrOwner, approvedUploads, baseDocuments]
  );

  useEffect(() => {
    let active = true;
    const syncResolvedUser = async (user: User | null, autoOpenAdmin: boolean) => {
      if (!active) return;
      try {
        setCurrentUser(user);
        if (!user) {
          clearClientAuthRole();
        }
        const role = user ? await fetchAuthRoleFromServer(user) : null;
        const roleErr = user && !role ? getLastAuthRoleError() : '';
        const authorized = Boolean(role?.isAdminOrOwner);
        const ownerFlag = Boolean(role?.isOwner);
        if (active) {
          setIsOwner(ownerFlag);
          setIsAdminOrOwner(authorized);
          if (roleErr) {
            setAuthErrorMessage(
              `लगइन भयो (${user?.email || 'प्रयोगकर्ता'}), तर एडमिन/ओनर जाँच असफल भयो: ${roleErr}`
            );
          } else if (role) {
            setAuthErrorMessage('');
          }
          if (role) {
            setOwnerInfo({
              ownerEmail: role.ownerEmail,
              ownerUidConfigured: role.ownerUidConfigured,
              ownerEmailHint: role.ownerEmailHint,
              ownerSource: role.ownerSource,
              githubRepo: role.githubRepo,
              tursoConfigured: role.tursoConfigured,
            });
          } else {
            setOwnerInfo({});
          }
          if (!authorized) {
            setMasterHubOpen(false);
            setOfficialMonitor(null);
            setGithubDiffs([]);
            knownPendingIdsRef.current = null;
            knownOfficialIdsRef.current = null;
            knownGithubIdsRef.current = null;
            if (user) {
              setActiveTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
              setVisualTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
            }
          } else if (user) {
            if (autoOpenAdmin) {
              switchTab('admin-folder');
            }
            window.setTimeout(() => {
              if (!active) return;
              void checkOfficialSourcesNow(user, true);
              void scanGithubNow(user, true);
            }, 2500);
          }
          void refreshSubmissionsAndApproved(user, authorized);
        }
      } catch {
        // Ignore transient network failures inside auth state hydration
      }
    };
    const unsub = onAuthStateChanged(auth, async user => {
      // Preserve an active in-memory direct Google OAuth session if Firebase emits null.
      const effectiveUser = user || getActiveAuthUser();
      await syncResolvedUser(effectiveUser, false);
    });
    const unsubDirectGoogle = subscribeActiveAuthUser(user => {
      void syncResolvedUser(user, false);
    });
    const onGlobalAuthError = (ev: Event) => {
      if (!active) return;
      const msg = String((ev as CustomEvent<string>).detail || '').trim();
      if (msg) {
        setAuthErrorMessage(msg);
      }
    };
    window.addEventListener(AUTH_ERROR_EVENT, onGlobalAuthError);
    void consumePendingGoogleRedirectResult()
      .then(redirectedUser => {
        if (!active || !redirectedUser) return;
        void syncResolvedUser(redirectedUser, true);
      })
      .catch((err: any) => {
        if (!active) return;
        const code = String(err?.code || '');
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        if (code === 'auth/unauthorized-domain') {
          setAuthErrorMessage(
            `यो डोमेन (${host}) Google Sign-In को Authorized Domains मा थपिएको छैन। Console मा "${host}" थप्नुहोस्।`
          );
        } else if (code === 'auth/missing-initial-state' || code === 'auth/no-auth-event') {
          setAuthErrorMessage(
            'मोबाइल ब्राउजरको स्टोरेज प्रतिबन्धले Redirect लगइन पूरा भएन। कृपया Pop-up अनुमति दिई पुनः Google Sign-In थिच्नुहोस्।'
          );
        } else if (code === 'auth/network-request-failed') {
          setAuthErrorMessage(
            'नेटवर्क ढिलो वा अवरुद्ध भएकोले Google Sign-In पूरा हुन सकेन। कृपया इन्टरनेट जडान जाँच गरी पुनः प्रयास गर्नुहोस्।'
          );
        } else if (code && code !== 'auth/popup-closed-by-user') {
          setAuthErrorMessage(
            `Google Sign-In असफल भयो (${code}): ${err?.message || 'अज्ञात त्रुटि'}`
          );
        }
      });
    const onShardsHydrated = (ev: Event) => {
      if (!active) return;
      const detail = (ev as CustomEvent<{
        pdfSummaries?: StoredPdfSummaryRecord[];
        dafaSummaries?: StoredDafaSummaryRecord[];
      }>).detail;
      if (!detail) return;
      startTransition(() => {
        if (Array.isArray(detail.pdfSummaries) && detail.pdfSummaries.length > 0) {
          setRawFirestorePdfSummaries(detail.pdfSummaries);
        }
        if (Array.isArray(detail.dafaSummaries) && detail.dafaSummaries.length > 0) {
          setRawFirestoreDafaSummaries(detail.dafaSummaries);
        }
      });
    };
    window.addEventListener('nepal_legal_shards_hydrated_v1', onShardsHydrated);
    void refreshMasterStore();
    const silentRestoreTimer = window.setTimeout(() => {
      if (active) {
        void attemptSilentGoogleSessionRestore()
          .catch(() => null)
          .finally(() => {
            window.setTimeout(() => {
              if (!active) return;
              if (!getActiveAuthUser()) {
                setActiveTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
                setVisualTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
              }
            }, 1200);
          });
      }
    }, 120);
    const submissionsBootTimer = window.setTimeout(() => {
      if (active) {
        void refreshSubmissionsAndApproved(null, false);
      }
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(silentRestoreTimer);
      window.clearTimeout(submissionsBootTimer);
      unsub();
      unsubDirectGoogle();
      window.removeEventListener(AUTH_ERROR_EVENT, onGlobalAuthError);
      window.removeEventListener('nepal_legal_shards_hydrated_v1', onShardsHydrated);
    };
  }, [refreshMasterStore]);

  // Calm server queue polling for Admin new PDF alerts (visible tabs only, zero Firestore Listen streams)
  useEffect(() => {
    if (!isAdminOrOwner || !currentUser) return;

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void refreshSubmissionsAndApproved(currentUser, true);
    }, 120000);

    return () => {
      clearInterval(timer);
    };
  }, [isAdminOrOwner, currentUser, refreshSubmissionsAndApproved]);

  // Periodic auto-monitor for official Nepal legal sources & GitHub repo diffs (visible tabs only, every 5 minutes)
  useEffect(() => {
    if (!isAdminOrOwner || !currentUser || !autoMonitorOfficial) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void checkOfficialSourcesNow(currentUser, true);
      void scanGithubNow(currentUser, true);
    }, 300000);
    return () => clearInterval(timer);
  }, [isAdminOrOwner, currentUser, autoMonitorOfficial, checkOfficialSourcesNow, scanGithubNow]);

  // Detect brand-new pending user PDFs & surface instant Admin notification toast
  useEffect(() => {
    if (!isAdminOrOwner) return;
    const pendingList = submissions.filter(s => s.status === 'pending');
    const currentIds = new Set(pendingList.map(s => s.submissionId));

    if (knownPendingIdsRef.current !== null) {
      const fresh = pendingList.find(s => !knownPendingIdsRef.current!.has(s.submissionId));
      if (fresh) {
        setLiveToastAlert({
          id: fresh.submissionId,
          title:
            fresh.submissionType === 'new_version'
              ? 'नयाँ संस्करण PDF स्वीकृतिका लागि आइपुग्यो!'
              : 'नयाँ थप PDF स्वीकृतिका लागि आइपुग्यो!',
          subtitle: `${fresh.pdfName} · पठाउने: ${fresh.submitterDisplayName || 'प्रयोगकर्ता'}`,
          targetSubWindow: fresh.submissionType === 'new_version' ? 'new-version' : 'new-pdf',
        });
      }
    }
    knownPendingIdsRef.current = currentIds;
  }, [submissions, isAdminOrOwner]);

  const handleSignIn = useCallback(async (): Promise<User | null> => {
    setAuthErrorMessage('');
    try {
      const signedUser = await signInWithGoogleUnified({
        onError: setAuthErrorMessage,
        projectId: firebaseConfig.projectId,
      });
      if (signedUser) {
        setCurrentUser(signedUser);
        const role = await fetchAuthRoleFromServer(signedUser, true);
        const roleErr = !role ? getLastAuthRoleError() : '';
        const authorized = Boolean(role?.isAdminOrOwner);
        setIsOwner(Boolean(role?.isOwner));
        setIsAdminOrOwner(authorized);
        if (roleErr) {
          setAuthErrorMessage(
            `लगइन भयो (${signedUser.email || 'प्रयोगकर्ता'}), तर एडमिन/ओनर जाँच असफल भयो: ${roleErr}`
          );
        } else if (role) {
          setAuthErrorMessage('');
          setOwnerInfo({
            ownerEmail: role.ownerEmail,
            ownerUidConfigured: role.ownerUidConfigured,
            ownerEmailHint: role.ownerEmailHint,
            ownerSource: role.ownerSource,
            githubRepo: role.githubRepo,
            tursoConfigured: role.tursoConfigured,
          });
        }
        if (authorized) {
          switchTab('admin-folder');
          void checkOfficialSourcesNow(signedUser, true);
          void scanGithubNow(signedUser, true);
        }
        void refreshSubmissionsAndApproved(signedUser, authorized);
      }
      return signedUser;
    } catch (err: any) {
      setAuthErrorMessage(
        err?.message || 'Google Sign-In गर्दा नेटवर्क वा प्रमाणीकरण त्रुटि भयो।'
      );
      return null;
    }
  }, [checkOfficialSourcesNow, refreshSubmissionsAndApproved, scanGithubNow, switchTab]);

  const handleSignOut = useCallback(async (): Promise<void> => {
    clearInMemoryGoogleSession(true);
    clearClientAuthRole();
    setCurrentUser(null);
    setIsOwner(false);
    setIsAdminOrOwner(false);
    setOwnerInfo({});
    setMasterHubOpen(false);
    setActiveTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
    setVisualTab(prev => (prev === 'admin-folder' ? 'folder-1' : prev));
    await Promise.allSettled([clearServerAuthSessionCookie(), signOut(auth)]);
  }, []);

  const handleRefreshAuthRole = useCallback(async (): Promise<void> => {
    const u = getActiveAuthUser();
    if (!u) return;
    const role = await fetchAuthRoleFromServer(u, true);
    const roleErr = !role ? getLastAuthRoleError() : '';
    const authorized = Boolean(role?.isAdminOrOwner);
    setIsOwner(Boolean(role?.isOwner));
    setIsAdminOrOwner(authorized);
    if (roleErr) {
      setAuthErrorMessage(
        `लगइन भयो (${u.email || 'प्रयोगकर्ता'}), तर एडमिन/ओनर जाँच असफल भयो: ${roleErr}`
      );
    } else if (role) {
      setAuthErrorMessage('');
      setOwnerInfo({
        ownerEmail: role.ownerEmail,
        ownerUidConfigured: role.ownerUidConfigured,
        ownerEmailHint: role.ownerEmailHint,
        ownerSource: role.ownerSource,
        githubRepo: role.githubRepo,
        tursoConfigured: role.tursoConfigured,
      });
    }
    if (authorized) {
      switchTab('admin-folder');
    }
    void refreshSubmissionsAndApproved(u, authorized);
  }, [refreshSubmissionsAndApproved, switchTab]);

  const pendingSubmissionsList = useMemo(
    () => submissions.filter(s => s.status === 'pending'),
    [submissions]
  );

  const pendingSubmissionsCount = pendingSubmissionsList.length;

  const newOfficialPdfsList = useMemo(
    () => officialMonitor?.agencies.flatMap(a => a.pdfs.filter(p => p.isNew)) || [],
    [officialMonitor]
  );

  const handleOpenAdminSubWindow = useCallback((sub: AdminSubWindow) => {
    setAdminSubWindow(sub);
    switchTab('admin-folder');
  }, [switchTab]);

  const handleSubmissionCreated = useCallback((rec: PdfSubmissionRecord) => {
    setSubmissions(prev => [rec, ...prev.filter(x => x.submissionId !== rec.submissionId)]);
  }, []);

  const handleSubmissionUpdated = useCallback((updated: PdfSubmissionRecord) => {
    setSubmissions(prev => {
      const idx = prev.findIndex(x => x.submissionId === updated.submissionId);
      if (idx < 0) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const handleApprovedAdded = useCallback((approvedDoc: DocumentSummary) => {
    const entry: ApprovedRepoDocumentEntry = approvedDoc;
    setApprovedUploads(prev => {
      const rest = prev.filter(d => d.path !== entry.path);
      return [entry, ...rest];
    });
    setRemovedPaths(prev => prev.filter(p => p !== entry.path));
  }, []);

  const handleRepoDocAddedOrUpdated = useCallback(
    (entry: ApprovedRepoDocumentEntry, oldPath?: string) => {
      setApprovedUploads(prev => {
        const rest = prev.filter(d => d.path !== entry.path && (!oldPath || d.path !== oldPath));
        return [entry, ...rest];
      });
      setRemovedPaths(prev => {
        const next = prev.filter(p => p !== entry.path);
        if (oldPath && oldPath !== entry.path && !next.includes(oldPath)) {
          next.push(oldPath);
        }
        return next;
      });
      if (oldPath && oldPath !== entry.path) {
        setCustomRows(prev =>
          prev.map(r =>
            r.pdf_path === oldPath
              ? {
                  ...r,
                  folder_id: entry.folderId,
                  folder_name: entry.folderName,
                  subfolder_name: entry.subfolderName,
                  pdf_name: entry.filename,
                  pdf_path: entry.path,
                }
              : r
          )
        );
      }
    },
    []
  );

  const handleRepoDocRemoved = useCallback((removedPath: string) => {
    setApprovedUploads(prev => prev.filter(d => d.path !== removedPath));
    setRemovedPaths(prev => (prev.includes(removedPath) ? prev : [...prev, removedPath]));
    setCustomRows(prev => prev.filter(r => r.pdf_path !== removedPath));
    setGithubDiffs(prev => {
      const removedIds = new Set(prev.filter(d => d.path === removedPath).map(d => d.id));
      if (removedIds.size > 0) {
        setLiveToastAlert(alert => (alert && removedIds.has(alert.id) ? null : alert));
      }
      return prev.filter(d => d.path !== removedPath);
    });
  }, []);

  const handleDismissGithubDiff = useCallback(
    async (item: GitHubRepoPdfDiffItem) => {
      if (!currentUser || !isAdminOrOwner) return;
      markGithubPdfDismissedInStorage(item.path, item.sha || 'ignored');
      try {
        const idToken = await currentUser.getIdToken();
        const { ok, data } = await safeFetchJson('/api/repo-pdfs/dismiss-github-diff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            githubPath: item.path,
            sha: item.sha,
          }),
        });
        if (ok && data?.success) {
          githubScanSeqRef.current++;
          syncedGithubShaMapRef.current.set(item.path.normalize('NFC'), item.sha || '');
          const cPath = canonicalDocPathKey(item.path);
          const cFile = canonicalFilenameKey(item.filename || item.path);
          setGithubDiffs(prev =>
            prev.filter(
              d =>
                d.id !== item.id &&
                canonicalDocPathKey(d.path) !== cPath &&
                canonicalFilenameKey(d.filename || d.path) !== cFile
            )
          );
          knownGithubIdsRef.current?.delete(item.id);
          setLiveToastAlert(alert => (alert && alert.id === item.id ? null : alert));
        }
      } catch (err: any) {
        setGithubScanError(err?.message || 'GitHub PDF खारेज गर्न नेटवर्क त्रुटि भयो।');
      }
    },
    [currentUser, isAdminOrOwner]
  );

  const handleSyncGithubPdf = useCallback(
    async (item: GitHubRepoPdfDiffItem): Promise<{ ok: boolean; message: string }> => {
      if (!currentUser || !isAdminOrOwner) {
        return { ok: false, message: 'Owner वा Admin लगइन आवश्यक छ।' };
      }
      // Eagerly mark in persistent storage so it disappears immediately
      markGithubPdfSyncedInStorage(item.path, item.sha || 'synced', item.filename);
      try {
        const idToken = await currentUser.getIdToken();
        const { ok, data } = await safeFetchJson('/api/repo-pdfs/sync-github', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            githubPath: item.path,
            sha: item.sha,
            size: item.size,
            folderName: item.folderName,
            subfolderName: item.subfolderName,
            pdfName: item.filename,
          }),
        });
        if (ok && data?.success && data?.approvedEntry) {
          githubScanSeqRef.current++;
          syncedGithubShaMapRef.current.set(item.path.normalize('NFC'), item.sha || '');
          handleRepoDocAddedOrUpdated(data.approvedEntry as ApprovedRepoDocumentEntry);
          const cPath = canonicalDocPathKey(item.path);
          const cFile = canonicalFilenameKey(item.filename || item.path);
          setGithubDiffs(prev =>
            prev.filter(
              d =>
                d.id !== item.id &&
                canonicalDocPathKey(d.path) !== cPath &&
                canonicalFilenameKey(d.filename || d.path) !== cFile
            )
          );
          knownGithubIdsRef.current?.delete(item.id);
          setLiveToastAlert(alert => (alert && alert.id === item.id ? null : alert));
          return {
            ok: true,
            message: String(data.messageNe || `“${item.filename}” सफलतापूर्वक पोर्टलमा जोडियो।`),
          };
        }
        const errMsg = String(data?.error || 'GitHub PDF पोर्टलमा जोड्न सकिएन।');
        setGithubScanError(errMsg);
        return { ok: false, message: errMsg };
      } catch (err: any) {
        const errMsg = String(err?.message || 'GitHub PDF पोर्टलमा जोड्दा नेटवर्क त्रुटि भयो।');
        setGithubScanError(errMsg);
        return { ok: false, message: errMsg };
      }
    },
    [currentUser, isAdminOrOwner, handleRepoDocAddedOrUpdated]
  );

  const handleSyncAllGithubPdfs = useCallback(
    async (items: GitHubRepoPdfDiffItem[]): Promise<{ ok: boolean; message: string }> => {
      if (!currentUser || !isAdminOrOwner) {
        return { ok: false, message: 'Owner वा Admin लगइन आवश्यक छ।' };
      }
      if (!Array.isArray(items) || items.length === 0) {
        return { ok: false, message: 'सिंक गर्न कुनै PDF बाँकी छैन।' };
      }

      const controller = new AbortController();
      batchAbortRef.current = controller;
      setBatchProgress({
        active: true,
        taskType: 'github-sync',
        title: 'GitHub PDF सिंक',
        current: 0,
        total: items.length,
        itemLabel: items[0]?.filename || 'प्रारम्भ गरिँदै...',
      });

      let syncedCount = 0;
      try {
        const idToken = await currentUser.getIdToken();
        for (let idx = 0; idx < items.length; idx++) {
          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const item = items[idx];
          if (isMountedRef.current) {
            setBatchProgress({
              active: true,
              taskType: 'github-sync',
              title: 'GitHub PDF सिंक',
              current: idx,
              total: items.length,
              itemLabel: item.filename || item.path,
            });
          }

          markGithubPdfSyncedInStorage(item.path, item.sha || 'synced', item.filename);
          const { ok, data } = await safeFetchJson('/api/repo-pdfs/sync-github', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              githubPath: item.path,
              sha: item.sha,
              size: item.size,
              folderName: item.folderName,
              subfolderName: item.subfolderName,
              pdfName: item.filename,
            }),
            signal: controller.signal,
          });

          if (!ok || !data?.success) {
            const errMsg = String(data?.error || `${item.filename} सिंक गर्दा त्रुटि भयो।`);
            setGithubScanError(errMsg);
            return { ok: false, message: errMsg };
          }

          githubScanSeqRef.current++;
          syncedCount++;
          const ent = (data.approvedEntry ||
            (Array.isArray(data.approvedEntries) ? data.approvedEntries[0] : null)) as
            | ApprovedRepoDocumentEntry
            | null;
          if (ent) {
            handleRepoDocAddedOrUpdated(ent);
            if (ent.path) {
              syncedGithubShaMapRef.current.set(ent.path.normalize('NFC'), ent.githubSha || 'synced');
            }
          }
          const cPath = canonicalDocPathKey(item.path);
          const cFile = canonicalFilenameKey(item.filename || item.path);
          setGithubDiffs(prev =>
            prev.filter(
              d =>
                d.id !== item.id &&
                canonicalDocPathKey(d.path) !== cPath &&
                canonicalFilenameKey(d.filename || d.path) !== cFile
            )
          );
          knownGithubIdsRef.current?.delete(item.id);
          if (isMountedRef.current) {
            setBatchProgress({
              active: true,
              taskType: 'github-sync',
              title: 'GitHub PDF सिंक',
              current: idx + 1,
              total: items.length,
              itemLabel: item.filename || item.path,
            });
          }
        }
        setLiveToastAlert(null);
        return {
          ok: true,
          message: `सबै ${toDevaDigits(syncedCount)} PDF हरू सफलतापूर्वक पोर्टलमा जोडिए!`,
        };
      } catch (err: any) {
        if (isAbortError(err)) {
          return {
            ok: false,
            message: `${toDevaDigits(syncedCount)}/${toDevaDigits(items.length)} PDF सिंक पछि प्रयोगकर्ताद्वारा रद्द गरियो।`,
          };
        }
        const errMsg = String(err?.message || 'सबै GitHub PDF हरू सिंक गर्दा नेटवर्क त्रुटि भयो।');
        setGithubScanError(errMsg);
        return { ok: false, message: errMsg };
      } finally {
        if (batchAbortRef.current === controller) {
          batchAbortRef.current = null;
        }
        if (isMountedRef.current) {
          setBatchProgress(null);
        }
      }
    },
    [currentUser, isAdminOrOwner, handleRepoDocAddedOrUpdated]
  );

  const handleOpenExternalAiModal = useCallback((target: ExternalAiModalTarget) => {
    setExternalAiTarget(target);
    setExternalAiModalOpen(true);
  }, []);

  const handleExternalAiRowsSaved = useCallback(
    (
      pdfPath: string,
      pdfRows: LegalRow[],
      updatedEntry?: ApprovedRepoDocumentEntry,
      savedDafas?: StoredDafaSummaryRecord[]
    ) => {
      setCustomRows(prev => [...prev.filter(r => r.pdf_path !== pdfPath), ...pdfRows]);
      if (savedDafas && savedDafas.length > 0) {
        setRawFirestoreDafaSummaries(prev => {
          const map = new Map<string, StoredDafaSummaryRecord>(prev.map(r => [r.docId, r]));
          for (const rec of savedDafas) {
            map.set(rec.docId, rec);
          }
          return Array.from(map.values());
        });
      }
      if (updatedEntry) {
        handleRepoDocAddedOrUpdated(updatedEntry);
      } else {
        const totalSections = pdfRows.filter(r => r.type !== 'अनुसूची' && !!r.section_id).length;
        const totalSchedules = pdfRows.filter(r => r.type === 'अनुसूची').length;
        setApprovedUploads(prev =>
          prev.map(d =>
            d.path === pdfPath
              ? { ...d, totalSections, totalSchedules, totalRows: pdfRows.length }
              : d
          )
        );
      }
    },
    [handleRepoDocAddedOrUpdated]
  );

  useEffect(() => {
    return () => {
      if (stagedBlobUrlRef.current) {
        URL.revokeObjectURL(stagedBlobUrlRef.current);
        stagedBlobUrlRef.current = null;
      }
    };
  }, []);

  const handlePdfSaved = useCallback((record: StoredPdfSummaryRecord) => {
    setRawFirestorePdfSummaries(prev => {
      const idx = prev.findIndex(p => p.docId === record.docId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = record;
        return next;
      }
      return [record, ...prev];
    });
  }, []);

  const handlePdfsSaved = useCallback((records: StoredPdfSummaryRecord[]) => {
    if (records.length === 0) return;
    setRawFirestorePdfSummaries(prev => {
      const map = new Map<string, StoredPdfSummaryRecord>(prev.map(p => [p.docId, p]));
      for (const r of records) {
        map.set(r.docId, r);
      }
      return Array.from(map.values());
    });
  }, []);

  const handleDafasSaved = useCallback((records: StoredDafaSummaryRecord[]) => {
    if (records.length === 0) return;
    setRawFirestoreDafaSummaries(prev => {
      const map = new Map<string, StoredDafaSummaryRecord>(prev.map(r => [r.docId, r]));
      for (const r of records) {
        map.set(r.docId, r);
      }
      return Array.from(map.values());
    });
  }, []);

  const handlePdfDeleted = useCallback((docId: string) => {
    setRawFirestorePdfSummaries(prev => prev.filter(p => p.docId !== docId));
  }, []);

  const handleDafaDeleted = useCallback((docId: string) => {
    setRawFirestoreDafaSummaries(prev => prev.filter(r => r.docId !== docId));
  }, []);

  const isMountedRef = useRef<boolean>(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleSyncAllSeedToFirestore = useCallback(async () => {
    if (!currentUser || !isAdminOrOwner || syncingToFirestore) return;
    const mirroredForSync = mirrorRepeatedDocumentSummaries(
      documents,
      allRows,
      [...rawFirestorePdfSummaries, ...repairedPdfs],
      [...rawFirestoreDafaSummaries, ...repairedDafas]
    );
    const pending = computePendingFirestoreSyncRecords(
      rawFirestorePdfSummaries,
      rawFirestoreDafaSummaries,
      mirroredForSync.pdfs,
      mirroredForSync.dafas
    );

    if (!isOwner && pending.pdfsToSync.length === 0 && pending.dafasToSync.length === 0) {
      setFirestoreSyncStatus('सबै PDF, दफा, उपदफा सारांश र विवरण पहिले नै Turso + GitHub मा सुरक्षित छन्।');
      return;
    }

    const controller = new AbortController();
    batchAbortRef.current = controller;
    setSyncingToFirestore(true);
    setFirestoreSyncStatus(
      isOwner
        ? '३-तर्फी Turso Transfer (PDF + दफा + उपदफा + PDF Metadata → Turso + GitHub + Firestore) सुरु हुँदैछ...'
        : `Turso + GitHub मा Transfer सुरु हुँदैछ (${toDevaDigits(pending.pdfsToSync.length)} PDF, ${toDevaDigits(pending.dafasToSync.length)} दफा/उपदफा)...`
    );

    try {
      const pdfsForTurso = isOwner ? mirroredForSync.pdfs : pending.pdfsToSync;
      const dafasForTurso = isOwner ? mirroredForSync.dafas : pending.dafasToSync;
      const totalTursoItems =
        pdfsForTurso.length + dafasForTurso.length + documents.length;
      if (isMountedRef.current) {
        setBatchProgress({
          active: true,
          taskType: 'turso-sync',
          title: 'Turso + GitHub मास्टर सिंक',
          current: 0,
          total: Math.max(1, totalTursoItems),
          itemLabel: 'डेटा प्याकेज तयार गरिँदै...',
        });
      }

      let savedPdfCount = 0;
      let savedDafaCount = 0;
      let savedMetadataCount = 0;
      let githubSynced = false;

      if (pdfsForTurso.length > 0 || dafasForTurso.length > 0 || isOwner) {
        const result = await migrateSummariesAndMetadataToTurso({
          pdfSummaries: pdfsForTurso,
          dafaSummaries: dafasForTurso,
          pdfMetadata: documents.map(d => ({
            path: d.path,
            folderId: d.folderId || '',
            folderName: d.folderName || '',
            subfolderId: d.subfolderId || '',
            subfolderName: d.subfolderName || '',
            filename: d.filename || d.path.split('/').pop() || 'document.pdf',
            size: Number(d.size || 0),
            category: d.category || d.folderName || '',
            totalSections: Number(d.totalSections || 0),
            totalSchedules: Number(d.totalSchedules || 0),
            totalRows: Number(d.totalRows || 0),
          })),
          signal: controller.signal,
          onProgress: msg => {
            if (isMountedRef.current) {
              setFirestoreSyncStatus(msg);
            }
          },
          onProgressDetail: detail => {
            if (isMountedRef.current) {
              setBatchProgress({
                active: true,
                taskType: 'turso-sync',
                title: 'Turso + GitHub मास्टर सिंक',
                current: detail.current,
                total: detail.total,
                itemLabel: detail.label,
              });
            }
          },
        });
        savedPdfCount = result.savedPdfCount;
        savedDafaCount = result.savedDafaCount;
        savedMetadataCount = result.savedMetadataCount;
        githubSynced = result.githubSynced;
      }

      let firestoreNote = '';
      if (isOwner) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        try {
          if (isMountedRef.current) {
            setFirestoreSyncStatus('३. Owner-only Firestore ब्याकअप सिंक हुँदैछ...');
          }
          const {
            savePdfSummaryToFirestore,
            saveDafaSummariesBatchToFirestore,
          } = await import('./services/firestoreSummaryStore');
          const pdfsToBackup = pdfsForTurso.length > 0 ? pdfsForTurso : mirroredForSync.pdfs;
          const dafasToBackup = dafasForTurso.length > 0 ? dafasForTurso : mirroredForSync.dafas;
          const docMap = new Map(documents.map(d => [d.path, d]));
          let fsPdfCount = 0;
          for (const pdfRec of pdfsToBackup) {
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            if (isMountedRef.current) {
              setBatchProgress({
                active: true,
                taskType: 'turso-sync',
                title: 'Firestore ब्याकअप (PDF सारांश)',
                current: fsPdfCount,
                total: Math.max(1, pdfsToBackup.length),
                itemLabel: pdfRec.pdfName || pdfRec.documentTitle || pdfRec.docId,
              });
            }
            await savePdfSummaryToFirestore({
              docId: pdfRec.docId,
              docInfo: docMap.get(pdfRec.pdfPath),
              pdfPath: pdfRec.pdfPath,
              mode: pdfRec.mode,
              language: pdfRec.language,
              summary: {
                documentTitle: pdfRec.documentTitle,
                overview: pdfRec.overview,
                keyPoints: pdfRec.keyPoints || [],
                importantSections: pdfRec.importantSections || [],
                complianceAndDeadlines: pdfRec.complianceAndDeadlines || [],
                schedulesOverview: pdfRec.schedulesOverview || [],
                analyzedRange: pdfRec.analyzedRange || 'पूरा कागजात',
                totalPages: pdfRec.totalPages || 1,
                inputMethod: pdfRec.inputMethod || 'pdf-multimodal',
                modelUsed: pdfRec.modelUsed || 'gemini-4-hydrogen',
              },
            });
            fsPdfCount++;
          }
          let fsDafaCount = 0;
          if (dafasToBackup.length > 0) {
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            if (isMountedRef.current) {
              setBatchProgress({
                active: true,
                taskType: 'turso-sync',
                title: 'Firestore ब्याकअप (दफा सारांश)',
                current: 0,
                total: dafasToBackup.length,
                itemLabel: `${toDevaDigits(dafasToBackup.length)} दफा पठाइँदै...`,
              });
            }
            const dafaRes = await saveDafaSummariesBatchToFirestore(
              dafasToBackup.map(d => ({
                docId: d.docId,
                pdfPath: d.pdfPath,
                pdfName: d.pdfName,
                folderId: d.folderId,
                sectionId: d.sectionId,
                titleName: d.titleName,
                titlePage: d.titlePage,
                recordType: d.recordType,
                anusuchiId: d.anusuchiId,
                anusuchiTitle: d.anusuchiTitle,
                summaryNepali: d.summaryNepali,
                keyObligations: d.keyObligations || [],
                updafaSummary: d.updafaSummary || '',
                updafaItems: d.updafaItems || [],
                modelUsed: d.modelUsed || 'gemini-4-hydrogen',
              })),
              undefined,
              { skipExistenceCheck: true }
            );
            fsDafaCount = dafaRes.length;
          }
          firestoreNote = ` • Firestore ब्याकअप (${toDevaDigits(fsPdfCount)} PDF, ${toDevaDigits(fsDafaCount)} दफा/उपदफा) सिंक भयो ✅`;
        } catch (fsErr: any) {
          if (isAbortError(fsErr)) throw fsErr;
          firestoreNote = ` • Firestore ब्याकअप आंशिक/सीमित (${fsErr?.message || 'quota/limit'})`;
        }
      }

      await refreshMasterStore(true);
      if (isMountedRef.current) {
        setFirestoreSyncStatus(
          `सफलतापूर्वक Turso मा Transfer भयो (${toDevaDigits(savedPdfCount)} PDF, ${toDevaDigits(savedDafaCount)} दफा/उपदफा, ${toDevaDigits(savedMetadataCount)} PDF विवरण)${githubSynced ? ' र GitHub data/summaries.json + data/pdfs.json मा सिंक भयो' : ''}${firestoreNote}`
        );
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        if (isAbortError(err)) {
          setFirestoreSyncStatus('Turso Transfer प्रयोगकर्ताद्वारा रद्द गरियो।');
        } else {
          setFirestoreSyncStatus(
            `सिंक गर्दा त्रुटि: ${err?.message || 'Turso मा लेख्न सकिएन'}`
          );
        }
      }
    } finally {
      if (batchAbortRef.current === controller) {
        batchAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setBatchProgress(null);
        setSyncingToFirestore(false);
      }
    }
  }, [
    currentUser,
    isOwner,
    isAdminOrOwner,
    syncingToFirestore,
    documents,
    allRows,
    rawFirestorePdfSummaries,
    rawFirestoreDafaSummaries,
    repairedPdfs,
    repairedDafas,
    refreshMasterStore,
  ]);

  // Open 10-column Modal
  const handleOpenModal = (row: LegalRow, contextList?: LegalRow[]) => {
    const list = contextList || allRows;
    setActiveRowsContext(list);
    const idx = list.findIndex(
      r => r.folder_id === row.folder_id && r.pdf_name === row.pdf_name && r.section_id === row.section_id && r.anusuchi_id === row.anusuchi_id
    );
    setModalRowIndex(idx >= 0 ? idx : 0);
    setActiveModalRow(row);
  };

  const handleNextModalRow = () => {
    if (modalRowIndex < activeRowsContext.length - 1) {
      const nextIdx = modalRowIndex + 1;
      setModalRowIndex(nextIdx);
      setActiveModalRow(activeRowsContext[nextIdx]);
    }
  };

  const handlePrevModalRow = () => {
    if (modalRowIndex > 0) {
      const prevIdx = modalRowIndex - 1;
      setModalRowIndex(prevIdx);
      setActiveModalRow(activeRowsContext[prevIdx]);
    }
  };

  const warmPdfShardOnDemand = useCallback((pathOrName: string) => {
    if (!pathOrName || pathOrName.startsWith('blob:')) return;
    void ensurePdfDafaShardLoaded(pathOrName).then(shardItems => {
      if (!shardItems || shardItems.length === 0) return;
      startTransition(() => {
        setRawFirestoreDafaSummaries(prev => {
          const existing = new Set(prev.map(x => x.docId));
          const fresh = shardItems.filter(x => x.docId && !existing.has(x.docId));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      });
    });
  }, []);

  // Open PDF viewer at page (with optional section heading highlight)
  const handleOpenPdf = (path: string, page: string, highlightText?: string) => {
    warmPdfShardOnDemand(path);
    const doc = documents.find(d => d.path === path);
    setCurrentPdfPath(path);
    setCurrentPdfName(doc ? doc.filename : path.split('/').pop() || 'कागजात.pdf');
    setCurrentPdfPage(page || '1');
    setCurrentPdfHighlight(highlightText || '');
    setPdfViewerOpen(true);
  };

  // Preview a user-uploaded staged PDF using Bearer token -> Blob URL
  const handlePreviewStagedPdf = useCallback(
    async (stagingId: string, pdfName: string) => {
      if (!currentUser || !stagingId) return;
      try {
        const idToken = await currentUser.getIdToken();
        const res = await fetch(
          `/api/pdf-submissions/staging-file/${encodeURIComponent(stagingId)}`,
          { headers: { Authorization: `Bearer ${idToken}` } }
        );
        if (!res.ok) return;
        const blob = await res.blob();
        if (stagedBlobUrlRef.current) {
          URL.revokeObjectURL(stagedBlobUrlRef.current);
        }
        const blobUrl = URL.createObjectURL(blob);
        stagedBlobUrlRef.current = blobUrl;
        setCurrentPdfPath(blobUrl);
        setCurrentPdfName(pdfName || 'अस्थायी कागजात.pdf');
        setCurrentPdfPage('1');
        setCurrentPdfHighlight('');
        setPdfViewerOpen(true);
      } catch {
        // Ignore transient preview failure
      }
    },
    [currentUser]
  );

  // Switch to All Docs table with specific doc filtered
  const handleSelectDocFromDirectory = (filename: string) => {
    warmPdfShardOnDemand(filename);
    setSelectedDocFilter(filename);
    switchTab('all');
  };

  // Switch to MD + PDF Sync Dual View with a specific document
  const handleOpenInMdSync = (filename: string, page: string = '1') => {
    if (activeTab !== 'md-sync') {
      setMdSyncReturnTab(activeTab);
    }
    setMdSyncDoc(filename);
    setMdSyncPage(page);
    switchTab('md-sync');
  };

  // Switch to Compare View with optional initial row
  const handleOpenCompare = useCallback((row?: LegalRow) => {
    if (row) setCompareInitialRow(row);
    switchTab('compare');
  }, [switchTab]);

  // Open Gemini PDF Summary modal
  const handleOpenPdfSummary = (docPath: string, page: string = '') => {
    warmPdfShardOnDemand(docPath);
    setSummaryDocPath(docPath);
    setSummaryPage(page);
    setPdfSummaryOpen(true);
  };

  const handleOpenChatWithContext = useCallback((ctx?: ActiveChatContext | null) => {
    if (ctx) setChatContext(ctx);
    setChatInitialTab('chat');
    setChatOpen(true);
  }, []);

  const handleOpenSearchGrounding = useCallback((query: string, contextTitle?: string) => {
    if (contextTitle) {
      setChatContext({ pdfName: contextTitle });
    }
    setChatInitialSearchQuery(query);
    setChatInitialTab('search');
    setChatOpen(true);
  }, []);

  const [exportingFormat, setExportingFormat] = useState<'' | 'excel' | 'csv' | 'json'>('');

  // Exports (Owner/Admin only) — dynamically loaded to keep xlsx out of initial bundle
  const handleExportExcelAll = async (customRows?: LegalRow[]) => {
    if (!isAdminOrOwner || exportingFormat) return;
    setExportingFormat('excel');
    try {
      const { exportToExcel } = await import('./utils/exportUtils');
      const target = customRows || allRows;
      exportToExcel(target, 'Nepal_Legal_All_PDFs_10_Columns.xlsx');
      showDownloadToast(`${toDevaDigits(target.length)} रेकर्ड डाउनलोड भयो (Excel)`);
    } finally {
      setExportingFormat('');
    }
  };

  const handleExportCsvAll = async (customRows?: LegalRow[]) => {
    if (!isAdminOrOwner || exportingFormat) return;
    setExportingFormat('csv');
    try {
      const { exportToCsv } = await import('./utils/exportUtils');
      const target = customRows || allRows;
      exportToCsv(target, 'Nepal_Legal_All_PDFs_10_Columns.csv');
      showDownloadToast(`${toDevaDigits(target.length)} रेकर्ड डाउनलोड भयो (CSV)`);
    } finally {
      setExportingFormat('');
    }
  };

  const handleExportJsonAll = async () => {
    if (!isAdminOrOwner || exportingFormat) return;
    setExportingFormat('json');
    try {
      const { exportToJson } = await import('./utils/exportUtils');
      exportToJson(allRows, 'Nepal_Legal_All_PDFs_Data.json');
      showDownloadToast(`${toDevaDigits(allRows.length)} रेकर्ड डाउनलोड भयो (JSON)`);
    } finally {
      setExportingFormat('');
    }
  };

  // Active folder config if a folder tab is selected
  const activeFolderConfig = useMemo(() => {
    return FOLDERS_CONFIG.find(f => f.id === activeTab);
  }, [activeTab]);
  const isVisualFolderView = useMemo(() => {
    return (
      FOLDERS_CONFIG.some(f => f.id === visualTab) ||
      visualTab === 'folder-13' ||
      visualTab === 'folder-14'
    );
  }, [visualTab]);
  const isTabTransitioning = visualTab !== activeTab;

  useEffect(() => {
    if (!isVisualFolderView) return;
    const rafId = window.requestAnimationFrame(() => {
      updateFolderStripScroll();
      const el = folderStripRef.current;
      const activeBtn = el?.querySelector<HTMLElement>(`[data-folder-tab="${visualTab}"]`);
      if (activeBtn) {
        activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
    });
    window.addEventListener('resize', updateFolderStripScroll);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateFolderStripScroll);
    };
  }, [isVisualFolderView, visualTab, updateFolderStripScroll]);

  const getVoiceActiveContext = useCallback((transcript?: string, includeCloudHints = false) => {
    const mdDocObj = mdSyncDoc ? documents.find(d => d.filename === mdSyncDoc) : undefined;
    const activeModalRec = activeModalRow
      ? findBestDafaRecordForRow(activeModalRow, cachedDafaMap) ||
        cachedDafaMap.get(buildDafaSummaryDocId(activeModalRow))
      : undefined;
    const activeRowSummary = activeModalRow && activeModalRec
      ? buildSectionSpokenNepali({
          pdfName: activeModalRow.pdf_name,
          pdfPath: activeModalRow.pdf_path,
          folderName: activeModalRow.folder_name,
          recordType: activeModalRow.type,
          sectionId: getDisplaySectionId(activeModalRow) || activeModalRow.section_id,
          anusuchiId: activeModalRow.anusuchi_id,
          titleName:
            getDisplaySectionTitle(activeModalRow) ||
            activeModalRow.title_name ||
            activeModalRow.anusuchi_title,
          isAnusuchi: isAnusuchiRow(activeModalRow),
          summaryNepali: activeModalRec.summaryNepali,
          updafaSummary: activeModalRec.updafaSummary,
          updafaItems: activeModalRec.updafaItems,
          keyObligations: activeModalRec.keyObligations,
          includeDocNamePrefix: true,
        })
      : '';

    const matchedRowSnippets: string[] = [];
    let dedupAvailableDocs: Array<{
      filename: string;
      path: string;
      folderId: string;
      folderName: string;
    }> = [];

    if (includeCloudHints) {
      const cleanTranscript = (transcript || '').trim();
      if (cleanTranscript) {
        const { docGroups } = groupPortalSearchMatchesByDocument(
          cleanTranscript,
          {
            allRows,
            documents,
            cachedDafaMap,
            cachedPdfSummaries,
          },
          6
        );

        for (const grp of docGroups.slice(0, 5)) {
          for (const { row: r, rec } of grp.sections.slice(0, 2)) {
            const isAnu = isAnusuchiRow(r);
            const isConst = /संविधान|संबिधान|constitution/i.test(
              `${r.pdf_name || ''} ${r.pdf_path || ''} ${r.folder_name || ''}`
            );
            const secUnit = isConst ? 'धारा' : r.type || 'दफा';
            const secId = isAnu ? r.anusuchi_id || 'अनुसूची' : `${secUnit} ${r.section_id || ''}`.trim();
            const secTitle = (
              isAnu ? r.anusuchi_title || r.title_name : r.title_name || r.anusuchi_title || ''
            ).trim();
            const secLabel = `${secId}${secTitle ? ` — ${secTitle}` : ''}`.trim();
            const pg = r.title_page || r.anusuchi_print_page || '1';
            const updafaLines = Array.isArray(rec?.updafaItems)
              ? rec.updafaItems
                  .map(u => `${u.label || ''} ${u.title || ''}: ${u.summaryNepali || ''}`.trim())
                  .filter(Boolean)
              : [];
            const rawSum =
              [
                rec?.summaryNepali || '',
                updafaLines.length > 0 ? '' : rec?.updafaSummary || '',
                ...updafaLines,
                ...(rec?.keyObligations || []),
              ]
                .filter(Boolean)
                .join(' | ') ||
              buildRowSummarySearchText(rec) ||
              'शीर्षक विवरण उपलब्ध छ।';
            matchedRowSnippets.push(
              `[${grp.folderName || r.folder_name} -> ${grp.cleanTitle}, पृ.${pg}] ${secLabel}: ${rawSum.replace(/\s+/g, ' ').trim().slice(0, 1200)}`
            );
          }
        }
      }

      const primaryKeys = new Set<string>();
      for (const d of documents) {
        if (!isLinkingCompendiumFolder(d.folderId || d.folderName || d.path)) {
          const k = canonicalDedupDocKey(d.filename || d.path);
          if (k) primaryKeys.add(k);
        }
      }
      const seenDocIndexKeys = new Set<string>();
      dedupAvailableDocs = documents
        .filter(d => {
          const k = canonicalDedupDocKey(d.filename || d.path);
          if (!k) return true;
          const isLink = isLinkingCompendiumFolder(d.folderId || d.folderName || d.path);
          if (isLink && primaryKeys.has(k)) return false;
          if (seenDocIndexKeys.has(k)) return false;
          seenDocIndexKeys.add(k);
          return true;
        })
        .map(d => ({
          filename: d.filename,
          path: d.path,
          folderId: d.folderId,
          folderName: d.folderName,
        }));
    }

    return {
      activeTab,
      activeFolderName:
        activeTab === 'folder-13'
          ? '१३. जिल्ला समिति पुर्जा बाँड्ने प्रक्रिया'
          : activeTab === 'folder-14'
          ? '१४. हालसाविक गर्ने प्रक्रिया'
          : activeFolderConfig?.folderName || activeTab,
      pdfViewerOpen,
      pdfPath: pdfViewerOpen ? currentPdfPath : activeTab === 'md-sync' ? mdDocObj?.path || '' : '',
      pdfName: pdfViewerOpen ? currentPdfName : activeTab === 'md-sync' ? mdSyncDoc : '',
      page: pdfViewerOpen ? String(livePdfPage) : activeTab === 'md-sync' ? mdSyncPage : '1',
      sectionLabel: activeModalRow
        ? activeModalRow.section_id || activeModalRow.anusuchi_id || activeModalRow.title_name
        : '',
      activeRowSummary,
      matchedRowSnippets,
      mdSyncDoc,
      mdSyncPage,
      availableDocs: dedupAvailableDocs,
    };
  }, [
    activeTab,
    activeFolderConfig,
    pdfViewerOpen,
    currentPdfPath,
    currentPdfName,
    livePdfPage,
    activeModalRow,
    mdSyncDoc,
    mdSyncPage,
    documents,
    allRows,
    cachedDafaMap,
    cachedPdfSummaries,
  ]);

  const handleExecuteVoiceAction = useCallback(
    (payload: VoiceActionPayload) => {
      const { action, params, matchedPdfPath, matchedPage, matchedRow } = payload;

      const resolveTargetDoc = () => {
        if (matchedPdfPath) {
          const exact = documents.find(d => d.path === matchedPdfPath);
          if (exact) return exact;
        }
        if (params?.pdfPath) {
          const exact = documents.find(d => d.path === params.pdfPath);
          if (exact) return exact;
        }
        const rawQ = (params?.pdfQuery || '').trim();
        if (!rawQ) return undefined;

        const qNorm = normalizeSearchText(rawQ);
        const qFolded = foldNepaliPhonetic(qNorm);
        const prepared = prepareLegalQuery(rawQ);
        const tokens = Array.from(
          new Set([
            ...prepared.parsed.docHintTokens,
            ...prepared.parsed.topicTokens,
            ...qNorm.split(' ').filter(Boolean),
          ])
        );

        let bestDoc: DocumentSummary | undefined;
        let bestScore = 0;

        for (const d of documents) {
          const fileNorm = normalizeSearchText(d.filename);
          const folderNorm = normalizeSearchText(d.folderName);
          const fileFolded = foldNepaliPhonetic(fileNorm);
          const folderFolded = foldNepaliPhonetic(folderNorm);

          let score = 0;
          if (qNorm && fileNorm.includes(qNorm)) score += 200;
          else if (qFolded && fileFolded.includes(qFolded)) score += 160;
          if (qNorm && folderNorm.includes(qNorm)) score += 80;
          else if (qFolded && folderFolded.includes(qFolded)) score += 60;

          for (const tok of tokens) {
            const fTok = foldNepaliPhonetic(tok);
            const rTok = /^[a-z]+$/i.test(tok) ? canonicalizeRomanToken(tok) : '';
            if (fileNorm.includes(tok) || (fTok && fileFolded.includes(fTok))) {
              score += 50;
            } else if (folderNorm.includes(tok) || (fTok && folderFolded.includes(fTok))) {
              score += 20;
            } else if (rTok && (fileFolded.includes(rTok) || folderFolded.includes(rTok))) {
              score += 15;
            }
          }

          if (score > bestScore) {
            bestScore = score;
            bestDoc = d;
          }
        }

        return bestScore > 0 ? bestDoc : undefined;
      };

      const resolveTargetRow = (targetDoc?: DocumentSummary): LegalRow | undefined => {
        if (matchedRow) return matchedRow;
        const targetPath = targetDoc?.path || matchedPdfPath || params?.pdfPath || '';
        if (!targetPath) return undefined;
        const docRows = allRows.filter(r => r.pdf_path === targetPath);
        if (docRows.length === 0) return undefined;
        const wantedPg = (matchedPage || params?.page || '').trim();
        if (wantedPg) {
          const byPage = docRows.find(
            r =>
              (r.title_page || '').trim() === wantedPg ||
              (r.anusuchi_print_page || '').trim() === wantedPg
          );
          if (byPage) return byPage;
        }
        return docRows[0];
      };

      if (action === 'close_viewer') {
        setPdfViewerOpen(false);
        setActiveModalRow(null);
        setPdfSummaryOpen(false);
        return;
      }

      if (action === 'open_folder') {
        setPdfViewerOpen(false);
        const tabCandidate = (params?.folderTabId || '').trim();
        const validSpecial = ['all', 'md-sync', 'compare', 'upload', 'folder-13', 'folder-14'];
        if (
          validSpecial.includes(tabCandidate) ||
          FOLDERS_CONFIG.some(f => f.id === tabCandidate)
        ) {
          switchTab(tabCandidate);
          return;
        }
        const fId = (params?.folderId || '').trim();
        if (fId === '१३' || fId === '१३.' || fId === '13') {
          switchTab('folder-13');
          return;
        }
        if (fId === '१४' || fId === '१४.' || fId === '14') {
          switchTab('folder-14');
          return;
        }
        const found = FOLDERS_CONFIG.find(
          f => f.folderId === fId || f.folderId === `${fId}.` || f.id === `folder-${fId}`
        );
        if (found) {
          switchTab(found.id);
        }
        return;
      }

      if (action === 'open_summary') {
        const targetDoc = resolveTargetDoc();
        const targetPath = targetDoc?.path || currentPdfPath || documents[0]?.path || '';
        if (targetPath) {
          handleOpenPdfSummary(targetPath, params?.page || '');
        }
        return;
      }

      if (
        action === 'ask_question' ||
        action === 'search_dafa' ||
        action === 'explain_current'
      ) {
        // Voice Q&A and section lookup replies stay cleanly inside the Voice HUD Box
        // without switching to or highlighting the 10-column master table.
        return;
      }

      if (action === 'open_pdf' || action === 'read_pdf') {
        const targetDoc = resolveTargetDoc();
        const targetRow = resolveTargetRow(targetDoc);

        if (targetRow) {
          const isSchedule = isAnusuchiRow(targetRow);
          const exactRowPage = isSchedule
            ? targetRow.anusuchi_print_page || targetRow.title_page || matchedPage || '1'
            : targetRow.title_page || targetRow.anusuchi_print_page || matchedPage || '1';
          const highlightHint =
            [getDisplaySectionId(targetRow), getDisplaySectionTitle(targetRow)]
              .filter(Boolean)
              .join(' ') ||
            [targetRow.anusuchi_id, targetRow.anusuchi_title].filter(Boolean).join(' ') ||
            params?.sectionQuery ||
            '';

          if (action !== 'read_pdf' || !pdfViewerOpen || targetRow.pdf_path !== currentPdfPath) {
            handleOpenPdf(targetRow.pdf_path, exactRowPage, highlightHint);
          }
          return;
        }

        if (targetDoc) {
          const pg = matchedPage || params?.page || '1';
          if (action !== 'read_pdf' || !pdfViewerOpen || targetDoc.path !== currentPdfPath) {
            handleOpenPdf(targetDoc.path, pg, params?.sectionQuery || '');
          }
        }
      }
    },
    [documents, allRows, pdfViewerOpen, currentPdfPath, switchTab]
  );

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans">
      {/* Top Navbar */}
      <Navbar
        totalRows={allRows.length}
        totalDocs={documents.length}
        isAdminOrOwner={isAdminOrOwner}
        isOwner={isOwner}
        ownerEmailHint={ownerInfo.ownerEmailHint}
        ownerSource={ownerInfo.ownerSource}
        onExportExcel={() => handleExportExcelAll()}
        onExportCsv={() => handleExportCsvAll()}
        onExportJson={handleExportJsonAll}
        exportingFormat={exportingFormat}
        onOpenPdfSummary={() => handleOpenPdfSummary('pdfs/१. नेपालको संबिधान र मुलुकी संहिता/१.१. नेपालको संविधान (दोस्रो संशोधन २०७७) २०७२, २०७७-०३-०४.pdf')}
        onOpenReportTools={() => handleOpenReportTools({ tab: 'analyze' })}
        onOpenLegalChat={() => {
          setChatInitialTab('chat');
          setChatOpen(true);
        }}
        onOpenMasterHub={isAdminOrOwner ? () => setMasterHubOpen(true) : undefined}
        cachedCount={cachedPdfSummaries.length + cachedDafaSummaries.length}
        pendingSubmissions={pendingSubmissionsList}
        newOfficialPdfs={newOfficialPdfsList}
        githubDiffs={effectiveGithubDiffs}
        onOpenAdminSubWindow={handleOpenAdminSubWindow}
        onMarkOfficialSeen={() => void handleMarkOfficialSeen()}
        currentUser={currentUser}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onRefreshRole={handleRefreshAuthRole}
      />

      {/* Auth Sign-In Error Banner (e.g. unauthorized-domain on Vercel or popup blocked) */}
      {authErrorMessage && (
        <div className="bg-rose-950 text-rose-100 border-b border-rose-800 px-4 py-2.5 text-xs">
          <div className="max-w-7xl mx-auto flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-bold text-amber-300">Google Sign-In त्रुटि</div>
              <div className="text-rose-100 leading-relaxed">{authErrorMessage}</div>
            </div>
            <button
              type="button"
              onClick={() => setAuthErrorMessage('')}
              className="text-rose-300 hover:text-white shrink-0 p-1 cursor-pointer"
              aria-label="Close sign-in error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Instant Live Notification Banner for Admin/Owner on New PDF Arrival */}
      {isAdminOrOwner && liveToastAlert && (
        <div className="fixed top-16 right-4 z-50 max-w-sm w-[calc(100vw-2rem)] rounded-xl border border-rose-300 bg-slate-900 text-white p-3.5 shadow-2xl animate-in fade-in slide-in-from-top-3 duration-200">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center shrink-0 mt-0.5">
              <BellRing className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-xs font-bold text-amber-300">{liveToastAlert.title}</div>
              <div className="text-[11px] text-slate-200 line-clamp-2">
                {liveToastAlert.subtitle}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    handleOpenAdminSubWindow(liveToastAlert.targetSubWindow);
                    setLiveToastAlert(null);
                  }}
                  className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  तुरुन्त हेर्नुहोस्
                </button>
                <button
                  type="button"
                  onClick={() => setLiveToastAlert(null)}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                >
                  बन्द
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLiveToastAlert(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Global Unified "Now Speaking..." Stop Bar across Sabdakosh, Search Cards, Narrator & Voice */}
      {activeSpeech.isSpeaking && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-[min(94vw,28rem)] w-auto rounded-full border border-indigo-400/70 bg-slate-900/95 backdrop-blur-md text-white px-3.5 py-2 shadow-2xl flex items-center gap-2.5 text-xs"
        >
          <span className="w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center shrink-0">
            <Volume2 className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
          </span>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 block leading-none">
              बोलिरहेको छ (Now Speaking)
            </span>
            <span className="font-semibold text-white truncate block max-w-[14rem] sm:max-w-[18rem] leading-tight mt-0.5">
              {activeSpeech.label || 'कानुनी आवाज'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerTapHaptic('button');
              stopAllVoicePlayback();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] shrink-0 cursor-pointer whitespace-nowrap transition-colors"
            title="बोलिरहेको आवाज तुरुन्त रोक्नुहोस्"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>रोक्नुहोस्</span>
          </button>
        </div>
      )}

      {/* Inline Download Toast Confirmation */}
      {downloadToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[min(92vw,26rem)] rounded-xl border border-emerald-400 bg-emerald-950/95 text-white px-4 py-2.5 shadow-2xl flex items-center gap-2.5 text-xs font-semibold"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate">{downloadToast}</span>
          <button
            type="button"
            onClick={() => setDownloadToast('')}
            className="text-emerald-300 hover:text-white p-0.5 shrink-0 cursor-pointer"
            aria-label="बन्द गर्नुहोस्"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Official Source & Educational Notice directly beneath Portal Name */}
      <LegalDisclaimerNotice variant="full" />

      {/* Main Container */}
      <main
        className={`flex-1 w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 space-y-4 ${
          activeTab !== 'md-sync' && activeTab !== 'compare' ? 'max-w-[1440px]' : 'max-w-7xl'
        }`}
      >
        {/* Global Instant Dafa/Anusuchi-to-PDF Quick Finder */}
        <QuickFinderBar
          isAdminOrOwner={isAdminOrOwner}
          allRows={allRows}
          documents={documents}
          cachedDafaMap={cachedDafaMap}
          cachedPdfSummaries={cachedPdfSummaries}
          sabdakoshEntries={sabdakoshEntries}
          onOpenModal={handleOpenModal}
          onOpenPdf={handleOpenPdf}
          onOpenMdSync={handleOpenInMdSync}
          onOpenCompare={handleOpenCompare}
          onSummarizePdf={handleOpenPdfSummary}
          onOpenReportTools={seed => handleOpenReportTools(seed)}
          externalVoiceQuery={voiceSearchTrigger}
          onSelectFolderById={fId => {
            const found = FOLDERS_CONFIG.find(f => f.folderId === fId);
            if (found) switchTab(found.id);
          }}
        />

        {/* Clean Top Workspace Switcher (4 Primary Views) */}
        <div className="bg-white rounded-xl border border-slate-200 p-1.5 shadow-2xs flex flex-wrap sm:flex-nowrap gap-1">
          <button
            type="button"
            onClick={() => {
              if (!isVisualFolderView) switchTab('folder-1');
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg font-semibold text-xs sm:text-sm transition-colors cursor-pointer ${
              isVisualFolderView
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {isTabTransitioning && isVisualFolderView ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <BookOpen className="w-4 h-4" />
            )}
            <span>फोल्डर संग्रह (१–१३)</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('all')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg font-semibold text-xs sm:text-sm transition-colors cursor-pointer ${
              visualTab === 'all'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {isTabTransitioning && visualTab === 'all' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Database className="w-4 h-4" />
            )}
            <span>मास्टर तालिका</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('compare')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg font-semibold text-xs sm:text-sm transition-colors cursor-pointer ${
              visualTab === 'compare'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {isTabTransitioning && visualTab === 'compare' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <GitCompare className="w-4 h-4" />
            )}
            <span>तुलना दृश्य</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('upload')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg font-semibold text-xs sm:text-sm transition-colors cursor-pointer ${
              visualTab === 'upload'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {isTabTransitioning && visualTab === 'upload' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FilePlus2 className="w-4 h-4" />
            )}
            <span>PDF थप्नुहोस्</span>
          </button>

          {isAdminOrOwner && (
            <button
              type="button"
              onClick={() => switchTab('admin-folder')}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg font-semibold text-xs sm:text-sm transition-colors cursor-pointer ${
                visualTab === 'admin-folder'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100'
              }`}
            >
              {isTabTransitioning && visualTab === 'admin-folder' ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              )}
              <span>एडमिन फोल्डर</span>
              {(pendingSubmissionsCount + newOfficialPdfsList.length + effectiveGithubDiffs.length) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                  {toDevaDigits(pendingSubmissionsCount + newOfficialPdfsList.length + effectiveGithubDiffs.length)}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Compact Folder Selector Strip with Scroll Fade Cues & Nudge Arrows (Visible in Folder View) */}
        {isVisualFolderView && (
          <div className="relative bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            {folderScrollState.canLeft && (
              <div className="absolute inset-y-0 left-0 z-10 flex items-center bg-gradient-to-r from-white via-white/95 to-transparent pl-1.5 pr-4 pointer-events-none">
                <button
                  type="button"
                  aria-label="अघिल्ला फोल्डरहरू हेर्नुहोस्"
                  onClick={() => scrollFolderStripBy(-220)}
                  className="pointer-events-auto w-7 h-7 rounded-full bg-white border border-slate-300 shadow-sm hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer transition-transform active:scale-95"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}

            <div
              ref={folderStripRef}
              onScroll={updateFolderStripScroll}
              className="p-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth"
            >
              {FOLDERS_CONFIG.map(f => {
                const isSelected = visualTab === f.id;
                const fStat =
                  summaryCoverage.folderStatusByName.get(f.folderName) ||
                  summaryCoverage.folderStatusById.get(f.folderId);
                const totalDocs = fStat?.totalDocs || 0;
                const isDone = Boolean(fStat?.isFolderComplete);
                const isPdfDone = Boolean(fStat?.isPdfFolderComplete);
                const isDafaDone = Boolean(fStat?.isDafaFolderComplete);
                const pendingUpdafasCount = fStat?.pendingUpdafas || 0;
                return (
                  <button
                    type="button"
                    key={f.id}
                    data-folder-tab={f.id}
                    onClick={() => switchTab(f.id)}
                    title={
                      totalDocs > 0
                        ? `${f.folderName}: PDF ${toDevaDigits(fStat?.pdfReadyDocs || 0)}/${toDevaDigits(totalDocs)}${isPdfDone ? ' ✅' : ''} · दफा ${toDevaDigits(fStat?.cleanDafas || 0)}/${toDevaDigits(fStat?.totalRows || 0)}${isDafaDone ? ' ✅' : ''} · उपदफा ${toDevaDigits(fStat?.cleanUpdafas || 0)}/${toDevaDigits(fStat?.totalRows || 0)} (बाँकी: ${toDevaDigits(pendingUpdafasCount)})`
                        : f.folderName
                    }
                    className={`shrink-0 inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : isDone
                        ? 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 border border-emerald-200'
                        : isPdfDone || isDafaDone
                        ? 'bg-emerald-50/40 text-slate-800 hover:bg-emerald-50 border border-emerald-200/70'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    {isSelected && isTabTransitioning ? (
                      <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-300" />
                    ) : (isDone || isPdfDone || isDafaDone) && (
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected
                            ? 'text-emerald-400'
                            : isDone
                            ? 'text-emerald-600'
                            : 'text-emerald-500'
                        }`}
                      />
                    )}
                    <span>{f.shortLabel}</span>
                  </button>
                );
              })}
              <button
                type="button"
                data-folder-tab="folder-13"
                onClick={() => switchTab('folder-13')}
                title="जिल्ला समिति पुर्जा बाँड्ने प्रक्रिया — ४ कार्यप्रवाह, कानुन नबाझिने नियम र अनुसूची-११ चेकलिस्ट"
                className={`shrink-0 inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  visualTab === 'folder-13'
                    ? 'bg-slate-900 text-white'
                    : 'bg-amber-50 text-amber-950 hover:bg-amber-100 border border-amber-200'
                }`}
              >
                {visualTab === 'folder-13' && isTabTransitioning ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-300" />
                ) : (
                  <CheckCircle2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      visualTab === 'folder-13' ? 'text-amber-300' : 'text-amber-700'
                    }`}
                  />
                )}
                <span>१३. जिल्ला समिति पुर्जा बाँड्ने प्रक्रिया</span>
              </button>
              <button
                type="button"
                data-folder-tab="folder-14"
                onClick={() => switchTab('folder-14')}
                title="हालसाविक गर्ने प्रक्रिया — अमिन/सर्भेक्षक गाइड, निवेदन ढाँचा (अनुसूची-५६/५५/४६), भिडान तालिका र ऐन-नियम सुरक्षा"
                className={`shrink-0 inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  visualTab === 'folder-14'
                    ? 'bg-slate-900 text-white'
                    : 'bg-cyan-50 text-cyan-950 hover:bg-cyan-100 border border-cyan-200'
                }`}
              >
                {visualTab === 'folder-14' && isTabTransitioning ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-cyan-300" />
                ) : (
                  <CheckCircle2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      visualTab === 'folder-14' ? 'text-cyan-300' : 'text-cyan-700'
                    }`}
                  />
                )}
                <span>१४. हालसाविक गर्ने प्रक्रिया</span>
              </button>
            </div>

            {folderScrollState.canRight && (
              <div className="absolute inset-y-0 right-0 z-10 flex items-center bg-gradient-to-l from-white via-white/95 to-transparent pr-1.5 pl-5 pointer-events-none">
                <button
                  type="button"
                  aria-label="थप फोल्डरहरू (५–१४) हेर्नुहोस्"
                  onClick={() => scrollFolderStripBy(220)}
                  className="pointer-events-auto inline-flex items-center gap-0.5 px-2 h-7 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold shadow-sm cursor-pointer transition-transform active:scale-95"
                >
                  <span className="hidden sm:inline">थप</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Workspace Body + Optional Wide-Desktop Ad Sidebar (Slot #5) */}
        <div
          className={
            activeTab !== 'md-sync' && activeTab !== 'compare'
              ? 'min-[1360px]:flex min-[1360px]:items-start min-[1360px]:gap-6'
              : ''
          }
        >
          <div className="flex-1 min-w-0 space-y-4">
            {/* Ad Slot #1: Top Horizontal Leaderboard (728x90 / 320x100) */}
            <AdSlot slotId="top-leaderboard" />

            {/* Unified Folder Window: Consistently Renders ANY Selected Folder with Identical Interface & Master Table */}
        {activeFolderConfig && (
          <UnifiedFolderView
            key={activeFolderConfig.id}
            folderId={activeFolderConfig.folderId}
            folderName={activeFolderConfig.folderName}
            themeColor={activeFolderConfig.themeColor}
            description={activeFolderConfig.description}
            allRows={allRows}
            documents={documents}
            cachedDafaMap={cachedDafaMap}
            cachedPdfSummaries={cachedPdfSummaries}
            sabdakoshEntries={sabdakoshEntries}
            docStatusByPath={summaryCoverage.docStatusByPath}
            folderStatus={
              summaryCoverage.folderStatusByName.get(activeFolderConfig.folderName) ||
              summaryCoverage.folderStatusById.get(activeFolderConfig.folderId)
            }
            onOpenPdf={handleOpenPdf}
            onOpenMdSync={handleOpenInMdSync}
            onOpenModal={handleOpenModal}
            onOpenCompare={handleOpenCompare}
            onSummarizePdf={handleOpenPdfSummary}
            onOpenPurjaPrakriya={() => switchTab('folder-13')}
            onOpenHalsabikPrakriya={() => switchTab('folder-14')}
            isAdminOrOwner={isAdminOrOwner}
            onOpenExternalAiModal={handleOpenExternalAiModal}
          />
        )}

        {/* Folder 13: District Committee Lalpurja Distribution Guided Workflow */}
        {activeTab === 'folder-13' && (
          <ErrorBoundary sectionLabel="पुर्जा बाँड्ने प्रक्रिया" onReset={() => switchTab('folder-1')}>
            <Suspense fallback={<LazyViewFallback />}>
              <JillaSamitiPurjaPrakriyaView
                allRows={allRows}
                documents={documents}
                cachedDafaMap={cachedDafaMap}
                onOpenPdf={handleOpenPdf}
                onOpenMdSync={handleOpenInMdSync}
                onOpenModal={handleOpenModal}
                onJumpToFolder={folderId => switchTab(folderId)}
                isAdminOrOwner={isAdminOrOwner}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Folder 14: Amin / Surveyor Halsabik Guided Workflow */}
        {activeTab === 'folder-14' && (
          <ErrorBoundary sectionLabel="हालसाविक प्रक्रिया" onReset={() => switchTab('folder-1')}>
            <Suspense fallback={<LazyViewFallback />}>
              <HalsabikPrakriyaView
                allRows={allRows}
                documents={documents}
                cachedDafaMap={cachedDafaMap}
                onOpenPdf={handleOpenPdf}
                onOpenMdSync={handleOpenInMdSync}
                onOpenModal={handleOpenModal}
                onJumpToFolder={folderId => switchTab(folderId)}
                isAdminOrOwner={isAdminOrOwner}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Master 10-Column Table across ALL Folders */}
        {activeTab === 'all' && (
          <ErrorBoundary sectionLabel="मास्टर तालिका" onReset={() => switchTab('folder-1')}>
            <Suspense fallback={<LazyViewFallback />}>
              <TenColumnTable
                rows={allRows}
                documents={documents}
                cachedDafaMap={cachedDafaMap}
                isAdminOrOwner={isAdminOrOwner}
                onOpenModal={r => handleOpenModal(r, allRows)}
                onOpenPdf={handleOpenPdf}
                onOpenMdSync={handleOpenInMdSync}
                onSummarizePdf={handleOpenPdfSummary}
                selectedDocFilter={selectedDocFilter}
                onClearDocFilter={() => setSelectedDocFilter('all')}
                onExportExcel={filtered => void handleExportExcelAll(filtered)}
                onExportCsv={filtered => void handleExportCsvAll(filtered)}
                highlightedRowKey={highlightedVoiceRow?.key || ''}
                highlightedRowSeq={highlightedVoiceRow?.seq || 0}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Markdown Reader & Synchronized PDF Dual View (launched inline from folder/table/row) */}
        {activeTab === 'md-sync' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => switchTab(mdSyncReturnTab || 'folder-1')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold shadow-2xs cursor-pointer"
              >
                <span>
                  {mdSyncReturnTab === 'all' ? '← मास्टर तालिकामा फर्कनुहोस्' : '← फोल्डरमा फर्कनुहोस्'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => switchTab('all')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                <span>मास्टर तालिका</span>
              </button>
            </div>
            <ErrorBoundary sectionLabel="MD + PDF सिंक" onReset={() => switchTab('folder-1')}>
              <Suspense fallback={<LazyViewFallback />}>
                <MarkdownPdfSyncView
                  documents={documents}
                  allRows={allRows}
                  initialDocFilename={mdSyncDoc}
                  initialPage={mdSyncPage}
                  suspended={pdfViewerOpen}
                  isAdminOrOwner={isAdminOrOwner}
                  cachedDafaMap={cachedDafaMap}
                  onOpen10ColumnTable={handleSelectDocFromDirectory}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}

        {/* Side-by-Side Compare View */}
        {activeTab === 'compare' && (
          <ErrorBoundary sectionLabel="तुलना दृश्य" onReset={() => switchTab('folder-1')}>
            <Suspense fallback={<LazyViewFallback />}>
              <CompareView
                isAdminOrOwner={isAdminOrOwner}
                documents={documents}
                allRows={allRows}
                cachedDafaMap={cachedDafaMap}
                initialLeftRow={compareInitialRow}
                onOpenPdf={handleOpenPdf}
                onOpenModal={handleOpenModal}
              />
            </Suspense>
          </ErrorBoundary>
        )}

            {/* PDF Upload Tab (Replaces Directory) */}
            {activeTab === 'upload' && (
              <ErrorBoundary sectionLabel="PDF थप्नुहोस्" onReset={() => switchTab('folder-1')}>
                <Suspense fallback={<LazyViewFallback />}>
                  <PdfUploadView
                    folders={FOLDERS_CONFIG}
                    documents={documents}
                    currentUser={currentUser}
                    onSignIn={handleSignIn}
                    submissions={submissions}
                    onSubmissionCreated={handleSubmissionCreated}
                    onPreviewStagedPdf={(stagingId, pdfName) =>
                      void handlePreviewStagedPdf(stagingId, pdfName)
                    }
                    onOpenApprovedPdf={pdfPath => handleOpenPdf(pdfPath, '1')}
                  />
                </Suspense>
              </ErrorBoundary>
            )}

            {/* Dedicated Owner/Admin Folder Window (मास्टर स्टोर, नयाँ संस्करण, नयाँ थप PDF) */}
            {activeTab === 'admin-folder' && isAdminOrOwner && currentUser && (
              <ErrorBoundary sectionLabel="एडमिन फोल्डर" onReset={() => switchTab('folder-1')}>
                <Suspense fallback={<LazyViewFallback />}>
                  <AdminFolderView
                  currentUser={currentUser}
                  folders={FOLDERS_CONFIG}
                  documents={documents}
                  summaryCoverage={summaryCoverage}
                  cachedPdfCount={cachedPdfSummaries.length}
                  cachedDafaCount={cachedDafaSummaries.length}
                  rawFirestorePdfCount={rawFirestorePdfSummaries.length}
                  rawFirestoreDafaCount={rawFirestoreDafaSummaries.length}
                  seedPdfCount={repairedPdfs.length}
                  seedDafaCount={repairedDafas.length}
                  syncingToFirestore={syncingToFirestore}
                  firestoreSyncStatus={firestoreSyncStatus}
                  onSyncAllSeedToFirestore={handleSyncAllSeedToFirestore}
                  recoveringFromFirestore={recoveringFromFirestore}
                  onRecoverFromFirestore={handleRecoverFromFirestore}
                  submissions={submissions}
                  activeSubWindow={adminSubWindow}
                  onSubWindowChange={setAdminSubWindow}
                  officialMonitor={officialMonitor}
                  checkingOfficial={checkingOfficial}
                  autoMonitorOfficial={autoMonitorOfficial}
                  onToggleAutoMonitorOfficial={setAutoMonitorOfficial}
                  onCheckOfficialNow={() => void checkOfficialSourcesNow()}
                  onMarkOfficialSeen={() => void handleMarkOfficialSeen()}
                  onGoToUploadTab={() => switchTab('upload')}
                  githubDiffs={effectiveGithubDiffs}
                  githubRepoInfo={githubRepoInfo}
                  githubScanError={githubScanError}
                  githubScanWarning={githubScanWarning}
                  githubHasToken={githubHasToken}
                  githubTokenSourceVar={githubTokenSourceVar}
                  githubAuthLogin={githubAuthLogin}
                  githubPublicRepos={githubPublicRepos}
                  scanningGithub={scanningGithub}
                  onScanGithubNow={() => void scanGithubNow()}
                  onSaveGithubRepoConfig={handleSaveGithubRepoConfig}
                  onSyncGithubPdf={handleSyncGithubPdf}
                  onSyncAllGithubPdfs={handleSyncAllGithubPdfs}
                  onDismissGithubDiff={handleDismissGithubDiff}
                  repoManagedDocs={approvedUploads}
                  onRepoDocAddedOrUpdated={handleRepoDocAddedOrUpdated}
                  onRepoDocRemoved={handleRepoDocRemoved}
                  onOpenExternalAiModal={handleOpenExternalAiModal}
                  onRefreshSubmissions={async () => {
                    await refreshSubmissionsAndApproved();
                  }}
                  onSubmissionUpdated={handleSubmissionUpdated}
                  onApprovedAdded={handleApprovedAdded}
                  onOpenMasterHubModal={() => setMasterHubOpen(true)}
                  onPreviewStagedPdf={(stagingId, pdfName) =>
                    void handlePreviewStagedPdf(stagingId, pdfName)
                  }
                  onOpenApprovedPdf={pdfPath => handleOpenPdf(pdfPath, '1')}
                  isOwner={isOwner}
                  ownerInfo={ownerInfo}
                  onRefreshSummaryStore={async (force = true) => {
                    await refreshMasterStore(force);
                  }}
                  onScanUpdafaInventory={handleScanUpdafaInventory}
                  scanningUpdafaInventory={scanningUpdafaInventory}
                  batchProgress={batchProgress}
                  onCancelBatchOperation={handleCancelBatchOperation}
                  sabdakoshEntries={sabdakoshEntries}
                  onRefreshSabdakosh={async (force = true) => {
                    await refreshMasterStore(force);
                  }}
                  allRows={allRows}
                  cachedDafaMap={cachedDafaMap}
                  cachedPdfSummaries={cachedPdfSummaries}
                />
                </Suspense>
              </ErrorBoundary>
            )}

            {/* Ad Slots #3 & #4: Balanced Bottom Rectangles (336x280 / 300x250) above Footer */}
            <div className="pt-2 grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl mx-auto">
              <AdSlot slotId="bottom-rect-primary" />
              <AdSlot slotId="bottom-rect-secondary" />
            </div>
          </div>

          {/* Ad Slot #5: Sticky Right Sidebar (300x600) on >=1360px Desktop (hidden in dual-pane views) */}
          {activeTab !== 'md-sync' && activeTab !== 'compare' && (
            <div className="hidden min-[1360px]:block w-[300px] shrink-0 sticky top-20 self-start">
              <AdSlot slotId="desktop-sidebar" />
            </div>
          )}
        </div>
      </main>

      {/* 10-Column Modal Inspector */}
      {activeModalRow && (
        <Suspense fallback={null}>
          <TenColumnModal
            row={activeModalRow}
            allRows={allRows}
            isOpen={true}
            onClose={() => {
              setActiveModalRow(null);
              notifyUiClose('modal-row');
            }}
            onPrev={handlePrevModalRow}
            onNext={handleNextModalRow}
            hasPrev={modalRowIndex > 0}
            hasNext={modalRowIndex < activeRowsContext.length - 1}
            onOpenPdfViewer={handleOpenPdf}
            cachedDafaMap={cachedDafaMap}
            currentUser={currentUser}
            isAdminOrOwner={isAdminOrOwner}
            isOwner={isOwner}
            onSignIn={handleSignIn}
            onDafaSaved={handleDafasSaved}
            onDafaDeleted={handleDafaDeleted}
            onCompareRow={row => {
              setActiveModalRow(null);
              notifyUiClose('modal-row');
              handleOpenCompare(row);
            }}
            onAskInChat={ctx => {
              setActiveModalRow(null);
              notifyUiClose('modal-row');
              handleOpenChatWithContext(ctx);
            }}
          />
        </Suspense>
      )}

      {/* Embedded PDF Page Verifier Modal */}
      {pdfViewerOpen && (
        <ErrorBoundary sectionLabel="PDF दर्शक" onReset={() => setPdfViewerOpen(false)}>
        <Suspense fallback={null}>
          <PdfViewerModal
            isOpen={true}
            onClose={() => {
              setPdfViewerOpen(false);
              notifyUiClose('pdf-viewer');
            }}
            pdfPath={currentPdfPath}
            pdfName={currentPdfName}
            targetPage={currentPdfPage}
            highlightText={currentPdfHighlight}
            isAdminOrOwner={isAdminOrOwner}
            allRows={allRows}
            cachedDafaMap={cachedDafaMap}
            onPageChange={setLivePdfPage}
            onOpenReportForPdf={(pPath, pName, pg) => {
              setPdfViewerOpen(false);
              notifyUiClose('pdf-viewer');
              handleOpenReportTools({
                tab: 'report',
                topic: `${pName} (पृष्ठ ${toDeva(pg)}) सम्बन्धी कानुनी विश्लेषण`,
                factsOrNotes: `सन्दर्भ दस्तावेज: ${pName} (${pPath}), पृष्ठ ${toDeva(pg)}`,
              });
            }}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Gemini AI PDF Summary Modal */}
      {pdfSummaryOpen && (
        <ErrorBoundary sectionLabel="दस्तावेज सारांश" onReset={() => setPdfSummaryOpen(false)}>
        <Suspense fallback={null}>
          <PdfSummaryModal
            isOpen={true}
            onClose={() => {
              setPdfSummaryOpen(false);
              notifyUiClose('pdf-summary');
            }}
            documents={documents}
            cachedPdfSummaries={cachedPdfSummaries}
            defaultDocPath={summaryDocPath}
            defaultPage={summaryPage}
            currentUser={currentUser}
            isAdminOrOwner={isAdminOrOwner}
            isOwner={isOwner}
            onSignIn={handleSignIn}
            onSummarySaved={handlePdfSaved}
            onSummariesSaved={handlePdfsSaved}
            onSummaryDeleted={handlePdfDeleted}
            onOpenPdf={handleOpenPdf}
            onOpenMdSync={handleOpenInMdSync}
            onAskInChat={ctx => {
              setPdfSummaryOpen(false);
              notifyUiClose('pdf-summary');
              handleOpenChatWithContext(ctx);
            }}
            onSearchUpdates={(query, title) => {
              setPdfSummaryOpen(false);
              notifyUiClose('pdf-summary');
              handleOpenSearchGrounding(query, title);
            }}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Master Summary Store & Batch Generator Hub (Owner/Admin only) */}
      {isAdminOrOwner && masterHubOpen && (
        <ErrorBoundary sectionLabel="मास्टर सारांश केन्द्र" onReset={() => setMasterHubOpen(false)}>
        <Suspense fallback={null}>
          <MasterSummaryHubModal
            isOpen={true}
            onClose={() => {
              setMasterHubOpen(false);
              notifyUiClose('master-hub');
            }}
            documents={documents}
            allRows={allRows}
            currentUser={currentUser}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            cachedPdfSummaries={cachedPdfSummaries}
            cachedDafaSummaries={cachedDafaSummaries}
            rawFirestorePdfSummaries={rawFirestorePdfSummaries}
            rawFirestoreDafaSummaries={rawFirestoreDafaSummaries}
            onRefreshStore={refreshMasterStore}
            onPdfSaved={handlePdfSaved}
            onPdfsSaved={handlePdfsSaved}
            onDafasSaved={handleDafasSaved}
            onPdfDeleted={handlePdfDeleted}
            onDafaDeleted={handleDafaDeleted}
            isOwner={isOwner}
            isAdminOrOwner={isAdminOrOwner}
            onRowsSaved={handleExternalAiRowsSaved}
            updafaInventory={updafaInventory}
            onScanUpdafaInventory={handleScanUpdafaInventory}
            scanningUpdafaInventory={scanningUpdafaInventory}
            onOpenExternalAiModal={handleOpenExternalAiModal}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Privacy Policy & Terms of Use Modals */}
      {privacyOpen && (
        <Suspense fallback={null}>
          <PrivacyPolicyModal
            isOpen={true}
            onClose={() => {
              setPrivacyOpen(false);
              notifyUiClose('privacy');
            }}
          />
        </Suspense>
      )}
      {termsOpen && (
        <Suspense fallback={null}>
          <TermsOfUseModal
            isOpen={true}
            onClose={() => {
              setTermsOpen(false);
              notifyUiClose('terms');
            }}
          />
        </Suspense>
      )}

      {/* External AI Prompt Studio + 10-Column JSON Importer */}
      {externalAiModalOpen && (
        <Suspense fallback={null}>
          <ExternalAiPromptModal
            key={`${externalAiTarget?.pdfPath || ''}:${externalAiTarget?.pdfName || ''}:${externalAiTarget?.sourceUrl || ''}`}
            isOpen={true}
            onClose={() => {
              setExternalAiModalOpen(false);
              notifyUiClose('ext-ai');
            }}
            target={externalAiTarget}
            currentUser={currentUser}
            documents={documents}
            allRows={allRows}
            cachedDafaSummaries={cachedDafaSummaries}
            updafaInventory={updafaInventory}
            onRowsSaved={handleExternalAiRowsSaved}
            onDafasSaved={handleDafasSaved}
            onPdfSaved={handlePdfsSaved}
            isAdminOrOwner={isAdminOrOwner}
          />
        </Suspense>
      )}

      {/* Legal Document Analyzer, Cross-Check & Structured Report Builder */}
      {reportToolsOpen && (
        <Suspense fallback={null}>
          <LegalReportAndAnalyzerModal
            isOpen={true}
            isAdminOrOwner={isAdminOrOwner}
            onClose={() => {
              setReportToolsOpen(false);
              notifyUiClose('report-tools');
            }}
            allRows={allRows}
            documents={documents}
            cachedDafaMap={cachedDafaMap}
            cachedPdfSummaries={cachedPdfSummaries}
            onOpenPdf={handleOpenPdf}
            initialSeed={reportToolsSeed}
          />
        </Suspense>
      )}

      {/* Multi-turn Legal Chatbot & Local/Google Search Drawer */}
      {(chatOpen || chatHasOpened) && (
        <ErrorBoundary sectionLabel="कानुनी सहायक च्याट" onReset={() => setChatOpen(false)}>
        <Suspense fallback={null}>
          <LegalChatbotDrawer
            isOpen={chatOpen}
            initialTab={chatInitialTab}
            initialSearchQuery={chatInitialSearchQuery}
            activeContext={chatContext}
            onClearContext={() => setChatContext(null)}
            onClose={() => {
              setChatOpen(false);
              notifyUiClose('chat');
            }}
            voiceTurnSeed={voiceTurnSeed}
            isAdminOrOwner={isAdminOrOwner}
            allRows={allRows}
            documents={documents}
            cachedDafaMap={cachedDafaMap}
            cachedPdfSummaries={cachedPdfSummaries}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Draggable, Non-Deletable Floating Legal Assistant Widget */}
      <FloatingAiAssistantWidget
        onOpenChat={prefill => {
          if (prefill?.userPrompt || prefill?.assistantReply) {
            setVoiceTurnSeed({
              id: String(Date.now()),
              userPrompt: prefill.userPrompt,
              assistantReply: prefill.assistantReply,
            });
          }
          setChatInitialTab('chat');
          setChatOpen(true);
        }}
        isOpen={chatOpen}
        isAdminOrOwner={isAdminOrOwner}
        allRows={allRows}
        documents={documents}
        cachedDafaMap={cachedDafaMap}
        cachedPdfSummaries={cachedPdfSummaries}
        sabdakoshEntries={sabdakoshEntries}
        onExecuteVoiceAction={handleExecuteVoiceAction}
        getActiveContext={getVoiceActiveContext}
      />

      {/* Vercel Web Analytics */}
      <Analytics />

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 mt-8 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1">
            <span className="font-bold text-slate-900">नेपाली कानुनी दस्तावेजहरूको सङ्गालो</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setPrivacyOpen(true)}
              className="font-semibold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
            >
              गोपनीयता नीति (Privacy Policy)
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setTermsOpen(true)}
              className="font-semibold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
            >
              प्रयोगका शर्तहरू (Terms of Use)
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-2 gap-y-1 tabular-nums">
            <span>{toDeva(totalSectionCount)} धारा तथा दफा</span>
            <span aria-hidden="true">·</span>
            <span>{toDeva(totalScheduleCount)} अनुसूची</span>
            <span aria-hidden="true">·</span>
            <span>{toDeva(documents.length)} कानुनी PDF कागजात</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
