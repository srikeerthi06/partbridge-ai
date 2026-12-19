import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_LANGUAGES,
  cleanTextForSpeech,
  downsampleToPcm16Bytes,
  hasBrowserVoiceForLanguage,
  mapSpeechError,
  selectNaturalVoice,
  speakReply,
  startSpeechRecognition,
  stopSpeaking,
  uint8ArrayToBase64,
  type SpeechRecognitionLike,
  type SpeechUtteranceLike,
  type VoiceWindowLike,
} from './voiceSupport.ts';
import { DEFAULT_LANGUAGE } from './languages.ts';

function makeFakeWindow() {
  let activeInstance: SpeechRecognitionLike | null = null;
  let canceledCount = 0;
  const spoken: SpeechUtteranceLike[] = [];

  class FakeRecognition implements SpeechRecognitionLike {
    lang = 'en-US';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: SpeechRecognitionLike['onresult'] = null;
    onerror: SpeechRecognitionLike['onerror'] = null;
    onend: SpeechRecognitionLike['onend'] = null;
    start() {
      activeInstance = this;
    }
    stop() {
      this.onend?.();
    }
  }

  class FakeUtterance implements SpeechUtteranceLike {
    text: string;
    lang = 'en-US';
    rate = 1;
    pitch = 1;
    voice: SpeechUtteranceLike['voice'] = null;
    onstart: SpeechUtteranceLike['onstart'] = null;
    onend: SpeechUtteranceLike['onend'] = null;
    onerror: SpeechUtteranceLike['onerror'] = null;
    constructor(text: string) {
      this.text = text;
    }
  }

  const win: VoiceWindowLike = {
    SpeechRecognition: FakeRecognition,
    speechSynthesis: {
      cancel() {
        canceledCount += 1;
      },
      speak(u) {
        spoken.push(u);
      },
      getVoices() {
        return [
          { name: 'Generic US', lang: 'en-US', localService: true },
          { name: 'Microsoft Neerja Natural - English (India)', lang: 'en-IN', localService: false },
          { name: 'Google मराठी', lang: 'mr-IN', localService: false },
          { name: 'Google తెలుగు', lang: 'te-IN', localService: false },
          { name: 'Google हिन्दी', lang: 'hi-IN', localService: false },
        ];
      },
    },
    SpeechSynthesisUtterance: FakeUtterance,
  };

  return {
    win,
    getActive: () => activeInstance,
    getCanceledCount: () => canceledCount,
    spoken,
  };
}

test('English (en-IN) recognition sets locale and delivers transcript', () => {
  const env = makeFakeWindow();
  const transcripts: string[] = [];
  const listeningStates: boolean[] = [];

  const ctrl = startSpeechRecognition(env.win, {
    lang: 'en-IN',
    onTranscript: (t) => transcripts.push(t),
    onListeningChange: (v) => listeningStates.push(v),
    onError: (e) => assert.fail(`Unexpected error: ${e}`),
  });

  assert.equal(ctrl.supported, true);
  assert.equal(env.getActive()?.lang, 'en-IN');
  env.getActive()?.onresult?.({
    results: [{ isFinal: true, length: 1, 0: { transcript: 'Need SKF 6205 bearing' } }],
  });
  env.getActive()?.onend?.();

  assert.deepEqual(transcripts, ['Need SKF 6205 bearing']);
  assert.deepEqual(listeningStates, [true, false]);
});

test('Telugu (te-IN) recognition sets te-IN and handles Telugu script transcript', () => {
  const env = makeFakeWindow();
  const transcripts: string[] = [];

  startSpeechRecognition(env.win, {
    lang: 'te-IN',
    onTranscript: (t) => transcripts.push(t),
    onListeningChange: () => {},
    onError: (e) => assert.fail(`Unexpected error: ${e}`),
  });

  assert.equal(env.getActive()?.lang, 'te-IN');
  env.getActive()?.onresult?.({
    results: [{ isFinal: true, length: 1, 0: { transcript: 'బేరింగ్ ధర చెప్పండి' } }],
  });
  env.getActive()?.onend?.();

  assert.deepEqual(transcripts, ['బేరింగ్ ధర చెప్పండి']);
});

