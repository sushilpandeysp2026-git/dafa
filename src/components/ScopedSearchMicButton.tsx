import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import {
  diagnoseMicBlockReason,
  isEmbeddedBlockedIframeSync,
  isMicrophonePolicyBlockedSync,
  markMicPermissionDenied,
  markMicPermissionGranted,
  openStandaloneBrowserForMicSync,
  shouldLaunchCleanBrowserSync,
  triggerInstantMicPermissionPrompt,
  type MicBlockReason,
} from '../utils/micPermission';
import {
  startBrowserSpeechRecognition,
  type BrowserSpeechSession,
} from '../utils/localVoiceAssistant';
import { MicPermissionPromptModal } from './MicPermissionPromptModal';

interface ScopedSearchMicButtonProps {
  /** Short accessible title describing exact search scope (e.g. "यस फोल्डरमा आवाजबाट खोज्नुहोस्") */
  title: string;
  /** Compact button size for PDF cards vs folder search bar */
  size?: 'xs' | 'sm';
  /** Called while user speaks (interim preview) */
  onInterim?: (text: string) => void;
  /** Called when speech finishes with final transcript — parent runs its scoped search immediately */
  onFinal: (transcript: string) => void;
  /** Optional error callback for subtle inline notice */
  onError?: (message: string) => void;
  /** Optional listening state change callback */
  onListeningChange?: (listening: boolean) => void;
  disabled?: boolean;
}

export const ScopedSearchMicButton: React.FC<ScopedSearchMicButtonProps> = ({
  title,
  size = 'sm',
  onInterim,
  onFinal,
  onError,
  onListeningChange,
  disabled = false,
}) => {
  const [isListening, setIsListening] = useState(false);
  const [modalReason, setModalReason] = useState<Exclude<MicBlockReason, 'granted'> | null>(null);
  const [noPopupDetected, setNoPopupDetected] = useState(false);
  const [autoOpenedBrowser, setAutoOpenedBrowser] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const sessionRef = useRef<BrowserSpeechSession | null>(null);

  const stopSession = (abort = false) => {
    const active = sessionRef.current;
    sessionRef.current = null;
    if (active) {
      if (abort) active.abort();
      else active.stop();
    }
    setIsListening(false);
    onListeningChange?.(false);
  };

  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        sessionRef.current.abort();
        sessionRef.current = null;
      }
    };
  }, []);

  const beginRecognition = () => {
    stopSession(true);
    setIsListening(true);
    onListeningChange?.(true);

    const session = startBrowserSpeechRecognition({
      preferredLang: 'ne',
      silenceHoldMs: 2200,
      maxDurationMs: 20000,
      onStart: () => {
        setIsListening(true);
        onListeningChange?.(true);
      },
      onInterim: text => {
        onInterim?.(text);
      },
      onFinal: transcript => {
        sessionRef.current = null;
        setIsListening(false);
        onListeningChange?.(false);
        const clean = transcript.trim();
        if (clean) {
          onFinal(clean);
        }
      },
      onError: message => {
        sessionRef.current = null;
        setIsListening(false);
        onListeningChange?.(false);
        onError?.(message);
      },
    });
    sessionRef.current = session;
  };

  const handleTapMic = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (disabled) return;

    if (isListening) {
      stopSession(false);
      return;
    }

    // If iframe, Permissions-Policy, or in-app WebView blocks the mic popup,
    // immediately open a clean standalone browser tab synchronously inside this tap.
    if (shouldLaunchCleanBrowserSync()) {
      const launched = openStandaloneBrowserForMicSync();
      const blockedReason: Exclude<MicBlockReason, 'granted'> =
        isEmbeddedBlockedIframeSync() || isMicrophonePolicyBlockedSync()
          ? 'iframe_blocked'
          : 'inapp_webview';
      setNoPopupDetected(true);
      setAutoOpenedBrowser(launched);
      setModalReason(blockedReason);
      return;
    }

    // Trigger native browser Allow Microphone popup synchronously with 0ms delay.
    const tapStartedAt = Date.now();
    const permissionPromise = triggerInstantMicPermissionPrompt();
    setIsRequesting(true);
    setModalReason(null);
    setNoPopupDetected(false);
    setAutoOpenedBrowser(false);

    try {
      const stream = await permissionPromise;
      stream.getTracks().forEach(track => track.stop());
      markMicPermissionGranted();
      setIsRequesting(false);
      beginRecognition();
    } catch (err: any) {
      setIsRequesting(false);
      const errName = String(err?.name || '');
      const noPopup = Date.now() - tapStartedAt < 350;
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        markMicPermissionDenied();
        const launched = openStandaloneBrowserForMicSync();
        const reason = await diagnoseMicBlockReason({ errName, noPopupShown: noPopup });
        setNoPopupDetected(noPopup);
        setAutoOpenedBrowser(launched);
        setModalReason(reason === 'granted' ? 'browser_denied' : reason);
        return;
      }
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        onError?.('माइक्रोफोन भेटिएन।');
        return;
      }
      if (errName === 'NotSupportedError') {
        setModalReason('unsupported');
        return;
      }
      onError?.('आवाज सुरु गर्न सकिएन।');
    }
  };

  const sizeClass =
    size === 'xs'
      ? 'p-1 rounded-md'
      : 'px-2 py-1.5 rounded-md';

  const iconClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <>
      <button
        type="button"
        onClick={handleTapMic}
        disabled={disabled}
        title={isListening ? 'रोक्नुहोस् र खोज्नुहोस्' : title}
        aria-label={isListening ? 'रोक्नुहोस् र खोज्नुहोस्' : title}
        className={`inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${sizeClass} ${
          isListening
            ? 'bg-rose-600 text-white border border-rose-700 animate-pulse'
            : 'bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-300'
        }`}
      >
        {isListening ? <MicOff className={iconClass} /> : <Mic className={iconClass} />}
      </button>

      {modalReason && (
        <MicPermissionPromptModal
          open={Boolean(modalReason)}
          reason={modalReason}
          isRequesting={isRequesting}
          noPopupDetected={noPopupDetected}
          autoOpenedBrowser={autoOpenedBrowser}
          onRequestNow={() => {
            setModalReason(null);
            const tapStartedAt = Date.now();
            const p = triggerInstantMicPermissionPrompt();
            setIsRequesting(true);
            p.then(stream => {
              stream.getTracks().forEach(t => t.stop());
              markMicPermissionGranted();
              setIsRequesting(false);
              beginRecognition();
            }).catch(async (err: any) => {
              setIsRequesting(false);
              const errName = String(err?.name || '');
              const noPopup = Date.now() - tapStartedAt < 350;
              const reason = await diagnoseMicBlockReason({ errName, noPopupShown: noPopup });
              setNoPopupDetected(noPopup);
              setModalReason(reason === 'granted' ? 'browser_denied' : reason);
            });
          }}
          onUseTyping={() => setModalReason(null)}
          onClose={() => setModalReason(null)}
        />
      )}
    </>
  );
};
