/**
 * Demo page only: speak a phrase into the Say box with the BROWSER's own speech recognition
 * (Web Speech API). No account, key or plan, and no request of our own: the browser may send the
 * audio to its own speech service, Two Cents never receives it.
 *
 * This file is the logic only (no DOM, no globals), so it is tested with a fake recogniser. The DOM
 * lives in demoVoiceView.ts. It is not used by the phone app route or the Even Hub glasses path, and
 * it never touches the app's /v1/stt route or the synthetic PCM harness (`ptt-button`).
 *
 * The recognised text is handed to ONE `submit` callback (main.ts clicks the Say form's Ask button), so
 * the text takes exactly the path of typed text and is labelled like typed text downstream.
 */

/** The slice of the SpeechRecognition API this module relies on. */
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface SpeechRecognitionEventLike {
  readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }> & { readonly isFinal: boolean }>;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** Chrome and Edge expose the prefixed name, Safari too; the unprefixed one is the standard. */
export function detectSpeechRecognition(win: object | undefined): SpeechRecognitionCtor | null {
  const w = win as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown } | undefined;
  const ctor = w?.SpeechRecognition ?? w?.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
}

/** BCP-47 tags for the seven lens locales. Anything else falls back to US English. */
export const DEMO_VOICE_LANG: Readonly<Record<string, string>> = Object.freeze({
  en: 'en-US',
  zh: 'zh-CN',
  hi: 'hi-IN',
  es: 'es-ES',
  ar: 'ar-SA',
  fr: 'fr-FR',
  bn: 'bn-BD',
});

export function demoVoiceLang(locale: string): string {
  return DEMO_VOICE_LANG[locale] ?? 'en-US';
}

export const VOICE_DISCLOSURE =
  "Uses your browser's speech recognition. Your browser may send the audio to its own speech service. Two Cents does not receive the audio.";
export const VOICE_UNSUPPORTED = 'Voice needs Chrome, Edge or Safari. You can type instead.';

export type VoiceErrorKind = 'denied' | 'no-speech' | 'no-microphone' | 'network' | 'unavailable';

export const VOICE_ERROR_TEXT: Readonly<Record<VoiceErrorKind, string>> = Object.freeze({
  denied: 'Microphone access was blocked. Allow the microphone for this site in your browser, then press Speak again, or type instead.',
  'no-speech': 'No speech heard. Press Speak to try again, or type instead.',
  'no-microphone': 'No microphone was found. Connect one and press Speak again, or type instead.',
  network: "Your browser's speech service could not be reached. Check your connection and press Speak to try again, or type instead.",
  unavailable: 'Speech recognition is not available right now. Press Speak to try again, or type instead.',
});

export const VOICE_IDLE_TEXT = 'Press Speak and say what you want to buy, or type it.';
export const VOICE_LISTENING_TEXT = 'Listening… speak now. Press Speak again to stop.';

export type VoiceState =
  | { readonly kind: 'unsupported'; readonly text: string }
  | { readonly kind: 'idle'; readonly text: string }
  | { readonly kind: 'listening'; readonly text: string }
  | { readonly kind: 'heard'; readonly text: string; readonly heard: string; readonly submitted: boolean }
  | { readonly kind: 'error'; readonly error: VoiceErrorKind; readonly text: string };

/** Maps a SpeechRecognition error code to what the person is told. */
export function mapVoiceError(code: string | undefined): VoiceErrorKind {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'denied';
    case 'no-speech':
      return 'no-speech';
    case 'audio-capture':
      return 'no-microphone';
    case 'network':
      return 'network';
    default:
      return 'unavailable';
  }
}

export interface DemoVoiceOptions {
  /** The recogniser constructor, or null when the browser has none. Injectable for tests. */
  readonly ctor: SpeechRecognitionCtor | null;
  /** The demo's current locale code (en, zh, hi, es, ar, fr, bn), read when listening starts. */
  readonly locale: () => string;
  /** Reads and writes the Say box. Interim text is shown there while speaking. */
  readonly readInput: () => string;
  readonly writeInput: (text: string) => void;
  /** Called exactly once per recognition with the trimmed, non-empty final text (after it is in the Say box). */
  readonly submit: (text: string) => void;
  readonly onState: (state: VoiceState) => void;
  /** Silence limits. Injectable for tests. */
  readonly timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  readonly firstSpeechMs?: number;
  readonly silenceMs?: number;
}

export interface DemoVoice {
  readonly supported: boolean;
  readonly state: () => VoiceState;
  readonly listening: () => boolean;
  /** Starts listening. False (and nothing happens) when unsupported or already listening. */
  start(): boolean;
  /** Graceful stop: whatever was recognised so far is still delivered. */
  stop(): void;
  /** Button behaviour: start when idle, stop when listening. */
  toggle(): void;
  /** Hard stop for a hidden page or a left route: nothing is submitted, the Say box is restored. */
  abort(): void;
}

const DEFAULT_FIRST_SPEECH_MS = 8000;
const DEFAULT_SILENCE_MS = 2000;

