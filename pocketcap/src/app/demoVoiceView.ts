/**
 * DOM for the demo page's microphone button (see demoVoice.ts for the behaviour and the privacy note).
 * Built only by the browser-harness demo panel; the phone app route and the Even Hub path never mount it.
 */
import {
  VOICE_DISCLOSURE,
  abortWhenPageLeaves,
  createDemoVoice,
  detectSpeechRecognition,
  type DemoVoice,
  type SpeechRecognitionCtor,
  type VoiceState,
} from './demoVoice.ts';

export interface MountDemoVoiceOptions {
  /** The Say input: interim text is written here. */
  readonly input: HTMLInputElement;
  /** Receives the final trimmed text AFTER it is in the Say input. main.ts passes the Say form's submit. */
  readonly submit: (text: string) => void;
  /** The demo's current locale code. */
  readonly locale: () => string;
  /** Tests only: a fake recogniser constructor (null = unsupported). Default: the browser's own. */
  readonly ctor?: SpeechRecognitionCtor | null;
}

const MIC_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';

/** Builds the voice box (button, status line, disclosure) and wires it. Returns the element to append. */
export function mountDemoVoice(opts: MountDemoVoiceOptions): HTMLElement & { voice?: DemoVoice } {
  const box = document.createElement('div');
  box.className = 'voice-box';
  box.dataset.testid = 'voice-box';

  const row = document.createElement('div');
  row.className = 'voice-row';
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.testid = 'voice-button';
  button.setAttribute('aria-label', 'Speak your purchase');
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-describedby', 'voice-disclosure voice-status');
  button.innerHTML = MIC_ICON;
  const label = document.createElement('span');
  label.textContent = 'Speak';
  button.append(label);

  const status = document.createElement('p');
  status.id = 'voice-status';
  status.className = 'meta voice-status';
  status.dataset.testid = 'voice-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  row.append(button, status);

  const disclosure = document.createElement('p');
  disclosure.id = 'voice-disclosure';
  disclosure.className = 'meta voice-disclosure';
  disclosure.dataset.testid = 'voice-disclosure';
  disclosure.textContent = VOICE_DISCLOSURE;
  box.append(row, disclosure);

  const render = (s: VoiceState): void => {
    status.textContent = s.text;
    box.dataset.state = s.kind;
    status.dataset.state = s.kind;
    const listening = s.kind === 'listening';
    button.setAttribute('aria-pressed', String(listening));
    button.disabled = s.kind === 'unsupported';
    // The word on the button says what a press does, so the state never rests on colour.
    label.textContent = listening ? 'Stop' : 'Speak';
    button.setAttribute('aria-label', listening ? 'Stop listening' : 'Speak your purchase');
  };

  const voice = createDemoVoice({
    ctor: opts.ctor !== undefined ? opts.ctor : detectSpeechRecognition(typeof window === 'undefined' ? undefined : window),
    locale: opts.locale,
    readInput: () => opts.input.value,
    writeInput: (text) => {
      opts.input.value = text;
    },
    submit: opts.submit,
    onState: render,
  });
  render(voice.state());
  button.addEventListener('click', () => voice.toggle());

  abortWhenPageLeaves(voice, document, window);

  return Object.assign(box, { voice });
}
