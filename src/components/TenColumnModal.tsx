import React, { useEffect, useState } from 'react';
import {
  X, Copy, Check, ExternalLink, ChevronLeft, ChevronRight,
  FileText, BookOpen, Sparkles, Database, RefreshCw, ArrowRight, KeyRound, LogIn, MessageSquareText,
  GitCompare, Trash2, Volume2, VolumeX
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { LegalRow, DafaSummaryItem, StoredDafaSummaryRecord } from '../types';
import {
  toGitHubRawUrl,
  formatAnusuchiIdOnly,
  formatAnusuchiTitleClean,
  getDisplaySectionId,
  getDisplaySectionTitle,
  getDisplaySectionPage,
  canonicalPdfKey,
} from '../utils/urlUtils';
import { toPhysicalPdfPage } from '../utils/pdfPageMap';
import { devaToNum, toDeva } from '../utils/markdownUtils';
import {
  buildCanonicalDafaLookupIndex,
  buildDafaSummaryDocId,
  findBestDafaRecordForRow,
} from '../utils/summaryDocIds';
import {
  deleteSummaryFromTurso,
  fetchAuthRoleFromServer,
  getCachedDafaSummary,
  isCurrentUserAdminOrOwner,
  saveDafaSummariesAcrossFoldersToTurso,
} from '../services/tursoSummaryStore';
import { safeFetchJson } from '../utils/safeFetchJson';
import { getFirebaseAuthHeaders, useUserGeminiKeySession } from '../utils/userGeminiKeySession';
import {
  hasCleanUpdafaSummary,
  isDirtyOrIncompleteDafaRecord,
  sanitizeDafaSummaryItem,
  sanitizeNepaliSummaryText,
  sanitizeUpdafaItemsList,
} from '../utils/summarySanitizer';
import { FontSizeControls } from './FontSizeControls';
import { FontSizeScope } from '../context/FontSizeContext';
import { LegalDisclaimerNotice } from './LegalDisclaimerNotice';
import { speakLocalNepaliText, stopLocalNepaliSpeech } from '../utils/portalSmartSearch';

interface TenColumnModalProps {
  row: LegalRow | null;
  isOpen: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onOpenPdfViewer?: (path: string, page: string, highlightText?: string) => void;
  allRows?: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  currentUser?: User | null;
  isAdminOrOwner?: boolean;
  isOwner?: boolean;
  onSignIn?: () => Promise<User | null>;
  onDafaSaved?: (records: StoredDafaSummaryRecord[]) => void;
  onDafaDeleted?: (docId: string) => void;
  onCompareRow?: (row: LegalRow) => void;
  onAskInChat?: (context: {
    pdfName: string;
    folderName?: string;
    sectionLabel?: string;
    summarySnippet?: string;
  }) => void;
}

export const TenColumnModal: React.FC<TenColumnModalProps> = ({
  row,
  isOpen,
  onClose,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  onOpenPdfViewer,
  allRows,
  cachedDafaMap,
  currentUser,
  isAdminOrOwner = false,
  isOwner = false,
  onSignIn,
  onDafaSaved,
  onDafaDeleted,
  onCompareRow,
  onAskInChat,
}) => {
  const {
    userApiKey,
    hasPersonalKey,
    verifiedMeta,
    openKeySetupModal,
  } = useUserGeminiKeySession();
  const [copied, setCopied] = useState(false);
  const [dafaSummary, setDafaSummary] = useState<DafaSummaryItem | null>(null);
  const [dafaLoading, setDafaLoading] = useState(false);
  const [dafaGenerating, setDafaGenerating] = useState(false);
  const [updafaGenerating, setUpdafaGenerating] = useState(false);
  const [dafaError, setDafaError] = useState('');
  const [dafaSaved, setDafaSaved] = useState(false);
  const [confirmDeleteDafa, setConfirmDeleteDafa] = useState(false);
  const [deletingDafa, setDeletingDafa] = useState(false);
  const [showUpdafaPromptBox, setShowUpdafaPromptBox] = useState(false);
  const [updafaPromptCopied, setUpdafaPromptCopied] = useState(false);
  const [updafaDraftInput, setUpdafaDraftInput] = useState('');
  const [savingUpdafaDraft, setSavingUpdafaDraft] = useState(false);
  const [isSpeakingSummary, setIsSpeakingSummary] = useState(false);

  const dafaDocId = row ? buildDafaSummaryDocId(row) : '';

  const canonicalDafaIndex = React.useMemo(
    () => (cachedDafaMap ? buildCanonicalDafaLookupIndex(cachedDafaMap.values()) : undefined),
    [cachedDafaMap]
  );

  useEffect(() => {
    if (!isOpen || !row || !dafaDocId) return;
    setDafaError('');
    const fromMem = findBestDafaRecordForRow(row, cachedDafaMap, canonicalDafaIndex);
    if (fromMem) {
      setDafaSummary(fromMem);
      setDafaSaved(true);
      if (hasCleanUpdafaSummary(fromMem)) {
        return;
      }
    }

    let cancelled = false;
    if (!fromMem) {
      setDafaSummary(null);
      setDafaSaved(false);
    }
    setDafaLoading(!fromMem);
    getCachedDafaSummary(dafaDocId)
      .then(cached => {
        if (cancelled) return;
        if (cached && (!isDirtyOrIncompleteDafaRecord(cached) || hasCleanUpdafaSummary(cached))) {
          const san = sanitizeDafaSummaryItem(cached);
          setDafaSummary(prev =>
            prev && hasCleanUpdafaSummary(prev) && !hasCleanUpdafaSummary(san)
              ? {
                  ...san,
                  updafaSummary: prev.updafaSummary,
                  updafaItems: prev.updafaItems,
                }
              : san
          );
          setDafaSaved(true);
        }
      })
      .catch(() => {
        // ignore read error; user can generate fresh
      })
      .finally(() => {
        if (!cancelled) setDafaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, row, dafaDocId, cachedDafaMap, canonicalDafaIndex]);

  useEffect(() => {
    setShowUpdafaPromptBox(false);
    setUpdafaDraftInput('');
    stopLocalNepaliSpeech();
    setIsSpeakingSummary(false);
  }, [dafaDocId, isOpen]);

  useEffect(() => {
    return () => {
      stopLocalNepaliSpeech();
    };
  }, []);

  if (!isOpen || !row) return null;

  const canWriteMasterStore = Boolean(
    currentUser && (isAdminOrOwner || isCurrentUserAdminOrOwner(currentUser.uid))
  );
  const showAdminSummaryTools = Boolean(isAdminOrOwner || canWriteMasterStore);

  const canUseGeminiAi = Boolean(canWriteMasterStore || hasPersonalKey);

  const handleGenerateDafaSummary = async () => {
    if (!canUseGeminiAi) {
      setDafaError('नयाँ दफा सारांश तयार गर्न कृपया आफ्नो व्यक्तिगत Gemini API Key राख्नुहोस् (Sign-In बिना नै चल्छ)।');
      openKeySetupModal();
      return;
    }

    setDafaGenerating(true);
    setDafaError('');
    try {
      const headers = await getFirebaseAuthHeaders();
      const { ok, data } = await safeFetchJson('/api/gemini/summarize-dafas', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pdfPath: row.pdf_path,
          mode: 'full',
          items: [{ docId: dafaDocId, row }],
          userApiKey: userApiKey || undefined,
          preferredModel: verifiedMeta.model,
          preferredVertexai: verifiedMeta.vertexai,
        }),
      });
      if (!ok || !data.success || !Array.isArray(data.results) || data.results.length === 0) {
        setDafaError(data.error || 'दफा सारांश तयार गर्न असफल भयो।');
        return;
      }
      const generated: DafaSummaryItem = {
        ...data.results[0],
        updafaSummary: data.results[0].updafaSummary || dafaSummary?.updafaSummary || '',
        updafaItems:
          data.results[0].updafaItems && data.results[0].updafaItems.length > 0
            ? data.results[0].updafaItems
            : dafaSummary?.updafaItems || [],
      };
      setDafaSummary(generated);
      if (canWriteMasterStore) {
        const saved = await saveDafaSummariesAcrossFoldersToTurso({
          items: [generated],
          allRows: allRows || [row],
          existingMap: cachedDafaMap,
        });
        setDafaSaved(true);
        onDafaSaved?.(saved);
      } else {
        setDafaSaved(false);
      }
    } catch (err: any) {
      setDafaError(err?.message || 'सर्भरसँग सम्पर्क हुन सकेन।');
    } finally {
      setDafaGenerating(false);
    }
  };

  const handleGenerateUpdafaSummary = async () => {
    if (!canUseGeminiAi) {
      setDafaError('उपदफा सारांश तयार गर्न कृपया आफ्नो व्यक्तिगत Gemini API Key राख्नुहोस्।');
      openKeySetupModal();
      return;
    }

    setUpdafaGenerating(true);
    setDafaError('');
    try {
      const headers = await getFirebaseAuthHeaders();
      const { ok, data } = await safeFetchJson('/api/gemini/summarize-dafas', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pdfPath: row.pdf_path,
          mode: 'updafa',
          items: [{ docId: dafaDocId, row }],
          userApiKey: userApiKey || undefined,
          preferredModel: verifiedMeta.model,
          preferredVertexai: verifiedMeta.vertexai,
        }),
      });
      if (!ok || !data.success || !Array.isArray(data.results) || data.results.length === 0) {
        setDafaError(data.error || 'उपदफा सारांश तयार गर्न असफल भयो।');
        return;
      }
      const gen = data.results[0] as DafaSummaryItem;
      const merged: DafaSummaryItem = {
        ...gen,
        docId: dafaDocId,
        pdfPath: row.pdf_path,
        pdfName: row.pdf_name,
        folderId: row.folder_id,
        sectionId: row.section_id || gen.sectionId,
        titleName: row.title_name || gen.titleName,
        titlePage: row.title_page || row.anusuchi_print_page || gen.titlePage,
        recordType: row.type || gen.recordType,
        anusuchiId: row.anusuchi_id || gen.anusuchiId,
        anusuchiTitle: row.anusuchi_title || gen.anusuchiTitle,
        summaryNepali:
          dafaSummary?.summaryNepali && dafaSummary.summaryNepali !== 'सारांश उपलब्ध छ।'
            ? dafaSummary.summaryNepali
            : gen.summaryNepali || 'सारांश उपलब्ध छ।',
        keyObligations:
          dafaSummary?.keyObligations && dafaSummary.keyObligations.length > 0
            ? dafaSummary.keyObligations
            : gen.keyObligations || [],
        updafaSummary: gen.updafaSummary || dafaSummary?.updafaSummary || '',
        updafaItems:
          gen.updafaItems && gen.updafaItems.length > 0
            ? gen.updafaItems
            : dafaSummary?.updafaItems || [],
      };
      setDafaSummary(merged);
      if (canWriteMasterStore) {
        const saved = await saveDafaSummariesAcrossFoldersToTurso({
          items: [merged],
          allRows: allRows || [row],
          existingMap: cachedDafaMap,
        });
        setDafaSaved(true);
        onDafaSaved?.(saved);
      } else {
        setDafaSaved(false);
      }
    } catch (err: any) {
      setDafaError(err?.message || 'उपदफा सारांश तयार गर्दा त्रुटि भयो।');
    } finally {
      setUpdafaGenerating(false);
    }
  };

  const displaySectionId = getDisplaySectionId(row);
  const displayTitleName = getDisplaySectionTitle(row);
  const displayTitlePage = getDisplaySectionPage(row);
  const displayAnusuchiId = formatAnusuchiIdOnly(row.anusuchi_id);
  const displayAnusuchiTitle = formatAnusuchiTitleClean(row.anusuchi_title);

  const autoUpdafaPromptText = [
    `तपाईं नेपालको कानुन विश्लेषक हुनुहुन्छ। "${row.pdf_name}" (फोल्डर: ${row.folder_name}) को पृष्ठ ${displayTitlePage || row.anusuchi_print_page || '१'} मा रहेको "${displaySectionId || displayAnusuchiId} ${displayTitleName || displayAnusuchiTitle}" को सबै उपदफा (१), (२), (३)..., खण्ड (क), (ख)... र परन्तुकको शुद्ध नेपाली देवनागरी सारांश तयार गर्नुहोस्।`,
    `यदि यस दफामा छुट्टै उपदफा विभाजन छैन भने "यस दफामा छुट्टै उपदफा विभाजन नभई मूल दफाकै एकल व्यवस्था लागू हुन्छ।" भनी लेख्नुहोस्।`,
    `आउटपुट यही JSON ढाँचामा दिनुहोस्:`,
    `{`,
    `  "docId": "${dafaDocId}",`,
    `  "updafaSummary": "उपदफाहरूको समग्र सार (२–३ वाक्यमा)",`,
    `  "updafaItems": [`,
    `    { "label": "उपदफा (१)", "summaryNepali": "स्पष्ट नेपाली सारांश", "obligations": ["मुख्य दायित्व वा समयसीमा"] }`,
    `  ]`,
    `}`,
  ].join('\n');

  const handleSaveManualUpdafaDraft = async () => {
    const raw = updafaDraftInput.trim();
    if (!raw) return;
    if (!canWriteMasterStore) {
      setDafaError('Turso मा उपदफा सारांश सेभ गर्ने अनुमति Owner वा Admin लाई मात्र छ।');
      return;
    }
    setSavingUpdafaDraft(true);
    setDafaError('');
    try {
      let parsedUpdafaSummary = '';
      let parsedUpdafaItems = [] as ReturnType<typeof sanitizeUpdafaItemsList>;
      const cleanFence = raw.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
      if (cleanFence.startsWith('{')) {
        const parsed = JSON.parse(cleanFence);
        parsedUpdafaSummary = sanitizeNepaliSummaryText(
          String(parsed.updafaSummary || parsed.updafa_summary || '')
        );
        const rawArr = Array.isArray(parsed.updafaItems)
          ? parsed.updafaItems
          : Array.isArray(parsed.updafa_items)
          ? parsed.updafa_items
          : [];
        parsedUpdafaItems = sanitizeUpdafaItemsList(rawArr);
      } else {
        parsedUpdafaSummary = sanitizeNepaliSummaryText(cleanFence);
      }
      if (!parsedUpdafaSummary && parsedUpdafaItems.length === 0) {
        setDafaError('कृपया मान्य नेपाली उपदफा सारांश वा JSON पेस्ट गर्नुहोस्।');
        return;
      }
      const nextItem = sanitizeDafaSummaryItem<DafaSummaryItem>({
        docId: dafaDocId,
        pdfPath: row.pdf_path,
        pdfName: row.pdf_name,
        folderId: row.folder_id,
        sectionId: row.section_id || '',
        titleName: row.title_name || '',
        titlePage: row.title_page || row.anusuchi_print_page || '',
        recordType: row.type || 'दफा',
        anusuchiId: row.anusuchi_id || '',
        anusuchiTitle: row.anusuchi_title || '',
        summaryNepali: dafaSummary?.summaryNepali || 'सारांश उपलब्ध छ।',
        keyObligations: dafaSummary?.keyObligations || [],
        updafaSummary: parsedUpdafaSummary || dafaSummary?.updafaSummary || '',
        updafaItems:
          parsedUpdafaItems.length > 0 ? parsedUpdafaItems : dafaSummary?.updafaItems || [],
        modelUsed: 'manual-updafa',
      });
      const saved = await saveDafaSummariesAcrossFoldersToTurso({
        items: [nextItem],
        allRows: allRows || [row],
        existingMap: cachedDafaMap,
      });
      setDafaSummary(nextItem);
      setDafaSaved(true);
      setUpdafaDraftInput('');
      setShowUpdafaPromptBox(false);
      onDafaSaved?.(saved);
    } catch (err: any) {
      setDafaError(err?.message || 'उपदफा सारांश सेभ गर्न सकिएन।');
    } finally {
      setSavingUpdafaDraft(false);
    }
  };

  const updafaReady = Boolean(
    dafaSummary &&
      hasCleanUpdafaSummary({
        updafaSummary: dafaSummary.updafaSummary,
        updafaItems: dafaSummary.updafaItems,
      })
  );

  const handleCopy = () => {
    const text = [
      `१. Folder ID: ${row.folder_id}`,
      `२. Subfolder ID: ${row.subfolder_id || '(खाली)'}`,
      `३. Folder Name: ${row.folder_name}`,
      `४. Subfolder Name: ${row.subfolder_name || '(खाली)'}`,
      `५. PDF Name: ${row.pdf_name}`,
      `६. धारा/दफा/नियम/निर्देशन/बुँदा ID: ${displaySectionId || '(खाली)'}`,
      `७. Title Name: ${displayTitleName || '(खाली)'}`,
      `८. Title Page: ${displayTitlePage || '(खाली)'}`,
      `९. अनुसूची ID: ${displayAnusuchiId || '(खाली)'}`,
      `१०. अनुसूची Title: ${displayAnusuchiTitle || '(खाली)'}`,
      `११. अनुसूची Print Page: ${row.anusuchi_print_page || '(खाली)'}`,
      ...(isAdminOrOwner ? [`PDF Path: ${row.pdf_path}`] : []),
    ].join('\n');

    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const rawPdfUrl = isAdminOrOwner ? toGitHubRawUrl(row.pdf_path) : '';

  const headlineBadge = displaySectionId
    ? `${row.type || 'दफा'} ${displaySectionId}`
    : displayAnusuchiId || row.type || 'विवरण';
  const headlineTitle = displayTitleName || displayAnusuchiTitle || row.pdf_name;
  const activePageStr = displayTitlePage || row.anusuchi_print_page || '';
  const activePageRawNum = activePageStr ? devaToNum(activePageStr) : 0;
  const activePagePhysNum = activePageRawNum ? toPhysicalPdfPage(row.pdf_path, activePageRawNum) : 0;
  const pageBadgeLabel = activePageStr
    ? activePagePhysNum && activePagePhysNum !== activePageRawNum
      ? `पृष्ठ ${activePageStr} (PDF ${toDeva(activePagePhysNum)})`
      : `पृष्ठ ${activePageStr}`
    : '';
  const pdfHighlightQuery =
    [displaySectionId, displayTitleName].filter(Boolean).join(' ') ||
    [displayAnusuchiId, displayAnusuchiTitle].filter(Boolean).join(' ');

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5"
      onClick={onClose}
    >
      <FontSizeScope
        windowId="ten-column-modal"
        className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden transition-all animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Clean Reader Header */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-4 sm:px-5 py-3.5 text-white flex items-start justify-between gap-3 border-b border-slate-800">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-600/30 border border-indigo-400/30 flex items-center justify-center text-indigo-200 shrink-0 mt-0.5">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-400/20 text-amber-200 border border-amber-300/30">
                  {headlineBadge}
                </span>
                {pageBadgeLabel && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white/10 text-slate-200 border border-white/15">
                    {pageBadgeLabel}
                  </span>
                )}
                {row.type === 'संशोधन' && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-cyan-500/25 text-cyan-200 border border-cyan-400/30">
                    संशोधन
                  </span>
                )}
              </div>
              <h3 className="font-bold text-sm sm:text-base text-white leading-snug break-words">
                {headlineTitle}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {row.folder_name}
                {row.subfolder_name ? ` › ${row.subfolder_name}` : ''} › {row.pdf_name}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenPdfViewer && (
              <button
                type="button"
                onClick={() =>
                  onOpenPdfViewer(
                    row.pdf_path,
                    activePageStr || '1',
                    pdfHighlightQuery
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer shrink-0"
                title="मूल PDF पृष्ठ खोल्नुहोस्"
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">मूल PDF</span>
              </button>
            )}
            <FontSizeControls variant="dark" className="hidden sm:inline-flex" />
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
              aria-label="बन्द गर्नुहोस्"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Clean Summary Body — No Duplicate 11-Box Form Clutter */}
        <div className="p-4 sm:p-5 max-h-[75vh] overflow-y-auto space-y-3.5">
          {/* Show compact secondary reference pill only when both Dafa & Anusuchi exist on the same row */}
          {displaySectionId && displayAnusuchiId && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-200/70 text-xs text-indigo-950">
              <div className="min-w-0">
                <span className="font-bold">{displayAnusuchiId}</span>
                {displayAnusuchiTitle && <span className="text-indigo-800"> · {displayAnusuchiTitle}</span>}
              </div>
              {row.anusuchi_print_page && onOpenPdfViewer && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPdfViewer(
                      row.pdf_path,
                      row.anusuchi_print_page,
                      [displayAnusuchiId, displayAnusuchiTitle].filter(Boolean).join(' ') || row.anusuchi_id
                    )
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:underline shrink-0 cursor-pointer"
                >
                  <span>अनुसूची पृष्ठ {row.anusuchi_print_page}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {/* AI दफा र उपदफा सारांश (Direct Hero View) */}
          <div className="rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-white to-emerald-50/40 p-3.5 sm:p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                    <span>दफा र उपदफा सारांश</span>
                    {showAdminSummaryTools && dafaSummary && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          dafaSaved
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : 'bg-amber-100 text-amber-800 border-amber-300'
                        }`}
                      >
                        <Database className="w-3 h-3" />
                        {dafaSaved ? 'सुरक्षित' : 'सेभ बाँकी'}
                      </span>
                    )}
                  </h4>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {!dafaLoading && dafaSummary && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isSpeakingSummary) {
                        stopLocalNepaliSpeech();
                        setIsSpeakingSummary(false);
                        return;
                      }
                      const speechParts: string[] = [];
                      const heading = [
                        getDisplaySectionId(row)
                          ? `${row.type || 'दफा'} ${getDisplaySectionId(row)}`
                          : row.anusuchi_id
                            ? `अनुसूची ${row.anusuchi_id}`
                            : '',
                        getDisplaySectionTitle(row) || formatAnusuchiTitleClean(row.anusuchi_title) || '',
                      ]
                        .filter(Boolean)
                        .join('। ');
                      if (heading) speechParts.push(heading);
                      if (dafaSummary.summaryNepali) {
                        speechParts.push(dafaSummary.summaryNepali);
                      }
                      if (dafaSummary.keyObligations?.length) {
                        speechParts.push(`मुख्य बुँदाहरू: ${dafaSummary.keyObligations.join('। ')}`);
                      }
                      if (dafaSummary.updafaSummary) {
                        speechParts.push(`उपदफा सारांश: ${dafaSummary.updafaSummary}`);
                      }
                      if (dafaSummary.updafaItems?.length) {
                        for (const item of dafaSummary.updafaItems) {
                          const label = [item.label, item.title].filter(Boolean).join(' ');
                          const line = [label, item.summaryNepali].filter(Boolean).join('। ');
                          if (line) speechParts.push(line);
                        }
                      }
                      const textToRead = speechParts.join('। ').trim();
                      if (!textToRead) return;
                      setIsSpeakingSummary(true);
                      speakLocalNepaliText(textToRead, () => setIsSpeakingSummary(false));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-xs ${
                      isSpeakingSummary
                        ? 'bg-rose-600 hover:bg-rose-500 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    {isSpeakingSummary ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>रोक्नुहोस्</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>सुन्नुहोस्</span>
                      </>
                    )}
                  </button>
                )}

              {showAdminSummaryTools && (
              <div className="flex items-center gap-2 flex-wrap">
                {dafaSummary && !dafaSaved && onSignIn && (
                  <button
                    onClick={async () => {
                      let allowed = canWriteMasterStore;
                      let signed = currentUser;
                      if (!allowed) {
                        signed = currentUser ? currentUser : await onSignIn();
                        if (signed) {
                          const role = await fetchAuthRoleFromServer(signed);
                          allowed = Boolean(role?.isAdminOrOwner);
                        }
                      }
                      if (allowed && signed) {
                        try {
                          const saved = await saveDafaSummariesAcrossFoldersToTurso({
                            items: [dafaSummary],
                            allRows: allRows || [row],
                            existingMap: cachedDafaMap,
                          });
                          setDafaSaved(true);
                          onDafaSaved?.(saved);
                        } catch (err: any) {
                          setDafaError(err?.message || 'Turso मा सेभ गर्न असफल भयो।');
                        }
                      } else if (signed) {
                        setDafaError('मास्टर स्टोरमा सेभ गर्ने अनुमति Owner वा Admin लाई मात्र छ।');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign-In गरी सेभ गर्नुहोस्</span>
                  </button>
                )}

                {isOwner && dafaSummary && dafaSaved && (
                  confirmDeleteDafa ? (
                    <span className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 text-xs">
                      <button
                        type="button"
                        disabled={deletingDafa}
                        onClick={async () => {
                          setDeletingDafa(true);
                          setDafaError('');
                          try {
                            await deleteSummaryFromTurso({ targetType: 'dafa', docId: dafaDocId });
                            setDafaSaved(false);
                            setConfirmDeleteDafa(false);
                            onDafaDeleted?.(dafaDocId);
                          } catch (err: any) {
                            setDafaError(err?.message || 'दफा सारांश डिलिट गर्न सकिएन।');
                          } finally {
                            setDeletingDafa(false);
                          }
                        }}
                        className="font-bold text-rose-700 hover:underline cursor-pointer"
                      >
                        {deletingDafa ? 'हटाउँदै...' : 'डिलिट पक्का ✓'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDafa(false)}
                        className="text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        रद्द
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDafa(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>डिलिट</span>
                    </button>
                  )
                )}

                <button
                  onClick={handleGenerateDafaSummary}
                  disabled={dafaGenerating || updafaGenerating || dafaLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${dafaGenerating ? 'animate-spin' : ''}`} />
                  <span>
                    {dafaGenerating
                      ? 'सारांश तयार हुँदै...'
                      : dafaSummary
                        ? 'दफा + उपदफा ताजा पार्नुहोस्'
                        : 'यो दफाको सारांश बनाउनुहोस्'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleGenerateUpdafaSummary}
                  disabled={updafaGenerating || dafaGenerating || dafaLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${updafaGenerating ? 'animate-spin' : ''}`} />
                  <span>
                    {updafaGenerating
                      ? 'उपदफा बन्दै...'
                      : updafaReady
                      ? 'उपदफा पुनः Generate गर्नुहोस्'
                      : 'उपदफा सारांश Generate गर्नुहोस्'}
                  </span>
                </button>
              </div>
              )}
              </div>
            </div>

            {dafaLoading && (
              <div className="text-xs text-slate-600 bg-white/80 rounded-lg border border-slate-200 px-3 py-2.5 flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                <span>मास्टर स्टोरबाट दफा तथा उपदफा सारांश खोजिँदैछ...</span>
              </div>
            )}

            {dafaError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {dafaError}
              </div>
            )}

            {showAdminSummaryTools && !canUseGeminiAi && (!dafaSummary || !updafaReady) && (
              <div className="mb-2.5 rounded-lg bg-white border border-indigo-200 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-700 text-[11px]">
                  <KeyRound className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span>बाँकी दफा वा उपदफा सारांश AI बाट तयार गर्न मात्र व्यक्तिगत Gemini API Key आवश्यक छ (सेभ भएका सारांश स्वतः देखिन्छन्)।</span>
                </span>
                <button
                  type="button"
                  onClick={() => openKeySetupModal()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] cursor-pointer"
                >
                  <KeyRound className="w-3 h-3 text-amber-300" />
                  <span>Key राख्नुहोस्</span>
                </button>
              </div>
            )}

            {!dafaLoading && dafaSummary && (
              <div className="space-y-3">
                <div className="bg-white rounded-lg border border-indigo-100 p-3.5 space-y-2.5">
                  <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                    {dafaSummary.summaryNepali}
                  </p>

                  {dafaSummary.keyObligations && dafaSummary.keyObligations.length > 0 && (
                    <div className="pt-2 border-t border-slate-100">
                      <div className="text-[11px] font-bold text-indigo-900 mb-1.5">
                        मुख्य कानुनी बुँदा र दायित्वहरू:
                      </div>
                      <ul className="space-y-1">
                        {dafaSummary.keyObligations.map((item, idx) => (
                          <li key={idx} className="text-xs text-slate-700 flex items-start gap-1.5">
                            <ArrowRight className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* उपदफा सारांश (Sub-clauses / Updafa Breakdown) */}
                <div className="rounded-lg border border-purple-200 bg-purple-50/45 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-purple-950">
                      <span>उपदफा सारांश (Updafa Breakdown)</span>
                      {showAdminSummaryTools && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            updafaReady
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {updafaReady ? 'Turso मा सेभ छ ✓' : 'उपदफा सारांश बाँकी'}
                        </span>
                      )}
                    </div>
                    {showAdminSummaryTools && (
                      <button
                        type="button"
                        onClick={() => setShowUpdafaPromptBox(v => !v)}
                        className="text-[11px] font-bold text-purple-800 hover:underline cursor-pointer"
                      >
                        {showUpdafaPromptBox ? 'Prompt र सेभ बक्स लुकाउनुहोस्' : 'Auto Prompt / म्यानुअल सेभ'}
                      </button>
                    )}
                  </div>

                  {dafaSummary.updafaSummary && (
                    <p className="text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line bg-white rounded-lg border border-purple-100 p-2.5">
                      {dafaSummary.updafaSummary}
                    </p>
                  )}

                  {dafaSummary.updafaItems && dafaSummary.updafaItems.length > 0 && (
                    <div className="space-y-2">
                      {dafaSummary.updafaItems.map((u, uIdx) => (
                        <div
                          key={`${u.label}_${uIdx}`}
                          className="rounded-lg border border-purple-200/80 bg-white p-2.5 space-y-1"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-bold text-[11px]">
                              {u.label}
                            </span>
                            {u.title && (
                              <span className="font-semibold text-slate-900 text-xs">{u.title}</span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed">{u.summaryNepali}</p>
                          {u.obligations && u.obligations.length > 0 && (
                            <ul className="space-y-0.5 pt-1">
                              {u.obligations.map((ob, obIdx) => (
                                <li key={obIdx} className="text-[11px] text-slate-600 flex items-start gap-1">
                                  <ArrowRight className="w-3 h-3 text-purple-500 shrink-0 mt-0.5" />
                                  <span>{ob}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {!updafaReady && !dafaSummary.updafaSummary && (
                    <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                      {showAdminSummaryTools ? (
                        <>
                          अझै उपदफा सारांश सेभ भएको छैन। माथिको <strong>“उपदफा सारांश Generate गर्नुहोस्”</strong> थिच्नुहोस् वा Auto Prompt कपी गरी पेस्ट गर्नुहोस्।
                        </>
                      ) : (
                        'यस दफामा छुट्टै उपदफा सारांश हाल उपलब्ध छैन।'
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {!dafaLoading && !dafaSummary && !dafaError && (
              <div className="space-y-2">
                <div className="text-xs text-slate-500 bg-white/70 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {showAdminSummaryTools
                      ? 'यस दफा/अनुसूची र उपदफाको सारांश मास्टर स्टोरमा अझै सुरक्षित छैन।'
                      : 'यस दफा/अनुसूचीको सारांश हाल उपलब्ध छैन।'}
                  </span>
                  {showAdminSummaryTools && (
                    <button
                      type="button"
                      onClick={() => setShowUpdafaPromptBox(v => !v)}
                      className="text-[11px] font-bold text-purple-700 hover:underline cursor-pointer"
                    >
                      {showUpdafaPromptBox ? 'Prompt लुकाउनुहोस्' : 'Auto Updafa Prompt हेर्नुहोस्'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {showAdminSummaryTools && showUpdafaPromptBox && (
              <div className="mt-3 rounded-xl border border-purple-200 bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-purple-950">
                    स्वतः तयार उपदफा Prompt ({displaySectionId || displayAnusuchiId})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(autoUpdafaPromptText);
                      setUpdafaPromptCopied(true);
                      setTimeout(() => setUpdafaPromptCopied(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-purple-100 hover:bg-purple-200 text-purple-900 text-[11px] font-bold cursor-pointer"
                  >
                    {updafaPromptCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{updafaPromptCopied ? 'कपी भयो ✓' : 'Prompt कपी'}</span>
                  </button>
                </div>
                <pre className="p-2 rounded-lg bg-slate-900 text-slate-100 text-[10px] font-mono whitespace-pre-wrap max-h-32 overflow-y-auto">
                  {autoUpdafaPromptText}
                </pre>
                {canWriteMasterStore && (
                  <div className="space-y-1.5 pt-1">
                    <textarea
                      value={updafaDraftInput}
                      onChange={e => setUpdafaDraftInput(e.target.value)}
                      rows={3}
                      placeholder='बाह्य AI को उपदफा JSON ({"updafaSummary": ..., "updafaItems": [...]}) वा सिधै नेपाली उपदफा सारांश पेस्ट गरी Turso मा सेभ गर्नुहोस्...'
                      className="w-full p-2 rounded-lg border border-purple-200 text-xs bg-purple-50/20 focus:outline-none focus:border-purple-500"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingUpdafaDraft || !updafaDraftInput.trim()}
                        onClick={() => void handleSaveManualUpdafaDraft()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer"
                      >
                        <Database className="w-3.5 h-3.5" />
                        <span>{savingUpdafaDraft ? 'सेभ हुँदैछ...' : 'उपदफा सारांश Turso मा सेभ गर्नुहोस्'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* PDF Source Metadata Banner */}
          <div className="mt-4 p-3.5 rounded-xl bg-slate-900 text-slate-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 border border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
              <div className="font-mono truncate">
                {isAdminOrOwner ? (
                  <>
                    <span className="text-slate-400">PDF Path: </span>
                    <span className="text-emerald-300 font-semibold">{row.pdf_path}</span>
                  </>
                ) : (
                  <>
                    <span className="text-slate-400 font-sans">कागजात: </span>
                    <span className="text-emerald-300 font-semibold font-sans">{row.pdf_name}</span>
                  </>
                )}
              </div>
            </div>
            {isAdminOrOwner && (
              <a
                href={rawPdfUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-blue-400 hover:text-blue-300 border border-slate-700 transition-colors text-xs font-medium cursor-pointer self-start sm:self-auto shrink-0"
              >
                <span>मूल PDF डाउनलोड</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <LegalDisclaimerNotice variant="compact" />
        </div>

        {/* Modal Footer with Controls */}
        <div className="bg-slate-50 px-4 sm:px-5 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={onPrev}
              disabled={!hasPrev}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>अघिल्लो</span>
            </button>
            <button
              onClick={onNext}
              disabled={!hasNext}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <span>पछिल्लो</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onCompareRow && (
              <button
                type="button"
                onClick={() => onCompareRow(row)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 transition-colors cursor-pointer"
                title="यस दफालाई अर्को ऐन वा संशोधनसँग साइड-बाइ-साइड तुलना गर्नुहोस्"
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>तुलना</span>
              </button>
            )}
            {onAskInChat && (
              <button
                type="button"
                onClick={() =>
                  onAskInChat({
                    pdfName: row.pdf_name,
                    folderName: row.folder_name,
                    sectionLabel: `${displaySectionId} ${displayTitleName}`.trim(),
                    summarySnippet: dafaSummary?.summaryNepali,
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 transition-colors cursor-pointer"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span>AI च्याट</span>
              </button>
            )}
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 transition-colors cursor-pointer"
              title="दफा विवरण कपी गर्नुहोस्"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">कपी भयो</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>कपी</span>
                </>
              )}
            </button>
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
            >
              बन्द
            </button>
          </div>
        </div>
      </FontSizeScope>
    </div>
  );
};
