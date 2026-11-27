export type AdSlotId =
  | 'top-leaderboard'
  | 'in-content-banner'
  | 'bottom-rect-primary'
  | 'bottom-rect-secondary'
  | 'desktop-sidebar';

export interface AdSlotSpec {
  id: AdSlotId;
  slotNumberDeva: string;
  titleNe: string;
  placementNoteNe: string;
  desktopDimension: string;
  mobileDimension: string;
  adSenseFormat: 'horizontal' | 'rectangle' | 'vertical' | 'fluid';
  minHeightClass: string;
  containerClass: string;
  envSlotId: string;
  minViewportWidthPx?: number;
}

const env = (import.meta as any).env || {};

export const ADSENSE_CLIENT_ID: string = String(env.VITE_ADSENSE_CLIENT_ID || '').trim();

export const SHOW_AD_SPACE_RESERVATIONS: boolean =
  String(env.VITE_SHOW_AD_PLACEHOLDERS || 'true').toLowerCase() !== 'false';

export const AD_SLOTS: Record<AdSlotId, AdSlotSpec> = {
  'top-leaderboard': {
    id: 'top-leaderboard',
    slotNumberDeva: '१',
    titleNe: 'शीर्ष लिडरबोर्ड (Top Leaderboard)',
    placementNoteNe: 'नेभिगेसन ट्याबमुनि र मुख्य सामग्रीमाथि (CLS-मुक्त)',
    desktopDimension: '७२८×९० / ९७०×९० px',
    mobileDimension: '३२०×१०० px',
    adSenseFormat: 'horizontal',
    minHeightClass: 'min-h-[90px]',
    containerClass: 'w-full max-w-[970px] mx-auto',
    envSlotId: String(env.VITE_AD_SLOT_TOP_LEADERBOARD || '').trim(),
  },
  'in-content-banner': {
    id: 'in-content-banner',
    slotNumberDeva: '२',
    titleNe: 'मध्य-सामग्री नेटिभ ब्यानर (In-Content)',
    placementNoteNe: 'PDF कार्ड र १०-स्तम्भ तालिका बीच (वा फोल्डर सूची बीच)',
    desktopDimension: '७२८×९० / Responsive',
    mobileDimension: '३००×२५० / ३२०×१०० px',
    adSenseFormat: 'fluid',
    minHeightClass: 'min-h-[90px] sm:min-h-[100px]',
    containerClass: 'w-full max-w-[970px] mx-auto',
    envSlotId: String(env.VITE_AD_SLOT_IN_CONTENT || '').trim(),
  },
  'bottom-rect-primary': {
    id: 'bottom-rect-primary',
    slotNumberDeva: '३',
    titleNe: 'तल्लो सामग्री आयत (Bottom Rectangle १)',
    placementNoteNe: 'फुटरमाथि उच्च-CTR आयत स्थान',
    desktopDimension: '३३६×२८० / ३००×२५० px',
    mobileDimension: '३००×२५० px',
    adSenseFormat: 'rectangle',
    minHeightClass: 'min-h-[250px]',
    containerClass: 'w-full max-w-[336px] mx-auto',
    envSlotId: String(env.VITE_AD_SLOT_BOTTOM_RECT_1 || '').trim(),
  },
  'bottom-rect-secondary': {
    id: 'bottom-rect-secondary',
    slotNumberDeva: '४',
    titleNe: 'तल्लो सामग्री आयत (Bottom Rectangle २)',
    placementNoteNe: 'ट्याब्लेट/डेस्कटपमा फुटरमाथि दोस्रो आयत स्थान',
    desktopDimension: '३३६×२८० / ३००×२५० px',
    mobileDimension: 'ट्याब्लेट र डेस्कटपमा मात्र',
    adSenseFormat: 'rectangle',
    minHeightClass: 'min-h-[250px]',
    containerClass: 'w-full max-w-[336px] mx-auto',
    envSlotId: String(env.VITE_AD_SLOT_BOTTOM_RECT_2 || '').trim(),
    minViewportWidthPx: 768,
  },
  'desktop-sidebar': {
    id: 'desktop-sidebar',
    slotNumberDeva: '५',
    titleNe: 'डेस्कटप स्टिकी साइडबार (Half-Page)',
    placementNoteNe: 'फराकिलो डेस्कटप (≥ १३६०px) दायाँ रेलमा',
    desktopDimension: '३००×६०० / १६०×६०० px',
    mobileDimension: 'फराकिलो डेस्कटपमा मात्र',
    adSenseFormat: 'vertical',
    minHeightClass: 'min-h-[600px]',
    containerClass: 'w-[300px]',
    envSlotId: String(env.VITE_AD_SLOT_DESKTOP_SIDEBAR || '').trim(),
    minViewportWidthPx: 1360,
  },
};

let adSenseScriptInjected = false;

export function ensureAdSenseScriptLoaded(clientId: string): void {
  if (typeof document === 'undefined' || adSenseScriptInjected) return;
  if (!clientId || !clientId.startsWith('ca-pub-')) return;

  const existing = document.querySelector<HTMLScriptElement>(
    'script[data-nepal-legal-adsense="true"]'
  );
  if (existing) {
    adSenseScriptInjected = true;
    return;
  }

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
    clientId
  )}`;
  script.crossOrigin = 'anonymous';
  script.dataset.nepalLegalAdsense = 'true';
  document.head.appendChild(script);
  adSenseScriptInjected = true;
}
