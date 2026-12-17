import React from 'react';
import { ExternalLink, Mic, ShieldAlert, X } from 'lucide-react';
import {
  getAndroidChromeIntentUrl,
  getStandaloneVoiceUrl,
  isAndroidDeviceSync,
  type MicBlockReason,
} from '../utils/micPermission';

export interface MicPermissionPromptModalProps {
  open: boolean;
  reason: Exclude<MicBlockReason, 'granted'>;
  isRequesting?: boolean;
  onRequestNow: () => void;
  onUseTyping: () => void;
  onClose: () => void;
}

export const MicPermissionPromptModal: React.FC<MicPermissionPromptModalProps> = ({
  open,
  reason,
  isRequesting = false,
  onRequestNow,
  onUseTyping,
  onClose,
}) => {
  if (!open) return null;

  const isIframe = reason === 'iframe_blocked';
  const isInAppWebView = reason === 'inapp_webview';
  const isInsecure = reason === 'insecure_context';
  const isUnsupported = reason === 'unsupported';
  const isDenied = reason === 'browser_denied';
  const canTryDirectPrompt = !isIframe && !isInAppWebView && !isInsecure && !isUnsupported;

  const standaloneUrl = getStandaloneVoiceUrl();
  const chromeLaunchUrl = isAndroidDeviceSync() && isInAppWebView ? getAndroidChromeIntentUrl() : standaloneUrl;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mic-permission-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-slate-900 text-slate-100 border border-indigo-500/50 shadow-2xl p-4 sm:p-5 space-y-3.5"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-full bg-indigo-600/25 border border-indigo-400/50 flex items-center justify-center shrink-0">
              {isDenied || isIframe || isInAppWebView || isInsecure ? (
                <ShieldAlert className="w-5 h-5 text-amber-300" />
              ) : (
                <Mic className="w-5 h-5 text-indigo-300 animate-pulse" />
              )}
            </div>
            <div>
              <h3
                id="mic-permission-modal-title"
                className="text-sm font-extrabold text-white leading-snug"
              >
                माइक्रोफोन अनुमति (Microphone Permission)
              </h3>
              <p className="text-[11px] text-slate-300 mt-0.5">
                {isIframe
                  ? 'Preview फ्रेमले माइक रोकेको छ — सिधै ब्राउजर ट्याबमा खोल्नुहोस्।'
                  : isInAppWebView
                  ? 'Messenger/Facebook भित्रको ब्राउजरले माइक रोकेको छ — सिधै Chrome मा खोल्नुहोस्।'
                  : isInsecure
                  ? 'सुरक्षित HTTPS ठेगानाबाट मात्र माइक खुल्छ।'
                  : isUnsupported
                  ? 'यो ब्राउजरमा माइक समर्थित छैन — Chrome/Safari प्रयोग गर्नुहोस्।'
                  : isDenied
                  ? 'यो मोबाइल/ब्राउजरमा माइक अनुमति पहिले रोकिएको रहेछ।'
                  : 'बोलेर नेपाली कानुनी प्रश्न सोध्न माइक अनुमति दिनुहोस्।'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="बन्द गर्नुहोस्"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {(isDenied || isIframe || isInAppWebView) && (
          <div className="rounded-xl bg-slate-800/90 border border-slate-700 p-3 text-[11.5px] text-slate-200 space-y-1.5 leading-relaxed">
            {isIframe || isInAppWebView ? (
              <p>
                तलको बटन थिच्दा सिधै पूर्ण ब्राउजरमा खुल्छ र त्यहाँ माइक अनुमति पपअप तुरुन्त आउँछ (वा तल फोन किबोर्डको 🎙️ माइक पनि सिधै चल्छ)।
              </p>
            ) : (
              <>
                <div className="font-bold text-amber-300">१० सेकेन्डमा माइक खोल्ने तरिका:</div>
                <ol className="list-decimal list-inside space-y-1 text-slate-200">
                  <li>
                    माथि ठेगाना पट्टी (Address Bar) छेउको <strong>🔒 ताला</strong> वा{' '}
                    <strong>⚙️ सेटिङ</strong> आइकन थिच्नुहोस्।
                  </li>
                  <li>
                    <strong>Permissions → Microphone</strong> मा गएर <strong>Allow</strong> गर्नुहोस्।
                  </li>
                  <li>त्यसपछि तलको <strong>पुनः अनुमति माग्नुहोस्</strong> बटन थिच्नुहोस्।</li>
                </ol>
              </>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {canTryDirectPrompt && (
            <button
              type="button"
              disabled={isRequesting}
              onClick={onRequestNow}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all"
            >
              <Mic className="w-4 h-4" />
              <span>
                {isRequesting
                  ? 'अनुमति पपअप खुल्दैछ...'
                  : isDenied
                  ? 'पुनः माइक अनुमति माग्नुहोस् (Allow Mic)'
                  : 'अहिले माइक अनुमति दिनुहोस् (Allow Mic)'}
              </span>
            </button>
          )}

          {(isIframe || isInAppWebView) && (
            <a
              href={chromeLaunchUrl}
              target={chromeLaunchUrl.startsWith('intent://') ? '_self' : '_blank'}
              rel="noopener noreferrer"
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg text-center"
            >
              <ExternalLink className="w-4 h-4" />
              <span>
                {isInAppWebView
                  ? 'सिधै Chrome मा खोल्नुहोस् (माइक चलाउन)'
                  : 'सिधै नयाँ ट्याबमा खोल्नुहोस् (माइक खोल्न)'}
              </span>
            </a>
          )}

          <button
            type="button"
            onClick={onUseTyping}
            className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700 cursor-pointer transition-colors"
          >
            टाइप गर्नुहोस् (वा फोन किबोर्डको 🎙️ माइकबाट बोल्नुहोस्)
          </button>
        </div>
      </div>
    </div>
  );
};
