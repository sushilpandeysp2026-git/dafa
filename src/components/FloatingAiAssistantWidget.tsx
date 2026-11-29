import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MessageSquareText,
  Sparkles,
  Move,
  Mic,
  MicOff,
  Volume2,
  Square,
  X,
  Loader2,
  Languages,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { safeFetchJson } from '../utils/safeFetchJson';
import { useUserGeminiKeySession } from '../utils/userGeminiKeySession';
import { useVoiceLanguagePreference } from '../utils/voicePreferences';

export interface VoiceActionPayload {
  action:
    | 'read_pdf'
    | 'search_dafa'
    | 'open_folder'
    | 'open_pdf'
    | 'open_summary'
    | 'explain_current'
    | 'ask_question'
    | 'close_viewer';
  params: {
    folderId?: string;
    folderTabId?: string;
    pdfPath?: string;
    pdfQuery?: string;
    sectionQuery?: string;
    page?: string;
    question?: string;
    language: 'ne' | 'en';
  };
  spokenReply?: string;
  displayText?: string;
  matchedPdfPath?: string;
  matchedPdfName?: string;
  matchedPage?: string;
}

interface FloatingAiAssistantWidgetProps {
  onOpenChat: (prefill?: { userPrompt?: string; assistantReply?: string }) => void;
  isOpen?: boolean;
  onExecuteVoiceAction?: (payload: VoiceActionPayload) => void;
  getActiveContext?: (transcript?: string) => Record<string, any>;
}

const STORAGE_KEY = 'nepal_legal_floating_ai_pos_v2';

function pickSupportedRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return undefined;
}

