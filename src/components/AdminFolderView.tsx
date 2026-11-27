import React, { useState, useMemo, useEffect } from 'react';
import {
  ShieldCheck,
  Layers,
  GitBranch,
  FilePlus2,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  RefreshCw,
  FolderCheck,
  AlertCircle,
  ExternalLink,
  GitCommit,
  Sparkles,
  Pencil,
  Trash2,
  FolderSync,
  FolderOpen,
  BellOff,
  Database,
  UserPlus,
  Copy,
  Check,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  ApprovedRepoDocumentEntry,
  DocumentSummary,
  ExternalAiModalTarget,
  GitHubRepoPdfDiffItem,
  OfficialSourcesMonitorResponse,
  PdfSubmissionRecord,
  PdfSubmissionType,
} from '../types';
import { FontSizeScope } from '../context/FontSizeContext';
import { FontSizeControls } from './FontSizeControls';
import { OfficialSourcesMonitorPanel } from './OfficialSourcesMonitorPanel';
import { StagedScreenshotPreview } from './StagedScreenshotPreview';
import { toDevaDigits, type PortalSummaryCoverage } from '../utils/summaryCoverage';
import { safeFetchJson } from '../utils/safeFetchJson';
import { updatePdfSubmissionReviewInFirestore } from '../services/firestoreSubmissionStore';
import {
  OWNER_EMAIL,
  CO_OWNER_EMAIL,
  ADMIN_EMAIL,
  listAdminEntriesFromFirestore,
  addAdminEntryInFirestore,
  removeAdminEntryInFirestore,
  type AdminDirectoryEntry,
} from '../services/firestoreSummaryStore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  validateNepaliSubmissionFilename,
  toDevaDigitsStr,
  normalizeBsIssueDate,
} from '../utils/pdfUploadValidation';
import { filterUnsyncedGithubDiffs } from '../utils/githubSyncStorage';

export type AdminSubWindow = 'master-store' | 'new-version' | 'new-pdf';

interface FolderOption {
  id: string;
  folderId: string;
  folderName: string;
}

interface AdminFolderViewProps {
  currentUser: User;
  folders: FolderOption[];
  documents: DocumentSummary[];
  summaryCoverage: PortalSummaryCoverage;
  cachedPdfCount: number;
  cachedDafaCount: number;
  rawFirestorePdfCount?: number;
  rawFirestoreDafaCount?: number;
  seedPdfCount?: number;
  seedDafaCount?: number;
  syncingToFirestore?: boolean;
  firestoreSyncStatus?: string;
  onSyncAllSeedToFirestore?: () => Promise<void>;
  recoveringFromFirestore?: boolean;
  onRecoverFromFirestore?: () => Promise<void>;
  submissions: PdfSubmissionRecord[];
  activeSubWindow?: AdminSubWindow;
  onSubWindowChange?: (sub: AdminSubWindow) => void;
  officialMonitor: OfficialSourcesMonitorResponse | null;
  checkingOfficial: boolean;
  autoMonitorOfficial: boolean;
  onToggleAutoMonitorOfficial: (enabled: boolean) => void;
  onCheckOfficialNow: () => void;
  onMarkOfficialSeen: () => void;
  onGoToUploadTab?: () => void;
  githubDiffs: GitHubRepoPdfDiffItem[];
  githubRepoInfo?: { repo: string; branch: string };
  githubScanError?: string;
  githubScanWarning?: string;
  githubHasToken?: boolean;
  githubTokenSourceVar?: string | null;
  githubAuthLogin?: string;
  githubPublicRepos?: Array<{ fullName: string; defaultBranch: string; isPrivate?: boolean }>;
  scanningGithub: boolean;
  onScanGithubNow: () => void;
  onSaveGithubRepoConfig?: (repo: string, branch: string) => Promise<{ ok: boolean; message: string }>;
  onSyncGithubPdf: (item: GitHubRepoPdfDiffItem) => Promise<{ ok: boolean; message: string } | void>;
  onSyncAllGithubPdfs?: (items: GitHubRepoPdfDiffItem[]) => Promise<{ ok: boolean; message: string } | void>;
  onDismissGithubDiff?: (item: GitHubRepoPdfDiffItem) => Promise<void> | void;
  repoManagedDocs: ApprovedRepoDocumentEntry[];
  onRepoDocAddedOrUpdated: (entry: ApprovedRepoDocumentEntry, oldPath?: string) => void;
  onRepoDocRemoved: (removedPath: string) => void;
  onOpenExternalAiModal: (target: ExternalAiModalTarget) => void;
  onRefreshSubmissions: () => Promise<void>;
  onSubmissionUpdated: (updated: PdfSubmissionRecord) => void;
  onApprovedAdded: (approvedDoc: DocumentSummary) => void;
  onOpenMasterHubModal: () => void;
  onPreviewStagedPdf: (stagingId: string, pdfName: string) => void;
  onOpenApprovedPdf: (pdfPath: string) => void;
}