export function createDemoVoice(opts: DemoVoiceOptions): DemoVoice {
  const timers = opts.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  const firstSpeechMs = opts.firstSpeechMs ?? DEFAULT_FIRST_SPEECH_MS;
  const silenceMs = opts.silenceMs ?? DEFAULT_SILENCE_MS;
  const supported = opts.ctor !== null;

  let state: VoiceState = supported ? { kind: 'idle', text: VOICE_IDLE_TEXT } : { kind: 'unsupported', text: VOICE_UNSUPPORTED };
  let current: SpeechRecognitionLike | null = null;
  let timer: unknown = null;
  let before = '';
  let lastText = '';
  let sawResult = false;

  const set = (next: VoiceState): void => {
    state = next;
    opts.onState(next);
  };
  const clearTimer = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  const detach = (rec: SpeechRecognitionLike): void => {
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  };
  /** Ends the current recognition for good: later events from it are ignored. */
  const release = (): SpeechRecognitionLike | null => {
    clearTimer();
    const rec = current;
    current = null;
    if (rec) detach(rec);
    return rec;
  };
  const fail = (error: VoiceErrorKind): void => {
    const rec = release();
    if (rec) {
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    }
    opts.writeInput(before);
    set({ kind: 'error', error, text: VOICE_ERROR_TEXT[error] });
  };
  const armTimer = (): void => {
    clearTimer();
    const rec = current;
    if (!rec) return;
    timer = timers.set(() => {
      if (current !== rec) return;
      // A long pause: stop gracefully. If nothing was heard, the end handler reports it.
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
    }, sawResult ? silenceMs : firstSpeechMs);
  };
  const textOf = (event: SpeechRecognitionEventLike): { text: string; final: boolean } => {
    let text = '';
    let final = event.results.length > 0;
    for (let i = 0; i < event.results.length; i++) {
      const r = event.results[i]!;
      text += r[0]?.transcript ?? '';
      if (!r.isFinal) final = false;
    }
    return { text, final };
  };
  const finish = (text: string): void => {
    const rec = release();
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
    }
    const heard = text.trim();
    if (heard === '') {
      fail('no-speech');
      return;
    }
    opts.writeInput(heard);
    set({ kind: 'heard', heard, submitted: true, text: `Heard: “${heard}”. Checking it now.` });
    opts.submit(heard);
  };

  const start = (): boolean => {
    if (!supported || current !== null) return false;
    let rec: SpeechRecognitionLike;
    try {
      rec = new opts.ctor!();
      rec.lang = demoVoiceLang(opts.locale());
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
    } catch {
      fail('unavailable');
      return false;
    }
    before = opts.readInput();
    lastText = '';
    sawResult = false;
    current = rec;
    rec.onresult = (event) => {
      if (current !== rec) return;
      const { text, final } = textOf(event);
      sawResult = true;
      if (final) {
        finish(text);
        return;
      }
      lastText = text;
      opts.writeInput(text);
      armTimer();
    };
    rec.onerror = (event) => {
      if (current !== rec) return;
      // 'aborted' is our own stop; anything else is reported.
      if (event.error === 'aborted') {
        release();
        opts.writeInput(before);
        set({ kind: 'idle', text: VOICE_IDLE_TEXT });
        return;
      }
      fail(mapVoiceError(event.error));
    };
    rec.onend = () => {
      if (current !== rec) return;
      release();
      const left = lastText.trim();
      if (left !== '') {
        // Stopped before a final result: keep what was heard in the box but do not send a guess.
        opts.writeInput(left);
        set({ kind: 'heard', heard: left, submitted: false, text: `Heard: “${left}”. Press Ask to check it, or press Speak to try again.` });
      } else {
        // Ended (or was stopped) with nothing said.
        fail('no-speech');
      }
    };
    set({ kind: 'listening', text: VOICE_LISTENING_TEXT });
    try {
      rec.start();
    } catch {
      fail('unavailable');
      return false;
    }
    armTimer();
    return true;
  };

  return {
    supported,
    state: () => state,
    listening: () => current !== null,
    start,
    stop(): void {
      const rec = current;
      if (!rec) return;
      clearTimer();
      try {
        rec.stop();
      } catch {
        fail('unavailable');
      }
    },
    toggle(): void {
      if (current !== null) this.stop();
      else start();
    },
    abort(): void {
      const rec = release();
      if (!rec) return;
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
      opts.writeInput(before);
      set({ kind: 'idle', text: VOICE_IDLE_TEXT });
    },
  };
}

interface Listenable {
  addEventListener(type: string, fn: () => void): void;
}

/**
 * Stops a recognition (nothing submitted) when the page is hidden, is being left, or the route changes
 * (the demo DOM leaves the page on a hash change without being unmounted).
 */
export function abortWhenPageLeaves(voice: Pick<DemoVoice, 'abort'>, doc: Listenable & { readonly visibilityState: string }, win: Listenable): void {
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') voice.abort();
  });
  win.addEventListener('pagehide', () => voice.abort());
  win.addEventListener('hashchange', () => voice.abort());
}
