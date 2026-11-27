/**
 * OWNER-RUN ONLY. `npm --prefix pocketcap run dev:chatgpt [-- --preflight] [--port N] [--callback-port N]`
 * Serves the app on http://127.0.0.1:<port> with the local ChatGPT-plan demo mode. Never run in CI, never by an agent.
 * Terminal commands: signin | status | disconnect | quit
 */
import readline from 'node:readline';
import { createServer } from 'vite';
import { createSiwcHandler, disconnect } from './siwc/backend.ts';
import { DEFAULT_CALLBACK_PORT, createRuntime, parsePort, runPreflight } from './siwc/runtime.ts';

const log = (line: string) => console.log(`[siwc] ${line}`);
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const value = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
for (const a of args) if (a.startsWith('--') && !['--preflight', '--port', '--callback-port'].includes(a)) { console.error(`unknown argument ${a}`); process.exit(2); }

async function main() {
  const appPort = parsePort(value('--port'), 5173, '--port');
  const callbackPort = parsePort(value('--callback-port'), DEFAULT_CALLBACK_PORT, '--callback-port');
  if (flag('--preflight')) process.exit(await runPreflight(callbackPort, [appPort], log) ? 0 : 1);

  const rt = createRuntime({ callbackPort, log });
  const origin = `http://127.0.0.1:${appPort}`;
  const handler = createSiwcHandler({ sessions: rt.sessions, responses: rt.responses, signIn: rt.signIn, origin: () => origin, log });
  // Opt-in build flag: the local-mode client is compiled ONLY here; the default build never sees it.
  process.env.VITE_POCKETCAP_SIWC = 'local';
  const server = await createServer({
    configFile: false, root: new URL('..', import.meta.url).pathname, base: './', logLevel: 'warn', clearScreen: false,
    server: { host: '127.0.0.1', port: appPort, strictPort: true, open: false, cors: false, allowedHosts: ['127.0.0.1'] },
    plugins: [{ name: 'two-cents-siwc-local', configureServer(s) {
      s.middlewares.use((req, res, next) => {
        handler(req, res).then(handled => { if (!handled) next(); }, () => { if (!res.headersSent) res.writeHead(500); res.end(); });
      });
    } }],
  });
  await server.listen();
  console.log('\nTwo Cents: LOCAL CHATGPT-PLAN DEMO MODE (owner only)');
  console.log(`  App:      ${origin}/   (open in your system browser)`);
  console.log('  Scope:    synthetic demo facts only. Do not use real banking data in this mode.');
  console.log('  Cost:     "Explain" (Using ChatGPT plan) can consume your ChatGPT plan allowance or credits (Settings > Usage).');
  console.log('  Commands: signin | status | disconnect | quit\n');
  let closing = false;
  const quit = async () => {
    if (closing) return; closing = true;
    await disconnect({ sessions: rt.sessions, responses: rt.responses, signIn: rt.signIn, log });
    await server.close(); process.exit(0);
  };
  process.on('SIGINT', () => void quit()); process.on('SIGTERM', () => void quit());
  const start = async () => { try { await rt.signIn.start(); } catch { log('Could not start sign-in: the callback port is busy or unavailable. Run with --preflight.'); } };
  await start();
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin });
    rl.on('line', async raw => {
      const cmd = raw.trim().toLowerCase();
      if (cmd === 'signin') { if (rt.sessions.capability().status === 'ready') log('Already signed in.'); else if (rt.signIn.pending) log('A sign-in link is already waiting above.'); else await start(); }
      else if (cmd === 'status') log(`status: ${rt.sessions.capability().status}${rt.signIn.pending ? ' (sign-in waiting)' : ''}`);
      else if (cmd === 'disconnect') await disconnect({ sessions: rt.sessions, responses: rt.responses, signIn: rt.signIn, log });
      else if (cmd === 'quit' || cmd === 'exit') await quit();
      else if (cmd) log('commands: signin | status | disconnect | quit');
    });
  }
}
main().catch(e => { console.error(String((e as Error)?.message ?? e)); process.exit(1); });
