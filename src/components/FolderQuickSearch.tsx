import React, { useState, useMemo, useDeferredValue } from 'react';
import {
  Search,
  X,
  Globe,
  RefreshCw,
  FileText,
  Eye,
  Columns,
  Sparkles,
  GitCompare,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  ArrowRight,
  KeyRound,
  EyeOff,
} from 'lucide-react';
import type { GroundingSource, LegalRow, StoredDafaSummaryRecord } from '../types';
import type { ThemeColor } from './UnifiedFolderView';
import {
  isAnusuchiRow,
  getDisplaySectionId,
  getDisplaySectionTitle,
  getDisplaySectionPage,
  formatAnusuchiIdOnly,
  formatAnusuchiTitleClean,
} from '../utils/urlUtils';
import { toPhysicalPdfPage } from '../utils/pdfPageMap';
import { devaToNum, toDeva } from '../utils/markdownUtils';
import { buildDafaSummaryDocId } from '../services/firestoreSummaryStore';
import {
  buildRowSummarySearchText,
  hasSummaryMatch,
  matchesPreparedLegalRow,
  prepareLegalQuery,
  scorePreparedLegalRowMatch,
  splitTextForHighlight,
} from '../utils/legalSearch';
import { toDevaDigits } from '../utils/summaryCoverage';
import { safeFetchJson } from '../utils/safeFetchJson';
import { useUserGeminiKeySession } from '../utils/userGeminiKeySession';

interface FolderQuickSearchProps {
  folderId: string;
  folderName: string;
  themeColor: ThemeColor;
  folderRows: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  onOpenModal: (row: LegalRow, contextList?: LegalRow[]) => void;
  onOpenPdf: (path: string, page: string, highlightText?: string) => void;
  onOpenMdSync?: (filename: string, page?: string) => void;
  onOpenCompare?: (row: LegalRow) => void;
}

interface FolderSmartAiResult {
  mode: 'pdf-only' | 'pdf-and-internet';
  modelUsed: string;
  confirmedPdfName?: string;
  confirmedFolder?: string;
  confirmedPdfPath?: string;
  headerTitle?: string;
  pageLabel?: string;
  physicalPdfPage?: number;
  answerNepali: string;
  keyPoints: string[];
  groundingSources: GroundingSource[];
  searchQueries: string[];
  extractedPdfUsed: boolean;
  internetWarning?: string;
}

interface FolderSearchThemeStyle {
  wrapBorder: string;
  wrapBg: string;
  iconText: string;
  inputFocus: string;
  submitBtn: string;
  scopeBadge: string;
  resultAccent: string;
}

