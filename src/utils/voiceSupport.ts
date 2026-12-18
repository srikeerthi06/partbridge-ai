import { LANGUAGE_OPTIONS, type AppLanguage } from './languages.ts';

export type VoiceLocale = AppLanguage;

export interface VoiceLanguageOption {
  code: VoiceLocale;
  label: string;
  shortLabel: string;
}

export const VOICE_LANGUAGES: readonly VoiceLanguageOption[] = LANGUAGE_OPTIONS.map((item) => ({
  code: item.code,
  label: `${item.nativeLabel} (${item.englishLabel})`,
  shortLabel: item.nativeLabel,
}));

export interface SpeechAlternativeLike {
  transcript: string;
}

export interface SpeechResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechResultLike>;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export interface SpeechVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export interface SpeechUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice?: SpeechVoiceLike | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  cancel: () => void;
  speak: (utterance: SpeechUtteranceLike) => void;
  getVoices?: () => SpeechVoiceLike[];
}

export interface VoiceWindowLike {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  speechSynthesis?: SpeechSynthesisLike;
  SpeechSynthesisUtterance?: new (text: string) => SpeechUtteranceLike;
}

export function extractFinalTranscript(results: ArrayLike<SpeechResultLike> | undefined): string {
  if (!results || results.length === 0) return '';
  const seen = new Set<string>();
  const parts: string[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const row = results[i];
    if (!row || row.isFinal === false) continue;
    const text = (row[0]?.transcript || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  return parts.join(' ').trim();
}

export function mapSpeechError(errorCode: string | undefined, locale: VoiceLocale): string {
  if (locale === 'mr-IN') {
    switch (errorCode) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'मायक्रोफोन परवानगी नाकारली आहे. कृपया ब्राउझर सेटिंग्जमध्ये परवानगी द्या किंवा संदेश टाइप करा.';
      case 'no-speech':
        return 'आवाज ओळखला गेला नाही. कृपया पुन्हा बोला किंवा संदेश टाइप करा.';
      case 'audio-capture':
        return 'डिव्हाइसवर मायक्रोफोन सापडला नाही. तुम्ही संदेश टाइप करू शकता.';
      case 'network':
        return 'ब्राउझर स्पीच सेवा सध्या उपलब्ध नाही. तुम्ही संदेश टाइप करू शकता.';
      default:
        return 'व्हॉइस इनपुट पूर्ण होऊ शकले नाही. मायक्रोफोन तपासा किंवा संदेश टाइप करा.';
    }
  }
  if (locale === 'te-IN') {
    switch (errorCode) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. దయచేసి బ్రౌజర్ అనుమతిని ఆన్ చేయండి లేదా సందేశాన్ని టైప్ చేయండి.';
      case 'no-speech':
        return 'మాట గుర్తించబడలేదు. దయచేసి మళ్లీ మాట్లాడండి లేదా టైప్ చేయండి.';
      case 'audio-capture':
        return 'ఈ పరికరంలో మైక్రోఫోన్ కనబడలేదు. మీరు సందేశాన్ని టైప్ చేయవచ్చు.';
      case 'network':
        return 'బ్రౌజర్ స్పీచ్ సేవ ప్రస్తుతం అందుబాటులో లేదు. మీరు టైప్ చేయవచ్చు.';
      default:
        return 'వాయిస్ ఇన్‌పుట్ పూర్తి కాలేదు. మైక్రోఫోన్ అనుమతిని తనిఖీ చేయండి లేదా టైప్ చేయండి.';
    }
  }
  if (locale === 'hi-IN') {
    switch (errorCode) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'माइक्रोफ़ोन अनुमति अस्वीकृत है। कृपया ब्राउज़र सेटिंग में अनुमति दें या संदेश टाइप करें।';
      case 'no-speech':
        return 'आवाज़ पहचानी नहीं गई। कृपया फिर बोलें या संदेश टाइप करें।';
      case 'audio-capture':
        return 'इस डिवाइस पर माइक्रोफ़ोन नहीं मिला। आप संदेश टाइप कर सकते हैं।';
      case 'network':
        return 'ब्राउज़र स्पीच सेवा अभी उपलब्ध नहीं है। आप संदेश टाइप कर सकते हैं।';
      default:
        return 'वॉइस इनपुट पूरा नहीं हो सका। माइक्रोफ़ोन जांचें या संदेश टाइप करें।';
    }
  }
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your browser settings or type your message.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking again or type your message.';
    case 'audio-capture':
      return 'No microphone was found on this device. You can continue typing your message.';
    case 'network':
      return 'Browser speech recognition service is unavailable right now. You can type your message instead.';
    default:
      return 'Voice input could not be completed. Check microphone permissions or type your message.';
  }
}

export interface RecognitionController {
  supported: boolean;
  stop: () => void;
}

