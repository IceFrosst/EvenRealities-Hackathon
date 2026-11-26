/**
 * Opt-in LOCAL ChatGPT-plan demo mode, client side. Compiled and imported ONLY when the owner-run
 * `dev:chatgpt` server sets VITE_POCKETCAP_SIWC=local; the default and hosted builds never contain it.
 * It talks only to the same-origin local backend (feature detection: no backend, no UI), holds no
 * credentials, and sends nothing but the strict verified facts of one result after explicit consent.
 * Sign-in itself happens in the owner's terminal; the authorization link is never shown here.
 * https://developers.openai.com/siwc/ui-ux-guidelines
 */
import type { PocketCapCheckoutSession } from '../shell/checkoutSession.ts';

const USAGE_URL = 'https://chatgpt.com/settings/usage';
type Status = { status: string; signInPending: boolean };

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function usageLink(doc: Document): HTMLAnchorElement {
  const a = el(doc, 'a', 'Manage usage');
  a.href = USAGE_URL; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return a;
}
async function call(path: string, body?: unknown): Promise<unknown> {
  const r = await fetch(`/__siwc/${path}`, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { 'X-Two-Cents-Siwc': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error('local backend');
  return r.json() as Promise<unknown>;
}
async function readStatus(): Promise<Status | null> {
  try {
    const s = await call('status') as Record<string, unknown>;
    return s && s.mode === 'chatgpt-local' && typeof s.status === 'string' && typeof s.signInPending === 'boolean'
      ? { status: s.status, signInPending: s.signInPending } : null;
  } catch { return null; }
}
const FAILURE: Record<string, string> = {
  reauth: 'Your ChatGPT sign-in is no longer accepted. Sign in again from the terminal.',
  quota: 'ChatGPT usage limit reached.',
  forbidden: 'ChatGPT plan usage is not permitted for this account or region.',
  invalid: 'ChatGPT’s answer did not match your numbers, so it was discarded.',
  refused: 'ChatGPT declined to answer.',
};
const FALLBACK_NOTE = ' The explanation from your numbers is unchanged.';

export async function mountChatgptLocal(doc: Document, session: PocketCapCheckoutSession): Promise<void> {
  const settingsHost = doc.querySelector<HTMLElement>('[data-testid="slot-explain-settings"]');
  const explainHost = doc.querySelector<HTMLElement>('[data-testid="slot-result-extra"]');
  let current = await readStatus();
  if (!current || (!settingsHost && !explainHost)) return; // not running against the local backend: nothing is shown

  let consent = false, busy = false, generation = 0, message = '', notice = '';
  let showUsage = false;
  let token: object | null = null;
  let answer = '', timer: ReturnType<typeof setInterval> | undefined;
  const ready = () => current?.status === 'ready';

  const card = el(doc, 'div', '', 'pc-plan');
  card.dataset.testid = 'chatgpt-local-card';
  const bar = el(doc, 'div', '', 'meta');
  bar.dataset.testid = 'chatgpt-explain-bar';
  settingsHost?.append(card);
  explainHost?.append(bar);

  const refresh = async () => {
    const s = await readStatus();
    if (s && (s.status !== current?.status)) { generation++; if (s.status !== 'ready') { answer = ''; message = ''; } }
    current = s ?? current; render();
  };
  const poll = () => {
    if (current?.signInPending && !timer) timer = setInterval(() => void refresh(), 2000);
    if (!current?.signInPending && timer) { clearInterval(timer); timer = undefined; }
  };
  const post = async (path: string, body: unknown) => { try { return await call(path, body) as Record<string, unknown>; } catch { return null; } };

  function render(): void {
    poll();
    card.replaceChildren();
    card.append(el(doc, 'p', 'Use your ChatGPT plan', 'pc-item-title'));
    card.append(el(doc, 'p', 'Local owner mode. Complete eligible explanations with usage included in your ChatGPT plan or credits balance. This is separate from Two Cents itself. Only the verdict facts of a made-up demo result are sent, never a transcript, names or real bank data.', 'pc-item-meta'));
    if (!ready()) {
      const label = current?.signInPending ? 'Waiting for sign-in in the terminal…' : 'Continue with ChatGPT';
      const go = el(doc, 'button', label); go.type = 'button'; go.dataset.testid = 'chatgpt-continue'; go.disabled = Boolean(current?.signInPending) || busy;
      go.addEventListener('click', async () => { busy = true; render(); await post('signin', {}); busy = false; await refresh(); });
      card.append(go);
      const state = current?.status ?? 'disconnected';
      card.append(el(doc, 'p', state === 'denied' ? 'Sign-in was denied. Nothing is connected.'
        : state === 'scope_required' ? 'Signed in, but ChatGPT plan usage was not enabled. Nothing is sent.'
        : state === 'invalid' ? 'The sign-in could not be verified. Nothing is connected.'
        : 'The sign-in link is printed in the terminal running dev:chatgpt. Open it there, in your browser.', 'pc-item-meta'));
      if (notice) card.append(el(doc, 'p', notice, 'pc-item-meta'));
    } else {
      card.append(el(doc, 'p', 'You’re using your ChatGPT plan', 'pc-item-title'));
      card.append(el(doc, 'p', 'Eligible explanations can consume your plan allowance or credits. You control this in ChatGPT settings.', 'pc-item-meta'));
      card.append(usageLink(doc));
      const label = el(doc, 'label'); const box = el(doc, 'input'); box.type = 'checkbox'; box.checked = consent; box.dataset.testid = 'chatgpt-consent';
      box.addEventListener('change', () => { consent = box.checked; render(); });
      label.append(box, doc.createTextNode(' I agree to send the verdict facts of a demo result to ChatGPT each time I press “Explain”.'));
      card.append(label);
      const off = el(doc, 'button', 'Disconnect'); off.type = 'button'; off.dataset.testid = 'chatgpt-disconnect'; off.disabled = busy;
      off.addEventListener('click', async () => {
        busy = true; generation++; answer = ''; message = ''; render();
        const r = await post('disconnect', {});
        notice = r?.revocation === 'confirmed' ? 'Disconnected. Remote revocation was confirmed.'
          : 'Disconnected on this device. Remote revocation was not confirmed: you can disconnect the app in ChatGPT settings.';
        busy = false; consent = false; await refresh();
      });
      card.append(off);
    }
    renderBar();
  }

  function renderBar(): void {
    bar.replaceChildren();
    const ex = session.explainableFacts();
    token = ex?.token ?? null;
    bar.hidden = !ready() || !ex;
    explainHost && (explainHost.hidden = bar.hidden);
    settingsHost && (settingsHost.hidden = false);
    if (bar.hidden) return;
    bar.append(el(doc, 'p', 'Using ChatGPT plan', 'meta'));
    const btn = el(doc, 'button', busy ? 'Asking ChatGPT…' : 'Explain'); btn.type = 'button'; btn.dataset.testid = 'chatgpt-explain';
    btn.disabled = !consent || busy;
    btn.addEventListener('click', () => void explain());
    bar.append(btn);
    if (!consent) bar.append(el(doc, 'span', ' Agree in Settings › Explanations to enable.'));
    if (answer) {
      const p = el(doc, 'p', answer); p.dataset.testid = 'chatgpt-explanation';
      bar.append(p, el(doc, 'p', 'From ChatGPT, using your plan. Checked against your numbers; the yes or no is unchanged.', 'meta'));
    }
    if (message) { bar.append(el(doc, 'p', message + FALLBACK_NOTE, 'meta')); if (showUsage) bar.append(usageLink(doc)); }
  }

  async function explain(): Promise<void> {
    const ex = session.explainableFacts();
    if (!ex || !consent || busy || !ready()) return;
    const mine = ex.token, gen = generation;
    busy = true; answer = ''; message = ''; showUsage = false; renderBar();
    const r = await post('explain', { consent: true, facts: ex.facts });
    busy = false;
    const still = session.explainableFacts();
    if (gen !== generation || !still || still.token !== mine) { renderBar(); return; } // stale: never publish
    if (r?.status === 'completed' && typeof r.text === 'string') answer = r.text;
    else {
      const code = typeof r?.status === 'string' ? r.status : 'failed';
      message = code === 'disconnected' ? '' : FAILURE[code] ?? 'ChatGPT could not answer right now.';
      showUsage = code === 'quota';
    }
    renderBar();
  }

  session.subscribe(() => { if (token !== (session.explainableFacts()?.token ?? null)) { answer = ''; message = ''; } renderBar(); });
  doc.defaultView?.addEventListener('focus', () => void refresh());
  render();
}