const SEARCH_THEME_STYLES: Record<ThemeColor, FolderSearchThemeStyle> = {
  red: {
    wrapBorder: 'border-red-200',
    wrapBg: 'bg-red-50/40',
    iconText: 'text-red-600',
    inputFocus: 'focus:border-red-500 focus:ring-red-500/20',
    submitBtn: 'bg-red-700 hover:bg-red-600',
    scopeBadge: 'bg-red-100/80 text-red-900 border-red-200',
    resultAccent: 'border-red-200',
  },
  blue: {
    wrapBorder: 'border-blue-200',
    wrapBg: 'bg-blue-50/40',
    iconText: 'text-blue-600',
    inputFocus: 'focus:border-blue-500 focus:ring-blue-500/20',
    submitBtn: 'bg-blue-700 hover:bg-blue-600',
    scopeBadge: 'bg-blue-100/80 text-blue-900 border-blue-200',
    resultAccent: 'border-blue-200',
  },
  emerald: {
    wrapBorder: 'border-emerald-200',
    wrapBg: 'bg-emerald-50/40',
    iconText: 'text-emerald-600',
    inputFocus: 'focus:border-emerald-500 focus:ring-emerald-500/20',
    submitBtn: 'bg-emerald-700 hover:bg-emerald-600',
    scopeBadge: 'bg-emerald-100/80 text-emerald-900 border-emerald-200',
    resultAccent: 'border-emerald-200',
  },
  orange: {
    wrapBorder: 'border-orange-200',
    wrapBg: 'bg-orange-50/40',
    iconText: 'text-orange-600',
    inputFocus: 'focus:border-orange-500 focus:ring-orange-500/20',
    submitBtn: 'bg-orange-700 hover:bg-orange-600',
    scopeBadge: 'bg-orange-100/80 text-orange-900 border-orange-200',
    resultAccent: 'border-orange-200',
  },
  teal: {
    wrapBorder: 'border-teal-200',
    wrapBg: 'bg-teal-50/40',
    iconText: 'text-teal-600',
    inputFocus: 'focus:border-teal-500 focus:ring-teal-500/20',
    submitBtn: 'bg-teal-700 hover:bg-teal-600',
    scopeBadge: 'bg-teal-100/80 text-teal-900 border-teal-200',
    resultAccent: 'border-teal-200',
  },
  indigo: {
    wrapBorder: 'border-indigo-200',
    wrapBg: 'bg-indigo-50/40',
    iconText: 'text-indigo-600',
    inputFocus: 'focus:border-indigo-500 focus:ring-indigo-500/20',
    submitBtn: 'bg-indigo-700 hover:bg-indigo-600',
    scopeBadge: 'bg-indigo-100/80 text-indigo-900 border-indigo-200',
    resultAccent: 'border-indigo-200',
  },
  rose: {
    wrapBorder: 'border-rose-200',
    wrapBg: 'bg-rose-50/40',
    iconText: 'text-rose-600',
    inputFocus: 'focus:border-rose-500 focus:ring-rose-500/20',
    submitBtn: 'bg-rose-700 hover:bg-rose-600',
    scopeBadge: 'bg-rose-100/80 text-rose-900 border-rose-200',
    resultAccent: 'border-rose-200',
  },
  amber: {
    wrapBorder: 'border-amber-200',
    wrapBg: 'bg-amber-50/40',
    iconText: 'text-amber-700',
    inputFocus: 'focus:border-amber-500 focus:ring-amber-500/20',
    submitBtn: 'bg-amber-700 hover:bg-amber-600',
    scopeBadge: 'bg-amber-100/80 text-amber-900 border-amber-200',
    resultAccent: 'border-amber-200',
  },
  purple: {
    wrapBorder: 'border-purple-200',
    wrapBg: 'bg-purple-50/40',
    iconText: 'text-purple-600',
    inputFocus: 'focus:border-purple-500 focus:ring-purple-500/20',
    submitBtn: 'bg-purple-700 hover:bg-purple-600',
    scopeBadge: 'bg-purple-100/80 text-purple-900 border-purple-200',
    resultAccent: 'border-purple-200',
  },
  cyan: {
    wrapBorder: 'border-cyan-200',
    wrapBg: 'bg-cyan-50/40',
    iconText: 'text-cyan-700',
    inputFocus: 'focus:border-cyan-500 focus:ring-cyan-500/20',
    submitBtn: 'bg-cyan-700 hover:bg-cyan-600',
    scopeBadge: 'bg-cyan-100/80 text-cyan-900 border-cyan-200',
    resultAccent: 'border-cyan-200',
  },
};

const FOLDER_PLACEHOLDER_EXAMPLES: Record<string, string> = {
  '१.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: धारा ५, मुलुकी देवानी दफा ७)...',
  '२.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: भूमि ऐन दफा १२, नापजाँच, मालपोत)...',
  '३.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: अध्यादेश दफा ३, वन संशोधन)...',
  '४.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: नियमावली नियम ५, अनुसूची-१)...',
  '५.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: भूमि प्रशासन निर्देशिका, स्रेस्ता)...',
  '८.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: अख्तियार दफा ३, भ्रष्टाचार निवारण)...',
  '९.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: भूमि आयोग कार्यविधि, लगत, हदबन्दी)...',
  '१०.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: सुकुम्बासी आयोग गठन आदेश)...',
  '११.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: जोड्नु पर्ने कानुन, कार्यविधि दफा)...',
  '१२.': 'यस फोल्डरमा खोज्नुहोस् (जस्तै: मालपोत सेवा, नापी, भूउपयोग)...',
};

