import React, { useEffect, useRef } from 'react';

const NATIVE_CONTAINER_ID = 'container-506ceb5822ef94d1b607bed3c6b010da';
const NATIVE_SCRIPT_URL = 'https://bauval.org/21/506ceb5822ef94d1b607bed3c6b010da';

interface AdsterraNativeBannerProps {
  className?: string;
}

export const AdsterraNativeBanner: React.FC<AdsterraNativeBannerProps> = ({
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-adsterra-native="${NATIVE_CONTAINER_ID}"]`
    );
    if (existing) {
      return;
    }

    const script = document.createElement('script');
    script.async = true;
    script.setAttribute('fetchpriority', 'high');
    script.setAttribute('data-cfasync', 'false');
    script.setAttribute('data-adsterra-native', NATIVE_CONTAINER_ID);
    script.src = NATIVE_SCRIPT_URL;

    const targetParent = containerRef.current?.parentNode || document.body;
    targetParent.appendChild(script);

    return () => {
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, []);

  return (
    <aside
      aria-label="विज्ञापन • Sponsored"
      className={`my-4 w-full rounded-xl border border-slate-200/80 bg-white/95 px-4 py-3 shadow-2xs ${className}`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-1.5 mb-2">
        <span className="text-[11px] font-medium text-slate-400 select-none">
          विज्ञापन • Sponsored
        </span>
      </div>
      <div
        ref={containerRef}
        id={NATIVE_CONTAINER_ID}
        className="w-full min-h-[80px]"
      />
    </aside>
  );
};