export const AdminFolderView: React.FC<AdminFolderViewProps> = ({
  currentUser,
  folders,
  documents,
  summaryCoverage,
  cachedPdfCount,
  cachedDafaCount,
  rawFirestorePdfCount = 0,
  rawFirestoreDafaCount = 0,
  seedPdfCount = 0,
  seedDafaCount = 0,
  syncingToFirestore = false,
  firestoreSyncStatus = '',
  onSyncAllSeedToFirestore,
  recoveringFromFirestore = false,
  onRecoverFromFirestore,
  submissions,
  activeSubWindow,
  onSubWindowChange,
  officialMonitor,
  checkingOfficial,
  autoMonitorOfficial,
  onToggleAutoMonitorOfficial,
  onCheckOfficialNow,
  onMarkOfficialSeen,
  onGoToUploadTab,
  githubDiffs,
  githubRepoInfo = { repo: 'sushilpandeysp2026-git/Dafa', branch: 'main' },
  githubScanError = '',
  githubScanWarning = '',
  githubHasToken = false,
  githubTokenSourceVar = null,
  githubAuthLogin = '',
  githubPublicRepos = [],
  scanningGithub,
  onScanGithubNow,
  onSaveGithubRepoConfig,
  onSyncGithubPdf,
  onSyncAllGithubPdfs,
  onDismissGithubDiff,
  repoManagedDocs,
  onRepoDocAddedOrUpdated,
  onRepoDocRemoved,
  onOpenExternalAiModal,
  onRefreshSubmissions,
  onSubmissionUpdated,
  onApprovedAdded,
  onOpenMasterHubModal,
  onPreviewStagedPdf,
  onOpenApprovedPdf,
}) => {
  const [internalSubWindow, setInternalSubWindow] = useState<AdminSubWindow>('new-version');
  const subWindow = activeSubWindow || internalSubWindow;
  const setSubWindow = (next: AdminSubWindow) => {
    setInternalSubWindow(next);
    onSubWindowChange?.(next);
  };
  const [processingId, setProcessingId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [syncingGithubId, setSyncingGithubId] = useState<string>('');
  const [syncingAllGithub, setSyncingAllGithub] = useState<boolean>(false);
  const [confirmRemovePath, setConfirmRemovePath] = useState<string>('');
  const [editingRepoDoc, setEditingRepoDoc] = useState<{
    currentPath: string;
    folderId: string;
    subfolderName: string;
    pdfName: string;
    submissionType: PdfSubmissionType;
  } | null>(null);
  const [repoActionBusy, setRepoActionBusy] = useState<boolean>(false);
  const [editingGithubConfig, setEditingGithubConfig] = useState<boolean>(false);
  const [draftGithubRepo, setDraftGithubRepo] = useState<string>(githubRepoInfo.repo);
  const [draftGithubBranch, setDraftGithubBranch] = useState<string>(githubRepoInfo.branch);
  const [adminEntries, setAdminEntries] = useState<AdminDirectoryEntry[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState<boolean>(false);
  const [newAdminUid, setNewAdminUid] = useState<string>('');
  const [newAdminEmail, setNewAdminEmail] = useState<string>('');
  const [savingAdmin, setSavingAdmin] = useState<boolean>(false);
  const [copiedUid, setCopiedUid] = useState<boolean>(false);

  const loadAdmins = async () => {
    setLoadingAdmins(true);
    try {
      const list = await listAdminEntriesFromFirestore();
      setAdminEntries(list);
    } catch {
      // Non-bootstrap admins may not have list permission; keep empty gracefully
    } finally {
      setLoadingAdmins(false);
    }
  };

  useEffect(() => {
    if (subWindow === 'master-store') {
      void loadAdmins();
    }
  }, [subWindow]);

  const handleAddAdminAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim() || !newAdminEmail.trim()) return;
    setSavingAdmin(true);
    setStatusMessage(null);
    try {
      const added = await addAdminEntryInFirestore({
        uid: newAdminUid,
        email: newAdminEmail,
      });
      setAdminEntries(prev => [added, ...prev.filter(x => x.uid !== added.uid)]);
      setNewAdminUid('');
      setNewAdminEmail('');
      setStatusMessage({
        type: 'ok',
        text: `नयाँ एडमिन खाता (${added.email}) सफलतापूर्वक थपियो!`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'एडमिन थप्न सकिएन।',
      });
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleRemoveAdminAccount = async (uid: string) => {
    setSavingAdmin(true);
    setStatusMessage(null);
    try {
      await removeAdminEntryInFirestore(uid);
      setAdminEntries(prev => prev.filter(x => x.uid !== uid));
      setStatusMessage({
        type: 'ok',
        text: 'एडमिन अनुमति हटाइयो।',
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'एडमिन हटाउन सकिएन।',
      });
    } finally {
      setSavingAdmin(false);
    }
  };

  const visibleGithubDiffs = useMemo(
    () => filterUnsyncedGithubDiffs(githubDiffs, repoManagedDocs, documents),
    [githubDiffs, repoManagedDocs, documents]
  );

  // Editable review overrides per submissionId before approving
  const [editDrafts, setEditDrafts] = useState<
    Record<
      string,
      {
        folderId: string;
        subfolderName: string;
        pdfName: string;
        submissionType: PdfSubmissionType;
        reviewNote: string;
      }
    >
  >({});

  const pendingNewVersions = useMemo(
    () => submissions.filter(s => s.submissionType === 'new_version' && s.status === 'pending'),
    [submissions]
  );
  const reviewedNewVersions = useMemo(
    () => submissions.filter(s => s.submissionType === 'new_version' && s.status !== 'pending'),
    [submissions]
  );

  const pendingNewPdfs = useMemo(
    () => submissions.filter(s => s.submissionType === 'new_pdf' && s.status === 'pending'),
    [submissions]
  );
  const reviewedNewPdfs = useMemo(
    () => submissions.filter(s => s.submissionType === 'new_pdf' && s.status !== 'pending'),
    [submissions]
  );

  const getDraft = (sub: PdfSubmissionRecord) =>
    editDrafts[sub.submissionId] || {
      folderId: sub.folderId,
      subfolderName: sub.subfolderName || '',
      pdfName: sub.pdfName,
      submissionType: sub.submissionType,
      reviewNote: sub.reviewNote || '',
    };

  const setDraftField = (
    sub: PdfSubmissionRecord,
    patch: Partial<{
      folderId: string;
      subfolderName: string;
      pdfName: string;
      submissionType: PdfSubmissionType;
      reviewNote: string;
    }>
  ) => {
    const current = getDraft(sub);
    setEditDrafts(prev => ({
      ...prev,
      [sub.submissionId]: { ...current, ...patch },
    }));
  };

  const handleReviewAction = async (
    sub: PdfSubmissionRecord,
    action: 'approve' | 'reject'
  ) => {
    const draft = getDraft(sub);
    const chosenFolder = folders.find(f => f.folderId === draft.folderId) || {
      folderId: sub.folderId,
      folderName: sub.folderName,
    };

    if (action === 'approve') {
      const check = validateNepaliSubmissionFilename(draft.pdfName);
      if (!check.valid) {
        setStatusMessage({
          type: 'err',
          text: check.errors[0] || 'स्वीकृत गर्नुअघि सही नेपाली PDF नाम र मिति जाँच गर्नुहोस्।',
        });
        return;
      }
    }

    setProcessingId(sub.submissionId);
    setStatusMessage(null);

    try {
      const idToken = await currentUser.getIdToken();
      const { ok, data } = await safeFetchJson('/api/pdf-submissions/review', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          submissionId: sub.submissionId,
          stagingId: sub.stagingId,
          action,
          submissionType: draft.submissionType,
          folderId: chosenFolder.folderId,
          folderName: chosenFolder.folderName,
          subfolderName: draft.subfolderName.trim(),
          pdfName: draft.pdfName.trim(),
          reviewNote: draft.reviewNote.trim(),
          fallbackRecord: sub,
        }),
      });

      if (!ok || !data?.success) {
        setStatusMessage({
          type: 'err',
          text: data?.error || 'समीक्षा कार्य पूरा गर्न सकिएन।',
        });
        return;
      }

      const nextStatus: 'approved' | 'rejected' = data.status;
      const targetPdfPath = String(data.targetPdfPath || sub.targetPdfPath);
      const repoSynced = Boolean(data.repoSynced);

      await updatePdfSubmissionReviewInFirestore({
        submissionId: sub.submissionId,
        status: nextStatus,
        submissionType: draft.submissionType,
        folderId: chosenFolder.folderId,
        folderName: chosenFolder.folderName,
        subfolderName: draft.subfolderName.trim(),
        pdfName: draft.pdfName.trim(),
        targetPdfPath,
        reviewNote:
          draft.reviewNote.trim() ||
          (nextStatus === 'approved' ? 'स्वीकृत भई रिपोमा सेभ गरियो' : 'अस्वीकृत'),
        repoSynced,
      });

      const updatedRec: PdfSubmissionRecord = {
        ...sub,
        status: nextStatus,
        submissionType: draft.submissionType,
        folderId: chosenFolder.folderId,
        folderName: chosenFolder.folderName,
        subfolderName: draft.subfolderName.trim(),
        pdfName: draft.pdfName.trim(),
        targetPdfPath,
        reviewNote: draft.reviewNote.trim(),
        reviewedByUid: currentUser.uid,
        repoSynced,
        githubPushed: Boolean(data.githubPushed),
      };

      onSubmissionUpdated(updatedRec);
      if (nextStatus === 'approved' && data.approvedEntry) {
        onApprovedAdded(data.approvedEntry as DocumentSummary);
      }

      setStatusMessage({
        type: 'ok',
        text: data.messageNe || 'कार्य सफलतापूर्वक सम्पन्न भयो।',
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'समीक्षा गर्दा त्रुटि भयो।',
      });
    } finally {
      setProcessingId('');
    }
  };

  const handleSaveModifyRepoDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRepoDoc) return;
    const check = validateNepaliSubmissionFilename(editingRepoDoc.pdfName);
    if (!check.valid) {
      setStatusMessage({
        type: 'err',
        text: check.errors[0] || 'नेपाली PDF नामको ढाँचा मिलेन।',
      });
      return;
    }
    const chosenFolder = folders.find(f => f.folderId === editingRepoDoc.folderId) || folders[0];
    if (!chosenFolder) return;

    setRepoActionBusy(true);
    setStatusMessage(null);
    try {
      const idToken = await currentUser.getIdToken();
      const { ok, data } = await safeFetchJson('/api/repo-pdfs/modify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          currentPath: editingRepoDoc.currentPath,
          folderId: chosenFolder.folderId,
          folderName: chosenFolder.folderName,
          subfolderName: editingRepoDoc.subfolderName.trim(),
          pdfName: check.canonicalName,
          submissionType: editingRepoDoc.submissionType,
        }),
      });
      if (!ok || !data?.success || !data?.approvedEntry) {
        setStatusMessage({
          type: 'err',
          text: data?.error || 'PDF परिमार्जन गर्न सकिएन।',
        });
        return;
      }
      onRepoDocAddedOrUpdated(
        data.approvedEntry as ApprovedRepoDocumentEntry,
        editingRepoDoc.currentPath
      );
      setEditingRepoDoc(null);
      setStatusMessage({
        type: 'ok',
        text: data.messageNe || 'PDF सफलतापूर्वक परिमार्जन गरियो!',
      });
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'परिमार्जन गर्दा त्रुटि भयो।' });
    } finally {
      setRepoActionBusy(false);
    }
  };

  const handleConfirmRemoveRepoDoc = async (pdfPath: string, sha?: string) => {
    setRepoActionBusy(true);
    setStatusMessage(null);
    try {
      const idToken = await currentUser.getIdToken();
      const { ok, data } = await safeFetchJson('/api/repo-pdfs/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ pdfPath, sha }),
      });
      if (!ok || !data?.success) {
        setStatusMessage({ type: 'err', text: data?.error || 'PDF हटाउन सकिएन।' });
        return;
      }
      onRepoDocRemoved(pdfPath);
      setConfirmRemovePath('');
      if (editingRepoDoc?.currentPath === pdfPath) {
        setEditingRepoDoc(null);
      }
      setStatusMessage({
        type: 'ok',
        text: data.messageNe || 'PDF रिपोबाट हटाइयो।',
      });
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'हटाउँदा त्रुटि भयो।' });
    } finally {
      setRepoActionBusy(false);
    }
  };

  const renderSubmissionCards = (
    pendingList: PdfSubmissionRecord[],
    historyList: PdfSubmissionRecord[],
    emptyPendingMsg: string,
    accent: 'indigo' | 'emerald'
  ) => (
    <div className="space-y-4">
      {/* Pending Queue */}
      <div
        className={`rounded-xl border p-4 space-y-3 ${
          accent === 'indigo'
            ? 'border-indigo-200 bg-gradient-to-br from-white to-indigo-50/40'
            : 'border-emerald-200 bg-gradient-to-br from-white to-emerald-50/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <Clock className={`w-4 h-4 ${accent === 'indigo' ? 'text-indigo-600' : 'text-emerald-600'}`} />
            <span>स्वीकृति प्रतीक्षारत ({toDevaDigits(pendingList.length)})</span>
          </h4>
          <button
            type="button"
            onClick={() => void onRefreshSubmissions()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>रिफ्रेस</span>
          </button>
        </div>

        {pendingList.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">{emptyPendingMsg}</p>
        ) : (
          <div className="space-y-3">
            {pendingList.map(sub => {
              const draft = getDraft(sub);
              const isBusy = processingId === sub.submissionId;
              return (
                <div
                  key={sub.submissionId}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="font-bold text-slate-900 text-sm">{sub.pdfName}</div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                        <span>पठाउने: <strong>{sub.submitterDisplayName || 'प्रयोगकर्ता'}</strong></span>
                        <span>·</span>
                        <span>{toDevaDigits(sub.totalPages)} पृष्ठ</span>
                        <span>·</span>
                        <span>{Math.round((sub.fileSizeBytes || 0) / 1024).toLocaleString()} KB</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenExternalAiModal({
                            pdfName: draft.pdfName || sub.pdfName,
                            folderId: draft.folderId,
                            folderName:
                              folders.find(f => f.folderId === draft.folderId)?.folderName ||
                              sub.folderName,
                            subfolderName: draft.subfolderName,
                            sourceLabel: 'प्रयोगकर्ता अपलोड',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-semibold text-xs shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>बाह्य AI मोडल</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onPreviewStagedPdf(sub.stagingId, sub.pdfName)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs shrink-0 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>PDF हेर्ने</span>
                      </button>
                    </div>
                  </div>

                  {/* Submitted PDF Top Heading Screenshot Verification Preview */}
                  {sub.stagingId && (
                    <StagedScreenshotPreview
                      stagingId={sub.stagingId}
                      pdfName={sub.pdfName}
                      currentUser={currentUser}
                    />
                  )}

                  {/* Admin Editable Metadata Before Approval */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        लक्षित फोल्डर
                      </label>
                      <select
                        value={draft.folderId}
                        onChange={e => setDraftField(sub, { folderId: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                      >
                        {folders.map(f => (
                          <option key={f.id} value={f.folderId}>
                            {f.folderName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        सब-फोल्डर (ऐच्छिक)
                      </label>
                      <input
                        type="text"
                        value={draft.subfolderName}
                        onChange={e => setDraftField(sub, { subfolderName: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        श्रेणी
                      </label>
                      <select
                        value={draft.submissionType}
                        onChange={e =>
                          setDraftField(sub, {
                            submissionType:
                              e.target.value === 'new_version' ? 'new_version' : 'new_pdf',
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                      >
                        <option value="new_version">नयाँ संस्करण</option>
                        <option value="new_pdf">नयाँ थप PDF</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        समीक्षा कैफियत (ऐच्छिक)
                      </label>
                      <input
                        type="text"
                        value={draft.reviewNote}
                        onChange={e => setDraftField(sub, { reviewNote: e.target.value })}
                        placeholder="टिप्पणी..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      नेपाली PDF नाम (संशोधन र जारी मिति सहित)
                    </label>
                    <input
                      type="text"
                      value={draft.pdfName}
                      onChange={e =>
                        setDraftField(sub, { pdfName: toDevaDigitsStr(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReviewAction(sub, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>अस्वीकृत</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReviewAction(sub, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {isBusy ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>स्वीकृत गरी रिपोमा सेभ गर्नुहोस्</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Reviewed History (Saved in Repo) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
        <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
          <FolderCheck className="w-4 h-4 text-emerald-600" />
          <span>समीक्षा गरिएका अभिलेख ({toDevaDigits(historyList.length)})</span>
        </h4>
        {historyList.length === 0 ? (
          <p className="text-xs text-slate-500">यस श्रेणीमा हालसम्म कुनै समीक्षित PDF छैन।</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {historyList.map(item => (
              <div
                key={item.submissionId}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-slate-900 truncate">{item.pdfName}</div>
                  <div className="text-[11px] text-slate-500">
                    {item.folderName}
                    {item.subfolderName ? ` → ${item.subfolderName}` : ''} ·{' '}
                    {item.repoSynced ? 'रिपोमा सेभ भयो ✓' : 'रिपोमा छैन'}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.status === 'approved' ? (
                    <>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>स्वीकृत</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenApprovedPdf(item.targetPdfPath)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] cursor-pointer"
                      >
                        <Eye className="w-3 h-3 text-rose-600" />
                        <span>PDF हेर्ने</span>
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-bold text-[11px]">
                      <XCircle className="w-3 h-3" />
                      <span>अस्वीकृत</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <FontSizeScope windowId="admin-folder" className="space-y-4">
      {/* Unique Admin Folder Header */}
      <div className="rounded-xl border border-amber-300 border-t-4 border-t-amber-600 bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950 text-white p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Owner / Admin विशेष फोल्डर विन्डो</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              एडमिन व्यवस्थापन तथा स्वीकृति केन्द्र
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 max-w-3xl">
              यही छुट्टै एडमिन फोल्डर विन्डोभित्र मास्टर स्टोर, नयाँ संस्करण (संशोधन), र नयाँ थप PDF स्वीकृति तथा रिपो सेभ नियन्त्रण उपलब्ध छ।
            </p>
          </div>
          <FontSizeControls variant="dark" />
        </div>

        {/* 3 Sub-Window Switchers Inside Admin Folder */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => setSubWindow('master-store')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
              subWindow === 'master-store'
                ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-sm'
                : 'bg-slate-800/80 hover:bg-slate-800 text-slate-100 border-slate-700'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Layers className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-bold text-xs sm:text-sm">मास्टर स्टोर</div>
                <div
                  className={`text-[11px] ${
                    subWindow === 'master-store' ? 'text-slate-900/80' : 'text-slate-400'
                  }`}
                >
                  {toDevaDigits(cachedPdfCount)} PDF · {toDevaDigits(cachedDafaCount)} दफा सार
                </div>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubWindow('new-version')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
              subWindow === 'new-version'
                ? 'bg-indigo-500 text-white border-indigo-300 shadow-sm'
                : 'bg-slate-800/80 hover:bg-slate-800 text-slate-100 border-slate-700'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <GitBranch className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-bold text-xs sm:text-sm">नयाँ संस्करण</div>
                <div
                  className={`text-[11px] ${
                    subWindow === 'new-version' ? 'text-indigo-100' : 'text-slate-400'
                  }`}
                >
                  संशोधन अपडेट PDF हरू
                </div>
              </div>
            </div>
            {(pendingNewVersions.length + visibleGithubDiffs.length) > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold">
                {toDevaDigits(pendingNewVersions.length + visibleGithubDiffs.length)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubWindow('new-pdf')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
              subWindow === 'new-pdf'
                ? 'bg-emerald-600 text-white border-emerald-300 shadow-sm'
                : 'bg-slate-800/80 hover:bg-slate-800 text-slate-100 border-slate-700'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <FilePlus2 className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-bold text-xs sm:text-sm">नयाँ थप PDF</div>
                <div
                  className={`text-[11px] ${
                    subWindow === 'new-pdf' ? 'text-emerald-100' : 'text-slate-400'
                  }`}
                >
                  प्रयोगकर्ताले थपेका नयाँ PDF
                </div>
              </div>
            </div>
            {pendingNewPdfs.length > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold">
                {toDevaDigits(pendingNewPdfs.length)}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Feedback Status */}
      {statusMessage && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            statusMessage.type === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Sub-Window 1: मास्टर स्टोर */}
      {subWindow === 'master-store' && (
        <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-white to-amber-50/40 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-600" />
                <span>मास्टर स्टोर (ब्याच AI सारांश र Firestore व्यवस्थापन)</span>
              </h3>
              <p className="text-xs text-slate-600">
                सबै {toDevaDigits(documents.length)} कागजात र दफाहरूको सारांश स्थिति जाँच र ब्याच जेनेरेसन।
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenMasterHubModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs cursor-pointer shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
              <span>पूरा मास्टर स्टोर कन्सोल खोल्नुहोस्</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-slate-500 text-[11px]">कुल PDF कागजात</div>
              <div className="text-lg font-bold text-slate-900">{toDevaDigits(summaryCoverage.totalDocs)}</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
              <div className="text-emerald-700 text-[11px]">पूर्ण सारांश PDF</div>
              <div className="text-lg font-bold text-emerald-900">
                {toDevaDigits(summaryCoverage.totalCompleteDocs)}
              </div>
            </div>
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
              <div className="text-indigo-700 text-[11px]">सफा दफा सारांश</div>
              <div className="text-lg font-bold text-indigo-900">
                {toDevaDigits(summaryCoverage.totalCleanDafas)} / {toDevaDigits(summaryCoverage.totalRows)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
              <div className="text-amber-800 text-[11px]">पूर्ण फोल्डर</div>
              <div className="text-lg font-bold text-amber-950">
                {toDevaDigits(summaryCoverage.totalCompleteFolders)} / {toDevaDigits(summaryCoverage.totalFolders)}
              </div>
            </div>
          </div>

          {/* Connected Firebase Project & Legacy Data Sync */}
          <div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Database className="w-4 h-4 text-emerald-600" />
                  <span>जडित Firebase परियोजना र डेटा सिंक</span>
                </h4>
                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                  <span>
                    Project ID: <strong className="font-mono text-slate-900">{firebaseConfig.projectId}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Firestore DB: <strong className="font-mono text-slate-900">{firebaseConfig.firestoreDatabaseId}</strong>
                  </span>
                </div>
                <div className="text-xs text-slate-700">
                  लाइभ Firestore मा सुरक्षित:{' '}
                  <strong>{toDevaDigits(rawFirestorePdfCount)}</strong> / {toDevaDigits(seedPdfCount)} PDF सारांश ·{' '}
                  <strong>{toDevaDigits(rawFirestoreDafaCount)}</strong> / {toDevaDigits(seedDafaCount)} दफा सारांश
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onRecoverFromFirestore && (
                  <button
                    type="button"
                    disabled={recoveringFromFirestore || syncingToFirestore}
                    onClick={() => void onRecoverFromFirestore()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs cursor-pointer shrink-0"
                    title="Firestore बाट सबै PDF र दफा सारांश ताजा गरी रिकभर गर्नुहोस्"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${recoveringFromFirestore ? 'animate-spin' : ''}`} />
                    <span>
                      {recoveringFromFirestore
                        ? 'Firestore बाट रिकभर हुँदैछ...'
                        : 'Firestore बाट सारांश रिकभर गर्नुहोस्'}
                    </span>
                  </button>
                )}
                {onSyncAllSeedToFirestore && (
                  <button
                    type="button"
                    disabled={syncingToFirestore || recoveringFromFirestore}
                    onClick={() => void onSyncAllSeedToFirestore()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingToFirestore ? 'animate-spin' : ''}`} />
                    <span>
                      {syncingToFirestore
                        ? 'Firebase मा सेभ हुँदैछ...'
                        : 'सबै डेटा Firebase मा सेभ गर्नुहोस्'}
                    </span>
                  </button>
                )}
              </div>
            </div>
            {firestoreSyncStatus && (
              <div className="text-xs px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium">
                {firestoreSyncStatus}
              </div>
            )}
          </div>

          {/* Owner / Admin Accounts Management */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-600" />
                  <span>Owner / Admin खाताहरू व्यवस्थापन</span>
                </h4>
                <p className="text-[11px] text-slate-500">
                  मुख्य Owner र Admin हरूले सारांश सेभ, PDF स्वीकृति, र रिपो सिंक गर्न सक्छन्।
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(currentUser.uid);
                  setCopiedUid(true);
                  setTimeout(() => setCopiedUid(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-mono cursor-pointer shrink-0"
                title="तपाईंको Firebase UID प्रतिलिपि गर्नुहोस्"
              >
                {copiedUid ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>मेरो UID: {currentUser.uid.slice(0, 12)}...</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2">
                <div className="text-[10px] font-bold text-amber-800 uppercase">Primary Owner</div>
                <div className="font-mono text-slate-900 truncate">{OWNER_EMAIL}</div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2">
                <div className="text-[10px] font-bold text-amber-800 uppercase">Co-Owner</div>
                <div className="font-mono text-slate-900 truncate">{CO_OWNER_EMAIL}</div>
              </div>
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-2">
                <div className="text-[10px] font-bold text-indigo-800 uppercase">Bootstrap Admin</div>
                <div className="font-mono text-slate-900 truncate">{ADMIN_EMAIL}</div>
              </div>
            </div>

            <form onSubmit={e => void handleAddAdminAccount(e)} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1">
              <input
                type="text"
                value={newAdminUid}
                onChange={e => setNewAdminUid(e.target.value)}
                placeholder="नयाँ Admin को Firebase UID"
                className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                required
              />
              <input
                type="email"
                value={newAdminEmail}
                onChange={e => setNewAdminEmail(e.target.value)}
                placeholder="नयाँ Admin को Gmail ठेगाना"
                className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                required
              />
              <button
                type="submit"
                disabled={savingAdmin}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Admin थप्नुहोस्</span>
              </button>
            </form>

            {loadingAdmins ? (
              <div className="text-[11px] text-slate-500">थपिएका एडमिन सूची लोड हुँदैछ...</div>
            ) : adminEntries.length > 0 ? (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                {adminEntries.map(entry => (
                  <div
                    key={entry.uid}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{entry.email}</div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">{entry.uid}</div>
                    </div>
                    <button
                      type="button"
                      disabled={savingAdmin}
                      onClick={() => void handleRemoveAdminAccount(entry.uid)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>हटाउनुहोस्</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">
                Firestore `/admins` सूचीमा हाल कुनै अतिरिक्त UID थपिएको छैन।
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Window 2: नयाँ संस्करण (GitHub डिफ + आधिकारिक स्रोत लिंक + रिपो परिमार्जन/हटाउने + संशोधन PDF स्वीकृति) */}
      {subWindow === 'new-version' && (
        <div className="space-y-4">
          {/* GitHub Repository Added/Modified PDF Scanner (Prominent Top Position) */}
          <div className="rounded-xl border-2 border-indigo-200 bg-gradient-to-br from-white to-indigo-50/30 p-4 sm:p-5 space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-2">
                    <GitCommit className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>GitHub रिपोमा राखिएका नयाँ वा परिवर्तित PDF हरू</span>
                  </h3>
                  {visibleGithubDiffs.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                      {toDevaDigits(visibleGithubDiffs.length)} नयाँ भेटियो
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span>जाँच गरिने GitHub रिपो:</span>
                  <a
                    href={`https://github.com/${githubRepoInfo.repo}/tree/${encodeURIComponent(
                      githubRepoInfo.branch
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-indigo-800 font-mono font-semibold"
                  >
                    <span>
                      {githubRepoInfo.repo} ({githubRepoInfo.branch})
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <span className="text-slate-500">· pdfs/ वा public/pdfs/ फोल्डरभित्रका सब-फोल्डर सहित स्क्यान हुन्छ</span>
                  {onSaveGithubRepoConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftGithubRepo(githubRepoInfo.repo);
                        setDraftGithubBranch(githubRepoInfo.branch);
                        setEditingGithubConfig(prev => !prev);
                      }}
                      className="text-indigo-700 hover:underline font-semibold cursor-pointer"
                    >
                      {editingGithubConfig ? 'बन्द गर्नुहोस्' : 'रिपो/शाखा बदल्नुहोस्'}
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {visibleGithubDiffs.length > 1 && onSyncAllGithubPdfs && (
                  <button
                    type="button"
                    disabled={syncingAllGithub || scanningGithub}
                    onClick={async () => {
                      setSyncingAllGithub(true);
                      try {
                        const res = await onSyncAllGithubPdfs(visibleGithubDiffs);
                        if (res && typeof res === 'object' && 'ok' in res) {
                          setStatusMessage({
                            type: res.ok ? 'ok' : 'err',
                            text: res.message,
                          });
                        }
                      } finally {
                        setSyncingAllGithub(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-xs shrink-0 cursor-pointer shadow-xs"
                    title="सबै नयाँ PDF हरूलाई एकै पटक पोर्टलमा जोड्नुहोस्"
                  >
                    <FolderSync className={`w-3.5 h-3.5 ${syncingAllGithub ? 'animate-spin' : ''}`} />
                    <span>
                      {syncingAllGithub
                        ? 'सबै सिंक हुँदैछ...'
                        : `सबै (${toDevaDigits(visibleGithubDiffs.length)}) पोर्टलमा जोड्नुहोस्`}
                    </span>
                  </button>
                )}
                {onLoadGithubRepoTree && (
                  <button
                    type="button"
                    disabled={scanningGithub}
                    onClick={async () => {
                      const targetRepo = editingGithubConfig ? draftGithubRepo : githubRepoInfo.repo;
                      const targetBranch = editingGithubConfig ? draftGithubBranch : githubRepoInfo.branch;
                      const res = await onLoadGithubRepoTree(targetRepo, targetBranch);
                      if (res.ok) {
                        setEditingGithubConfig(false);
                        setStatusMessage({ type: 'ok', text: res.message });
                      } else {
                        setStatusMessage({ type: 'err', text: res.message });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white font-semibold text-xs shrink-0 cursor-pointer shadow-xs"
                    title="GitHub रिपो अनुसार फोल्डर ट्री र PDF सूची पोर्टलमा बनाउनुहोस् / लोड गर्नुहोस्"
                  >
                    <FolderSync className={`w-3.5 h-3.5 ${scanningGithub ? 'animate-spin' : ''}`} />
                    <span>रिपो अनुसार फोल्डर ट्री बनाउनुहोस्</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={scanningGithub}
                  onClick={onScanGithubNow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold text-xs shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanningGithub ? 'animate-spin' : ''}`} />
                  <span>{scanningGithub ? 'स्क्यान हुँदैछ...' : 'GitHub जाँच गर्नुहोस्'}</span>
                </button>
              </div>
            </div>

            {editingGithubConfig && onSaveGithubRepoConfig && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2.5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      GitHub रिपो (owner/repo)
                    </label>
                    <input
                      type="text"
                      value={draftGithubRepo}
                      onChange={e => setDraftGithubRepo(e.target.value)}
                      placeholder="owner/repo वा पूरा https://github.com/owner/repo.git URL"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      शाखा (Branch)
                    </label>
                    <input
                      type="text"
                      value={draftGithubBranch}
                      onChange={e => setDraftGithubBranch(e.target.value)}
                      placeholder="main"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                    />
                  </div>
                </div>
                {githubPublicRepos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">उपलब्ध रिपोहरू:</span>
                    {githubPublicRepos.map(pr => (
                      <button
                        key={pr.fullName}
                        type="button"
                        onClick={() => {
                          setDraftGithubRepo(pr.fullName);
                          setDraftGithubBranch(pr.defaultBranch || 'main');
                        }}
                        className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-indigo-50 text-[11px] font-mono text-indigo-800 cursor-pointer"
                      >
                        {pr.isPrivate ? '🔒 ' : ''}{pr.fullName}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={scanningGithub}
                    onClick={async () => {
                      const res = await onSaveGithubRepoConfig(draftGithubRepo, draftGithubBranch);
                      if (res.ok) {
                        setEditingGithubConfig(false);
                        setStatusMessage({ type: 'ok', text: res.message });
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white font-semibold text-xs cursor-pointer"
                  >
                    सेभ र स्क्यान गर्नुहोस्
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftGithubRepo('sushilpandeysp2026-git/Dafa');
                      setDraftGithubBranch('main');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-medium text-xs cursor-pointer"
                  >
                    मूल रिपोमा फर्काउनुहोस्
                  </button>
                </div>
              </div>
            )}

            {githubScanWarning && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-950 space-y-1">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">{githubScanWarning}</div>
                    <div className="text-[11px] text-amber-900">
                      स्थिति:{' '}
                      {githubHasToken
                        ? `${githubTokenSourceVar || 'GITHUB_TOKEN'} सक्रिय छ${
                            githubAuthLogin ? ` (@${githubAuthLogin})` : ''
                          }`
                        : 'सर्भर Secrets मा GitHub टोकन भेटिएन (पब्लिक रिपो मात्र पहुँच)'}{' '}
                      · पोर्टलका स्थानीय <code>public/pdfs/</code> फाइलहरू सामान्य रूपमा उपलब्ध छन्।
                    </div>
                  </div>
                </div>
              </div>
            )}

            {githubScanError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{githubScanError}</span>
              </div>
            )}

            {visibleGithubDiffs.length === 0 ? (
              <p className="text-xs text-slate-500 py-1">
                {githubScanWarning
                  ? 'हाल GitHub रिपो पहुँच नभएकाले बाह्य रिपो डिफ देखाइएको छैन; पोर्टलभित्र रहेका स्थानीय PDF हरू सामान्य रूपमा चल्दछन्।'
                  : `हाल GitHub रिपो (${githubRepoInfo.repo}) को pdfs/ फोल्डरमा पोर्टलभन्दा बाहिर थपिएको वा परिवर्तन भएको नयाँ PDF भेटिएन।`}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleGithubDiffs.map(item => (
                  <div
                    key={item.id}
                    className="py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenExternalAiModal({
                              pdfName: item.filename,
                              pdfPath: item.path,
                              folderId: (item.folderName.match(/^([०-९0-9]+\.)/) || [])[1] || '२.',
                              folderName: item.folderName,
                              subfolderName: item.subfolderName,
                              sourceLabel:
                                item.changeType === 'modified'
                                  ? 'GitHub परिवर्तित PDF'
                                  : 'GitHub नयाँ PDF',
                            })
                          }
                          className="font-bold text-slate-900 hover:text-indigo-700 hover:underline text-left cursor-pointer"
                        >
                          {item.filename}
                        </button>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            item.changeType === 'modified'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          {item.changeType === 'modified' ? 'परिवर्तित (Modified)' : 'नयाँ (Added)'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {item.folderName}
                        {item.subfolderName ? ` → ${item.subfolderName}` : ''} ·{' '}
                        {Math.round((item.size || 0) / 1024).toLocaleString()} KB
                      </div>
                      <div className="text-[10px] font-mono text-indigo-700/80 break-all">
                        GitHub पथ: {item.path}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={syncingGithubId === item.id}
                        onClick={async () => {
                          setSyncingGithubId(item.id);
                          try {
                            const res = await onSyncGithubPdf(item);
                            if (res && typeof res === 'object' && 'ok' in res) {
                              setStatusMessage({
                                type: res.ok ? 'ok' : 'err',
                                text: res.message,
                              });
                            }
                          } finally {
                            setSyncingGithubId('');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        <FolderSync className="w-3 h-3" />
                        <span>
                          {syncingGithubId === item.id ? 'सिंक हुँदैछ...' : 'पोर्टलमा जोड्नुहोस्'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onOpenExternalAiModal({
                            pdfName: item.filename,
                            pdfPath: item.path,
                            folderId: (item.folderName.match(/^([०-९0-9]+\.)/) || [])[1] || '२.',
                            folderName: item.folderName,
                            subfolderName: item.subfolderName,
                            sourceLabel: 'GitHub रिपो PDF',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-semibold text-[11px] cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>बाह्य AI मोडल</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenApprovedPdf(item.path)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] cursor-pointer"
                      >
                        <Eye className="w-3 h-3 text-rose-600" />
                        <span>PDF हेर्ने</span>
                      </button>

                      <a
                        href={`https://github.com/${githubRepoInfo.repo}/blob/${encodeURIComponent(
                          githubRepoInfo.branch
                        )}/${item.path
                          .split('/')
                          .filter(Boolean)
                          .map(s => encodeURIComponent(s))
                          .join('/')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 font-semibold text-[11px]"
                        title="GitHub मा यो ठ्याक्कै फाइल खोल्नुहोस्"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>GitHub फाइल</span>
                      </a>

                      {onDismissGithubDiff && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDismissGithubDiff(item);
                            setStatusMessage({
                              type: 'ok',
                              text: `“${item.filename}” को अलर्ट पोर्टलबाट बन्द गरियो।`,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold text-[11px] cursor-pointer"
                          title="यो PDF को GitHub अलर्ट सधैँका लागि बन्द गर्नुहोस्"
                        >
                          <BellOff className="w-3 h-3" />
                          <span>अलर्ट लुकाउनुहोस्</span>
                        </button>
                      )}

                      {confirmRemovePath === item.path ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5">
                          <button
                            type="button"
                            disabled={repoActionBusy}
                            onClick={() => void handleConfirmRemoveRepoDoc(item.path, item.sha)}
                            className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                          >
                            हटाउने पक्का ✓
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemovePath('')}
                            className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            रद्द
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemovePath(item.path)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-[11px] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>हटाउनुहोस्</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <OfficialSourcesMonitorPanel
            currentUser={currentUser}
            folders={folders}
            monitorData={officialMonitor}
            checking={checkingOfficial}
            autoCheckEnabled={autoMonitorOfficial}
            onToggleAutoCheck={onToggleAutoMonitorOfficial}
            onCheckNow={onCheckOfficialNow}
            onMarkAllSeen={onMarkOfficialSeen}
            onGoToUploadTab={onGoToUploadTab}
            onImportedToRepo={(entry, messageNe) => {
              onRepoDocAddedOrUpdated(entry);
              setStatusMessage({ type: 'ok', text: messageNe });
            }}
            onOpenExternalAiModal={onOpenExternalAiModal}
          />

          {/* Repo Added/Changed PDFs Manager: Modify / Remove / External AI 10-Col Update */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    रिपोमा थपिएका / परिमार्जित PDF व्यवस्थापन ({toDevaDigits(repoManagedDocs.length)})
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  आधिकारिक पोर्टल, GitHub वा प्रयोगकर्ता अपलोडबाट रिपोमा सेभ भएका नयाँ PDF को नाम/फोल्डर परिमार्जन गर्न, बाह्य AI बाट १०-स्तम्भ डेटा सेभ गर्न वा हटाउन सक्नुहुन्छ।
                </p>
              </div>
            </div>

            {editingRepoDoc && (
              <form
                onSubmit={handleSaveModifyRepoDoc}
                className="rounded-xl border-2 border-amber-300 bg-amber-50/60 p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2 font-bold text-amber-950">
                  <span>PDF परिमार्जन (नाम, फोल्डर वा सब-फोल्डर बदल्नुहोस्)</span>
                  <button
                    type="button"
                    onClick={() => setEditingRepoDoc(null)}
                    className="text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      फोल्डर
                    </label>
                    <select
                      value={editingRepoDoc.folderId}
                      onChange={e =>
                        setEditingRepoDoc(prev =>
                          prev ? { ...prev, folderId: e.target.value } : null
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      {folders.map(f => (
                        <option key={f.id} value={f.folderId}>
                          {f.folderName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      सब-फोल्डर (ऐच्छिक)
                    </label>
                    <input
                      type="text"
                      value={editingRepoDoc.subfolderName}
                      onChange={e =>
                        setEditingRepoDoc(prev =>
                          prev ? { ...prev, subfolderName: e.target.value } : null
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      प्रकार
                    </label>
                    <select
                      value={editingRepoDoc.submissionType}
                      onChange={e =>
                        setEditingRepoDoc(prev =>
                          prev
                            ? {
                                ...prev,
                                submissionType:
                                  e.target.value === 'new_version' ? 'new_version' : 'new_pdf',
                              }
                            : null
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      <option value="new_version">नयाँ संस्करण</option>
                      <option value="new_pdf">नयाँ थप PDF</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                    नयाँ नेपाली PDF नाम (संशोधन र ,वि.सं. मिति सहित)
                  </label>
                  <input
                    type="text"
                    required
                    value={editingRepoDoc.pdfName}
                    onChange={e =>
                      setEditingRepoDoc(prev =>
                        prev
                          ? {
                              ...prev,
                              pdfName: toDevaDigitsStr(e.target.value).replace(
                                /,([०-९0-9-]+)/,
                                (_, d) => `,${normalizeBsIssueDate(d)}`
                              ),
                            }
                          : null
                      )
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRepoDoc(null)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="submit"
                    disabled={repoActionBusy}
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white font-bold cursor-pointer"
                  >
                    {repoActionBusy ? 'सेभ हुँदैछ...' : 'परिमार्जन सेभ गर्नुहोस्'}
                  </button>
                </div>
              </form>
            )}

            {repoManagedDocs.length === 0 ? (
              <p className="text-xs text-slate-500">
                हालसम्म अतिरिक्त रूपमा रिपोमा थपिएको नयाँ PDF छैन। माथिबाट आधिकारिक पोर्टल वा GitHub बाट तान्न सक्नुहुन्छ।
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {repoManagedDocs.map(doc => (
                  <div
                    key={doc.path}
                    className="py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenExternalAiModal({
                            pdfName: doc.filename,
                            pdfPath: doc.path,
                            folderId: doc.folderId,
                            folderName: doc.folderName,
                            subfolderName: doc.subfolderName,
                            sourceUrl: doc.sourceUrl,
                            sourceLabel: 'रिपो दस्तावेज',
                          })
                        }
                        className="font-bold text-slate-900 hover:text-indigo-700 hover:underline text-left cursor-pointer"
                      >
                        {doc.filename}
                      </button>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span>{doc.folderName}</span>
                        {doc.subfolderName && <span>→ {doc.subfolderName}</span>}
                        <span>·</span>
                        <span>{toDevaDigits(doc.totalSections)} दफा</span>
                        <span>·</span>
                        <span>{toDevaDigits(doc.totalSchedules)} अनुसूची</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenExternalAiModal({
                            pdfName: doc.filename,
                            pdfPath: doc.path,
                            folderId: doc.folderId,
                            folderName: doc.folderName,
                            subfolderName: doc.subfolderName,
                            sourceUrl: doc.sourceUrl,
                            sourceLabel: 'रिपो दस्तावेज',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-semibold text-[11px] cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>बाह्य AI मोडल</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditingRepoDoc({
                            currentPath: doc.path,
                            folderId: doc.folderId,
                            subfolderName: doc.subfolderName || '',
                            pdfName: doc.filename,
                            submissionType: doc.submissionType || 'new_version',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold text-[11px] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>परिमार्जन</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenApprovedPdf(doc.path)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] cursor-pointer"
                      >
                        <Eye className="w-3 h-3 text-rose-600" />
                        <span>PDF हेर्ने</span>
                      </button>

                      {confirmRemovePath === doc.path ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5">
                          <button
                            type="button"
                            disabled={repoActionBusy}
                            onClick={() =>
                              void handleConfirmRemoveRepoDoc(doc.path, doc.githubSha)
                            }
                            className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                          >
                            हटाउने पक्का ✓
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemovePath('')}
                            className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            रद्द
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemovePath(doc.path)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-[11px] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>हटाउनुहोस्</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {renderSubmissionCards(
            pendingNewVersions,
            reviewedNewVersions,
            'हाल कुनै “नयाँ संस्करण” PDF स्वीकृतिका लागि प्रतीक्षारत छैन।',
            'indigo'
          )}
        </div>
      )}

      {/* Sub-Window 3: नयाँ थप PDF */}
      {subWindow === 'new-pdf' &&
        renderSubmissionCards(
          pendingNewPdfs,
          reviewedNewPdfs,
          'हाल कुनै “नयाँ थप PDF” स्वीकृतिका लागि प्रतीक्षारत छैन।',
          'emerald'
        )}
    </FontSizeScope>
  );
};
