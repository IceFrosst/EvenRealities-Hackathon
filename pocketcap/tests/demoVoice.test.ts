/**
 * Demo voice (browser speech recognition on the demo page): behaviour with a fake recogniser, plus static
 * checks of the wiring (this repo's UI tests are static: see shell.ui.test.ts; the vitest env is node).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../src/contracts/index.ts';
import {
  DEMO_VOICE_LANG,
  VOICE_DISCLOSURE,
  VOICE_ERROR_TEXT,
  VOICE_UNSUPPORTED,
  abortWhenPageLeaves,
  createDemoVoice,
  demoVoiceLang,
  detectSpeechRecognition,
  mapVoiceError,
  type DemoVoice,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
  type VoiceState,
} from '../src/app/demoVoice.ts';

class FakeRecognition implements SpeechRecognitionLike {
  static instances: FakeRecognition[] = [];
  lang = '';
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(): void {
    this.started += 1;
  }
  stop(): void {
    this.stopped += 1;
  }
  abort(): void {
    this.aborted += 1;
  }
  say(text: string, isFinal: boolean): void {
    const results = [Object.assign([{ transcript: text }], { isFinal })];
    this.onresult?.({ results });
  }
  fail(error: string): void {
    this.onerror?.({ error });
  }
  end(): void {
    this.onend?.();
  }
}

interface Harness {
  voice: DemoVoice;
  input: { value: string };
  submitted: string[];
  states: VoiceState[];
  locale: { value: string };
  rec: () => FakeRecognition;
  timers: { fire(): void; pending(): boolean };
}

function make(opts: { supported?: boolean } = {}): Harness {
  FakeRecognition.instances = [];
  const input = { value: 'typed before' };
  const submitted: string[] = [];
  const states: VoiceState[] = [];
  const locale = { value: 'en' };
  let queued: (() => void) | null = null;
  const voice = createDemoVoice({
    ctor: opts.supported === false ? null : FakeRecognition,
    locale: () => locale.value,
    readInput: () => input.value,
    writeInput: (t) => {
      input.value = t;
    },
    submit: (t) => submitted.push(t),
    onState: (s) => states.push(s),
    timers: {
      set: (fn) => {
        queued = fn;
        return 1;
      },
      clear: () => {
        queued = null;
      },
    },
  });
  return {
    voice,
    input,
    submitted,
    states,
    locale,
    rec: () => FakeRecognition.instances.at(-1)!,
    timers: {
      fire: () => queued?.(),
      pending: () => queued !== null,
    },
  };
}

describe('demo voice: support detection', () => {
  it('finds the standard or the prefixed constructor, and null when neither exists', () => {
    expect(detectSpeechRecognition({ SpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
    expect(detectSpeechRecognition({ webkitSpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
    expect(detectSpeechRecognition({})).toBeNull();
    expect(detectSpeechRecognition(undefined)).toBeNull();
    expect(detectSpeechRecognition({ SpeechRecognition: 'nope' })).toBeNull();
  });

  it('unsupported: never starts, says to type instead', () => {
    const h = make({ supported: false });
    expect(h.voice.supported).toBe(false);
    expect(h.voice.state()).toEqual({ kind: 'unsupported', text: 'Voice needs Chrome, Edge or Safari. You can type instead.' });
    expect(VOICE_UNSUPPORTED).toBe('Voice needs Chrome, Edge or Safari. You can type instead.');
    expect(h.voice.start()).toBe(false);
    h.voice.toggle();
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(h.submitted).toEqual([]);
  });
});

describe('demo voice: language follows the demo locale', () => {
  it('maps all seven locales to BCP-47 tags and falls back to en-US', () => {
    expect(DEMO_VOICE_LANG).toEqual({ en: 'en-US', zh: 'zh-CN', hi: 'hi-IN', es: 'es-ES', ar: 'ar-SA', fr: 'fr-FR', bn: 'bn-BD' });
    expect([...SUPPORTED_LOCALES].sort()).toEqual(Object.keys(DEMO_VOICE_LANG).sort());
    expect(demoVoiceLang('xx')).toBe('en-US');
  });

  it('sets the recogniser language from the locale at the time of pressing', () => {
    for (const [locale, tag] of Object.entries(DEMO_VOICE_LANG)) {
      const h = make();
      h.locale.value = locale;
      expect(h.voice.start()).toBe(true);
      expect(h.rec().lang).toBe(tag);
      expect(h.rec().interimResults).toBe(true);
      expect(h.rec().continuous).toBe(false);
    }
  });
});

describe('demo voice: start, stop, one at a time', () => {
  it('start listens; a second start while listening does nothing', () => {
    const h = make();
    expect(h.voice.state().kind).toBe('idle');
    expect(h.voice.start()).toBe(true);
    expect(h.voice.listening()).toBe(true);
    expect(h.voice.state().kind).toBe('listening');
    expect(h.voice.start()).toBe(false);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(h.rec().started).toBe(1);
  });

  it('toggle starts, then a second press stops gracefully and the final result is still submitted', () => {
    const h = make();
    h.voice.toggle();
    h.voice.toggle();
    expect(h.rec().stopped).toBe(1);
    expect(FakeRecognition.instances).toHaveLength(1);
    h.rec().say('coffee 4 euros', true);
    expect(h.submitted).toEqual(['coffee 4 euros']);
    expect(h.voice.listening()).toBe(false);
  });

  it('can listen again after a result', () => {
    const h = make();
    h.voice.start();
    h.rec().say('one', true);
    expect(h.voice.start()).toBe(true);
    expect(FakeRecognition.instances).toHaveLength(2);
    h.rec().say('two', true);
    expect(h.submitted).toEqual(['one', 'two']);
  });

  it('a recogniser that throws on start is reported, not left listening', () => {
    const h = make();
    class Throwing extends FakeRecognition {
      override start(): void {
        throw new Error('InvalidStateError');
      }
    }
    const v = createDemoVoice({ ctor: Throwing, locale: () => 'en', readInput: () => '', writeInput: () => undefined, submit: (t) => h.submitted.push(t), onState: (s) => h.states.push(s) });
    expect(v.start()).toBe(false);
    expect(v.listening()).toBe(false);
    expect(v.state()).toMatchObject({ kind: 'error', error: 'unavailable' });
  });
});

describe('demo voice: interim then final', () => {
  it('shows interim text in the input while speaking, then submits the final once, trimmed', () => {
    const h = make();
    h.voice.start();
    h.rec().say('head', false);
    expect(h.input.value).toBe('head');
    h.rec().say('headphones for', false);
    expect(h.input.value).toBe('headphones for');
    expect(h.submitted).toEqual([]);
    h.rec().say('  headphones for 150 euros  ', true);
    expect(h.input.value).toBe('headphones for 150 euros');
    expect(h.submitted).toEqual(['headphones for 150 euros']);
    expect(h.voice.state()).toMatchObject({ kind: 'heard', heard: 'headphones for 150 euros', submitted: true });
    expect(h.rec().stopped).toBe(1);
    // A late duplicate or the end event after the final must not submit again.
    h.rec().say('headphones for 150 euros', true);
    h.rec().end();
    expect(h.submitted).toEqual(['headphones for 150 euros']);
  });

  it('the text is in the input before submit runs (the Say form reads the input)', () => {
    const seen: string[] = [];
    const input = { value: '' };
    FakeRecognition.instances = [];
    const v = createDemoVoice({ ctor: FakeRecognition, locale: () => 'en', readInput: () => input.value, writeInput: (t) => (input.value = t), submit: () => seen.push(input.value), onState: () => undefined });
    v.start();
    FakeRecognition.instances[0]!.say(' pizza 12 euros ', true);
    expect(seen).toEqual(['pizza 12 euros']);
  });

  it('an empty final result is never submitted and reads as no speech', () => {
    for (const blank of ['', '   ']) {
      const h = make();
      h.voice.start();
      h.rec().say(blank, true);
      expect(h.submitted).toEqual([]);
      expect(h.voice.state()).toMatchObject({ kind: 'error', error: 'no-speech' });
      expect(h.input.value).toBe('typed before');
    }
  });

  it('ending with only interim text keeps it in the box but does not submit a guess', () => {
    const h = make();
    h.voice.start();
    h.rec().say('coffee 4', false);
    h.rec().end();
    expect(h.submitted).toEqual([]);
    expect(h.input.value).toBe('coffee 4');
    expect(h.voice.state()).toMatchObject({ kind: 'heard', submitted: false });
    expect(h.voice.listening()).toBe(false);
  });

  it('ending with nothing heard is "no speech" and restores the typed text', () => {
    const h = make();
    h.voice.start();
    h.rec().end();
    expect(h.voice.state()).toMatchObject({ kind: 'error', error: 'no-speech' });
    expect(h.input.value).toBe('typed before');
  });
});

describe('demo voice: silence', () => {
  it('a pause stops the recogniser gracefully', () => {
    const h = make();
    h.voice.start();
    expect(h.timers.pending()).toBe(true);
    h.rec().say('coffee', false);
    expect(h.timers.pending()).toBe(true);
    h.timers.fire();
    expect(h.rec().stopped).toBe(1);
    expect(h.voice.listening()).toBe(true); // still waiting for the recogniser's own end/final
    h.rec().end();
    expect(h.voice.listening()).toBe(false);
  });

  it('timers are cleared once a final result arrives', () => {
    const h = make();
    h.voice.start();
    h.rec().say('coffee 3 euros', true);
    expect(h.timers.pending()).toBe(false);
  });
});

describe('demo voice: errors', () => {
  it('maps every recogniser error to a plain message with a way forward', () => {
    expect(mapVoiceError('not-allowed')).toBe('denied');
    expect(mapVoiceError('service-not-allowed')).toBe('denied');
    expect(mapVoiceError('no-speech')).toBe('no-speech');
    expect(mapVoiceError('audio-capture')).toBe('no-microphone');
    expect(mapVoiceError('network')).toBe('network');
    expect(mapVoiceError('language-not-supported')).toBe('unavailable');
    expect(mapVoiceError('bad-grammar')).toBe('unavailable');
    expect(mapVoiceError(undefined)).toBe('unavailable');
    for (const text of Object.values(VOICE_ERROR_TEXT)) expect(text).toMatch(/type instead/);
    for (const text of Object.values(VOICE_ERROR_TEXT)) expect(text).toMatch(/Speak/);
  });

  for (const [code, kind] of [
    ['not-allowed', 'denied'],
    ['no-speech', 'no-speech'],
    ['audio-capture', 'no-microphone'],
    ['network', 'network'],
    ['service-not-allowed', 'denied'],
    ['language-not-supported', 'unavailable'],
  ] as const) {
    it(`error ${code} shows its message, submits nothing, restores the box and can be retried`, () => {
      const h = make();
      h.voice.start();
      h.rec().say('half a phra', false);
      h.rec().fail(code);
      expect(h.voice.state()).toEqual({ kind: 'error', error: kind, text: VOICE_ERROR_TEXT[kind] });
      expect(h.submitted).toEqual([]);
      expect(h.input.value).toBe('typed before');
      expect(h.voice.listening()).toBe(false);
      // The end event that follows the error is ignored.
      h.rec().end();
      expect(h.voice.state().kind).toBe('error');
      expect(h.voice.start()).toBe(true);
    });
  }
});

describe('demo voice: page hide', () => {
  it('abort stops listening, submits nothing and restores the box', () => {
    const h = make();
    h.voice.start();
    h.rec().say('coffee', false);
    h.voice.abort();
    expect(h.rec().aborted).toBe(1);
    expect(h.voice.listening()).toBe(false);
    expect(h.input.value).toBe('typed before');
    expect(h.voice.state().kind).toBe('idle');
    h.rec().say('coffee 4 euros', true);
    h.rec().end();
    expect(h.submitted).toEqual([]);
  });

  it('abort when idle does nothing', () => {
    const h = make();
    h.voice.abort();
    expect(h.states).toEqual([]);
  });

  it('visibilitychange to hidden, pagehide and hashchange abort; a visible page does not', () => {
    const h = make();
    const handlers: Record<string, Array<() => void>> = {};
    const target = (extra: object = {}) => ({
      ...extra,
      addEventListener: (type: string, fn: () => void) => (handlers[type] ??= []).push(fn),
    });
    const doc = target({ visibilityState: 'visible' }) as ReturnType<typeof target> & { visibilityState: string };
    abortWhenPageLeaves(h.voice, doc, target());
    h.voice.start();
    handlers.visibilitychange![0]!();
    expect(h.voice.listening()).toBe(true);
    doc.visibilityState = 'hidden';
    handlers.visibilitychange![0]!();
    expect(h.voice.listening()).toBe(false);
    h.voice.start();
    handlers.pagehide![0]!();
    expect(h.voice.listening()).toBe(false);
    h.voice.start();
    handlers.hashchange![0]!();
    expect(h.voice.listening()).toBe(false);
    expect(h.submitted).toEqual([]);
  });
});

describe('demo voice: wiring (static)', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
  const main = read('src/main.ts');
  const view = read('src/app/demoVoiceView.ts');
  const logic = read('src/app/demoVoice.ts');
  const html = read('index.html');

  it('the disclosure and the unsupported line are the agreed sentences', () => {
    expect(VOICE_DISCLOSURE).toBe(
      "Uses your browser's speech recognition. Your browser may send the audio to its own speech service. Two Cents does not receive the audio.",
    );
  });

  it('main.ts mounts it once, in the Say form, through one submit callback that presses Ask', () => {
    expect(main.match(/mountDemoVoice\(/g)).toHaveLength(1);
    expect(main).toContain("submit: () => submit.click()");
    expect(main).toContain("void hooks.lens.submitTranscript(input.value, 'typed');"); // the Say form submits through the lens router
    expect(main).toContain("testId: 'check-button'");
    expect(main).toContain("testId: 'transcript-input'");
    expect(main).toContain("testId: 'ptt-button'");
  });

  it('the voice path makes no request of its own and never touches the speech route or the glasses bridge', () => {
    for (const raw of [logic, view]) {
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|\/v1\//);
      expect(src).not.toMatch(/submitTranscript|PocketCapSpeechCheckout|createLiveSttClient|emitSyntheticPcmFrame|even_hub_sdk/);
    }
  });

  it('the button is a real button with an accessible name, pressed state and a live status', () => {
    expect(view).toContain("document.createElement('button')");
    expect(view).toContain("button.type = 'button'");
    expect(view).toContain("setAttribute('aria-label'");
    expect(view).toContain("setAttribute('aria-pressed'");
    expect(view).toContain("setAttribute('aria-live', 'polite')");
    expect(view).toContain("'role', 'status'");
    // The demo panel button rule already gives every button at least 44px (checked in shell.ui.test.ts).
    expect(html).toContain('.voice-row button');
  });
});
