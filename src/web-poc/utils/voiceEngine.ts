import type { AudienceLevel, AudioClipAttachment } from '../../agent-core/index.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isWebSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export function isAudioRecordingSupported(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined',
  );
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function startWebSpeechRecognition(callbacks: {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): { stop: () => void } {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError('이 브라우저는 실시간 음성 인식을 지원하지 않습니다.');
    callbacks.onEnd();
    return { stop: () => {} };
  }

  const rec = new Ctor();
  rec.lang = 'ko-KR';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finalTranscript = '';
  let emittedFinal = false;

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0]?.transcript ?? '';
      if (res.isFinal) {
        finalTranscript += text;
      } else {
        interim += text;
      }
    }
    const combined = (finalTranscript + interim).trim();
    if (interim) callbacks.onInterim(combined);
    if (finalTranscript.trim() && !emittedFinal) {
      emittedFinal = true;
      callbacks.onFinal(finalTranscript.trim());
    }
  };

  rec.onerror = (event) => {
    if (event.error === 'no-speech' || event.error === 'aborted') {
      return;
    }
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      callbacks.onError('마이크 권한을 허용해 주시면 음성으로 대화할 수 있습니다.');
      return;
    }
    callbacks.onError('음성을 인식하지 못했습니다. 다시 한 번 말씀해 주세요.');
  };

  rec.onend = () => {
    if (finalTranscript.trim() && !emittedFinal) {
      emittedFinal = true;
      callbacks.onFinal(finalTranscript.trim());
    }
    callbacks.onEnd();
  };

  try {
    rec.start();
  } catch {
    callbacks.onError('음성 인식을 시작하지 못했습니다.');
    callbacks.onEnd();
  }

  return {
    stop: () => {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors when already ended
      }
    },
  };
}

function pickAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('오디오 변환에 실패했습니다.'));
    };
    reader.onerror = () => reject(new Error('오디오를 읽지 못했습니다.'));
    reader.readAsDataURL(blob);
  });
}

export async function startAudioClipRecorder(): Promise<{
  stop: () => Promise<AudioClipAttachment>;
  cancel: () => void;
}> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = pickAudioMimeType();
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType })
    : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  const startedAt = Date.now();

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const cleanup = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  recorder.start();

  return {
    stop: () =>
      new Promise<AudioClipAttachment>((resolve, reject) => {
        recorder.onstop = async () => {
          cleanup();
          try {
            const actualType = recorder.mimeType || mimeType || 'audio/webm';
            const blob = new Blob(chunks, { type: actualType });
            const dataUrl = await blobToDataUrl(blob);
            resolve({
              mimeType: actualType.split(';')[0],
              dataUrl,
              durationSec: Math.max(0.5, Math.round((Date.now() - startedAt) / 100) / 10),
            });
          } catch (err) {
            reject(err);
          }
        };
        try {
          recorder.stop();
        } catch (err) {
          cleanup();
          reject(err);
        }
      }),
    cancel: () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore cancel errors
      }
      cleanup();
    },
  };
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/[`*_#>~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore cancel failures
  }
}

export function speakKorean(
  text: string,
  options: {
    audience: AudienceLevel;
    onStart?: () => void;
    onEnd?: () => void;
  },
): void {
  if (!isSpeechSynthesisSupported()) {
    options.onEnd?.();
    return;
  }

  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    options.onEnd?.();
    return;
  }

  stopSpeaking();

  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = 'ko-KR';
  utterance.rate = options.audience === 'child' ? 0.95 : 1.03;
  utterance.pitch = options.audience === 'child' ? 1.05 : 1.0;

  const voices = window.speechSynthesis.getVoices();
  const koVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ko'));
  if (koVoice) utterance.voice = koVoice;

  utterance.onstart = () => options.onStart?.();
  utterance.onend = () => options.onEnd?.();
  utterance.onerror = () => options.onEnd?.();

  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    options.onEnd?.();
  }
}
