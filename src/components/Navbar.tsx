import React, { useState, useRef, useEffect } from 'react';
import {
  Database,
  FileSpreadsheet,
  Download,
  BookOpen,
  Sparkles,
  LogIn,
  LogOut,
  Layers,
  ChevronDown,
  FileJson,
  Bell,
  ExternalLink,
  CheckCheck,
  Settings,
  Check,
  Languages,
  ShieldCheck,
  RefreshCw,
  ClipboardList,
  Loader2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { FontSizeControls } from './FontSizeControls';
import { FontSizeScope } from '../context/FontSizeContext';
import { useVoiceLanguagePreference, type VoiceLanguagePref } from '../utils/voicePreferences';
import { VoiceSpeedLockControls } from './VoiceSpeedLockControls';
import type { GitHubRepoPdfDiffItem, OfficialPdfLinkItem, PdfSubmissionRecord } from '../types';

interface NavbarProps {
  totalRows: number;
  totalDocs: number;
  isAdminOrOwner?: boolean;
  onExportExcel: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  exportingFormat?: '' | 'excel' | 'csv' | 'json';
  onOpenPdfSummary?: () => void;
  onOpenReportTools?: () => void;
  onOpenLegalChat?: () => void;
  onOpenMasterHub?: () => void;
  cachedCount?: number;
  pendingSubmissions?: PdfSubmissionRecord[];
  newOfficialPdfs?: OfficialPdfLinkItem[];
  githubDiffs?: GitHubRepoPdfDiffItem[];
  onOpenAdminSubWindow?: (sub: 'master-store' | 'new-version' | 'new-pdf') => void;
  onMarkOfficialSeen?: () => void;
  isOwner?: boolean;
  ownerEmailHint?: string;
  ownerSource?: string;
  currentUser?: User | null;
  onSignIn?: () => Promise<User | null>;
  onSignOut?: () => Promise<void>;
  onRefreshRole?: () => Promise<void>;
}

function toDevaCount(n: number): string {
  const digits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  return String(n).replace(/[0-9]/g, d => digits[parseInt(d, 10)]);
}

export const Navbar: React.FC<NavbarProps> = ({
  totalRows,
  totalDocs,
  isAdminOrOwner = false,
  onExportExcel,
  onExportCsv,
  onExportJson,
  exportingFormat = '',
  onOpenPdfSummary,
  onOpenReportTools,
  onOpenLegalChat,
  onOpenMasterHub,
  cachedCount = 0,
  pendingSubmissions = [],
  newOfficialPdfs = [],
  githubDiffs = [],
  onOpenAdminSubWindow,
  onMarkOfficialSeen,
  isOwner = false,
  ownerEmailHint,
  ownerSource,
  currentUser,
  onSignIn,
  onSignOut,
  onRefreshRole,
}) => {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [ownerToolsMenuOpen, setOwnerToolsMenuOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [refreshingRole, setRefreshingRole] = useState(false);
  const [voiceLang, setVoiceLang] = useVoiceLanguagePreference();
  const exportRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const ownerToolsRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  const totalAlerts = pendingSubmissions.length + newOfficialPdfs.length + githubDiffs.length;

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifMenuOpen(false);
      }
      if (ownerToolsRef.current && !ownerToolsRef.current.contains(e.target as Node)) {
        setOwnerToolsMenuOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsMenuOpen(false);
      }
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        (exportMenuOpen || notifMenuOpen || ownerToolsMenuOpen || settingsMenuOpen || accountMenuOpen)
      ) {
        e.preventDefault();
        setExportMenuOpen(false);
        setNotifMenuOpen(false);
        setOwnerToolsMenuOpen(false);
        setSettingsMenuOpen(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [exportMenuOpen, notifMenuOpen, ownerToolsMenuOpen, settingsMenuOpen, accountMenuOpen]);

  return (
    <FontSizeScope
      as="header"
      windowId="navbar"
      className="bg-slate-900 border-b border-slate-800 text-white md:sticky md:top-0 z-30"
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between py-1.5 gap-1.5 sm:gap-2">
          {/* Brand & Clean Unboxed Metadata */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-md bg-rose-700/90 border border-rose-500/40 flex items-center justify-center shrink-0">
                <BookOpen className="w-3.5 h-3.5 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-white leading-tight truncate">
                  नेपाली कानुनी दस्तावेज हरुको सङ्गालो
                </h1>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0 text-[10px] sm:text-[11px] text-slate-400 leading-tight">
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Database className="w-2.5 h-2.5 text-slate-400" />
                  <span>प्रमाणित कानूनी संग्रह</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{toDevaCount(totalRows)} रेकर्ड</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{toDevaCount(totalDocs)} PDF</span>
              </div>
            </div>
            </div>
            <FontSizeControls variant="dark" className="lg:hidden" />
          </div>

          {/* Consolidated Action Bar */}
          <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
            {/* Compact <640px Owner Tools Menu (Groups Notifications + Export cleanly) */}
            {isAdminOrOwner && (
              <div className="relative sm:hidden" ref={ownerToolsRef}>
                <button
                  type="button"
                  aria-expanded={ownerToolsMenuOpen}
                  onClick={() => {
                    setOwnerToolsMenuOpen(prev => !prev);
                    setNotifMenuOpen(false);
                    setExportMenuOpen(false);
                    setSettingsMenuOpen(false);
                    setAccountMenuOpen(false);
                  }}
                  className={`relative inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    totalAlerts > 0
                      ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                  title="सूचना र डेटा निर्यात (Owner उपकरण)"
                >
                  {exportingFormat ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                  ) : (
                    <Bell className="w-3 h-3" />
                  )}
                  <span>सूचना · निर्यात</span>
                  {totalAlerts > 0 && (
                    <span className="px-1.5 py-0 rounded bg-white text-rose-700 text-[10px] font-extrabold tabular-nums">
                      {toDevaCount(totalAlerts)}
                    </span>
                  )}
                  <ChevronDown className="w-2.5 h-2.5 opacity-80" />
                </button>

                {ownerToolsMenuOpen && (
                  <div className="absolute left-0 mt-1.5 w-[min(calc(100vw-1.5rem),22rem)] rounded-xl bg-white text-slate-800 shadow-2xl border border-slate-200 py-2 z-50 text-xs">
                    <div className="px-3.5 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        डेटा निर्यात ({toDevaCount(totalRows)} रेकर्ड)
                      </span>
                      <button
                        type="button"
                        onClick={() => setOwnerToolsMenuOpen(false)}
                        className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                        aria-label="बन्द गर्नुहोस्"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="p-2 grid grid-cols-3 gap-1.5 border-b border-slate-100">
                      <button
                        type="button"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => {
                          setOwnerToolsMenuOpen(false);
                          onExportExcel();
                        }}
                        className="px-2 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Excel</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => {
                          setOwnerToolsMenuOpen(false);
                          onExportCsv();
                        }}
                        className="px-2 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>CSV</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(exportingFormat)}
                        onClick={() => {
                          setOwnerToolsMenuOpen(false);
                          onExportJson();
                        }}
                        className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <FileJson className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                        <span>JSON</span>
                      </button>
                    </div>

                    <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        नयाँ PDF सूचना ({toDevaCount(totalAlerts)})
                      </span>
                      {newOfficialPdfs.length > 0 && onMarkOfficialSeen && (
                        <button
                          type="button"
                          onClick={() => onMarkOfficialSeen()}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          <CheckCheck className="w-3 h-3" />
                          <span>देखेको चिन्ह</span>
                        </button>
                      )}
                    </div>
                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {totalAlerts === 0 ? (
                        <div className="px-3.5 py-3 text-center text-slate-500">
                          हाल कुनै नयाँ प्रतीक्षारत वा अपठित PDF अलर्ट छैन।
                        </div>
                      ) : (
                        <>
                          {pendingSubmissions.map(sub => (
                            <button
                              key={`m-${sub.submissionId}`}
                              type="button"
                              onClick={() => {
                                setOwnerToolsMenuOpen(false);
                                onOpenAdminSubWindow?.(
                                  sub.submissionType === 'new_version' ? 'new-version' : 'new-pdf'
                                );
                              }}
                              className="w-full px-3.5 py-2 text-left hover:bg-indigo-50/70 transition-colors space-y-0.5 cursor-pointer"
                            >
                              <div className="font-bold text-slate-900 truncate">{sub.pdfName}</div>
                              <div className="text-[11px] text-slate-500 truncate">{sub.folderName}</div>
                            </button>
                          ))}
                          {newOfficialPdfs.map(item => (
                            <button
                              key={`m-${item.id}`}
                              type="button"
                              onClick={() => {
                                setOwnerToolsMenuOpen(false);
                                onOpenAdminSubWindow?.('new-version');
                              }}
                              className="w-full px-3.5 py-2 text-left hover:bg-amber-50/70 transition-colors space-y-0.5 cursor-pointer"
                            >
                              <div className="text-[10px] font-bold text-amber-800">{item.agencyName}</div>
                              <div className="font-semibold text-slate-900 line-clamp-2">{item.title}</div>
                            </button>
                          ))}
                          {githubDiffs.map(diff => (
                            <button
                              key={`m-${diff.id}`}
                              type="button"
                              onClick={() => {
                                setOwnerToolsMenuOpen(false);
                                onOpenAdminSubWindow?.('new-version');
                              }}
                              className="w-full px-3.5 py-2 text-left hover:bg-emerald-50/70 transition-colors space-y-0.5 cursor-pointer"
                            >
                              <div className="text-[10px] font-bold text-emerald-800">
                                GitHub · {diff.changeType === 'modified' ? 'परिवर्तित PDF' : 'नयाँ PDF'}
                              </div>
                              <div className="font-bold text-slate-900 truncate">{diff.filename}</div>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isAdminOrOwner && (
              <div className="hidden sm:block relative" ref={notifRef}>
                <button
                  type="button"
                  aria-expanded={notifMenuOpen}
                  onClick={() => {
                    setNotifMenuOpen(prev => !prev);
                    setExportMenuOpen(false);
                    setSettingsMenuOpen(false);
                    setAccountMenuOpen(false);
                  }}
                  className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                    totalAlerts > 0
                      ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                  title="नयाँ PDF नोटिफिकेसन केन्द्र"
                >
                  <Bell className="w-3 h-3" />
                  <span className="hidden sm:inline">सूचना</span>
                  {totalAlerts > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white text-rose-700 text-[10px] font-extrabold tabular-nums">
                      {toDevaCount(totalAlerts)}
                    </span>
                  )}
                </button>

                {notifMenuOpen && (
                  <div className="absolute left-0 lg:left-auto lg:right-0 mt-1.5 w-[min(calc(100vw-2rem),24rem)] rounded-xl bg-white text-slate-800 shadow-2xl border border-slate-200 py-2 z-50 text-xs">
                    <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        नयाँ PDF नोटिफिकेसन ({toDevaCount(totalAlerts)})
                      </span>
                      {newOfficialPdfs.length > 0 && onMarkOfficialSeen && (
                        <button
                          type="button"
                          onClick={() => {
                            onMarkOfficialSeen();
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          <CheckCheck className="w-3 h-3" />
                          <span>देखेको चिन्ह</span>
                        </button>
                      )}
                    </div>

                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {totalAlerts === 0 ? (
                        <div className="px-4 py-5 text-center text-slate-500">
                          हाल कुनै नयाँ प्रतीक्षारत वा अपठित आधिकारिक PDF छैन।
                        </div>
                      ) : (
                        <>
                          {pendingSubmissions.map(sub => (
                            <button
                              key={sub.submissionId}
                              type="button"
                              onClick={() => {
                                setNotifMenuOpen(false);
                                onOpenAdminSubWindow?.(
                                  sub.submissionType === 'new_version' ? 'new-version' : 'new-pdf'
                                );
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-indigo-50/70 transition-colors space-y-0.5 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                  {sub.submissionType === 'new_version'
                                    ? 'नयाँ संस्करण (स्वीकृति बाँकी)'
                                    : 'नयाँ थप PDF (स्वीकृति बाँकी)'}
                                </span>
                                <span className="text-[10px] text-slate-500 truncate">
                                  {sub.submitterDisplayName || 'प्रयोगकर्ता'}
                                </span>
                              </div>
                              <div className="font-bold text-slate-900 truncate">{sub.pdfName}</div>
                              <div className="text-[11px] text-slate-500 truncate">{sub.folderName}</div>
                            </button>
                          ))}

                          {newOfficialPdfs.map(item => (
                            <div
                              key={item.id}
                              className="px-3.5 py-2.5 hover:bg-amber-50/70 transition-colors flex items-start justify-between gap-2"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setNotifMenuOpen(false);
                                  onOpenAdminSubWindow?.('new-version');
                                }}
                                className="text-left min-w-0 flex-1 space-y-0.5 cursor-pointer"
                              >
                                <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  {item.agencyName} · नयाँ PDF
                                </span>
                                <div className="font-semibold text-slate-900 line-clamp-2">
                                  {item.title}
                                </div>
                              </button>
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0"
                                title="आधिकारिक PDF खोल्नुहोस्"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          ))}

                          {githubDiffs.map(diff => (
                            <button
                              key={diff.id}
                              type="button"
                              onClick={() => {
                                setNotifMenuOpen(false);
                                onOpenAdminSubWindow?.('new-version');
                              }}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-50/70 transition-colors space-y-0.5 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                                  GitHub · {diff.changeType === 'modified' ? 'परिवर्तित PDF' : 'नयाँ PDF'}
                                </span>
                                <span className="text-[10px] text-slate-500 truncate">
                                  {diff.folderName}
                                </span>
                              </div>
                              <div className="font-bold text-slate-900 truncate">{diff.filename}</div>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isAdminOrOwner && onOpenMasterHub && (
              <button
                type="button"
                onClick={onOpenMasterHub}
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-amber-600 hover:bg-amber-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                title="मास्टर सारांश स्टोर र ब्याच जेनरेटर"
              >
                <Layers className="w-3 h-3 shrink-0" />
                <span>मास्टर स्टोर</span>
                {cachedCount > 0 && (
                  <span className="text-[10px] font-mono text-amber-100 tabular-nums hidden sm:inline">
                    ({toDevaCount(cachedCount)})
                  </span>
                )}
              </button>
            )}

            {onOpenPdfSummary && (
              <button
                type="button"
                onClick={onOpenPdfSummary}
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                title="व्यक्तिगत सारांश"
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>व्यक्तिगत सारांश</span>
              </button>
            )}

            {onOpenReportTools && (
              <button
                type="button"
                onClick={onOpenReportTools}
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                title="कागजात विश्लेषण, बहु-ऐन क्रस-चेक र कानुनी रिपोर्ट तयार गर्नुहोस्"
              >
                <ClipboardList className="w-3 h-3 text-amber-300 shrink-0" />
                <span>विश्लेषण र रिपोर्ट</span>
              </button>
            )}

            {/* Single Clean Export Dropdown (Owner/Admin only on >=640px; grouped above on mobile) */}
            {isAdminOrOwner && (
              <div className="hidden sm:block relative" ref={exportRef}>
                <button
                  type="button"
                  aria-expanded={exportMenuOpen}
                  disabled={Boolean(exportingFormat)}
                  onClick={() => {
                    setExportMenuOpen(prev => !prev);
                    setNotifMenuOpen(false);
                    setSettingsMenuOpen(false);
                    setAccountMenuOpen(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer disabled:opacity-70"
                >
                  {exportingFormat ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  <span>{exportingFormat ? 'निर्यात हुँदैछ...' : 'निर्यात'}</span>
                  <ChevronDown className="w-2.5 h-2.5 text-slate-400" />
                </button>

                {exportMenuOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-44 rounded-lg bg-white text-slate-800 shadow-xl border border-slate-200 py-1 z-50 text-xs">
                    <button
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExportExcel();
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Excel (.xlsx)</span>
                    </button>
                    <button
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExportCsv();
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-blue-600" />
                      <span>CSV (UTF-8)</span>
                    </button>
                    <button
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExportJson();
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
                    >
                      <FileJson className="w-3.5 h-3.5 text-slate-600" />
                      <span>JSON डेटा</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {onSignIn && !currentUser && (
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 transition-colors cursor-pointer"
                title="Google Sign-In (Owner र User दुवैका लागि)"
              >
                <LogIn className="w-3 h-3" />
                <span>Google Sign-In</span>
              </button>
            )}
            {currentUser && onSignOut && (
              <div className="relative" ref={accountRef}>
                <button
                  type="button"
                  aria-expanded={accountMenuOpen}
                  onClick={() => {
                    setAccountMenuOpen(prev => !prev);
                    setNotifMenuOpen(false);
                    setExportMenuOpen(false);
                    setSettingsMenuOpen(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                  title={`${currentUser.email || 'Account'} — खाता विवरण र भूमिका`}
                >
                  <span className="max-w-[100px] truncate text-emerald-300">
                    {currentUser.displayName || currentUser.email || 'Account'}
                  </span>
                  {isAdminOrOwner && (
                    <span className="px-1 py-0 rounded bg-amber-500/20 text-amber-300 text-[9.5px] font-bold border border-amber-400/30">
                      {isOwner ? 'Owner' : 'Admin'}
                    </span>
                  )}
                  <ChevronDown className="w-2.5 h-2.5 text-slate-400" />
                </button>

                {accountMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-72 rounded-xl bg-white text-slate-800 shadow-2xl border border-slate-200 py-2 z-50 text-xs">
                    <div className="px-3.5 py-2 border-b border-slate-100 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 truncate">
                          {currentUser.displayName || 'Google प्रयोगकर्ता'}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            isOwner
                              ? 'bg-amber-100 text-amber-900'
                              : isAdminOrOwner
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isOwner ? 'Owner' : isAdminOrOwner ? 'Admin' : 'प्रयोगकर्ता'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 break-all">
                        {currentUser.email}
                      </div>
                      {!isAdminOrOwner && ownerEmailHint && (
                        <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-snug space-y-0.5">
                          <div className="font-semibold flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            <span>एडमिन/ओनर म्याच भएन</span>
                          </div>
                          <div>
                            सर्भर Owner सेटिङ: <span className="font-mono font-semibold">{ownerEmailHint}</span>
                            {ownerSource ? ` (${ownerSource})` : ''}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="p-1.5 space-y-1">
                      {onRefreshRole && (
                        <button
                          type="button"
                          disabled={refreshingRole}
                          onClick={async () => {
                            setRefreshingRole(true);
                            try {
                              await onRefreshRole();
                            } finally {
                              setRefreshingRole(false);
                            }
                          }}
                          className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 flex items-center gap-2 text-slate-700 font-medium cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-indigo-600 ${refreshingRole ? 'animate-spin' : ''}`} />
                          <span>{refreshingRole ? 'जाँच हुँदैछ...' : 'ओनर/एडमिन भूमिका पुनः जाँच'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void onSignOut();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-rose-50 flex items-center gap-2 text-rose-700 font-semibold cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign Out (लगआउट)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {/* Compact Voice-to-Text Language Preference Settings Menu */}
            <div className="relative shrink-0" ref={settingsRef}>
              <button
                type="button"
                aria-expanded={settingsMenuOpen}
                onClick={() => {
                  setSettingsMenuOpen(prev => !prev);
                  setNotifMenuOpen(false);
                  setExportMenuOpen(false);
                  setAccountMenuOpen(false);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Gemini माइक तथा आवाज भाषा सेटिङ (नेपाली / English)"
              >
                <Settings className="w-3 h-3 text-amber-300 shrink-0" />
                <span className="hidden sm:inline">सेटिङ</span>
                <span className="px-1 py-0 rounded bg-slate-900 text-amber-300 text-[9.5px] font-bold">
                  {voiceLang === 'ne' ? 'नेपाली' : voiceLang === 'en' ? 'EN' : 'Auto'}
                </span>
              </button>

              {settingsMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-white text-slate-800 shadow-2xl border border-slate-200 py-2 z-50 text-xs">
                  <div className="px-3.5 py-1.5 border-b border-slate-100 flex items-center gap-1.5 font-bold text-slate-900">
                    <Languages className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>Gemini माइक आवाज भाषा (STT)</span>
                  </div>
                  <div className="p-1.5 space-y-1">
                    {(
                      [
                        {
                          id: 'ne',
                          label: 'नेपाली (Nepali Legal)',
                          desc: 'शुद्ध नेपाली कानुनी शब्द र देवनागरी प्राथमिकता',
                        },
                        {
                          id: 'en',
                          label: 'English',
                          desc: 'अङ्ग्रेजी कानुनी उच्चारण प्राथमिकता',
                        },
                        {
                          id: 'auto',
                          label: 'Auto (मिश्रित नेपाली + EN)',
                          desc: 'बोलीअनुसार नेपाली वा अङ्ग्रेजी पहिचान',
                        },
                      ] as { id: VoiceLanguagePref; label: string; desc: string }[]
                    ).map(opt => {
                      const active = voiceLang === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setVoiceLang(opt.id);
                            setSettingsMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left flex items-start justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-indigo-50 text-indigo-950 border border-indigo-200'
                              : 'hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold">{opt.label}</div>
                            <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                              {opt.desc}
                            </div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="px-3 py-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-700">आवाज गति र लक</span>
                    <VoiceSpeedLockControls variant="light" compact />
                  </div>
                </div>
              )}
            </div>

            <FontSizeControls variant="dark" className="hidden lg:inline-flex" />
          </div>
        </div>
      </div>
    </FontSizeScope>
  );
};
