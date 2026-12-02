import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MessageSquareText,
  Sparkles,
  Move,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Square,
  X,
  Loader2,
  Languages,
  CheckCircle2,
  Send,
  Smartphone,
  KeyRound,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import type {
  DocumentSummary,
  LegalRow,
  StoredDafaSummaryRecord,
  StoredPdfSummaryRecord,
} from '../types';
import { safeFetchJson } from '../utils/safeFetchJson';
import { useUserGeminiKeySession } from '../utils/userGeminiKeySession';
import {
  useVoiceLanguagePreference,
  useVoiceReplyPreference,
} from '../utils/voicePreferences';
import {
  pickSupportedRecorderMime,
  playTtsWavBase64,
  speakWithBrowserFallback,
  stopAllVoicePlayback,
  unlockVoiceAudioPlayback,
} from '../utils/voiceAudioPlayer';
import {
  isBrowserSpeechRecognitionSupported,
  resolveLocalVoiceCommand,
  startBrowserSpeechRecognition,
  type BrowserSpeechSession,
} from '../utils/localVoiceAssistant';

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
  isAdminOrOwner?: boolean;
  allRows?: LegalRow[];
  documents?: DocumentSummary[];
  cachedDafaMap?: Map<string, StoredDafaSummaryRecord>;
  cachedPdfSummaries?: StoredPdfSummaryRecord[];
  onExecuteVoiceAction?: (payload: VoiceActionPayload) => void;
  getActiveContext?: (transcript?: string) => Record<string, any>;
}

const STORAGE_KEY = 'nepal_legal_floating_ai_pos_v2';

