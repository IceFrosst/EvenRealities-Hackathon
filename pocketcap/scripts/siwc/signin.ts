/** Terminal-driven sign-in: listener first, then the link is PRINTED for the owner (never sent to the webview). */
import http from 'node:http';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { CallbackAttempt } from './boundary.ts';
import type { ConfigStore } from './config.ts';
import { startCallbackListener, type CallbackListener } from './listener.ts';
import { authorizationUrl, type Capability, type SessionManager } from './session.ts';

const hasClip = () => (process.env.PATH ?? '').split(delimiter).some(d => d && existsSync(join(d, 'clip.exe')));
const tilde = (p: string) => (p.startsWith(homedir() + '/') ? '~' + p.slice(homedir().length) : p);

export type SignInOutcome = Capability['status'] | 'expired';
const MESSAGES: Record<string, string> = {
  ready: 'Signed in. ChatGPT plan usage is enabled for this process (tokens in memory only).',
  denied: 'Authorization was denied (access_denied). No code was exchanged.',
  scope_required: 'Signed in, but ChatGPT plan usage was not granted (chatgpt.tokens.use.direct missing). Inference stays disabled.',
  invalid: 'The sign-in result was rejected (token or ID-token validation failed). Nothing is connected.',
  expired: 'The sign-in link expired or the listener closed before a valid callback. Start a new attempt.',
  disconnected: 'Not signed in.',
};

export class SignIn {
  private listener: CallbackListener | undefined;
  private attempt: CallbackAttempt | undefined;
  constructor(private readonly deps: { sessions: SessionManager; config: ConfigStore; port: number; log: (line: string) => void; ttlMs?: number; heartbeatMs?: number; shortPort?: number }) {}
  get pending(): boolean { return this.listener !== undefined; }
  cancel(): void { this.attempt?.cancel(); this.listener?.close(); }
  /** Starts the listener, prints the link, resolves `done` with the outcome. Rejects (before any link) if the port cannot be bound. */
  async start(): Promise<{ url: string; done: Promise<SignInOutcome> }> {
    if (this.listener) throw new Error('A sign-in attempt is already waiting.');
    const { sessions, config, port, log } = this.deps;
    const cfg = config.ensure();
    const ttlMs = this.deps.ttlMs ?? 600_000;
    const attempt = new CallbackAttempt(port, cfg.clientId, Date.now, ttlMs);
    const url = authorizationUrl(attempt, cfg.hostId);
    let settle!: (o: SignInOutcome) => void;
    const done = new Promise<SignInOutcome>(r => { settle = r; });
    let outcome: SignInOutcome | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let shortLink: http.Server | undefined;
    const startedAt = Date.now();
    const listener = await startCallbackListener(port, async (method, host, target) => {
      try {
        const cap = await sessions.connect(attempt, method, host, target);
        if (!attempt.spent) { log(`Callback ignored (${sessions.lastRejection ?? 'not usable'}); still waiting until the link expires.`); return false; }
        outcome = cap.status;
        const id = sessions.registeredClientId();
        if (cap.status === 'ready' && id && id !== cfg.clientId) {
          try { config.saveClientId(id); log('Saved issued client ID to config.'); } catch { log('Could not save the issued client ID to config (sign-in itself succeeded).'); }
        }
        return true;
      } catch (e) { outcome ??= 'invalid'; log('Internal error while handling the callback.'); throw e; }
    }, ttlMs, () => {
      clearInterval(heartbeat);
      shortLink?.close();
      this.listener = undefined; this.attempt = undefined;
      try { config.removeLink(); } catch { /* best effort */ }
      if (outcome === undefined) { attempt.cancel(); outcome = 'expired'; }
      log(MESSAGES[outcome] ?? 'Sign-in finished.');
      settle(outcome);
    }, log);
    this.listener = listener; this.attempt = attempt;
    heartbeat = setInterval(() => {
      const left = Math.max(0, Math.round((ttlMs - (Date.now() - startedAt)) / 1000));
      log(`Still waiting for the browser sign-in (${left}s left). Click Continue on the OpenAI page.`);
    }, this.deps.heartbeatMs ?? 30_000);
    heartbeat.unref?.();
    log(`Listening on http://127.0.0.1:${port}/auth/callback (single use, expires in ${Math.round(ttlMs / 1000)} s).`);
    log(cfg.clientId ? 'Returning sign-in with your saved client ID.' : 'First sign-in: you will name and authorize "Two Cents" in the browser.');
    // A short loopback address that forwards to the long sign-in link, so nothing has to be copied from a wrapped terminal line.
    // Loopback only, GET / only, lives exactly as long as this attempt, and never logs the link.
    const shortPort = this.deps.shortPort ?? 8099;
    shortLink = await new Promise<http.Server | undefined>(resolve => {
      const srv = http.createServer((req, res) => {
        if (req.method !== 'GET' || req.url !== '/') { res.writeHead(404, { Connection: 'close' }).end(); return; }
        res.writeHead(302, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' }).end();
        log('Opened the sign-in page from the short address.');
      });
      srv.once('error', () => resolve(undefined));
      srv.listen({ port: shortPort, host: '127.0.0.1', exclusive: true }, () => { srv.off('error', () => {}); resolve(srv); });
    });
    shortLink?.unref();
    if (shortLink) log(`>>> Open this address in your browser: http://127.0.0.1:${shortPort}/   (it forwards to the OpenAI sign-in)`);
    try {
      config.writeLink(url);
      const f = tilde(config.linkFile);
      log('The sign-in link is in a private one-line file (do not share it). Open it in your system browser:');
      log(hasClip() ? `  cat ${f} | clip.exe     (copies it, then paste into the browser address bar)` : `  cat ${f}`);
    } catch {
      log('Could not write the link file; printing the link instead (do not share it):');
      log(url);
    }
    log('Then click Continue on the OpenAI approval page. Close any older OpenAI tab from earlier runs.');
    return { url, done };
  }
}
