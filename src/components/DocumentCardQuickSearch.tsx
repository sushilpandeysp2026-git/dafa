import React, { useState, useMemo } from 'react';
import {
  Search,
  X,
  RefreshCw,
  Eye,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import type { LegalRow, StoredDafaSummaryRecord } from '../types';
import type { ThemeColor } from './UnifiedFolderView';
import {
  isAnusuchiRow,
  getDisplaySectionId,
  getDisplaySectionTitle,
  getDisplaySectionPage,
  formatAnusuchiIdOnly,
  formatAnusuchiTitleClean,
} from '../utils/urlUtils';
import { toDeva } from '../utils/markdownUtils';
import { buildDafaSummaryDocId } from '../utils/summaryDocIds';
import { isDirtyOrIncompleteDafaRecord } from '../utils/summarySanitizer';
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

interface DocumentCardQuickSearchProps {
  folderName: string;
  pdfName: string;
  pdfPath: string;
  themeColor: ThemeColor;
  docRows: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  onOpenPdf: (path: string, page: string, highlightText?: string) => void;
  onOpenModal: (row: LegalRow, contextList?: LegalRow[]) => void;
}

const MINI_THEME_STYLES: Record<ThemeColor, { ring: string; btn: string; badge: string }> = {
  red: { ring: 'focus:border-red-500 focus:ring-red-500/20', btn: 'bg-red-700 hover:bg-red-600', badge: 'text-red-700 bg-red-50 border-red-200' },
  blue: { ring: 'focus:border-blue-500 focus:ring-blue-500/20', btn: 'bg-blue-700 hover:bg-blue-600', badge: 'text-blue-700 bg-blue-50 border-blue-200' },
  emerald: { ring: 'focus:border-emerald-500 focus:ring-emerald-500/20', btn: 'bg-emerald-700 hover:bg-emerald-600', badge: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  orange: { ring: 'focus:border-orange-500 focus:ring-orange-500/20', btn: 'bg-orange-700 hover:bg-orange-600', badge: 'text-orange-700 bg-orange-50 border-orange-200' },
  teal: { ring: 'focus:border-teal-500 focus:ring-teal-500/20', btn: 'bg-teal-700 hover:bg-teal-600', badge: 'text-teal-700 bg-teal-50 border-teal-200' },
  indigo: { ring: 'focus:border-indigo-500 focus:ring-indigo-500/20', btn: 'bg-indigo-700 hover:bg-indigo-600', badge: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
  rose: { ring: 'focus:border-rose-500 focus:ring-rose-500/20', btn: 'bg-rose-700 hover:bg-rose-600', badge: 'text-rose-700 bg-rose-50 border-rose-200' },
  amber: { ring: 'focus:border-amber-500 focus:ring-amber-500/20', btn: 'bg-amber-700 hover:bg-amber-600', badge: 'text-amber-800 bg-amber-50 border-amber-200' },
  purple: { ring: 'focus:border-purple-500 focus:ring-purple-500/20', btn: 'bg-purple-700 hover:bg-purple-600', badge: 'text-purple-700 bg-purple-50 border-purple-200' },
  cyan: { ring: 'focus:border-cyan-500 focus:ring-cyan-500/20', btn: 'bg-cyan-700 hover:bg-cyan-600', badge: 'text-cyan-700 bg-cyan-50 border-cyan-200' },
};

export const DocumentCardQuickSearch: React.FC<DocumentCardQuickSearchProps> = ({
  folderName,
  pdfName,
  pdfPath,
  themeColor,
  docRows,
  cachedDafaMap,
  onOpenPdf,
  onOpenModal,
}) => {
  const styles = MINI_THEME_STYLES[themeColor] || MINI_THEME_STYLES.indigo;
  const { verifiedMeta, isSignedIn } = useUserGeminiKeySession();

  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [limit, setLimit] = useState(4);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiError, setAiError] = useState('');

  const shortTitle = useMemo(
    () => pdfName.replace(/\.pdf$/i, '').replace(/^[०-९\d.]+\s*/, '').slice(0, 26),
    [pdfName]
  );

  const rowDafaMap = useMemo(() => {
    const m = new Map<LegalRow, StoredDafaSummaryRecord>();
    if (!cachedDafaMap) return m;
    for (const r of docRows) {
      const rec = cachedDafaMap.get(buildDafaSummaryDocId(r));
      if (rec) m.set(r, rec);
    }
    return m;
  }, [docRows, cachedDafaMap]);

  // Searches strictly inside THIS PDF's rows ONLY (runs on Enter / खोज्नुहोस् / Clear)
  const matches = useMemo(() => {
    const trimmed = submittedQuery.trim();
    if (!trimmed) return [] as LegalRow[];

    const prepared = prepareLegalQuery(trimmed);
    const { parsed } = prepared;
    const scored: { row: LegalRow; score: number }[] = [];

    for (const row of docRows) {
      const dafaRec = rowDafaMap.get(row);
      if (!matchesPreparedLegalRow(row, prepared, dafaRec)) continue;
      const score = scorePreparedLegalRowMatch(row, prepared, dafaRec);
      scored.push({ row, score });
    }

    scored.sort(
      (a, b) => b.score - a.score || (a.row.order_index || 0) - (b.row.order_index || 0)
    );

    if (parsed.numberTokens.length > 0 && scored.length > 0) {
      const topScore = scored[0].score;
      return scored.filter(item => item.score >= topScore - 40).map(item => item.row);
    }

    return scored.map(item => item.row);
  }, [docRows, rowDafaMap, submittedQuery]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const activeQuery = query.trim();
    setSubmittedQuery(activeQuery);
    setLimit(4);
    if (!activeQuery) {
      setAiAnswer('');
      setAiError('');
      return;
    }

    // Only run Gemini deeper reading if user is signed in with Google;
    // otherwise local strict PDF structure search is already rendered below.
    if (!isSignedIn) {
      return;
    }

    setAiLoading(true);
    setAiError('');
    setAiAnswer('');

    try {
      const prepared = prepareLegalQuery(activeQuery);
      const localScored: { row: LegalRow; score: number }[] = [];
      for (const r of docRows) {
        const rec = rowDafaMap.get(r);
        if (matchesPreparedLegalRow(r, prepared, rec)) {
          localScored.push({ row: r, score: scorePreparedLegalRowMatch(r, prepared, rec) });
        }
      }
      localScored.sort((a, b) => b.score - a.score || (a.row.order_index || 0) - (b.row.order_index || 0));
      const candidates = localScored.slice(0, 4).map(({ row }) => {
        const dafaRec = rowDafaMap.get(row);
        const cleanSum = buildRowSummarySearchText(dafaRec);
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
          useGoogleSearch: false,
          candidates,
          preferredModel: verifiedMeta.model,
          preferredVertexai: verifiedMeta.vertexai,
          scopeFolderName: `${folderName} → ${pdfName}`,
        }),
      });

      if (!ok || !data?.success || !data?.result) {
        setAiError(data?.error || 'खोज नतिजा तयार गर्न सकिएन।');
        return;
      }

      setAiAnswer(String(data.result.answerNepali || '').trim());
    } catch (err: any) {
      setAiError(err?.message || 'सर्भरसँग सम्पर्क हुन सकेन।');
    } finally {
      setAiLoading(false);
    }
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    setQuery('');
    setSubmittedQuery('');
    setLimit(4);
    setAiAnswer('');
    setAiError('');
  };

  const hasQuery = query.trim().length > 0;
  const hasSubmittedQuery = submittedQuery.trim().length > 0;
  const shownMatches = matches.slice(0, limit);

  return (
    <div className="mt-2 space-y-1.5" onClick={e => e.stopPropagation()}>
      {/* Mini Per-PDF Search Form (Strictly Inside This PDF Only) */}
      <form onSubmit={handleSearchSubmit} className="flex items-center gap-1">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setAiError('');
              if (!e.target.value.trim()) {
                setSubmittedQuery('');
                setAiAnswer('');
              }
            }}
            placeholder={`${shortTitle ? `${shortTitle} (दफा/सारांश)` : 'दफा वा सारांश'} खोज...`}
            className={`w-full pl-6 pr-5 py-1 text-[11px] rounded-md border border-slate-200 bg-white/90 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 ${styles.ring}`}
          />
          {(hasQuery || hasSubmittedQuery) && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title="खाली गर्नुहोस्"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={!hasQuery || aiLoading}
          title="यस PDF भित्र मात्र खोज्नुहोस्"
          className={`inline-flex items-center justify-center p-1.5 rounded-md text-white disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer shrink-0 ${styles.btn}`}
        >
          {aiLoading ? (
            <RefreshCw className="w-3 h-3 animate-spin" />
          ) : (
            <Search className="w-3 h-3" />
          )}
        </button>
      </form>

      {/* AI Error if triggered */}
      {aiError && (
        <div className="rounded bg-amber-50 border border-amber-200 px-2 py-1 text-[10px] text-amber-900 flex items-center gap-1">
          <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
          <span className="truncate">{aiError}</span>
        </div>
      )}

      {/* AI Verified PDF Answer (Strict Single-PDF Scope) */}
      {aiAnswer && !aiLoading && hasSubmittedQuery && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-2 text-[11px] text-slate-800 leading-relaxed whitespace-pre-line">
          {aiAnswer}
        </div>
      )}

      {/* Instant Matches Strictly Within This PDF */}
      {hasSubmittedQuery && (
        <div className="rounded-md border border-slate-200 bg-white p-1.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-500 px-0.5">
            <span className={`px-1.5 py-0.2 rounded border font-semibold ${styles.badge}`}>
              यस PDF मात्र · {toDevaDigits(matches.length)} नतिजा
            </span>
            <button
              type="button"
              onClick={handleClear}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              ✕
            </button>
          </div>

          {matches.length === 0 ? (
            <div className="text-[10px] text-slate-500 py-1.5 px-1 text-center">
              यस PDF भित्र मिल्दो दफा/शीर्षक भेटिएन।
            </div>
          ) : (
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {shownMatches.map((row, idx) => {
                const isAnu = isAnusuchiRow(row);
                const secId = getDisplaySectionId(row);
                const secTitle = getDisplaySectionTitle(row);
                const secPage = getDisplaySectionPage(row);
                const anuId = formatAnusuchiIdOnly(row.anusuchi_id);
                const anuTitle = formatAnusuchiTitleClean(row.anusuchi_title);
                const rawPage = isAnu
                  ? row.anusuchi_print_page || secPage || '1'
                  : secPage || row.anusuchi_print_page || '1';
                const highlightText = isAnu
                  ? [anuId, anuTitle].filter(Boolean).join(' ')
                  : [secId, secTitle].filter(Boolean).join(' ');
                const badgeText = isAnu
                  ? anuId || 'अनुसूची'
                  : `${row.type || 'दफा'} ${secId || ''}`.trim();
                const titleText = isAnu ? anuTitle || secTitle : secTitle || anuTitle;

                const dafaRec = rowDafaMap.get(row);
                const cleanSumText = buildRowSummarySearchText(dafaRec);
                const cleanSummary =
                  dafaRec && !isDirtyOrIncompleteDafaRecord(dafaRec)
                    ? dafaRec.summaryNepali
                    : '';
                const summaryMatched = Boolean(cleanSumText && hasSummaryMatch(submittedQuery, cleanSumText));

                return (
                  <div
                    key={`${row.order_index ?? idx}_${secId}_${anuId}`}
                    className="rounded border border-slate-200 bg-slate-50/70 p-1.5 flex items-start justify-between gap-1.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      {/* 1. Highlighted Header */}
                      <div
                        className="text-[10px] font-bold text-slate-900 rounded bg-amber-50/90 border border-amber-200/80 border-l-2 border-l-amber-500 px-1.5 py-0.5 flex items-center gap-1 flex-wrap"
                        title={titleText}
                      >
                        <span className="text-indigo-800">{badgeText}</span>
                        <span className="truncate">{titleText}</span>
                        {summaryMatched && (
                          <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
                            सारांश
                          </span>
                        )}
                      </div>
                      {/* 2. सारांश (directly below Highlighted Header, directly above स्रोत) */}
                      {cleanSummary && (
                        <div className="text-[10px] text-slate-700 leading-snug bg-white rounded border border-slate-100 px-1.5 py-0.5">
                          <span className="font-bold text-emerald-800 mr-1">सारांश:</span>
                          <span>
                            {splitTextForHighlight(cleanSummary, submittedQuery).map((part, pIdx) =>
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
                      <div className="text-[9px] text-slate-500">
                        <span className="font-bold text-slate-700">स्रोत:</span> {pdfName} · पृ. {toDeva(rawPage)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenPdf(pdfPath, String(rawPage), highlightText)}
                        title="PDF पृष्ठ खोल्नुहोस्"
                        className="p-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                      >
                        <Eye className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenModal(row, docRows)}
                        title="विवरण हेर्नुहोस्"
                        className="p-1 rounded bg-slate-200/70 hover:bg-slate-300/70 text-slate-800 cursor-pointer"
                      >
                        <Sparkles className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {matches.length > limit && (
                <button
                  type="button"
                  onClick={() => setLimit(l => l + 6)}
                  className="w-full text-center py-0.5 text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  +{toDevaDigits(matches.length - limit)} थप हेर्नुहोस्
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
