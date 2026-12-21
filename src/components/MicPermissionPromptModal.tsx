import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Mic, ShieldAlert, X } from 'lucide-react';
import {
  copyStandaloneVoiceUrl,
  getPreferredCleanBrowserLaunchTarget,
  shouldShowCleanBrowserButton,
  type MicBlockReason,
} from '../utils/micPermission';

export interface MicPermissionPromptModalProps {
  open: boolean;
  reason: Exclude<MicBlockReason, 'granted'>;
  isRequesting?: boolean;
  noPopupDetected?: boolean;
  autoOpenedBrowser?: boolean;
  onRequestNow: () => void;
  onUseTyping: () => void;
  onClose: () => void;
}

export const MicPermissionPromptModal: React.FC<MicPermissionPromptModalProps> = ({
  open,
  reason,
  isRequesting = false,
  noPopupDetected = false,
  autoOpenedBrowser = false,
  onRequestNow,
  onUseTyping,
  onClose,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!open) return null;

  const isIframe = reason === 'iframe_blocked';
  const isInAppWebView = reason === 'inapp_webview';
  const isInsecure = reason === 'insecure_context';
  const isUnsupported = reason === 'unsupported';
  const isDenied = reason === 'browser_denied';
  const canTryDirectPrompt = !isIframe && !isInAppWebView && !isInsecure && !isUnsupported;
  const showCleanBrowserBtn = shouldShowCleanBrowserButton(reason);

  const launch = getPreferredCleanBrowserLaunchTarget();

  const handleCopyLink = async () => {
    const ok = await copyStandaloneVoiceUrl();
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mic-permission-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs rounded-2xl bg-slate-900 text-slate-100 border border-indigo-500/50 shadow-2xl p-4 space-y-3"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-indigo-600/25 border border-indigo-400/50 flex items-center justify-center shrink-0">
              {isDenied || isIframe || isInAppWebView || isInsecure || isUnsupported ? (
                <ShieldAlert className="w-4 h-4 text-amber-300" />
              ) : (
                <Mic className="w-4 h-4 text-indigo-300 animate-pulse" />
              )}
            </div>
            <h3
              id="mic-permission-modal-title"
              className="text-sm font-bold text-white truncate"
            >
              {isDenied || isIframe || isInAppWebView || isInsecure || isUnsupported
                ? 'माइक रोकिएको छ'
                : 'माइक अनुमति'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="बन्द गर्नुहोस्"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          {showCleanBrowserBtn && (
            <a
              href={launch.href}
              target={launch.target}
              rel="noopener noreferrer"
              className="w-full py-2.5 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg text-center transition-all"
            >
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>
                {launch.isAndroidIntent
                  ? 'Chrome मा खोल्नुहोस्'
                  : 'नयाँ ब्राउजरमा खोल्नुहोस्'}
              </span>
            </a>
          )}

          {showCleanBrowserBtn && launch.isAndroidIntent && (
            <a
              href={launch.standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 px-3 rounded-xl bg-indigo-950/90 hover:bg-indigo-900 text-indigo-100 border border-indigo-500/40 font-bold text-xs flex items-center justify-center gap-1.5 text-center transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>नयाँ ट्याबमा खोल्नुहोस्</span>
            </a>
          )}

          <div className="flex items-center gap-2">
            {canTryDirectPrompt && (
              <button
                type="button"
                disabled={isRequesting}
                onClick={onRequestNow}
                className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                <Mic className="w-3.5 h-3.5 shrink-0" />
                <span>{isRequesting ? '...' : 'Allow Mic'}</span>
              </button>
            )}

            {showCleanBrowserBtn && (
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-200 border border-slate-700 cursor-pointer transition-colors shrink-0"
                title="लिङ्क कपी गर्नुहोस्"
                aria-label="लिङ्क कपी गर्नुहोस्"
              >
                {copiedUrl ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onUseTyping}
              className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 cursor-pointer transition-colors"
            >
              टाइप
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