export const FloatingAiAssistantWidget: React.FC<FloatingAiAssistantWidgetProps> = ({
  onOpenChat,
  isOpen = false,
  onExecuteVoiceAction,
  getActiveContext,
}) => {
  const {
    userApiKey,
    keyStatus,
    keyMessage,
    verifiedMeta,
    isKeyValid,
    setUserApiKey,
    checkApiKey,
    clearApiKey,
  } = useUserGeminiKeySession();
  const widgetRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [preferredLang, setPreferredLang] = useVoiceLanguagePreference();
  const [showHudKey, setShowHudKey] = useState(false);

  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceStage, setVoiceStage] = useState<string>('');
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [lastReply, setLastReply] = useState<string>('');
  const [lastReplyLang, setLastReplyLang] = useState<'ne' | 'en'>('ne');
  const [lastAudioBase64, setLastAudioBase64] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string>('');
  const [hudVisible, setHudVisible] = useState<boolean>(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const maxRecordTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopRequestedRef = useRef<boolean>(false);

  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    hasMoved: boolean;
  } | null>(null);

  useEffect(() => {
    const initializePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const widgetWidth = 185;
      const widgetHeight = 104;
      const margin = 20;

      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (
            typeof parsed.x === 'number' &&
            typeof parsed.y === 'number' &&
            !isNaN(parsed.x) &&
            !isNaN(parsed.y)
          ) {
            const clampedX = Math.max(margin, Math.min(vw - widgetWidth - margin, parsed.x));
            const clampedY = Math.max(margin, Math.min(vh - widgetHeight - margin, parsed.y));
            setPosition({ x: clampedX, y: clampedY });
            return;
          }
        }
      } catch {
        // ignore
      }

      setPosition({
        x: Math.max(margin, vw - widgetWidth - margin),
        y: Math.max(margin, vh - widgetHeight - margin),
      });
    };

    initializePosition();

    const handleResize = () => {
      setPosition(prev => {
        if (!prev) return prev;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const widgetWidth = 185;
        const widgetHeight = 104;
        const margin = 12;
        return {
          x: Math.max(margin, Math.min(vw - widgetWidth - margin, prev.x)),
          y: Math.max(margin, Math.min(vh - widgetHeight - margin, prev.y)),
        };
      });
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const cleanupRecordingResources = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (maxRecordTimerRef.current !== null) {
      window.clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, [cleanupRecordingResources]);

  const stopAudioPlayback = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    setIsSpeaking(false);
  }, []);

  const playBase64Wav = useCallback(
    async (base64Audio: string) => {
      if (!base64Audio) return;
      stopAudioPlayback();
      const audio = new Audio(`data:audio/wav;base64,${base64Audio}`);
      audioElRef.current = audio;
      setIsSpeaking(true);
      audio.onended = () => setIsSpeaking(false);
      audio.onerror = () => setIsSpeaking(false);
      await audio.play().catch(() => {
        setIsSpeaking(false);
      });
    },
    [stopAudioPlayback]
  );

  const stopVoiceRecording = useCallback(() => {
    if (stopRequestedRef.current) return;
    stopRequestedRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop error
      }
    }
    setIsListening(false);
    cleanupRecordingResources();
  }, [cleanupRecordingResources]);

  const processRecordedAudioBlob = useCallback(
    async (blob: Blob, recordedMime: string) => {
      if (blob.size < 600) {
        setVoiceError('आवाज धेरै छोटो भयो। माइक थिचेर स्पष्ट बोल्नुहोस्।');
        setVoiceStage('');
        setIsProcessing(false);
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => {
        setVoiceError('अडियो पढ्न सकिएन।');
        setIsProcessing(false);
      };
      reader.onloadend = async () => {
        const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
        const base64 = rawDataUrl.includes(',')
          ? rawDataUrl.slice(rawDataUrl.indexOf(',') + 1).trim()
          : rawDataUrl.trim();
        const cleanMime = String(recordedMime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        if (!base64) {
          setVoiceError('अडियो खाली देखियो।');
          setIsProcessing(false);
          return;
        }

        const effectiveUserKey = isKeyValid ? userApiKey.trim() : undefined;
        if (!effectiveUserKey) {
          setVoiceError(
            'आवाज सहायक प्रयोग गर्न तपाईंको आफ्नो Gemini API Key आवश्यक छ। कृपया तल आफ्नो मान्य Key राखी Check थिच्नुहोस् (पोर्टल मालिकको Key प्रयोग हुँदैन)।'
          );
          setVoiceStage('');
          setIsProcessing(false);
          return;
        }

        try {
          setVoiceStage('Gemini ले तपाईंको आवाज बुझ्दैछ...');
          setVoiceError('');

          const trResp = await safeFetchJson('/api/gemini/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: cleanMime,
              preferredLanguage: preferredLang,
              userApiKey: effectiveUserKey,
              preferredModel: verifiedMeta.model,
              preferredVertexai: verifiedMeta.vertexai,
            }),
          });

          if (!trResp.ok || !trResp.data?.success || !trResp.data?.text) {
            setVoiceError(trResp.data?.error || 'आवाज बुझ्न सकिएन। कृपया पुनः स्पष्ट बोल्नुहोस्।');
            setVoiceStage('');
            setIsProcessing(false);
            return;
          }

          const transcript = String(trResp.data.text).trim();
          const detectedLang: 'ne' | 'en' = trResp.data.language === 'en' ? 'en' : 'ne';
          setLastTranscript(transcript);
          setVoiceStage(
            detectedLang === 'en'
              ? 'Processing your command with Gemini...'
              : 'निर्देशन र कानुनी सामग्री जाँच्दैछ...'
          );

          const ctx = getActiveContext ? getActiveContext(transcript) : {};
          const cmdResp = await safeFetchJson('/api/gemini/voice-command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              transcript,
              preferredLanguage: preferredLang,
              userApiKey: effectiveUserKey,
              preferredModel: verifiedMeta.model,
              preferredVertexai: verifiedMeta.vertexai,
              activeContext: ctx,
            }),
          });

          if (!cmdResp.ok || !cmdResp.data?.success) {
            setVoiceError(
              cmdResp.data?.error || 'आवाज निर्देशन प्रशोधन गर्न असफल भयो।'
            );
            setVoiceStage('');
            setIsProcessing(false);
            return;
          }

          const payload = cmdResp.data as VoiceActionPayload;
          const replyLang: 'ne' | 'en' =
            payload.params?.language === 'en' ? 'en' : 'ne';
          const replyToShow = (payload.displayText || payload.spokenReply || '').trim();
          const replyToSpeak = (payload.spokenReply || payload.displayText || '').trim();

          setLastReply(replyToShow);
          setLastReplyLang(replyLang);

          if (onExecuteVoiceAction) {
            onExecuteVoiceAction(payload);
          }

          if (replyToSpeak) {
            setVoiceStage(
              replyLang === 'en' ? 'Preparing Gemini voice reply...' : 'स्पष्ट आवाज तयार गर्दैछ...'
            );
            const ttsResp = await safeFetchJson('/api/gemini/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: replyToSpeak,
                language: replyLang,
                voiceName: replyLang === 'en' ? 'Zephyr' : 'Kore',
                userApiKey: effectiveUserKey,
                preferredVertexai: verifiedMeta.vertexai,
              }),
            });

            if (ttsResp.ok && ttsResp.data?.success && ttsResp.data?.audioBase64) {
              setLastAudioBase64(ttsResp.data.audioBase64);
              setVoiceStage('');
              setIsProcessing(false);
              await playBase64Wav(ttsResp.data.audioBase64);
              return;
            }
          }
          setVoiceStage('');
        } catch {
          setVoiceError('आवाज प्रशोधनमा नेटवर्क वा सर्भर त्रुटि भयो।');
          setVoiceStage('');
        } finally {
          setIsProcessing(false);
        }
      };
      reader.readAsDataURL(blob);
    },
    [
      getActiveContext,
      isKeyValid,
      onExecuteVoiceAction,
      playBase64Wav,
      preferredLang,
      userApiKey,
      verifiedMeta.model,
      verifiedMeta.vertexai,
    ]
  );

  const startVoiceRecording = async (e: React.MouseEvent) => {
    e.stopPropagation();
    stopAudioPlayback();

    if (isListening) {
      stopVoiceRecording();
      return;
    }

    if (isProcessing) return;

    setHudVisible(true);
    setVoiceError('');

    if (!isKeyValid) {
      setVoiceError(
        'कृपया आवाज सहायक चलाउन तल आफ्नो Gemini API Key (AIza... वा AQ....) राखी Check थिच्नुहोस्। प्रयोगकर्ताको आफ्नै Key बिना आवाज सेवा चल्दैन।'
      );
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setVoiceError('यस ब्राउजरमा माइक्रोफोन समर्थित छैन।');
      return;
    }

    try {
      stopRequestedRef.current = false;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const supportedMime = pickSupportedRecorderMime();
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
      const effectiveMime = recorder.mimeType || supportedMime || 'audio/webm';

      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        setIsListening(false);
        cleanupRecordingResources();
        setIsProcessing(true);
        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        void processRecordedAudioBlob(blob, effectiveMime);
      };

      // Adaptive Noise-Floor VAD (auto-calibrates on mobile/desktop mics and stops cleanly after 1.1s pause)
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const actx = new AudioCtx();
          audioCtxRef.current = actx;
          if (actx.state === 'suspended') {
            void actx.resume().catch(() => {});
          }
          const source = actx.createMediaStreamSource(stream);
          const analyser = actx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);

          let calibrationSamples: number[] = [];
          let noiseFloor = 0.01;
          let speechStartedAt = 0;
          let speechConfirmed = false;
          let lastLoudAt = 0;
          const startedAt = Date.now();

          vadTimerRef.current = window.setInterval(() => {
            analyser.getByteTimeDomainData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              const v = (dataArray[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArray.length);
            setAudioLevel(Math.min(1, rms * 5));

            const now = Date.now();
            const elapsed = now - startedAt;

            if (elapsed <= 350) {
              calibrationSamples.push(rms);
              const avg = calibrationSamples.reduce((a, b) => a + b, 0) / calibrationSamples.length;
              noiseFloor = Math.min(0.06, Math.max(0.008, avg));
              return;
            }

            const dynamicThreshold = Math.max(0.022, noiseFloor * 2.25);

            if (rms > dynamicThreshold) {
              if (!speechStartedAt) speechStartedAt = now;
              lastLoudAt = now;
              if (now - speechStartedAt >= 160) {
                speechConfirmed = true;
              }
            } else {
              if (!speechConfirmed && speechStartedAt && now - speechStartedAt > 300) {
                speechStartedAt = 0;
              }
            }

            // Auto-stop quickly once speech is confirmed and speaker pauses >= 1100ms
            if (
              speechConfirmed &&
              lastLoudAt > 0 &&
              now - lastLoudAt >= 1100 &&
              mediaRecorderRef.current?.state === 'recording'
            ) {
              stopVoiceRecording();
              return;
            }

            // Hard cap after sustained speech (9s) or total silence timeout (7.5s)
            if (
              ((speechConfirmed && now - speechStartedAt >= 9000) ||
                (!speechConfirmed && elapsed >= 7500)) &&
              mediaRecorderRef.current?.state === 'recording'
            ) {
              stopVoiceRecording();
            }
          }, 80);
        }
      } catch {
        // Non-fatal if AudioContext metering is blocked
      }

      maxRecordTimerRef.current = window.setTimeout(() => {
        if (mediaRecorderRef.current?.state === 'recording') {
          stopVoiceRecording();
        }
      }, 14000);

      recorder.start(200);
      setIsListening(true);
      setVoiceStage(
        preferredLang === 'en'
          ? 'Listening in English (speaks -> auto sends)...'
          : preferredLang === 'ne'
          ? 'सुन्दैछ — शुद्ध नेपालीमा बोल्नुहोस् (रोकिँदा स्वतः चल्छ)...'
          : 'सुन्दैछ — नेपाली वा अङ्ग्रेजीमा बोल्नुहोस्...'
      );
    } catch {
      cleanupRecordingResources();
      setVoiceError('माइक्रोफोन अनुमति (Microphone Permission) दिनुहोस्।');
    }
  };

  const cycleLanguage = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = preferredLang === 'ne' ? 'en' : preferredLang === 'en' ? 'auto' : 'ne';
    setPreferredLang(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const currentX = position?.x ?? window.innerWidth - 195;
    const currentY = position?.y ?? window.innerHeight - 104;

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: currentX,
      origY: currentY,
      hasMoved: false,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || !isDragging) return;
    const deltaX = e.clientX - dragStartRef.current.startX;
    const deltaY = e.clientY - dragStartRef.current.startY;
    if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
      dragStartRef.current.hasMoved = true;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const widgetWidth = widgetRef.current?.offsetWidth || 185;
    const widgetHeight = widgetRef.current?.offsetHeight || 104;
    const margin = 8;
    const newX = Math.max(
      margin,
      Math.min(vw - widgetWidth - margin, dragStartRef.current.origX + deltaX)
    );
    const newY = Math.max(
      margin,
      Math.min(vh - widgetHeight - margin, dragStartRef.current.origY + deltaY)
    );
    setPosition({ x: newX, y: newY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const moved = dragStartRef.current?.hasMoved;
    setIsDragging(false);
    dragStartRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (position) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(position));
      } catch {
        // ignore
      }
    }
    if (!moved) {
      onOpenChat();
    }
  };

  const handlePointerCancel = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  if (!position) return null;

  const langBadgeLabel =
    preferredLang === 'ne' ? 'ने' : preferredLang === 'en' ? 'EN' : 'ने/EN';

  return (
    <div
      ref={widgetRef}
      style={{
        transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
      }}
      className="fixed top-0 left-0 z-40 select-none flex flex-col items-end gap-1.5"
      role="region"
      aria-label="कानुनी सहायक फ्लोटिंग विजेट र आवाज निर्देशन"
    >
      {/* Interactive Gemini Bilingual Voice HUD Panel (sits above Mic button when active) */}
      {(hudVisible || isListening || isProcessing || isSpeaking || voiceError) && (
        <div
          onPointerDown={e => e.stopPropagation()}
          onPointerUp={e => e.stopPropagation()}
          className="w-72 sm:w-80 rounded-2xl bg-slate-900/95 backdrop-blur-md text-slate-100 border border-slate-700 shadow-2xl p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
            <div className="flex items-center gap-1.5 font-bold text-amber-300">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Gemini आवाज सहायक (नेपाली · English)</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={cycleLanguage}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200 border border-slate-700 cursor-pointer"
                title="आवाज भाषा छान्नुहोस् (Auto / नेपाली / English)"
              >
                <Languages className="w-3 h-3" />
                <span>{langBadgeLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopAudioPlayback();
                  if (isListening) stopVoiceRecording();
                  setHudVisible(false);
                  setVoiceError('');
                  setVoiceStage('');
                }}
                className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="बन्द गर्नुहोस्"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {isListening && (
            <div className="flex items-center justify-between gap-2 bg-rose-950/70 border border-rose-500/40 rounded-lg px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping shrink-0" />
                <div className="min-w-0">
                  <div className="font-semibold text-rose-200 truncate">{voiceStage}</div>
                  <div className="h-1.5 w-28 bg-slate-800 rounded-full overflow-hidden mt-1">
                    <div
                      className="h-full bg-rose-400 transition-all duration-75"
                      style={{ width: `${Math.max(12, Math.round(audioLevel * 100))}%` }}
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => stopVoiceRecording()}
                className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] shrink-0 cursor-pointer"
              >
                रोक्नुहोस्
              </button>
            </div>
          )}

          {isProcessing && (
            <div className="flex items-center gap-2 bg-indigo-950/70 border border-indigo-500/40 rounded-lg px-2.5 py-2 text-indigo-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-300" />
              <span>{voiceStage || 'प्रशोधन हुँदैछ...'}</span>
            </div>
          )}

          {voiceError && (
            <div className="bg-rose-950/70 border border-rose-700/60 rounded-lg px-2.5 py-1.5 text-rose-200 break-words [overflow-wrap:anywhere] max-h-40 overflow-y-auto">
              {voiceError}
            </div>
          )}

          {!isKeyValid && (
            <div className="bg-slate-800/90 border border-amber-500/40 rounded-xl p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-amber-300">
                <span className="inline-flex items-center gap-1">
                  <KeyRound className="w-3 h-3 shrink-0" />
                  <span>आफ्नो Gemini API Key राख्नुहोस्</span>
                </span>
                {keyStatus === 'invalid' && (
                  <span className="inline-flex items-center gap-0.5 text-rose-300 truncate">
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span className="truncate">{keyMessage}</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <div className="relative flex-1 min-w-0">
                  <input
                    type={showHudKey ? 'text' : 'password'}
                    value={userApiKey}
                    onChange={e => setUserApiKey(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void checkApiKey();
                      }
                    }}
                    placeholder="AIza... वा AQ...."
                    className="w-full pl-2 pr-6 py-1 rounded-lg bg-slate-900 border border-slate-600 text-[11px] font-mono text-white focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowHudKey(prev => !prev)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Key देखाउनुहोस्"
                  >
                    {showHudKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void checkApiKey()}
                  disabled={keyStatus === 'checking' || !userApiKey.trim()}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] shrink-0 cursor-pointer"
                >
                  {keyStatus === 'checking' ? '...' : 'Check'}
                </button>
              </div>
            </div>
          )}

          {isKeyValid && (
            <div className="flex items-center justify-between gap-2 text-[10px] text-emerald-300 px-1">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>तपाईंको Gemini Key सक्रिय छ</span>
              </span>
              <button
                type="button"
                onClick={clearApiKey}
                className="text-slate-400 hover:text-rose-300 underline cursor-pointer"
              >
                हटाउनुहोस्
              </button>
            </div>
          )}

          {lastTranscript && (
            <div className="bg-slate-800/80 rounded-lg px-2.5 py-1.5 border border-slate-700/80">
              <div className="text-[10px] text-slate-400 font-semibold">तपाईंले भन्नुभएको:</div>
              <div className="text-slate-100 mt-0.5 leading-snug">{lastTranscript}</div>
            </div>
          )}

          {lastReply && (
            <div className="bg-indigo-950/50 rounded-lg px-2.5 py-2 border border-indigo-500/30 space-y-2">
              <div className="text-slate-100 leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
                {lastReply}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-indigo-500/20">
                <div className="flex items-center gap-1.5">
                  {isSpeaking ? (
                    <button
                      type="button"
                      onClick={stopAudioPlayback}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>आवाज रोक्नुहोस्</span>
                    </button>
                  ) : (
                    lastAudioBase64 && (
                      <button
                        type="button"
                        onClick={() => void playBase64Wav(lastAudioBase64)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>फेरि सुन्नुहोस्</span>
                      </button>
                    )
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenChat({
                      userPrompt: lastTranscript,
                      assistantReply: lastReply,
                    })
                  }
                  className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline cursor-pointer"
                >
                  च्याटमा खोल्नुहोस् →
                </button>
              </div>
            </div>
          )}

          {!isListening && !isProcessing && !lastTranscript && !voiceError && (
            <div className="text-[11px] text-slate-300 leading-relaxed">
              उदाहरण: “फोल्डर १३ खोल”, “यो PDF पढेर सुनाऊ”, “संविधान धारा २५ खोज”, वा “What does section 52 mean?”
            </div>
          )}
        </div>
      )}

      {/* Microphone Control Stack directly above the floating "कानुनी सहायक" button */}
      <div
        onPointerDown={e => e.stopPropagation()}
        onPointerUp={e => e.stopPropagation()}
        className="flex items-center gap-1.5"
      >
        {isSpeaking && (
          <button
            type="button"
            onClick={stopAudioPlayback}
            className="p-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white shadow-lg border border-rose-400 cursor-pointer flex items-center justify-center"
            title="आवाज रोक्नुहोस्"
            aria-label="आवाज रोक्नुहोस्"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        )}

        <button
          type="button"
          onClick={cycleLanguage}
          className="px-2 py-1 rounded-full bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 shadow text-[10px] font-bold cursor-pointer"
          title="माइक भाषा मोड: Auto / नेपाली / English"
        >
          {langBadgeLabel}
        </button>

        <button
          type="button"
          onClick={startVoiceRecording}
          disabled={isProcessing}
          className={`p-2.5 rounded-full shadow-lg border transition-all cursor-pointer flex items-center justify-center ${
            isListening
              ? 'bg-rose-600 text-white border-rose-400 animate-pulse scale-110'
              : isProcessing
              ? 'bg-amber-500 text-white border-amber-300'
              : 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-300'
          }`}
          title="नेपाली वा अङ्ग्रेजीमा बोलि voice command दिनुहोस् वा PDF सुन्नुहोस्"
          aria-label="आवाज निर्देशन (Microphone)"
        >
          {isProcessing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isListening ? (
            <MicOff className="w-4 h-4" />
          ) : (
            <Mic className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Main Draggable Floating Button ("कानुनी सहायक") */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{ touchAction: 'none' }}
        className={`group flex items-center gap-2 px-3.5 py-2.5 rounded-2xl shadow-2xl border transition-all duration-150 ${
          isDragging ? 'cursor-grabbing scale-[1.03]' : 'cursor-grab hover:scale-[1.02]'
        } ${
          isOpen
            ? 'bg-slate-900/90 text-indigo-300 border-indigo-500/50 shadow-indigo-950/50'
            : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400/40 shadow-indigo-900/40'
        } backdrop-blur-md`}
      >
        <Move className="w-3 h-3 opacity-60 group-hover:opacity-100 transition-opacity shrink-0" />
        <div className="relative shrink-0 flex items-center justify-center">
          <MessageSquareText className="w-4 h-4 text-white" />
          <Sparkles className="w-2.5 h-2.5 text-amber-300 absolute -top-1 -right-1 animate-pulse" />
        </div>
        <span className="font-bold text-xs sm:text-sm tracking-tight whitespace-nowrap">
          कानुनी सहायक
        </span>
      </div>
    </div>
  );
};
