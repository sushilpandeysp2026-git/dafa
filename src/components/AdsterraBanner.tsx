import React, { useEffect, useMemo, useState } from 'react';

export type AdsterraBannerSlot = 'header' | 'in-content' | 'footer' | 'sidebar';

interface AdsterraBannerProps {
  slot: AdsterraBannerSlot;
  className?: string;
}

interface BannerConfig {
  key: string;
  width: number;
  height: number;
  sizeClass: string;
}

const DESKTOP_BREAKPOINT_PX = 768;

const MOBILE_BANNER_CONFIG: BannerConfig = {
  key: 'ae6d9ee3eede3a76d2d231a2534e587e',
  width: 300,
  height: 250,
  sizeClass: 'w-[300px] h-[250px]',
};

const DESKTOP_HORIZONTAL_CONFIG: BannerConfig = {
  key: '70f1017fde20172aca2b2ea4e318f168',
  width: 728,
  height: 90,
  sizeClass: 'w-[728px] h-[90px]',
};

const DESKTOP_SIDEBAR_CONFIG: BannerConfig = {
  key: '33b481d940cdfef056562f7d1ac33c4c',
  width: 160,
  height: 600,
  sizeClass: 'w-[160px] h-[600px]',
};

function getInitialIsDesktop(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= DESKTOP_BREAKPOINT_PX;
}

export const AdsterraBanner: React.FC<AdsterraBannerProps> = ({
  slot,
  className = '',
}) => {
  const [isDesktop, setIsDesktop] = useState<boolean>(getInitialIsDesktop);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    const handleResize = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const nextDesktop = window.innerWidth >= DESKTOP_BREAKPOINT_PX;
        setIsDesktop(prev => (prev === nextDesktop ? prev : nextDesktop));
      });
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const config: BannerConfig = useMemo(() => {
    if (!isDesktop) return MOBILE_BANNER_CONFIG;
    if (slot === 'sidebar') return DESKTOP_SIDEBAR_CONFIG;
    return DESKTOP_HORIZONTAL_CONFIG;
  }, [isDesktop, slot]);

  const srcDoc = useMemo(() => {
    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: ${config.width}px;
        height: ${config.height}px;
        overflow: hidden;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
      }
    </style>
  </head>
  <body>
    <script>
      window.atOptions = {
        'key': '${config.key}',
        'format': 'iframe',
        'height': ${config.height},
        'width': ${config.width},
        'params': {}
      };
    </script>
    <script data-cfasync="false" src="https://bauval.org/22/${config.key}"></script>
  </body>
</html>`;
  }, [config]);

  return (
    <aside
      aria-label="विज्ञापन • Advertisement"
      data-adsterra-slot={slot}
      className={`flex flex-col items-center justify-center my-4 w-full overflow-hidden ${className}`}
    >
      <span className="text-[11px] font-medium text-slate-400 mb-1.5 select-none">
        विज्ञापन • Advertisement
      </span>
      <div className="max-w-full overflow-x-auto flex items-center justify-center">
        <iframe
          key={`${slot}-${config.key}-${config.width}x${config.height}`}
          title={`Adsterra ${slot} banner`}
          srcDoc={srcDoc}
          width={config.width}
          height={config.height}
          scrolling="no"
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
          className={`${config.sizeClass} border-0 overflow-hidden block shrink-0 bg-transparent`}
        />
      </div>
    </aside>
  );
};