export const FolderQuickSearch: React.FC<FolderQuickSearchProps> = ({
  folderId,
  folderName,
  themeColor,
  folderRows,
  cachedDafaMap,
  onOpenModal,
  onOpenPdf,
  onOpenMdSync,
  onOpenCompare,
}) => {
  const s = SEARCH_THEME_STYLES[themeColor];
  const {
    userApiKey,
    keyStatus,
    keyMessage,
    verifiedMeta,
    isKeyValid,
    setUserApiKey,
    checkApiKey,
    clearApiKey,
  } = useUserGeminiKeySession();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [useExternalInternet, setUseExternalInternet] = useState(false);
  const [limit, setLimit] = useState(8);
  const [showInlineKeyBox, setShowInlineKeyBox] = useState(false);
  const [showKeyText, setShowKeyText] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<FolderSmartAiResult | null>(null);
  const [lastAiSignature, setLastAiSignature] = useState('');

  const placeholder =
    FOLDER_PLACEHOLDER_EXAMPLES[folderId] ||
    `${folderName} भित्र मात्र खोज्नुहोस्...`;

  const rowDafaMap = useMemo(() => {
    const m = new Map<LegalRow, StoredDafaSummaryRecord>();
    if (!cachedDafaMap) return m;
    for (const r of folderRows) {
      const rec = cachedDafaMap.get(buildDafaSummaryDocId(r));
      if (rec) m.set(r, rec);
    }
    return m;
  }, [folderRows, cachedDafaMap]);

  const searchResult = useMemo(() => {
    const trimmed = deferredQuery.trim();
    if (!trimmed) {
      return {
        matches: [] as LegalRow[],
        pdfCount: 0,
        totalMatches: 0,
      };
    }

    const prepared = prepareLegalQuery(trimmed);
    const { parsed } = prepared;
    const scored: { row: LegalRow; score: number }[] = [];

    for (const row of folderRows) {
      const dafaRec = rowDafaMap.get(row);
      if (!matchesPreparedLegalRow(row, prepared, dafaRec)) continue;
      const score = scorePreparedLegalRowMatch(row, prepared, dafaRec);
      scored.push({ row, score });
    }

    scored.sort(
      (a, b) => b.score - a.score || (a.row.order_index || 0) - (b.row.order_index || 0)
    );

    let finalRows = scored.map(item => item.row);
    if (parsed.docHintTokens.length > 0 && parsed.numberTokens.length > 0 && scored.length > 0) {
      const topScore = scored[0].score;
      finalRows = scored.filter(item => item.score >= topScore - 40).map(item => item.row);
    }

    return {
      matches: finalRows,
      pdfCount: new Set(finalRows.map(r => r.pdf_path || r.pdf_name)).size,
      totalMatches: finalRows.length,
    };
  }, [folderRows, rowDafaMap, deferredQuery]);

  const displayedMatches = useMemo(
    () => searchResult.matches.slice(0, limit),
    [searchResult.matches, limit]
  );

  const runFolderAiSearch = async () => {
    const activeQuery = query.trim();
    if (!activeQuery) return;

    if (!isKeyValid) {
      setShowInlineKeyBox(true);
      setAiResult(null);
      setAiError(
        useExternalInternet
          ? 'PDF + बाह्य इन्टरनेट खोज्न कृपया तल आफ्नो मान्य Gemini API Key राखेर Check गर्नुहोस्।'
          : 'विस्तृत AI सारांश उत्तरको लागि Gemini API Key राखेर Check गर्नुहोस् (तल PDF संरचना नतिजा देखाइएको छ)।'
      );
      return;
    }

    const sig = `${folderId}::${activeQuery}::${useExternalInternet ? 'G' : 'PDF'}`;
    if (sig === lastAiSignature && aiResult && !aiError) {
      return;
    }

    setAiLoading(true);
    setAiError('');
    setLastAiSignature(sig);

    try {
      const prepared = prepareLegalQuery(activeQuery);
      const candidates = folderRows
        .map(row => {
          const dafaRec = rowDafaMap.get(row);
          if (!matchesPreparedLegalRow(row, prepared, dafaRec)) return null;
          return {
            row,
            cleanSum: buildRowSummarySearchText(dafaRec),
            score: scorePreparedLegalRowMatch(row, prepared, dafaRec),
          };
        })
        .filter((x): x is { row: LegalRow; cleanSum: string; score: number } => Boolean(x))
        .sort((a, b) => b.score - a.score || (a.row.order_index || 0) - (b.row.order_index || 0))
        .slice(0, 5)
        .map(({ row, cleanSum }) => {
          const isAnu = isAnusuchiRow(row);
          const secId = getDisplaySectionId(row);
          const secTitle = getDisplaySectionTitle(row);
          const secPage = getDisplaySectionPage(row);
          const anuId = formatAnusuchiIdOnly(row.anusuchi_id);
          const anuTitle = formatAnusuchiTitleClean(row.anusuchi_title);
          return {
            folderName: row.folder_name,
            subfolderName: row.subfolder_name || '',
            pdfName: row.pdf_name,
            pdfPath: row.pdf_path,
            recordType: isAnu ? 'अनुसूची' : row.type || 'दफा',
            sectionId: isAnu ? anuId : secId,
            headerTitle: isAnu ? anuTitle || secTitle : secTitle || anuTitle,
            page: isAnu ? row.anusuchi_print_page || secPage || '१' : secPage || '१',
            cachedSummaryNepali: cleanSum || undefined,
          };
        });

      const { ok, data } = await safeFetchJson('/api/gemini/smart-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: activeQuery,
          userApiKey: userApiKey.trim(),
          useGoogleSearch: useExternalInternet,
          candidates,
          preferredModel: verifiedMeta.model,
          preferredVertexai: verifiedMeta.vertexai,
          scopeFolderName: folderName,
        }),
      });

      if (!ok || !data?.success || !data?.result) {
        setAiError(data?.error || 'खोज नतिजा तयार गर्न सकिएन।');
        setAiResult(null);
        return;
      }

      setAiResult(data.result as FolderSmartAiResult);
      setShowInlineKeyBox(false);
    } catch (err: any) {
      setAiError(err?.message || 'सर्भरसँग सम्पर्क हुन सकेन।');
      setAiResult(null);
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runFolderAiSearch();
  };

  const handleClear = () => {
    setQuery('');
    setAiResult(null);
    setAiError('');
    setLastAiSignature('');
    setLimit(8);
  };

  const hasQuery = query.trim().length > 0;
  const primaryMatchedRow = searchResult.matches[0];

  return (
    <div className="space-y-2 w-full">
      {/* Compact Unique Search Bar */}
      <form
        onSubmit={handleSubmit}
        className={`flex flex-wrap sm:flex-nowrap items-center gap-1.5 p-1.5 rounded-lg border ${s.wrapBorder} ${s.wrapBg}`}
      >
        <div className="relative flex-1 min-w-[170px]">
          <Search className={`w-3.5 h-3.5 ${s.iconText} absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none`} />
          <input
            type="text"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setLimit(8);
              setAiError('');
              if (!e.target.value.trim()) {
                setAiResult(null);
              }
            }}
            placeholder={placeholder}
            className={`w-full pl-8 pr-7 py-1.5 text-xs rounded-md border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${s.inputFocus}`}
          />
          {hasQuery && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
              title="खाली गर्नुहोस्"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Folder-scope & External Internet Toggle + Search Button */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <label
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md border text-[11px] font-bold cursor-pointer select-none transition-colors ${
              useExternalInternet
                ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="टिक लगाएमा यस फोल्डरका PDF + बाह्य इन्टरनेट दुवै खोजिन्छ"
          >
            <input
              type="checkbox"
              checked={useExternalInternet}
              onChange={e => {
                const checked = e.target.checked;
                setUseExternalInternet(checked);
                setAiError('');
                if (checked && !isKeyValid) {
                  setShowInlineKeyBox(true);
                }
              }}
              className="w-3 h-3 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
            />
            <Globe className={`w-3 h-3 ${useExternalInternet ? 'text-emerald-600' : 'text-slate-500'}`} />
            <span>बाह्य इन्टरनेट</span>
          </label>

          <button
            type="submit"
            disabled={!hasQuery || aiLoading}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:bg-slate-300 transition-colors ${s.submitBtn}`}
          >
            {aiLoading ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <Search className="w-3 h-3" />
            )}
            <span>खोज्नुहोस्</span>
          </button>

          {!isKeyValid && (
            <button
              type="button"
              onClick={() => setShowInlineKeyBox(v => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors ${
                showInlineKeyBox
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="Gemini API Key राख्नुहोस् वा जाँच गर्नुहोस्"
            >
              <KeyRound className="w-3 h-3" />
              <span className="hidden sm:inline">Key</span>
            </button>
          )}
        </div>
      </form>

      {/* Compact Inline Gemini Key Helper (Only when toggled or needed for AI/External Search) */}
      {showInlineKeyBox && !isKeyValid && (
        <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
          <KeyRound className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <input
              type={showKeyText ? 'text' : 'password'}
              value={userApiKey}
              onChange={e => setUserApiKey(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void checkApiKey().then(ok => {
                    if (ok) {
                      setAiError('');
                      setShowInlineKeyBox(false);
                    }
                  });
                }
              }}
              placeholder="Gemini API Key राख्नुहोस् (AIza... वा AQ....)"
              autoComplete="off"
              className="w-full pl-2.5 pr-12 py-1 text-xs rounded-md border border-slate-300 bg-white focus:outline-none focus:border-indigo-500"
            />
            <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center">
              <button
                type="button"
                onClick={() => setShowKeyText(v => !v)}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                title={showKeyText ? 'लुकाउनुहोस्' : 'देखाउनुहोस्'}
              >
                {showKeyText ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              </button>
              {userApiKey && (
                <button
                  type="button"
                  onClick={clearApiKey}
                  className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="हटाउनुहोस्"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={keyStatus === 'checking'}
            onClick={() =>
              void checkApiKey().then(ok => {
                if (ok) {
                  setAiError('');
                  setShowInlineKeyBox(false);
                }
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
          >
            {keyStatus === 'checking' ? (
              <RefreshCw className="w-3 h-3 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
            )}
            <span>Check</span>
          </button>
          {keyStatus === 'invalid' && keyMessage && (
            <span className="text-[11px] text-rose-700 font-semibold">{keyMessage}</span>
          )}
        </div>
      )}

      {/* Error / Notice */}
      {aiError && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>{aiError}</span>
          </div>
          <button
            type="button"
            onClick={() => setAiError('')}
            className="text-amber-700 hover:text-amber-900 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Loading Indicator */}
      {aiLoading && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-indigo-900">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
          <span>
            {useExternalInternet
              ? `“${folderName}” का PDF + बाह्य इन्टरनेटमा खोजिँदैछ...`
              : `“${folderName}” भित्रका PDF मा खोजिँदैछ...`}
          </span>
        </div>
      )}

      {/* Compact Folder AI Result Card */}
      {aiResult && !aiLoading && hasQuery && (
        <div
          className={`rounded-lg border p-3 space-y-2 ${
            aiResult.mode === 'pdf-and-internet'
              ? 'border-emerald-300 bg-emerald-50/40'
              : `${s.resultAccent} bg-white`
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-bold">
              {aiResult.mode === 'pdf-and-internet' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                  <Globe className="w-3 h-3 text-emerald-700" />
                  <span>PDF + बाह्य इन्टरनेट नतिजा</span>
                </span>
              ) : (
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${s.scopeBadge}`}>
                  <FileText className="w-3 h-3" />
                  <span>फोल्डर PDF नतिजा</span>
                </span>
              )}
              {aiResult.extractedPdfUsed && (
                <span className="text-emerald-700 font-semibold">· PDF पाठ प्रमाणित</span>
              )}
            </div>
            <span className="font-mono text-slate-400">{aiResult.modelUsed}</span>
          </div>

          {aiResult.internetWarning && (
            <div className="rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>{aiResult.internetWarning}</span>
            </div>
          )}

          {/* 1. Highlighted Header */}
          {(aiResult.headerTitle || primaryMatchedRow) && (
            <div className="rounded-md bg-amber-50/90 border border-amber-200 border-l-4 border-l-amber-500 px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              {primaryMatchedRow && (
                <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-950 text-[10px] font-bold">
                  {isAnusuchiRow(primaryMatchedRow)
                    ? formatAnusuchiIdOnly(primaryMatchedRow.anusuchi_id) || 'अनुसूची'
                    : `${primaryMatchedRow.type || 'दफा'} ${getDisplaySectionId(primaryMatchedRow) || ''}`.trim()}
                </span>
              )}
              <span className="font-bold text-slate-950">
                {aiResult.headerTitle ||
                  (primaryMatchedRow
                    ? getDisplaySectionTitle(primaryMatchedRow) ||
                      formatAnusuchiTitleClean(primaryMatchedRow.anusuchi_title)
                    : '')}
              </span>
            </div>
          )}

          {/* 2. सारांश (directly below Highlighted Header, directly above स्रोत) */}
          <div className="rounded-md bg-white border border-slate-200 px-2.5 py-1.5 space-y-1">
            <div className="text-[10px] font-extrabold text-emerald-800">सारांश:</div>
            <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-line">
              {aiResult.answerNepali}
            </p>
          </div>

          {/* 3. स्रोत (directly below सारांश) */}
          {(aiResult.confirmedPdfName ||
            (aiResult.groundingSources && aiResult.groundingSources.length > 0)) && (
            <div className="pt-1.5 border-t border-slate-200/80 space-y-1">
              {aiResult.confirmedPdfName && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-bold text-slate-800">स्रोत:</span>
                  <span className="font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                    {aiResult.confirmedPdfName}
                  </span>
                  {aiResult.pageLabel && (
                    <span className="font-mono text-indigo-800 bg-white border border-indigo-200 px-1.5 py-0.5 rounded">
                      {aiResult.pageLabel}
                    </span>
                  )}
                </div>
              )}

              {aiResult.groundingSources && aiResult.groundingSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold text-emerald-900">बाहिरी स्रोत:</span>
                  {aiResult.groundingSources.map((src, idx) => (
                    <a
                      key={`${src.uri}_${idx}`}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px]"
                    >
                      <span className="truncate max-w-[180px]">{src.title}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {primaryMatchedRow && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() =>
                  onOpenPdf(
                    primaryMatchedRow.pdf_path,
                    String(getDisplaySectionPage(primaryMatchedRow) || '1'),
                    getDisplaySectionId(primaryMatchedRow) ||
                      getDisplaySectionTitle(primaryMatchedRow)
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>PDF पृष्ठ</span>
              </button>
              {onOpenMdSync && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenMdSync(
                      primaryMatchedRow.pdf_name,
                      String(getDisplaySectionPage(primaryMatchedRow) || '1')
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-semibold cursor-pointer"
                >
                  <Columns className="w-3 h-3" />
                  <span>MD</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenModal(primaryMatchedRow, searchResult.matches)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-amber-300" />
                <span>विवरण</span>
              </button>
              {onOpenCompare && (
                <button
                  type="button"
                  onClick={() => onOpenCompare(primaryMatchedRow)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  <GitCompare className="w-3 h-3" />
                  <span>तुलना</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Folder-Only Structure Matches Tray */}
      {hasQuery && (!aiResult || aiResult.mode === 'pdf-only' || searchResult.totalMatches > 0) && (
        <div className={`rounded-lg border ${s.resultAccent} bg-white/95 p-2.5 space-y-2`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 tabular-nums">
              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${s.scopeBadge}`}>
                {folderId} फोल्डर मात्र
              </span>
              <span>
                नतिजा: <strong>{toDevaDigits(searchResult.totalMatches)}</strong> रेकर्ड ·{' '}
                <strong>{toDevaDigits(searchResult.pdfCount)}</strong> PDF
              </span>
            </div>
            <button
              type="button"
              onClick={handleClear}
              className="text-[11px] text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
            >
              बन्द गर्नुहोस् ✕
            </button>
          </div>

          {searchResult.totalMatches === 0 ? (
            <div className="rounded bg-slate-50 border border-slate-200 p-2.5 text-center text-[11px] text-slate-600">
              “{query}” सँग मिल्दो सामग्री यस फोल्डरमा फेला परेन।
              {!useExternalInternet && ' बाह्य इन्टरनेटबाट पनि खोज्न "बाह्य इन्टरनेट" मा टिक लगाएर "खोज्नुहोस्" थिच्नुहोस्।'}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
              {displayedMatches.map((row, idx) => {
                const isAnu = isAnusuchiRow(row);
                const secId = getDisplaySectionId(row);
                const secTitle = getDisplaySectionTitle(row);
                const secPage = getDisplaySectionPage(row);
                const anuId = formatAnusuchiIdOnly(row.anusuchi_id);
                const anuTitle = formatAnusuchiTitleClean(row.anusuchi_title);
                const rawPage = isAnu
                  ? row.anusuchi_print_page || secPage || '1'
                  : secPage || row.anusuchi_print_page || '1';
                const physPage = toPhysicalPdfPage(row.pdf_path, devaToNum(rawPage));
                const dafaRec = rowDafaMap.get(row);
                const cleanSumText = buildRowSummarySearchText(dafaRec);
                const hasCleanSummary = Boolean(cleanSumText);
                const summaryMatched = Boolean(cleanSumText && hasSummaryMatch(deferredQuery, cleanSumText));
                const highlightText = isAnu ? anuId || anuTitle : secId || secTitle;

                return (
                  <div
                    key={`${row.order_index ?? idx}_${row.pdf_path}_${secId}_${anuId}`}
                    className="rounded-lg border border-slate-200 hover:border-slate-300 bg-slate-50/50 hover:bg-white p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      {/* 1. Highlighted Header */}
                      <div className="flex flex-wrap items-center gap-1.5 rounded bg-amber-50/90 border border-amber-200/90 border-l-4 border-l-amber-500 px-2 py-1">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            isAnu
                              ? 'bg-purple-100 text-purple-800 border border-purple-200'
                              : 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                          }`}
                        >
                          {isAnu ? anuId || 'अनुसूची' : `${row.type || 'दफा'} ${secId || ''}`.trim()}
                        </span>
                        <span className="font-bold text-slate-950 text-xs leading-snug">
                          {isAnu ? anuTitle || secTitle : secTitle || anuTitle}
                        </span>
                        {summaryMatched && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            सारांशमा भेटियो
                          </span>
                        )}
                      </div>

                      {/* 2. सारांश (directly below Highlighted Header, directly above स्रोत) */}
                      {hasCleanSummary && dafaRec?.summaryNepali && (
                        <div className="rounded bg-white border border-slate-200 px-2 py-1 text-[11px] text-slate-800 leading-relaxed">
                          <span className="font-bold text-emerald-800 mr-1">सारांश:</span>
                          <span>
                            {splitTextForHighlight(dafaRec.summaryNepali, deferredQuery).map((part, pIdx) =>
                              part.match ? (
                                <mark key={pIdx} className="bg-amber-200/80 text-slate-950 rounded px-0.5">
                                  {part.text}
                                </mark>
                              ) : (
                                <React.Fragment key={pIdx}>{part.text}</React.Fragment>
                              )
                            )}
                          </span>
                        </div>
                      )}

                      {/* 3. स्रोत (directly below सारांश) */}
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                        <span className="font-bold text-slate-700">स्रोत:</span>
                        {row.subfolder_name && (
                          <>
                            <span>{row.subfolder_name}</span>
                            <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                          </>
                        )}
                        <span className="font-semibold text-rose-800">
                          {row.pdf_name} (पृ. {toDeva(rawPage)}
                          {physPage !== devaToNum(rawPage) ? ` → PDF ${toDeva(physPage)}` : ''})
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenPdf(row.pdf_path, String(rawPage), highlightText)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-semibold cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>PDF</span>
                      </button>
                      {onOpenMdSync && (
                        <button
                          type="button"
                          onClick={() => onOpenMdSync(row.pdf_name, String(rawPage))}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-semibold cursor-pointer"
                        >
                          <Columns className="w-3 h-3" />
                          <span>MD</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenModal(row, searchResult.matches)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-semibold cursor-pointer"
                      >
                        <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                        <span>विवरण</span>
                      </button>
                      {onOpenCompare && (
                        <button
                          type="button"
                          onClick={() => onOpenCompare(row)}
                          className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-semibold cursor-pointer"
                        >
                          <GitCompare className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {searchResult.totalMatches > limit && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setLimit(l => l + 12)}
                    className="px-3 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                  >
                    थप देखाउनुहोस् ({toDevaDigits(searchResult.totalMatches - limit)} बाँकी)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
