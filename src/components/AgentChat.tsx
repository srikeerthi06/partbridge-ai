import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bot, Send, ShieldCheck, Loader2, Mic, MicOff,
  Volume2, VolumeX, Square, Plus, History, Trash2, MessageSquare,
} from 'lucide-react';
import { auth } from '../firebase/firebase';
import { useLanguage } from '../context/LanguageContext';
import { formatAgentApiError, getAgentApiBaseUrl, hasAgentApiEndpoint } from '../utils/agentApi';
import { AGENT_LOCALIZED_STRINGS, getLanguageOption } from '../utils/languages';
import { normalizeSpokenPartCodes, type PartCodeNormalizationResult } from '../utils/partCodeNormalizer';
import {
  VOICE_LANGUAGES,
  base64ToBlob,
  downsampleToPcm16Bytes,
  hasBrowserVoiceForLanguage,
  mapSpeechError,
  speakReply,
  startSpeechRecognition,
  stopSpeaking,
  uint8ArrayToBase64,
  type RecognitionController,
  type VoiceLocale,
  type VoiceWindowLike,
} from '../utils/voiceSupport';

type Message = { role: 'user' | 'assistant'; text: string };
type SessionSummary = {
  sessionId: string;
  title: string;
  preview?: string;
  messageCount?: number;
  lastUpdateTime?: number;
};

const API_URL = getAgentApiBaseUrl();
const HAS_API_ENDPOINT = hasAgentApiEndpoint();
const GREETING_MESSAGE: Message = {
  role: 'assistant',
  text: 'Hello! Describe the spare part or supplier task you need help with. I will only use actions permitted for your signed-in account.',
};

function storageKeyFor(uid: string, scope: string): string {
  return `partbridge_active_session:${uid}:${scope.toLowerCase().replace(/\s+/g, '_')}`;
}

export interface ExternalAgentPrompt {
  id: number;
  text: string;
}

export interface AgentRequirementSuggestion {
  partNumber?: string;
  modelNumber?: string;
  quantity?: number;
  description?: string;
}

