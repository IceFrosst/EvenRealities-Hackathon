import { ConfigStore } from './config.ts';
import { Responses } from './responses.ts';
import { SessionManager } from './session.ts';
import { SignIn } from './signin.ts';
import { DEFAULT_CALLBACK_PORT, preflightBind } from './listener.ts';
import { localOrigin } from './boundary.ts';

export function parsePort(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(n)) throw new Error(`${name} must be an integer`);
  localOrigin(n); // validates 1024..65535
  return n;
}
export function createRuntime(o: { callbackPort: number; log: (line: string) => void; fetcher?: typeof fetch; config?: ConfigStore; responseDeadlineMs?: number }) {
  const fetcher = o.fetcher ?? fetch;
  const sessions = new SessionManager(fetcher, Date.now, o.log);
  const responses = new Responses(fetcher, sessions, o.responseDeadlineMs, o.log);
  const config = o.config ?? new ConfigStore();
  const signIn = new SignIn({ sessions, config, port: o.callbackPort, log: o.log });
  return { sessions, responses, config, signIn };
}

/** Offline preflight: can this process bind the callback port on 127.0.0.1? Makes no network call. */
export async function runPreflight(callbackPort: number, extraPorts: number[], log: (line: string) => void): Promise<boolean> {
  let ok = true;
  for (const [label, port] of [['callback', callbackPort], ...extraPorts.map(p => ['app', p] as const)] as const) {
    const r = await preflightBind(port);
    ok &&= r.ok;
    log(r.ok ? `OK    ${label} port ${port}: bound and released on 127.0.0.1 (no network call was made).`
      : `FAIL  ${label} port ${port} on 127.0.0.1: ${r.code}${r.code === 'EADDRINUSE' ? ' (in use; pick another with the port flag)' : ''}`);
  }
  log('This only proves the Linux/WSL side can listen. Confirm the SYSTEM browser reaches it: see pocketcap/scripts/siwc/README.md (WSL section).');
  return ok;
}
export { DEFAULT_CALLBACK_PORT };
