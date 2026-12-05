import React from 'react';
import { X, Download, FileText, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { PdfCanvasViewer, type PdfHighlightMatchInfo } from './PdfCanvasViewer';
import { HighlightedPdfSummaryBar } from './HighlightedPdfSummaryBar';
import { FontSizeControls } from './FontSizeControls';
import { FontSizeScope } from '../context/FontSizeContext';
import { LegalDisclaimerNotice } from './LegalDisclaimerNotice';
import type { LegalRow, StoredDafaSummaryRecord } from '../types';
import {
  getPdfPageCalibration,
  getPrintedBookPageInfo,
  resetUserPdfPageOffset,
  setUserPdfPageOffset,
  toPhysicalPdfPage,
} from '../utils/pdfPageMap';
import { devaToNum, toDeva } from '../utils/markdownUtils';
import { findApplicableOrdinances } from '../utils/ordinanceMatcher';
import { OrdinanceHoverBadge } from './OrdinanceHoverBadge';

interface PdfViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  pdfPath: string;
  pdfName: string;
  targetPage?: string;
  highlightText?: string;
  isAdminOrOwner?: boolean;
  allRows?: LegalRow[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  onPageChange?: (physicalPage: number) => void;
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({
  isOpen,
  onClose,
  pdfPath,
  pdfName,
  targetPage,
  highlightText,
  isAdminOrOwner = false,
  allRows = [],
  cachedDafaMap,
  onPageChange,
}) => {
  const rawDataPage = devaToNum(targetPage || '1');
  const [currentPage, setCurrentPage] = React.useState(() => toPhysicalPdfPage(pdfPath, rawDataPage));
  const [totalPages, setTotalPages] = React.useState<number>(0);
  const [offsetVersion, setOffsetVersion] = React.useState<number>(0);
  const [highlightMatch, setHighlightMatch] = React.useState<PdfHighlightMatchInfo | null>(null);

  React.useEffect(() => {
    if (isOpen && pdfPath) {
      setCurrentPage(toPhysicalPdfPage(pdfPath, devaToNum(targetPage || '1')));
      setTotalPages(0);
    }
  }, [targetPage, pdfPath, isOpen]);

  React.useEffect(() => {
    if (isOpen && onPageChange) {
      onPageChange(currentPage);
    }
  }, [isOpen, currentPage, onPageChange]);

  const calibration = React.useMemo(
    () => getPdfPageCalibration(pdfPath),
    [pdfPath, offsetVersion]
  );

  const printedInfo = React.useMemo(
    () => getPrintedBookPageInfo(pdfPath, currentPage),
    [pdfPath, currentPage, offsetVersion]
  );

  const handleAdjustOffset = (delta: number) => {
    const nextOffset = calibration.effectivePhysicalOffset + delta;
    setUserPdfPageOffset(pdfPath, nextOffset);
    setOffsetVersion(v => v + 1);
    setCurrentPage(p => {
      const next = Math.max(1, p + delta);
      return totalPages > 0 ? Math.min(totalPages, next) : next;
    });
  };

  const handleResetOffset = () => {
    const prevEffective = calibration.effectivePhysicalOffset;
    resetUserPdfPageOffset(pdfPath);
    const restored = getPdfPageCalibration(pdfPath);
    const diff = restored.effectivePhysicalOffset - prevEffective;
    setOffsetVersion(v => v + 1);
    if (diff !== 0) {
      setCurrentPage(p => {
        const next = Math.max(1, p + diff);
        return totalPages > 0 ? Math.min(totalPages, next) : next;
      });
    }
  };

  const matchingOrdinances = React.useMemo(() => {
    return findApplicableOrdinances({
      targetPdfName: pdfName,
      allRows,
      cachedDafaMap,
    });
  }, [pdfName, allRows, cachedDafaMap]);

  if (!isOpen || !pdfPath) return null;

  const proxyUrl = `/api/pdf-proxy?path=${encodeURIComponent(pdfPath)}`;

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-1 sm:p-4"
      onClick={onClose}
    >
      <FontSizeScope
        windowId="pdf-viewer-modal"
        className="relative bg-slate-900 rounded-xl sm:rounded-2xl shadow-2xl border border-slate-700 w-full max-w-5xl h-[95dvh] sm:h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-2.5 sm:px-5 py-2 sm:py-3 bg-slate-800 text-white flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 border-b border-slate-700 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-red-600/20 border border-red-500/40 flex items-center justify-center text-red-400 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="overflow-hidden space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="font-bold text-xs sm:text-base text-white truncate max-w-[200px] sm:max-w-none">
                  {pdfName}
                </h3>
                <OrdinanceHoverBadge
                  ordinances={matchingOrdinances}
                  onOpenPdf={(p, pg) => {
                    setCurrentPage(toPhysicalPdfPage(p, devaToNum(pg)));
                  }}
                />
              </div>
              <div className="flex items-center gap-2 text-[11px] sm:text-xs text-slate-400 truncate">
                {isAdminOrOwner && !pdfPath.startsWith('blob:') && (
                  <span className="hidden sm:inline font-mono truncate">{pdfPath}</span>
                )}
                {printedInfo.hasShift && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold shrink-0 text-[10px]">
                    {printedInfo.isFrontMatter
                      ? 'आवरण / विषय-सूची'
                      : `पुस्तक पृष्ठ ${toDeva(printedInfo.printedPage!)}`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-auto">
            {/* Physical PDF Page Jumper */}
            <div className="flex items-center gap-1 sm:gap-1.5 bg-slate-900/80 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg border border-slate-700 text-xs text-slate-300">
              <span className="hidden sm:inline">PDF पृष्ठ:</span>
              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                className="p-0.5 sm:p-1 hover:text-white hover:bg-slate-800 disabled:opacity-40 rounded cursor-pointer"
                title="अघिल्लो पृष्ठ"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="number"
                min="1"
                max={totalPages || undefined}
                value={currentPage}
                onChange={e => {
                  const next = Math.max(1, parseInt(e.target.value, 10) || 1);
                  setCurrentPage(totalPages > 0 ? Math.min(totalPages, next) : next);
                }}
                className="w-10 sm:w-12 bg-slate-800 text-center font-bold text-amber-300 rounded px-1 py-0.5 border border-slate-600 text-xs"
              />
              {totalPages > 0 && (
                <span className="text-slate-400 font-mono tabular-nums text-[11px]">
                  / {toDeva(totalPages)}
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  setCurrentPage(p => (totalPages > 0 ? Math.min(totalPages, p + 1) : p + 1))
                }
                disabled={totalPages > 0 && currentPage >= totalPages}
                className="p-0.5 sm:p-1 hover:text-white hover:bg-slate-800 disabled:opacity-40 rounded cursor-pointer"
                title="पछिल्लो पृष्ठ"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="hidden sm:flex items-center">
              <FontSizeControls variant="dark" />
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1 sm:p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700 transition-colors cursor-pointer"
              title="बन्द गर्नुहोस्"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Low-RAM Streaming PDF Canvas Viewer */}
        <div className="flex-1 min-h-0 bg-slate-950 relative">
          <PdfCanvasViewer
            pdfPath={pdfPath}
            page={currentPage}
            title={pdfName}
            highlightText={highlightText}
            allowDownload={isAdminOrOwner}
            onNumPages={setTotalPages}
            onPageChange={setCurrentPage}
            onHighlightMatch={setHighlightMatch}
          />
        </div>

        {/* Footer info & Live Offset Tuner */}
        <div className="px-2.5 sm:px-5 py-1.5 sm:py-2 bg-slate-800/90 text-slate-300 text-[11px] sm:text-xs border-t border-slate-700 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center gap-2 truncate">
            <span>
              {calibration.effectivePhysicalOffset !== 0
                ? `डेटा पृ. ${toDeva(rawDataPage)} → PDF पृ. ${toDeva(currentPage)} (अफसेट ${calibration.effectivePhysicalOffset > 0 ? `+${toDeva(calibration.effectivePhysicalOffset)}` : toDeva(calibration.effectivePhysicalOffset)})`
                : 'प्रत्यक्ष PDF स्ट्रिम'}
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Inline Per-PDF Offset Adjuster */}
            <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-md px-1.5 py-0.5 text-[11px]">
              <span className="text-slate-400">अफसेट:</span>
              <button
                type="button"
                onClick={() => handleAdjustOffset(-1)}
                className="px-1.5 py-0.2 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                title="PDF पृष्ठ १ पछाडि सार्नुहोस् (-1)"
              >
                -
              </button>
              <span className="px-1 font-mono font-bold text-amber-300 tabular-nums">
                {calibration.effectivePhysicalOffset >= 0
                  ? `+${calibration.effectivePhysicalOffset}`
                  : calibration.effectivePhysicalOffset}
              </span>
              <button
                type="button"
                onClick={() => handleAdjustOffset(1)}
                className="px-1.5 py-0.2 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                title="PDF पृष्ठ १ अगाडि सार्नुहोस् (+1)"
              >
                +
              </button>
              {calibration.userOverrideOffset !== null && (
                <button
                  type="button"
                  onClick={handleResetOffset}
                  className="p-0.5 rounded hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
                  title="पूर्वनिर्धारित अफसेटमा रिसेट गर्नुहोस्"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>

            {isAdminOrOwner && (
              <a
                href={pdfPath.startsWith('blob:') ? pdfPath : `${proxyUrl}&download=1`}
                download={pdfName}
                className="text-blue-400 hover:text-blue-300 hover:underline flex items-center gap-1"
              >
                <Download className="w-3 h-3" />
                <span>डाउनलोड</span>
              </a>
            )}
          </div>
        </div>

        <div className="hidden sm:block">
          <LegalDisclaimerNotice variant="dark" />
        </div>

        <HighlightedPdfSummaryBar
          matchInfo={highlightMatch}
          allRows={allRows}
          cachedDafaMap={cachedDafaMap}
          compact
        />
      </FontSizeScope>
    </div>
  );
};
