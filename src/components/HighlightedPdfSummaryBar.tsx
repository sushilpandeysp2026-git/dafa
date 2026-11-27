import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp } from 'lucide-react';
import type { LegalRow, StoredDafaSummaryRecord } from '../types';
import type { PdfHighlightMatchInfo } from './PdfCanvasViewer';
import { findHighlightedDafaSummary } from '../utils/highlightedDafaLookup';

interface HighlightedPdfSummaryBarProps {
  matchInfo: PdfHighlightMatchInfo | null;
  allRows?: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  compact?: boolean;
  className?: string;
}

export const HighlightedPdfSummaryBar: React.FC<HighlightedPdfSummaryBarProps> = ({
  matchInfo,
  allRows = [],
  cachedDafaMap,
  compact = false,
  className = '',
}) => {
  const [expanded, setExpanded] = useState(false);

  const resolved = useMemo(() => {
    if (!matchInfo?.matched) return null;
    return findHighlightedDafaSummary({
      pdfPath: matchInfo.pdfPath,
      physicalPage: matchInfo.page,
      highlightText: matchInfo.highlightText,
      matchedLineText: matchInfo.matchedLineText,
      requireExactPage: Boolean(matchInfo.isScannedPage),
      allRows,
      cachedDafaMap,
    });
  }, [matchInfo, allRows, cachedDafaMap]);

  if (!matchInfo?.matched || !resolved) {
    return null;
  }

  const hasLongContent =
    resolved.summaryNepali.length > (compact ? 140 : 210) ||
    resolved.keyObligations.length > 0;

  return (
    <div
      className={`bg-slate-900/95 border-t border-emerald-500/45 text-slate-100 shrink-0 ${
        compact ? 'px-3 py-2' : 'px-4 sm:px-5 py-2.5'
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-bold shrink-0">
            <BookOpen className="w-3 h-3" />
            <span>AI दफा सारांश</span>
          </span>
          <span
            className={`font-bold text-amber-200 truncate ${
              compact ? 'text-[11px] max-w-[230px]' : 'text-xs sm:text-[13px]'
            }`}
            title={resolved.headerLabel}
          >
            {resolved.headerLabel}
          </span>
          {resolved.pageLabel && (
            <span className="text-[10px] text-slate-400 font-medium shrink-0">
              ({resolved.pageLabel})
            </span>
          )}
        </div>

        {hasLongContent && (
          <button
            type="button"
            onClick={() => setExpanded(prev => !prev)}
            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-300 hover:text-emerald-200 shrink-0 cursor-pointer"
          >
            <span>{expanded ? 'संक्षिप्त' : 'पूरा हेर्नुहोस्'}</span>
            {expanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronUp className="w-3 h-3" />
            )}
          </button>
        )}
      </div>

      <div
        className={`mt-1.5 overflow-y-auto pr-1 text-slate-200 leading-relaxed ${
          compact
            ? expanded
              ? 'max-h-32 text-[11px]'
              : 'max-h-14 text-[11px]'
            : expanded
              ? 'max-h-48 text-xs sm:text-[13px]'
              : 'max-h-20 text-xs'
        }`}
      >
        <p className="whitespace-pre-line">{resolved.summaryNepali}</p>

        {expanded && resolved.keyObligations.length > 0 && (
          <ul className="mt-1.5 pt-1.5 border-t border-slate-700/80 space-y-1 list-disc list-inside text-[11px] text-emerald-200/95">
            {resolved.keyObligations.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