export const FloatingAiAssistantWidget: React.FC<FloatingAiAssistantWidgetProps> = ({
  onOpenChat,
  isOpen = false,
  isAdminOrOwner = false,
  allRows = [],
  documents = [],
  cachedDafaMap,
  cachedPdfSummaries = [],
  onExecuteVoiceAction,
  getActiveContext,
}) => {
  const {
    hasPersonalKey,
    userApiKey,
    keyHint,
    keyStatus,
    verifiedMeta,
    savePersonalApiKey,
    clearPersonalApiKey,
  } = useUserGeminiKeySession();
  const canUseGeminiAi = Boolean(isAdminOrOwner || hasPersonalKey);

  const [showHudKeyPanel, setShowHudKeyPanel] = useState(false);
  const [hudKeyInput, setHudKeyInput] = useState('');
  const [hudKeyFeedback, setHudKeyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const widgetRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [preferredLang, setPreferredLang] = useVoiceLanguagePreference();
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useVoiceReplyPreference();

  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceStage, setVoiceStage] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [quickTextInput, setQuickTextInput] = useState<string>('');
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [lastReply, setLastReply] = useState<string>('');
  const [lastReplyLang, setLastReplyLang] = useState<'ne' | 'en'>('ne');
  const [lastAudioBase64, setLastAudioBase64] = useState<string>('');
  const [autoplayBlocked, setAutoplayBlocked] = useState<boolean>(false);
  const [voiceNotice, setVoiceNotice] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string>('');
  const [hudVisible, setHudVisible] = useState<boolean>(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const vadTimerRef = useRef<number | null>(null);
  const maxRecordTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopRequestedRef = useRef<boolean>(false);
  const speechSessionRef = useRef<BrowserSpeechSession | null>(null);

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
      speechSessionRef.current?.abort();
      stopAllVoicePlayback();
    };
  }, [cleanupRecordingResources]);

  const stopAudioPlayback = useCallback(() => {
    stopAllVoicePlayback();
    setIsSpeaking(false);
  }, []);

  const playBase64Wav = useCallback(
    async (base64Audio: string, fallbackText?: string, fallbackLang: 'ne' | 'en' = 'ne') => {
      if (!base64Audio) return;
      setAutoplayBlocked(false);
      const outcome = await playTtsWavBase64(base64Audio, {
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
        onError: () => setIsSpeaking(false),
      });
      if (outcome === 'blocked') {
        setIsSpeaking(false);
        setAutoplayBlocked(true);
      } else if (outcome === 'failed' && fallbackText) {
        const spokeFallback = speakWithBrowserFallback(fallbackText, fallbackLang, {
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        });
        if (!spokeFallback) {
          setAutoplayBlocked(true);
        }
      }
    },
    []
  );

  const speakReplyOutLoud = useCallback(
    async (textToSpeak: string, lang: 'ne' | 'en', cachedBase64?: string) => {
      const clean = String(textToSpeak || '').trim();
      if (!clean) return;
      setVoiceNotice('');
      setAutoplayBlocked(false);

      // Zero-API-key mobile mode: speak directly using user's device SpeechSynthesis
      if (!canUseGeminiAi) {
        setVoiceStage('');
        const spoke = speakWithBrowserFallback(clean, lang, {
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        });
        if (!spoke) {
          setVoiceNotice('यो ब्राउजरमा डिभाइस आवाज (SpeechSynthesis) समर्थित छैन।');
        }
        return;
      }

      if (cachedBase64) {
        await playBase64Wav(cachedBase64, clean, lang);
        return;
      }

      try {
        setVoiceStage(lang === 'en' ? 'Preparing Gemini voice reply...' : 'स्पष्ट आवाज तयार गर्दैछ...');
        const ttsResp = await safeFetchJson('/api/gemini/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            language: lang,
            voiceName: lang === 'en' ? 'Zephyr' : 'Kore',
            preferredVertexai: verifiedMeta.vertexai,
            ...(userApiKey ? { userApiKey } : {}),
          }),
        });

        if (ttsResp.ok && ttsResp.data?.success && ttsResp.data?.audioBase64) {
          setLastAudioBase64(ttsResp.data.audioBase64);
          setVoiceStage('');
          await playBase64Wav(ttsResp.data.audioBase64, clean, lang);
          return;
        }

        const errMsg = ttsResp.data?.error || 'Gemini आवाज तयार हुन सकेन।';
        const usedBrowserVoice = speakWithBrowserFallback(clean, lang, {
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        });
        setVoiceStage('');
        setVoiceNotice(
          usedBrowserVoice ? `डिभाइस आवाजबाट सुनाइँदैछ (${errMsg})` : errMsg
        );
      } catch {
        const usedBrowserVoice = speakWithBrowserFallback(clean, lang, {
          onStart: () => setIsSpeaking(true),
          onEnd: () => setIsSpeaking(false),
          onError: () => setIsSpeaking(false),
        });
        setVoiceStage('');
        if (usedBrowserVoice) {
          setVoiceNotice('डिभाइस आवाजबाट सुनाइँदैछ।');
        } else {
          setVoiceNotice('आवाज प्ले गर्न नेटवर्क त्रुटि भयो।');
        }
      }
    },
    [canUseGeminiAi, playBase64Wav, userApiKey, verifiedMeta.vertexai]
  );

  const handleLocalTranscriptCommand = useCallback(
    async (transcriptText: string, noticeBanner?: string) => {
      const cleanTranscript = String(transcriptText || '').trim();
      if (!cleanTranscript) {
        setVoiceError('कुनै शब्द सुनिएन। कृपया स्पष्ट बोल्नुहोस् वा तल टाइप गर्नुहोस्।');
        setIsProcessing(false);
        setVoiceStage('');
        return;
      }

      setIsProcessing(true);
      setVoiceError('');
      setVoiceNotice(noticeBanner || '');
      setLastTranscript(cleanTranscript);
      setVoiceStage('पोर्टल डेटाबेसमा खोज्दैछ...');

      try {
        const ctx = getActiveContext ? getActiveContext(cleanTranscript) : {};
        const payload = await resolveLocalVoiceCommand({
          transcript: cleanTranscript,
          preferredLanguage: preferredLang,
          kb: {
            allRows,
            documents,
            cachedDafaMap: cachedDafaMap || new Map(),
            cachedPdfSummaries,
            activeContext: ctx,
          },
        });

        const replyLang: 'ne' | 'en' = payload.params?.language === 'en' ? 'en' : 'ne';
        const replyToShow = (payload.displayText || payload.spokenReply || '').trim();
        const replyToSpeak = (payload.spokenReply || payload.displayText || '').trim();

        setLastReply(replyToShow);
        setLastReplyLang(replyLang);
        setLastAudioBase64('');
        setAutoplayBlocked(false);

        if (onExecuteVoiceAction) {
          onExecuteVoiceAction(payload);
        }

        if (replyToSpeak && voiceReplyEnabled) {
          await speakReplyOutLoud(replyToSpeak, replyLang);
        } else {
          setVoiceStage('');
        }
      } catch {
        setVoiceError('स्थानीय डेटा प्रशोधनमा त्रुटि भयो।');
        setVoiceStage('');
      } finally {
        setIsProcessing(false);
      }
    },
    [
      allRows,
      cachedDafaMap,
      cachedPdfSummaries,
      documents,
      getActiveContext,
      onExecuteVoiceAction,
      preferredLang,
      speakReplyOutLoud,
      voiceReplyEnabled,
    ]
  );

  const stopVoiceRecording = useCallback(() => {
    if (speechSessionRef.current) {
      speechSessionRef.current.stop();
      speechSessionRef.current = null;
      setIsListening(false);
      return;
    }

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
              preferredModel: verifiedMeta.model,
              preferredVertexai: verifiedMeta.vertexai,
              ...(userApiKey ? { userApiKey } : {}),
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
              preferredModel: verifiedMeta.model,
              preferredVertexai: verifiedMeta.vertexai,
              activeContext: ctx,
              ...(userApiKey ? { userApiKey } : {}),
            }),
          });

          if (!cmdResp.ok || !cmdResp.data?.success) {
            // Automatic local fallback if Gemini command hits quota/error
            await handleLocalTranscriptCommand(
              transcript,
              'Gemini अनुपलब्ध भएकोले स्थानीय पोर्टल आवाज मोडबाट जवाफ दिइयो।'
            );
            return;
          }

          const payload = cmdResp.data as VoiceActionPayload;
          const replyLang: 'ne' | 'en' =
            payload.params?.language === 'en' ? 'en' : 'ne';
          const replyToShow = (payload.displayText || payload.spokenReply || '').trim();
          const replyToSpeak = (payload.spokenReply || payload.displayText || '').trim();

          setLastReply(replyToShow);
          setLastReplyLang(replyLang);
          setLastAudioBase64('');
          setAutoplayBlocked(false);
          setVoiceNotice('');

          if (onExecuteVoiceAction) {
            onExecuteVoiceAction(payload);
          }

          if (replyToSpeak && voiceReplyEnabled) {
            await speakReplyOutLoud(replyToSpeak, replyLang);
          } else {
            setVoiceStage('');
          }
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
      handleLocalTranscriptCommand,
      onExecuteVoiceAction,
      preferredLang,
      speakReplyOutLoud,
      userApiKey,
      verifiedMeta.model,
      verifiedMeta.vertexai,
      voiceReplyEnabled,
    ]
  );

  const startVoiceRecording = async (e: React.MouseEvent) => {
    e.stopPropagation();
    stopAudioPlayback();
    unlockVoiceAudioPlayback();

    if (isListening) {
      stopVoiceRecording();
      return;
    }

    if (isProcessing) return;

    setHudVisible(true);
    setVoiceError('');
    setVoiceNotice('');
    setInterimTranscript('');
    setAutoplayBlocked(false);

    // Zero-API-Key Mode: use browser-native SpeechRecognition directly on user's mobile!
    if (!canUseGeminiAi) {
      if (!isBrowserSpeechRecognitionSupported()) {
        setVoiceError(
          'यो ब्राउजरमा सिधा आवाज पहिचान समर्थित छैन। कृपया मोबाइल Chrome/Safari प्रयोग गर्नुहोस् वा तल टाइप गरेर सुन्नुहोस्।'
        );
        return;
      }

      setIsListening(true);
      setVoiceStage(
        preferredLang === 'en'
          ? 'Listening on your device (no API key)...'
          : 'मोबाइलमा सुन्दैछ (API Key बिना) — स्पष्ट बोल्नुहोस्...'
      );

      speechSessionRef.current = startBrowserSpeechRecognition({
        preferredLang,
        onInterim: preview => {
          setInterimTranscript(preview);
        },
        onFinal: transcript => {
          speechSessionRef.current = null;
          setIsListening(false);
          setInterimTranscript('');
          void handleLocalTranscriptCommand(transcript);
        },
        onError: errMsg => {
          speechSessionRef.current = null;
          setIsListening(false);
          setInterimTranscript('');
          setVoiceStage('');
          setVoiceError(errMsg);
        },
      });
      return;
    }

    // Owner/Admin or personal-key Gemini Audio Mode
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

            if (
              speechConfirmed &&
              lastLoudAt > 0 &&
              now - lastLoudAt >= 1100 &&
              mediaRecorderRef.current?.state === 'recording'
            ) {
              stopVoiceRecording();
              return;
            }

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

  const handleQuickTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickTextInput.trim();
    if (!q || isProcessing || isListening) return;
    unlockVoiceAudioPlayback();
    stopAudioPlayback();
    setQuickTextInput('');
    await handleLocalTranscriptCommand(q);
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
      {/* Interactive Bilingual Voice HUD Panel (sits above Mic button when active) */}
      {(hudVisible || isListening || isProcessing || isSpeaking || voiceError) && (
        <div
          onPointerDown={e => e.stopPropagation()}
          onPointerUp={e => e.stopPropagation()}
          className="w-72 sm:w-80 rounded-2xl bg-slate-900/95 backdrop-blur-md text-slate-100 border border-slate-700 shadow-2xl p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
            <div className="flex items-center gap-1.5 font-bold text-amber-300 min-w-0">
              {canUseGeminiAi ? (
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
              )}
              <span className="truncate">
                {canUseGeminiAi ? 'Gemini AI आवाज सहायक' : 'मोबाइल आवाज सहायक'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  unlockVoiceAudioPlayback();
                  const next = !voiceReplyEnabled;
                  setVoiceReplyEnabled(next);
                  if (!next) stopAudioPlayback();
                }}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                  voiceReplyEnabled
                    ? 'bg-emerald-900/70 text-emerald-200 border-emerald-600/60 hover:bg-emerald-800/80'
                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'
                }`}
                title={
                  voiceReplyEnabled
                    ? 'आवाजमा जवाफ चालु छ (क्लिक गरी बन्द गर्नुहोस्)'
                    : 'आवाजमा जवाफ बन्द छ (क्लिक गरी चालु गर्नुहोस्)'
                }
              >
                {voiceReplyEnabled ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                <span>{voiceReplyEnabled ? 'आवाज ON' : 'आवाज OFF'}</span>
              </button>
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
                  setVoiceNotice('');
                  setVoiceStage('');
                  setInterimTranscript('');
                }}
                className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="बन्द गर्नुहोस्"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mode Badge + Personal Gemini Key Toggle */}
          <div className="flex items-center justify-between gap-2 text-[10px] px-1">
            {canUseGeminiAi ? (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold truncate">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {isAdminOrOwner
                    ? 'Admin/Owner Gemini AI मोड सक्रिय'
                    : `व्यक्तिगत Key सक्रिय (${keyHint || 'AIza...'})`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold truncate">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span className="truncate">निःशुल्क मोबाइल आवाज (API Key बिना)</span>
              </span>
            )}
            {!isAdminOrOwner && (
              <button
                type="button"
                onClick={() => {
                  setHudKeyFeedback(null);
                  setShowHudKeyPanel(v => !v);
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-900/70 hover:bg-indigo-800 text-indigo-200 border border-indigo-600/50 font-bold cursor-pointer shrink-0"
              >
                <KeyRound className="w-2.5 h-2.5" />
                <span>{hasPersonalKey ? 'Key' : 'Key राख्नुहोस्'}</span>
              </button>
            )}
          </div>

          {!isAdminOrOwner && showHudKeyPanel && (
            <div className="bg-slate-800/90 border border-indigo-500/40 rounded-xl p-2.5 space-y-2 text-[11px]">
              <div className="text-slate-200 leading-snug">
                आफ्नै Gemini Key बाट Voice Chat चलाउन{' '}
                <a
                  href="https://aistudio.google.com/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-amber-300 hover:text-amber-200 underline font-extrabold inline-flex items-center gap-0.5"
                >
                  <span>यहाँ</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>{' '}
                गई Create Key गरेर Copy गरी तल Paste गर्नुहोस्। (नराखेमा निःशुल्क मोबाइल आवाज मोड चल्नेछ।)
              </div>
              <form
                onSubmit={async e => {
                  e.preventDefault();
                  setHudKeyFeedback(null);
                  const res = await savePersonalApiKey(hudKeyInput);
                  if (res.ok) {
                    setHudKeyInput('');
                    setHudKeyFeedback({ type: 'ok', text: res.message });
                  } else {
                    setHudKeyFeedback({ type: 'err', text: res.message });
                  }
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="password"
                  value={hudKeyInput}
                  onChange={e => setHudKeyInput(e.target.value)}
                  placeholder="Copy गरेको Key (AIza...) यहाँ Paste गर्नुहोस्"
                  className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={keyStatus === 'checking' || !hudKeyInput.trim()}
                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 text-white font-bold text-[10px] cursor-pointer shrink-0"
                >
                  {keyStatus === 'checking' ? '...' : 'सेभ'}
                </button>
                {hasPersonalKey && (
                  <button
                    type="button"
                    onClick={async () => {
                      await clearPersonalApiKey();
                      setHudKeyFeedback({ type: 'ok', text: 'Key हटाइयो।' });
                    }}
                    className="p-1 rounded-lg bg-rose-900/70 hover:bg-rose-800 text-rose-200 cursor-pointer shrink-0"
                    title="व्यक्तिगत Key हटाउनुहोस्"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </form>
              {hudKeyFeedback && (
                <div
                  className={`text-[10px] font-semibold ${
                    hudKeyFeedback.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {hudKeyFeedback.text}
                </div>
              )}
            </div>
          )}

          {isListening && (
            <div className="space-y-1.5 bg-rose-950/70 border border-rose-500/40 rounded-lg px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-rose-200 truncate">{voiceStage}</div>
                    {canUseGeminiAi && (
                      <div className="h-1.5 w-28 bg-slate-800 rounded-full overflow-hidden mt-1">
                        <div
                          className="h-full bg-rose-400 transition-all duration-75"
                          style={{ width: `${Math.max(12, Math.round(audioLevel * 100))}%` }}
                        />
                      </div>
                    )}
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
              {interimTranscript && (
                <div className="text-[11px] text-amber-200 bg-slate-900/70 rounded px-2 py-1">
                  “{interimTranscript}”
                </div>
              )}
            </div>
          )}

          {isProcessing && (
            <div className="flex items-center gap-2 bg-indigo-950/70 border border-indigo-500/40 rounded-lg px-2.5 py-2 text-indigo-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-indigo-300" />
              <span>{voiceStage || 'प्रशोधन हुँदैछ...'}</span>
            </div>
          )}

          {isSpeaking && (
            <div className="flex items-center justify-between gap-2 bg-emerald-950/70 border border-emerald-500/40 rounded-lg px-2.5 py-1.5 text-emerald-200">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Volume2 className="w-3.5 h-3.5 animate-pulse text-emerald-300 shrink-0" />
                <span>{canUseGeminiAi ? 'आवाजमा जवाफ दिँदैछ...' : 'मोबाइल आवाजमा सुनाउँदैछ...'}</span>
              </span>
              <button
                type="button"
                onClick={stopAudioPlayback}
                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] cursor-pointer"
              >
                रोक्नुहोस्
              </button>
            </div>
          )}

          {voiceError && (
            <div className="bg-rose-950/70 border border-rose-700/60 rounded-lg px-2.5 py-1.5 text-rose-200 break-words [overflow-wrap:anywhere] max-h-40 overflow-y-auto">
              {voiceError}
            </div>
          )}

          {voiceNotice && (
            <div className="bg-amber-950/70 border border-amber-600/50 rounded-lg px-2.5 py-1.5 text-amber-200 text-[11px] break-words">
              {voiceNotice}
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
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-indigo-500/20">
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
                    <button
                      type="button"
                      onClick={() => {
                        unlockVoiceAudioPlayback();
                        void speakReplyOutLoud(lastReply, lastReplyLang, lastAudioBase64 || undefined);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-white text-[11px] font-semibold cursor-pointer ${
                        autoplayBlocked
                          ? 'bg-emerald-600 hover:bg-emerald-500 animate-pulse'
                          : 'bg-indigo-600 hover:bg-indigo-500'
                      }`}
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>
                        {autoplayBlocked
                          ? 'सुन्न ट्याप गर्नुहोस्'
                          : lastAudioBase64
                          ? 'फेरि सुन्नुहोस्'
                          : 'आवाजमा सुन्नुहोस्'}
                      </span>
                    </button>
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
              उदाहरण: “फोल्डर १३ खोल”, “यो PDF पढेर सुनाऊ”, “संविधान धारा २५ खोज”, वा “जग्गा नापजाँच ऐन दफा ३”
            </div>
          )}

          {/* Quick type-and-hear fallback input inside HUD */}
          <form onSubmit={e => void handleQuickTextSubmit(e)} className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={quickTextInput}
              onChange={e => setQuickTextInput(e.target.value)}
              placeholder="वा यहाँ टाइप गरी सोध्नुहोस्..."
              disabled={isListening || isProcessing}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-400 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={!quickTextInput.trim() || isListening || isProcessing}
              className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-700 text-white cursor-pointer shrink-0"
              title="पठाउनुहोस् र आवाजमा सुन्नुहोस्"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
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
          title="API Key बिना नै नेपाली वा अङ्ग्रेजीमा बोलि voice reply सुन्नुहोस्"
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
