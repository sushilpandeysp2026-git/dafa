import React, { useEffect, useRef, useState } from 'react';
import {
  AD_SLOTS,
  ADSENSE_CLIENT_ID,
  SHOW_AD_SPACE_RESERVATIONS,
  ensureAdSenseScriptLoaded,
  type AdSlotId,
} from '../config/adsConfig';

interface AdSlotProps {
  slotId: AdSlotId;
  className?: string;
}

function useMinViewportWidth(minWidthPx?: number): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (!minWidthPx) return true;
    if (typeof window === 'undefined') return false;
    return window.innerWidth >= minWidthPx;
  });

  useEffect(() => {
    if (!minWidthPx || typeof window === 'undefined' || !window.matchMedia) {
      setMatches(true);
      return;
    }
    const mq = window.matchMedia(`(min-width: ${minWidthPx}px)`);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [minWidthPx]);

  return matches;
}

export const AdSlot: React.FC<AdSlotProps> = ({ slotId, className = '' }) => {
  const spec = AD_SLOTS[slotId];
  const isViewportEligible = useMinViewportWidth(spec.minViewportWidthPx);
  const pushedRef = useRef<boolean>(false);

  const hasLiveAdUnit =
    ADSENSE_CLIENT_ID.startsWith('ca-pub-') && Boolean(spec.envSlotId);

  useEffect(() => {
    if (!isViewportEligible || !hasLiveAdUnit) return;
    ensureAdSenseScriptLoaded(ADSENSE_CLIENT_ID);

    if (pushedRef.current) return;
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      w.adsbygoogle = w.adsbygoogle || [];
      w.adsbygoogle.push({});
      pushedRef.current = true;
    } catch {
      // Ignore transient AdSense push errors (e.g., strict adblockers)
    }
  }, [isViewportEligible, hasLiveAdUnit, slotId]);

  if (!isViewportEligible) return null;
  if (!hasLiveAdUnit && !SHOW_AD_SPACE_RESERVATIONS) return null;

  return (
    <aside
      aria-label={`विज्ञापन स्थान ${spec.slotNumberDeva} — ${spec.titleNe}`}
      data-ad-slot-id={spec.id}
      className={`${spec.containerClass} ${className}`}
    >
      <div className="flex items-center justify-between px-1 mb-1 text-[10px] text-slate-400 select-none">
        <span>विज्ञापन · Advertisement</span>
        {!hasLiveAdUnit && (
          <span className="font-mono tabular-nums">
            स्थान #{spec.slotNumberDeva} · {spec.desktopDimension}
          </span>
        )}
      </div>

      {hasLiveAdUnit ? (
        <div
          className={`w-full ${spec.minHeightClass} rounded-xl bg-slate-50 border border-slate-200/80 overflow-hidden flex items-center justify-center`}
        >
          <ins
            className="adsbygoogle block w-full"
            style={{ display: 'block' }}
            data-ad-client={ADSENSE_CLIENT_ID}
            data-ad-slot={spec.envSlotId}
            data-ad-format={spec.adSenseFormat === 'fluid' ? 'fluid' : 'auto'}
            data-full-width-responsive="true"
          />
        </div>
      ) : (
        <div
          className={`w-full ${spec.minHeightClass} rounded-xl border border-dashed border-slate-300/90 bg-slate-50/75 px-4 py-3 flex flex-col items-center justify-center text-center gap-1 text-slate-500`}
        >
          <div className="text-xs font-semibold text-slate-600">
            विज्ञापन स्थान #{spec.slotNumberDeva} — {spec.titleNe}
          </div>
          <div className="text-[11px] text-slate-400">
            {spec.placementNoteNe} · डेस्कटप: {spec.desktopDimension} · मोबाइल: {spec.mobileDimension}
          </div>
        </div>
      )}
    </aside>
  );
};
