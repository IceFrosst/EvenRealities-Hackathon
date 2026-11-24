import { AudioInputSource } from '@evenrealities/even_hub_sdk';
import { SUPPORTED_LOCALES } from './contracts/index.ts';
import { LOCALE_METADATA } from './i18n/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  PocketCapShellController,
  type ShellSnapshot,
} from './shell/index.ts';

function renderApp(root: HTMLElement, controller: PocketCapShellController): void {
  const lens = document.createElement('section');
  lens.className = 'g2-lens';
  lens.setAttribute('aria-label', 'Even G2 576x288 Preview');

  const bannerEl = document.createElement('div');
  bannerEl.className = 'g2-banner';

  const bodyEl = document.createElement('div');
  bodyEl.className = 'g2-body';

  const headlineEl = document.createElement('div');
  headlineEl.className = 'g2-headline';

  const reasonEl = document.createElement('div');
  reasonEl.className = 'g2-reason';

  const hintEl = document.createElement('div');
  hintEl.className = 'g2-hint';

  bodyEl.append(headlineEl, reasonEl, hintEl);
  lens.append(bannerEl, bodyEl);

  const controls = document.createElement('div');
  controls.className = 'controls';

  const pttButton = document.createElement('button');
  pttButton.type = 'button';
  pttButton.textContent = 'Hold PTT (Harness)';
  pttButton.addEventListener('pointerdown', () => {
    void controller.startPttListening().then((started) => {
      const adapter = controller.getAdapter();
      if (started && adapter instanceof BrowserHarnessBridgeAdapter) {
        adapter.emitSyntheticPcmFrame(3200, AudioInputSource.Glasses);
      }
    });
  });
  const stopPtt = (): void => {
    void controller.stopPttListening();
  };
  pttButton.addEventListener('pointerup', stopPtt);
  pttButton.addEventListener('pointerleave', stopPtt);
  pttButton.addEventListener('pointercancel', stopPtt);
  controls.appendChild(pttButton);

  for (const locale of SUPPORTED_LOCALES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = `${locale.toUpperCase()} (${LOCALE_METADATA[locale].nativeName})`;
    btn.addEventListener('click', () => {
      void controller.renderSevenScriptSpike(locale);
    });
    controls.appendChild(btn);
  }

  const metaEl = document.createElement('div');
  metaEl.className = 'meta';

  root.replaceChildren(lens, controls, metaEl);

  const update = (snap: ShellSnapshot): void => {
    const card = snap.card;
    if (snap.state === 'ERROR') {
      bannerEl.textContent = card?.bannerLine ?? 'SYNTHETIC · SESSION ONLY';
      headlineEl.textContent = 'Shell Error';
      reasonEl.textContent = snap.errorMessage ?? 'Unknown error';
      hintEl.textContent = '';
    } else if (card) {
      lens.setAttribute('dir', card.direction);
      bannerEl.textContent = card.bannerLine;
      headlineEl.textContent = card.headlineLine;
      reasonEl.textContent = card.reasonLine;
      hintEl.textContent = card.actionHintLine;
    } else {
      bannerEl.textContent = 'SYNTHETIC · SESSION ONLY';
      headlineEl.textContent = 'Booting PocketCap…';
      reasonEl.textContent = '';
      hintEl.textContent = '';
    }

    const metrics = snap.coldStartMetrics;
    const timingText = metrics
      ? `menuToPttMs=${metrics.menuToPttMs.toFixed(2)}ms (${metrics.deviceLabel})`
      : 'measuring…';
    const captureText = snap.lastCapture
      ? ` | lastPCM=${snap.lastCapture.totalBytes}B (${snap.lastCapture.durationMs}ms)`
      : '';
    const errorText =
      snap.state === 'ERROR' && snap.errorMessage ? ` | error=${snap.errorMessage}` : '';
    metaEl.textContent = `State: ${snap.state} | Mode: ${snap.dataMode} | ${timingText}${captureText}${errorText}`;
  };

  controller.subscribe(update);
}

const root = document.getElementById('app');
if (root) {
  const controller = new PocketCapShellController();
  renderApp(root, controller);
  void controller.boot();
}