export function startSpeechRecognition(
  win: VoiceWindowLike | undefined,
  options: {
    lang: VoiceLocale;
    timeoutMs?: number;
    onTranscript: (text: string) => void;
    onListeningChange: (listening: boolean) => void;
    onError: (message: string) => void;
  },
): RecognitionController {
  const Recognition = win?.SpeechRecognition || win?.webkitSpeechRecognition;
  if (!Recognition) {
    options.onListeningChange(false);
    options.onError('Voice input is not supported by this browser. You can still type your message.');
    return { supported: false, stop: () => {} };
  }

  let closed = false;
  let stoppedByUser = false;
  let receivedFinal = false;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let instance: SpeechRecognitionLike | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (timerId !== undefined) clearTimeout(timerId);
    options.onListeningChange(false);
  };

  const stop = () => {
    stoppedByUser = true;
    if (timerId !== undefined) clearTimeout(timerId);
    try {
      instance?.stop();
    } catch {
      // Ignore stop errors if already ended.
    }
    cleanup();
  };

  try {
    instance = new Recognition();
    instance.lang = options.lang;
    instance.continuous = false;
    instance.interimResults = false;
    instance.maxAlternatives = 1;

    instance.onresult = (event) => {
      const transcript = extractFinalTranscript(event?.results);
      if (!transcript) {
        options.onError(mapSpeechError('no-speech', options.lang));
        return;
      }
      receivedFinal = true;
      options.onTranscript(transcript);
    };

    instance.onerror = (event) => {
      if (stoppedByUser && event?.error === 'aborted') {
        cleanup();
        return;
      }
      receivedFinal = true;
      options.onError(mapSpeechError(event?.error, options.lang));
      cleanup();
    };

    instance.onend = () => {
      if (!stoppedByUser && !receivedFinal) {
        options.onError(mapSpeechError('no-speech', options.lang));
      }
      cleanup();
    };

    const timeoutMs = options.timeoutMs ?? 20000;
    timerId = setTimeout(() => {
      if (!closed) stop();
    }, timeoutMs);

    options.onListeningChange(true);
    instance.start();
    return { supported: true, stop };
  } catch {
    cleanup();
    options.onError('The microphone could not be started. Check browser permissions or type your message.');
    return { supported: true, stop: () => {} };
  }
}

export function hasBrowserVoiceForLanguage(
  voices: readonly SpeechVoiceLike[],
  lang: VoiceLocale,
): boolean {
  const target = lang.toLowerCase();
  const baseLang = target.split('-')[0];
  return voices.some((v) => {
    const vLang = (v.lang || '').toLowerCase();
    return vLang === target || vLang.startsWith(`${baseLang}-`) || vLang === baseLang;
  });
}

export function downsampleToPcm16Bytes(
  chunks: readonly Float32Array[],
  inputSampleRate: number,
  targetSampleRate = 16000,
): Uint8Array {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  if (totalLength === 0 || inputSampleRate <= 0 || targetSampleRate <= 0) {
    return new Uint8Array(0);
  }
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.round(totalLength / ratio));
  const out = new Uint8Array(outLength * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, totalLength - 1);
    const frac = pos - lo;
    const sample = merged[lo] * (1 - frac) + merged[hi] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, int16, true);
  }
  return out;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBlob(b64: string, mimeType = 'audio/wav'): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function selectNaturalVoice(
  voices: readonly SpeechVoiceLike[],
  lang: VoiceLocale,
): SpeechVoiceLike | undefined {
  if (!voices.length) return undefined;
  const target = lang.toLowerCase();
  const baseLang = target.split('-')[0];
  const scoreVoice = (voice: SpeechVoiceLike): number => {
    const vLang = (voice.lang || '').toLowerCase();
    const vName = (voice.name || '').toLowerCase();
    let score = 0;
    if (vLang === target) score += 100;
    else if (vLang.startsWith(`${baseLang}-`) || vLang === baseLang) score += 50;
    else return -1;

    if (vName.includes('natural') || vName.includes('neural')) score += 25;
    if (vName.includes('google') || vName.includes('microsoft')) score += 15;
    if (voice.localService) score += 5;
    if (voice.default) score += 2;
    return score;
  };

  let best: SpeechVoiceLike | undefined;
  let bestScore = -1;
  for (const voice of voices) {
    const s = scoreVoice(voice);
    if (s > bestScore) {
      best = voice;
      bestScore = s;
    }
  }
  return best;
}

export function cleanTextForSpeech(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stopSpeaking(win: VoiceWindowLike | undefined): void {
  try {
    win?.speechSynthesis?.cancel();
  } catch {
    // Ignore unsupported synthesis cancellation errors.
  }
}

export function speakReply(
  win: VoiceWindowLike | undefined,
  options: {
    text: string;
    lang: VoiceLocale;
    enabled: boolean;
    onSpeakingChange?: (speaking: boolean) => void;
    onError?: (message: string) => void;
  },
): boolean {
  if (!options.enabled) {
    stopSpeaking(win);
    options.onSpeakingChange?.(false);
    return false;
  }

  const synth = win?.speechSynthesis;
  const UtteranceCtor = win?.SpeechSynthesisUtterance;
  if (!synth || !UtteranceCtor) {
    options.onSpeakingChange?.(false);
    options.onError?.('Spoken replies are not supported by this browser. Text chat remains available.');
    return false;
  }

  const clean = cleanTextForSpeech(options.text);
  if (!clean) return false;

  synth.cancel();
  const utterance = new UtteranceCtor(clean);
  utterance.lang = options.lang;
  utterance.rate = 0.98;
  utterance.pitch = 1;

  const voices = synth.getVoices ? synth.getVoices() : [];
  const chosen = selectNaturalVoice(voices, options.lang);
  if (chosen) utterance.voice = chosen;

  utterance.onstart = () => options.onSpeakingChange?.(true);
  utterance.onend = () => options.onSpeakingChange?.(false);
  utterance.onerror = () => options.onSpeakingChange?.(false);

  options.onSpeakingChange?.(true);
  synth.speak(utterance);
  return true;
}