export const AgentChat: React.FC<{
  title?: string;
  externalPrompt?: ExternalAgentPrompt | null;
  onApplyRequirement?: (req: AgentRequirementSuggestion) => void;
}> = ({ title = 'PARTBRIDGE AI Agent', externalPrompt = null, onApplyRequirement }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => auth.currentUser);
  const [messages, setMessages] = useState<Message[]>([GREETING_MESSAGE]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);

  const { language: voiceLocale, setLanguage } = useLanguage();
  const [listening, setListening] = useState(false);
  const [transcribingLocal, setTranscribingLocal] = useState(false);
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceEngine, setVoiceEngine] = useState<'local' | 'browser'>('browser');
  const [localSpeechCaps, setLocalSpeechCaps] = useState<{
    asr: Record<string, { installed?: boolean }>;
    tts: Record<string, { installed?: boolean }>;
  }>({ asr: {}, tts: {} });
  const [voiceReview, setVoiceReview] = useState<PartCodeNormalizationResult | null>(null);
  const [detectedReq, setDetectedReq] = useState<AgentRequirementSuggestion | null>(null);

  const recognitionCtrlRef = useRef<RecognitionController | null>(null);
  const localRecStopRef = useRef<(() => void) | null>(null);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const localAudioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const handledPromptIdRef = useRef<number | null>(null);
  const lastSpokenKeyRef = useRef<string>('');
  const loadRequestIdRef = useRef<number>(0);

  const getVoiceWindow = (): VoiceWindowLike | undefined =>
    typeof window !== 'undefined' ? (window as unknown as VoiceWindowLike) : undefined;

  const stopVoiceInput = useCallback(() => {
    recognitionCtrlRef.current?.stop();
    recognitionCtrlRef.current = null;
    localRecStopRef.current?.();
    localRecStopRef.current = null;
    setListening(false);
  }, []);

  const cancelVoiceOutput = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (localAudioRef.current) {
      localAudioRef.current.pause();
      localAudioRef.current.src = '';
      localAudioRef.current = null;
    }
    if (localAudioUrlRef.current) {
      URL.revokeObjectURL(localAudioUrlRef.current);
      localAudioUrlRef.current = null;
    }
    stopSpeaking(getVoiceWindow());
    setSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      recognitionCtrlRef.current?.stop();
      localRecStopRef.current?.();
      ttsAbortRef.current?.abort();
      if (localAudioRef.current) {
        localAudioRef.current.pause();
        localAudioRef.current.src = '';
      }
      if (localAudioUrlRef.current) {
        URL.revokeObjectURL(localAudioUrlRef.current);
      }
      stopSpeaking(getVoiceWindow());
    };
  }, []);

  const loadSessionHistory = useCallback(async (user: User, targetSessionId: string) => {
    if (!HAS_API_ENDPOINT) return false;
    const reqId = ++loadRequestIdRef.current;
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(`${API_URL}/v1/sessions/${encodeURIComponent(targetSessionId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (reqId !== loadRequestIdRef.current) return false;
      if (!response.ok) {
        if (response.status === 404) return false;
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Unable to restore conversation.');
      }
      const data = await response.json() as { session_id?: string; messages?: Message[] };
      const restored = Array.isArray(data.messages) && data.messages.length > 0
        ? data.messages
        : [GREETING_MESSAGE];
      setSessionId(data.session_id || targetSessionId);
      setMessages(restored);
      try {
        sessionStorage.setItem(storageKeyFor(user.uid, title), targetSessionId);
      } catch {
        // Ignore storage quota/privacy-mode errors.
      }
      return true;
    } catch (err) {
      if (reqId === loadRequestIdRef.current) {
        setHistoryError(formatAgentApiError(err, 'Unable to load conversation history.'));
      }
      return false;
    } finally {
      if (reqId === loadRequestIdRef.current) setLoadingHistory(false);
    }
  }, [title]);

  const refreshSessionsAndRestore = useCallback(async (user: User, shouldRestoreActive: boolean) => {
    if (!HAS_API_ENDPOINT) return;
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(`${API_URL}/v1/sessions`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Unable to load saved sessions.');
      }
      const data = await response.json() as { sessions?: SessionSummary[] };
      const list = Array.isArray(data.sessions) ? data.sessions : [];
      setSessions(list);

      if (shouldRestoreActive) {
        let savedId = '';
        try {
          savedId = sessionStorage.getItem(storageKeyFor(user.uid, title)) || '';
        } catch {
          savedId = '';
        }
        const preferred = list.find((s) => s.sessionId === savedId)?.sessionId || list[0]?.sessionId;
        if (preferred) {
          await loadSessionHistory(user, preferred);
        }
      }
    } catch (err) {
      setHistoryError(formatAgentApiError(err, 'Unable to load saved conversations.'));
    } finally {
      setLoadingHistory(false);
    }
  }, [loadSessionHistory, title]);

  const refreshSpeechCapabilities = useCallback(async (user: User) => {
    if (!HAS_API_ENDPOINT) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`${API_URL}/v1/speech/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return;
      const body = await res.json() as {
        asr?: Record<string, { installed?: boolean }>;
        tts?: Record<string, { installed?: boolean }>;
      };
      const asr = body.asr && typeof body.asr === 'object' ? body.asr : {};
      const tts = body.tts && typeof body.tts === 'object' ? body.tts : {};
      setLocalSpeechCaps({ asr, tts });
      if (asr[voiceLocale]?.installed || tts[voiceLocale]?.installed) {
        setVoiceEngine('local');
      }
    } catch {
      // Ignore speech capability check errors; browser speech remains available.
    }
  }, [voiceLocale]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      stopVoiceInput();
      cancelVoiceOutput();
      setCurrentUser(user);
      setError('');
      setHistoryError('');
      if (!user) {
        setSessionId(undefined);
        setSessions([]);
        setMessages([GREETING_MESSAGE]);
        return;
      }
      setSessionId(undefined);
      setMessages([GREETING_MESSAGE]);
      void refreshSessionsAndRestore(user, true);
      void refreshSpeechCapabilities(user);
    });
    return () => unsubscribe();
  }, [cancelVoiceOutput, refreshSessionsAndRestore, refreshSpeechCapabilities, stopVoiceInput]);

  const startNewConversation = () => {
    stopVoiceInput();
    cancelVoiceOutput();
    loadRequestIdRef.current += 1;
    setSessionId(undefined);
    setMessages([GREETING_MESSAGE]);
    setError('');
    setHistoryError('');
    if (currentUser) {
      try {
        sessionStorage.removeItem(storageKeyFor(currentUser.uid, title));
      } catch {
        // Ignore storage errors.
      }
    }
  };

  const handleSelectSession = async (targetId: string) => {
    if (!currentUser || busy || targetId === sessionId) return;
    stopVoiceInput();
    cancelVoiceOutput();
    setError('');
    await loadSessionHistory(currentUser, targetId);
  };

  const handleDeleteSession = async (targetId: string) => {
    if (!currentUser || !HAS_API_ENDPOINT || deletingSessionId) return;
    setDeletingSessionId(targetId);
    setHistoryError('');
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch(`${API_URL}/v1/sessions/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Unable to delete conversation.');
      }
      setSessions((prev) => prev.filter((item) => item.sessionId !== targetId));
      if (sessionId === targetId) {
        startNewConversation();
      }
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to delete conversation.');
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleLanguageChange = (nextLocale: VoiceLocale) => {
    if (nextLocale === voiceLocale) return;
    stopVoiceInput();
    cancelVoiceOutput();
    setError('');
    void setLanguage(nextLocale);
  };

  const startLocalVoiceInput = async () => {
    const user = auth.currentUser;
    if (!user || !HAS_API_ENDPOINT) {
      setError('Sign in and connect the local agent API before using local voice recognition.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      setError('Microphone recording is not supported in this browser. Switch to Browser Voice or type your message.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(mapSpeechError('not-allowed', voiceLocale));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError(mapSpeechError('audio-capture', voiceLocale));
      } else {
        setError(mapSpeechError('unknown', voiceLocale));
      }
      return;
    }

    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    let stopped = false;

    processor.onaudioprocess = (ev) => {
      if (stopped) return;
      const channel = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(channel));
    };
    source.connect(processor);
    processor.connect(audioCtx.destination);
    setListening(true);

    const finalizeRecording = async (shouldTranscribe: boolean) => {
      if (stopped) return;
      stopped = true;
      localRecStopRef.current = null;
      clearTimeout(timeoutId);
      setListening(false);
      try {
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        await audioCtx.close();
      } catch {
        // Ignore audio cleanup errors.
      }
      if (!shouldTranscribe) return;
      const pcmBytes = downsampleToPcm16Bytes(chunks, audioCtx.sampleRate || 16000, 16000);
      if (pcmBytes.length < 3200) {
        setError(mapSpeechError('no-speech', voiceLocale));
        return;
      }
      setTranscribingLocal(true);
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`${API_URL}/v1/speech/asr`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({
            audio_b64: uint8ArrayToBase64(pcmBytes),
            sample_rate_hz: 16000,
            language: voiceLocale,
          }),
        });
        const data = await res.json().catch(() => ({})) as {
          detail?: string;
          text?: string;
          needs_confirmation?: boolean;
          confirmation_prompt?: string | null;
        };
        if (!res.ok) {
          throw new Error(typeof data.detail === 'string' ? data.detail : 'Local speech recognition failed.');
        }
        const bodyText = (data.text || '').trim();
        if (!bodyText) {
          setError(data.confirmation_prompt || mapSpeechError('no-speech', voiceLocale));
          return;
        }
        const normalized = normalizeSpokenPartCodes(bodyText);
        const finalTranscript = normalized.normalizedText || bodyText;
        setDraft((current) => (current.trim() ? `${current.trim()} ${finalTranscript}` : finalTranscript));
        if (normalized.changed || normalized.needsConfirmation || data.needs_confirmation) {
          setVoiceReview({
            ...normalized,
            needsConfirmation: normalized.needsConfirmation || Boolean(data.needs_confirmation),
            confirmationReason:
              data.confirmation_prompt ||
              normalized.confirmationReason ||
              'Verify recognized part numbers before sending.',
          });
        }
        if (data.needs_confirmation && data.confirmation_prompt) {
          setError(data.confirmation_prompt);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Local speech recognition failed.');
      } finally {
        setTranscribingLocal(false);
      }
    };

    const timeoutId = setTimeout(() => {
      void finalizeRecording(true);
    }, 20000);

    localRecStopRef.current = () => {
      void finalizeRecording(true);
    };
  };

  const startVoiceInput = () => {
    cancelVoiceOutput();
    setError('');
    if (voiceEngine === 'local' && localSpeechCaps.asr[voiceLocale]?.installed) {
      void startLocalVoiceInput();
      return;
    }
    recognitionCtrlRef.current?.stop();
    recognitionCtrlRef.current = startSpeechRecognition(getVoiceWindow(), {
      lang: voiceLocale,
      timeoutMs: 20000,
      onTranscript: (rawTranscript) => {
        const normalized = normalizeSpokenPartCodes(rawTranscript);
        const finalText = normalized.normalizedText || rawTranscript.trim();
        setDraft((current) => (current.trim() ? `${current.trim()} ${finalText}` : finalText));
        if (normalized.changed || normalized.needsConfirmation) {
          setVoiceReview(normalized);
        }
      },
      onListeningChange: setListening,
      onError: setError,
    });
  };

  const speakText = useCallback(async (text: string, dedupeKey?: string) => {
    if (dedupeKey && lastSpokenKeyRef.current === dedupeKey) return;

    if (voiceEngine === 'local' && localSpeechCaps.tts[voiceLocale]?.installed && auth.currentUser && HAS_API_ENDPOINT) {
      cancelVoiceOutput();
      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      setSpeaking(true);
      try {
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(`${API_URL}/v1/speech/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ text, language: voiceLocale }),
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => ({})) as { detail?: string; audio_b64?: string; mime_type?: string };
        if (!res.ok || !data.audio_b64) {
          throw new Error(typeof data.detail === 'string' ? data.detail : `Local voice for ${voiceLocale} is unavailable.`);
        }
        if (ctrl.signal.aborted) return;
        const blob = base64ToBlob(data.audio_b64, data.mime_type || 'audio/wav');
        const url = URL.createObjectURL(blob);
        localAudioUrlRef.current = url;
        const audio = new Audio(url);
        localAudioRef.current = audio;
        audio.onended = () => {
          cancelVoiceOutput();
        };
        audio.onerror = () => {
          cancelVoiceOutput();
          setError('Unable to play audio on this browser.');
        };
        if (dedupeKey) lastSpokenKeyRef.current = dedupeKey;
        await audio.play();
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSpeaking(false);
        setError(err instanceof Error ? err.message : `Local voice for ${voiceLocale} is unavailable.`);
        return;
      }
    }

    const win = getVoiceWindow();
    const voices = win?.speechSynthesis?.getVoices ? win.speechSynthesis.getVoices() : [];
    if (voices.length > 0 && !hasBrowserVoiceForLanguage(voices, voiceLocale)) {
      setError(`No browser speech voice is installed for ${voiceLocale}. Select Local AI voice if available, or read text directly.`);
      return;
    }
    const ok = speakReply(win, {
      text,
      lang: voiceLocale,
      enabled: true,
      onSpeakingChange: setSpeaking,
      onError: setError,
    });
    if (ok && dedupeKey) lastSpokenKeyRef.current = dedupeKey;
  }, [cancelVoiceOutput, localSpeechCaps.tts, voiceEngine, voiceLocale]);

  const speakLatestReply = () => {
    const latestReply = [...messages].reverse().find((item) => item.role === 'assistant');
    if (!latestReply) return;
    setError('');
    void speakText(latestReply.text);
  };

  const toggleVoiceOutput = () => {
    const next = !voiceOutputEnabled;
    setVoiceOutputEnabled(next);
    if (!next) cancelVoiceOutput();
  };

  const submitMessage = async (rawMessage: string, clearDraft: boolean) => {
    const message = rawMessage.trim();
    if (!message || busy) return;
    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again to use the AI agent.');
      return;
    }
    if (!HAS_API_ENDPOINT) {
      setError('AI service URL is not configured for this deployment.');
      return;
    }
    if (clearDraft) {
      setDraft('');
      setVoiceReview(null);
    }
    stopVoiceInput();
    cancelVoiceOutput();
    setError('');
    const nextIndex = messages.length + 1;
    setMessages((items) => [...items, { role: 'user', text: message }]);
    setBusy(true);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(`${API_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ message, session_id: sessionId, language: voiceLocale }),
      });
      const rawText = await response.text();
      let data: Record<string, unknown> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          if (!response.ok) throw new Error('The AI service is temporarily unavailable. Please try again.');
          throw new Error('The AI service returned an unreadable response.');
        }
      }
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The AI service could not complete this request.');
      if (typeof data.reply !== 'string') throw new Error('The AI service returned an invalid response.');
      const replyText = data.reply;
      const activeSid = typeof data.session_id === 'string' ? data.session_id : sessionId;
      if (activeSid) {
        setSessionId(activeSid);
        try {
          sessionStorage.setItem(storageKeyFor(user.uid, title), activeSid);
        } catch {
          // Ignore storage errors.
        }
      }
      setMessages((items) => [...items, { role: 'assistant', text: replyText }]);
      if (onApplyRequirement) {
        const extracted = normalizeSpokenPartCodes(message);
        if (extracted.detectedCodes.length > 0 || extracted.detectedQuantity) {
          setDetectedReq({
            partNumber: extracted.detectedCodes[0] || undefined,
            modelNumber: extracted.detectedCodes[1] || undefined,
            quantity: extracted.detectedQuantity || undefined,
            description: extracted.normalizedText,
          });
        }
      }
      if (voiceOutputEnabled) {
        void speakText(replyText, `${activeSid || 'none'}:${nextIndex}:${replyText}`);
      }
      void refreshSessionsAndRestore(user, false);
    } catch (err) {
      setError(formatAgentApiError(err, 'Unable to contact the AI service.'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!externalPrompt || externalPrompt.id === handledPromptIdRef.current || busy) return;
    handledPromptIdRef.current = externalPrompt.id;
    void submitMessage(externalPrompt.text, false);
  });

  const send = async (event: FormEvent) => {
    event.preventDefault();
    await submitMessage(draft, true);
  };

  const activeSession = sessions.find((s) => s.sessionId === sessionId);
  const activeLanguageOption = getLanguageOption(voiceLocale);
  const localizedStrings = AGENT_LOCALIZED_STRINGS[voiceLocale];
  const isSupplierAgent = title.toLowerCase().includes('supplier');

  return (
    <section className="rounded-2xl border border-white/10 bg-[#101a2e] p-5 shadow-xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded-xl bg-cyan-400/10 p-2 text-cyan-300"><Bot className="h-5 w-5" /></span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-white">{title}</h3>
              <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                {activeLanguageOption.nativeLabel} · {activeLanguageOption.code}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {activeSession ? `Conversation: ${activeSession.title}` : 'New conversation'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/10 bg-[#091222] p-0.5" role="group" aria-label="Voice language">
            {VOICE_LANGUAGES.map((langOption) => (
              <button
                key={langOption.code}
                type="button"
                onClick={() => handleLanguageChange(langOption.code)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  voiceLocale === langOption.code
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {langOption.shortLabel}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-lg border border-white/10 bg-[#091222] p-0.5" role="group" aria-label="Voice engine">
            <button
              type="button"
              onClick={() => {
                stopVoiceInput();
                cancelVoiceOutput();
                setVoiceEngine('local');
              }}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                voiceEngine === 'local'
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Use local open-source IndicConformer / Faster-Whisper / Piper / Kokoro models"
            >
              Local AI
            </button>
            <button
              type="button"
              onClick={() => {
                stopVoiceInput();
                cancelVoiceOutput();
                setVoiceEngine('browser');
              }}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                voiceEngine === 'browser'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Use browser Web Speech API"
            >
              Browser
            </button>
          </div>
          <button
            type="button"
            onClick={toggleVoiceOutput}
            aria-label={voiceOutputEnabled ? 'Mute automatic voice replies' : 'Enable automatic voice replies'}
            title={voiceOutputEnabled ? 'Voice replies on (click to mute)' : 'Voice replies muted (click to enable)'}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
              voiceOutputEnabled
                ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/5 text-slate-300'
            }`}
          >
            {voiceOutputEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {voiceOutputEnabled ? 'Voice On' : 'Muted'}
          </button>
          {speaking && (
            <button
              type="button"
              onClick={cancelVoiceOutput}
              aria-label="Stop speaking"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200"
            >
              <Square className="h-3 w-3" /> Stop
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
          >
            <History className="h-3.5 w-3.5 text-cyan-300" />
            Sessions ({sessions.length})
          </button>
          <button
            type="button"
            onClick={startNewConversation}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> New Chat
          </button>
          <span className="hidden sm:flex items-center gap-1 text-[10px] text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" /> Private workspace
          </span>
        </div>
      </div>

      {showHistory && (
        <div className="mb-3 rounded-xl border border-white/10 bg-[#091222] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Saved Conversations</span>
            {loadingHistory && <span className="flex items-center gap-1 text-[11px] text-cyan-300"><Loader2 className="h-3 w-3 animate-spin" /> Loading…</span>}
          </div>
          {historyError && <p role="alert" className="mb-2 text-xs text-rose-300">{historyError}</p>}
          {sessions.length === 0 ? (
            <p className="text-xs text-slate-400">No saved conversations yet. Send a message to start a persistent session.</p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-y-auto">
              {sessions.map((item) => {
                const isActive = item.sessionId === sessionId;
                return (
                  <div
                    key={item.sessionId}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                      isActive ? 'border-cyan-400/40 bg-cyan-500/10 text-white' : 'border-white/5 bg-white/5 text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectSession(item.sessionId)}
                      disabled={busy}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                      <span className="truncate font-medium">{item.title || 'Conversation'}</span>
                      <span className="shrink-0 text-[10px] text-slate-400">({item.messageCount ?? 0} msgs)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSession(item.sessionId)}
                      disabled={deletingSessionId === item.sessionId || busy}
                      aria-label={`Delete conversation ${item.title || ''}`}
                      title="Delete this conversation"
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!showHistory && historyError && (
        <p role="alert" className="mb-2 text-xs text-rose-300">{historyError}</p>
      )}

      <div className="mb-4 max-h-80 space-y-3 overflow-y-auto rounded-xl bg-[#091222] p-3" aria-live="polite">
        {loadingHistory ? (
          <div className="flex items-center gap-2 text-xs text-cyan-200">
            <Loader2 className="h-4 w-4 animate-spin" /> Restoring conversation history…
          </div>
        ) : (
          messages.map((item, index) => (
            <div
              key={`${sessionId || 'new'}-${item.role}-${index}`}
              className={`max-w-[90%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap ${
                item.role === 'user' ? 'ml-auto bg-blue-600/30 text-blue-50' : 'bg-white/5 text-slate-200'
              }`}
            >
              {item.text}
            </div>
          ))
        )}
        {busy && <div className="flex items-center gap-2 text-xs text-cyan-200"><Loader2 className="h-4 w-4 animate-spin" /> Checking matching records…</div>}
      </div>

      {listening && (
        <p className="mb-2 flex items-center gap-2 text-xs text-cyan-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
          Listening ({activeLanguageOption.nativeLabel} · {voiceLocale} · {voiceEngine === 'local' ? 'Local AI' : 'Browser'})… {localizedStrings.reviewBeforeSendHint}
        </p>
      )}
      {transcribingLocal && (
        <p className="mb-2 flex items-center gap-2 text-xs text-emerald-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Transcribing locally ({voiceLocale})…
        </p>
      )}
      {voiceReview && (
        <div className="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-amber-200">Voice Part-Code Review:</span>{' '}
              <span>{voiceReview.confirmationReason || 'Verify part codes before sending.'}</span>
              <p className="mt-1 text-[11px] text-slate-300">
                Raw voice: <span className="italic">&ldquo;{voiceReview.rawText}&rdquo;</span>
                {voiceReview.detectedCodes.length > 0 && (
                  <>
                    {' '}• Detected code(s):{' '}
                    <span className="font-mono font-semibold text-cyan-200">{voiceReview.detectedCodes.join(', ')}</span>
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {voiceReview.changed && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(voiceReview.rawText);
                    setVoiceReview(null);
                  }}
                  className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                >
                  Use Raw Words
                </button>
              )}
              <button
                type="button"
                onClick={() => setVoiceReview(null)}
                className="rounded-lg border border-amber-300/30 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-100 hover:bg-amber-500/25"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mb-3 text-xs text-rose-300">{error}</p>}

      {detectedReq && onApplyRequirement && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100">
          <div>
            <span className="font-semibold text-cyan-200">Detected requirement:</span>{' '}
            {detectedReq.partNumber && <span className="font-mono text-white">Part {detectedReq.partNumber}</span>}
            {detectedReq.modelNumber && <span className="ml-2 font-mono text-white">Model {detectedReq.modelNumber}</span>}
            {detectedReq.quantity && <span className="ml-2">Qty {detectedReq.quantity}</span>}
            <span className="ml-2 text-slate-300">(Review &amp; confirm before submitting)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onApplyRequirement(detectedReq);
                setDetectedReq(null);
              }}
              className="rounded-lg bg-cyan-500/25 border border-cyan-400/40 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/35"
            >
              Pre-fill Requirement Form
            </button>
            <button
              type="button"
              onClick={() => setDetectedReq(null)}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/5"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <form onSubmit={send} className="flex flex-wrap gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={4000}
          placeholder={isSupplierAgent ? localizedStrings.supplierPlaceholder : localizedStrings.buyerPlaceholder}
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#091222] px-3 py-3 text-sm text-white outline-none focus:border-cyan-400"
        />
        <button
          type="button"
          onClick={listening ? stopVoiceInput : startVoiceInput}
          disabled={busy || transcribingLocal}
          aria-label={listening ? 'Stop voice input' : 'Start voice input'}
          title={listening ? 'Stop listening' : `Speak in ${activeLanguageOption.nativeLabel} (${activeLanguageOption.englishLabel})`}
          className={`rounded-xl border px-3 disabled:opacity-40 ${
            listening ? 'border-rose-400/50 bg-rose-500/15 text-rose-200' : 'border-white/10 bg-white/5 text-cyan-200'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message" className="rounded-xl bg-cyan-500 px-4 text-white disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-4 w-4" /></button>
        <button
          type="button"
          onClick={speaking ? cancelVoiceOutput : speakLatestReply}
          aria-label={speaking ? 'Stop speaking' : 'Speak latest AI reply'}
          title={speaking ? localizedStrings.stopSpeakingLabel : `Read latest reply aloud (${activeLanguageOption.nativeLabel})`}
          className="rounded-xl border border-white/10 bg-white/5 px-3 text-cyan-200"
        >
          {speaking ? <Square className="h-4 w-4 text-amber-300" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </form>
      <p className="mt-2 text-[10px] text-slate-500">
        Conversations save automatically to your account. Languages: मराठी (Primary), తెలుగు, English, हिन्दी. Review voice transcripts before sending.
      </p>
    </section>
  );
};