test('Microphone permission denied reports safe actionable error', () => {
  const env = makeFakeWindow();
  const errors: string[] = [];

  startSpeechRecognition(env.win, {
    lang: 'en-IN',
    onTranscript: () => {},
    onListeningChange: () => {},
    onError: (e) => errors.push(e),
  });

  env.getActive()?.onerror?.({ error: 'not-allowed' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /permission was denied/i);
});

test('Unavailable speech recognition reports unsupported gracefully', () => {
  const errors: string[] = [];
  const ctrl = startSpeechRecognition({}, {
    lang: 'en-IN',
    onTranscript: () => {},
    onListeningChange: () => {},
    onError: (e) => errors.push(e),
  });
  assert.equal(ctrl.supported, false);
  assert.match(errors[0], /not supported/i);
});

test('Empty recognition result triggers no-speech guidance without blank transcript', () => {
  const env = makeFakeWindow();
  const transcripts: string[] = [];
  const errors: string[] = [];

  startSpeechRecognition(env.win, {
    lang: 'te-IN',
    onTranscript: (t) => transcripts.push(t),
    onListeningChange: () => {},
    onError: (e) => errors.push(e),
  });

  env.getActive()?.onresult?.({ results: [{ isFinal: true, length: 1, 0: { transcript: '   ' } }] });
  env.getActive()?.onend?.();
  assert.deepEqual(transcripts, []);
  assert.equal(errors.length >= 1, true);
});

test('Speech output disabled cancels speech and does not speak', () => {
  const env = makeFakeWindow();
  const spoke = speakReply(env.win, {
    text: 'Stock available: 10 units',
    lang: 'en-IN',
    enabled: false,
  });
  assert.equal(spoke, false);
  assert.equal(env.spoken.length, 0);
  assert.equal(env.getCanceledCount(), 1);
});

test('Speech output selects matching English/Telugu voices and stopSpeech cancels', () => {
  const env = makeFakeWindow();
  const enSpoke = speakReply(env.win, {
    text: '**Found** `6205-2RS` bearing',
    lang: 'en-IN',
    enabled: true,
  });
  const teSpoke = speakReply(env.win, {
    text: 'బేరింగ్ అందుబాటులో ఉంది',
    lang: 'te-IN',
    enabled: true,
  });
  assert.equal(enSpoke, true);
  assert.equal(teSpoke, true);
  assert.equal(env.spoken[0].voice?.lang, 'en-IN');
  assert.equal(env.spoken[0].text, cleanTextForSpeech('**Found** `6205-2RS` bearing'));
  assert.equal(env.spoken[1].voice?.lang, 'te-IN');
  stopSpeaking(env.win);
  assert.equal(env.getCanceledCount(), 3);
  assert.equal(selectNaturalVoice([], 'te-IN'), undefined);
});

test('Unsupported speech synthesis handles gracefully without throwing', () => {
  const errors: string[] = [];
  const spoke = speakReply({}, {
    text: 'Hello',
    lang: 'en-IN',
    enabled: true,
    onError: (e) => errors.push(e),
  });
  assert.equal(spoke, false);
  assert.match(errors[0], /not supported/i);
});

test('Mocked Web Speech API: Marathi is primary default and Marathi/Hindi voices + errors work', () => {
  assert.equal(DEFAULT_LANGUAGE, 'mr-IN');
  assert.equal(VOICE_LANGUAGES[0].code, 'mr-IN');
  assert.equal(VOICE_LANGUAGES[0].shortLabel, 'मराठी');
  assert.deepEqual(
    VOICE_LANGUAGES.map((l) => l.code),
    ['mr-IN', 'te-IN', 'en-IN', 'hi-IN', 'ta-IN', 'kn-IN', 'gu-IN', 'bn-IN', 'pa-IN'],
  );

  const env = makeFakeWindow();
  const transcripts: string[] = [];
  const ctrl = startSpeechRecognition(env.win, {
    lang: 'mr-IN',
    onTranscript: (t) => transcripts.push(t),
    onListeningChange: () => {},
    onError: () => {},
  });
  assert.equal(ctrl.supported, true);
  assert.equal(env.getActive()?.lang, 'mr-IN');
  env.getActive()?.onresult?.({
    results: [{ isFinal: true, length: 1, 0: { transcript: 'मला HAAS-VF2 साठी 6205-2RS बेअरिंग पाहिजे' } }],
  });
  assert.deepEqual(transcripts, ['मला HAAS-VF2 साठी 6205-2RS बेअरिंग पाहिजे']);

  assert.match(mapSpeechError('not-allowed', 'mr-IN'), /मायक्रोफोन/);
  assert.match(mapSpeechError('no-speech', 'hi-IN'), /आवाज़/);

  const mrSpoke = speakReply(env.win, {
    text: '6205-2RS बेअरिंग उपलब्ध आहे.',
    lang: 'mr-IN',
    enabled: true,
  });
  const hiSpoke = speakReply(env.win, {
    text: '6205-2RS बेयरिंग उपलब्ध है।',
    lang: 'hi-IN',
    enabled: true,
  });
  assert.equal(mrSpoke, true);
  assert.equal(hiSpoke, true);
  assert.equal(env.spoken[0].voice?.lang, 'mr-IN');
  assert.equal(env.spoken[1].voice?.lang, 'hi-IN');
});

test('Local speech helpers: language voice availability and PCM16 resampling', () => {
  const voices = [
    { name: 'English US', lang: 'en-US' },
    { name: 'Telugu Padma', lang: 'te-IN' },
  ];
  assert.equal(hasBrowserVoiceForLanguage(voices, 'te-IN'), true);
  assert.equal(hasBrowserVoiceForLanguage(voices, 'en-IN'), true);
  assert.equal(hasBrowserVoiceForLanguage(voices, 'mr-IN'), false);

  const src = new Float32Array(4800).fill(0.5);
  const pcm = downsampleToPcm16Bytes([src], 48000, 16000);
  assert.equal(pcm.length, 3200);
  const b64 = uint8ArrayToBase64(pcm);
  assert.ok(b64.length > 100);
});
