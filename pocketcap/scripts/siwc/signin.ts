/** Terminal-driven sign-in: listener first, then the link is PRINTED for the owner (never sent to the webview). */
import { CallbackAttempt } from './boundary.ts';
import type { ConfigStore } from './config.ts';
import { startCallbackListener, type CallbackListener } from './listener.ts';
import { authorizationUrl, type Capability, type SessionManager } from './session.ts';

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
  constructor(private readonly deps: { sessions: SessionManager; config: ConfigStore; port: number; log: (line: string) => void; ttlMs?: number }) {}
  get pending(): boolean { return this.listener !== undefined; }
  cancel(): void { this.attempt?.cancel(); this.listener?.close(); }
  /** Starts the listener, prints the link, resolves `done` with the outcome. Rejects (before any link) if the port cannot be bound. */
  async start(): Promise<{ url: string; done: Promise<SignInOutcome> }> {
    if (this.listener) throw new Error('A sign-in attempt is already waiting.');
    const { sessions, config, port, log } = this.deps;
    const cfg = config.ensure();
    const attempt = new CallbackAttempt(port, cfg.clientId);
    const url = authorizationUrl(attempt, cfg.hostId);
    let settle!: (o: SignInOutcome) => void;
    const done = new Promise<SignInOutcome>(r => { settle = r; });
    let outcome: SignInOutcome | undefined;
    const listener = await startCallbackListener(port, async (method, host, target) => {
      const cap = await sessions.connect(attempt, method, host, target);
      if (!attempt.spent) return false; // wrong state/shape: not consumed, keep waiting until expiry
      outcome = cap.status;
      const id = sessions.registeredClientId();
      if (cap.status === 'ready' && id && id !== cfg.clientId) config.saveClientId(id);
      return true;
    }, this.deps.ttlMs, () => {
      this.listener = undefined; this.attempt = undefined;
      if (outcome === undefined) { attempt.cancel(); outcome = 'expired'; }
      log(MESSAGES[outcome] ?? 'Sign-in finished.');
      settle(outcome);
    });
    this.listener = listener; this.attempt = attempt;
    log(`Listening on http://127.0.0.1:${port}/auth/callback (single use, expires in ${Math.round((this.deps.ttlMs ?? 300_000) / 1000)} s).`);
    log(cfg.clientId ? 'Returning sign-in with your saved client ID.' : 'First sign-in: you will name and authorize "Two Cents" in the browser.');
    log('Open this link in your system browser (do not share it):');
    log(url);
    return { url, done };
  }
}
