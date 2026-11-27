/**
 * OWNER-RUN ONLY. Never in CI, never by an agent.
 *   npm --prefix pocketcap run eval:chatgpt -- --holdout ../tools/matcher-ab-phase2/model-input.json --out <file> [--limit N]
 *        [--model <slug>] [--concurrency 1|2] [--timeout-ms N] [--callback-port N] [--yes] | --preflight
 * Sends ONLY the holdout transcripts (+ locale, taught corrections and the allowed category ids already in model-input.json).
 */
import { resolve } from 'node:path';
import readline from 'node:readline/promises';
import { DEFAULT_CALLBACK_PORT, createRuntime, parsePort, runPreflight } from './siwc/runtime.ts';
import { disconnect } from './siwc/backend.ts';
import { loadRequests } from './siwc/evalRunner.ts';
import { runSession } from './siwc/evalSession.ts';

const log = (line: string) => console.log(`[siwc] ${line}`);
const argv = process.argv.slice(2);
const opts = new Map<string, string | true>();
for (let i = 0; i < argv.length; i++) {
  const k = argv[i]!;
  if (k === '--preflight' || k === '--yes') opts.set(k, true);
  else if (['--holdout', '--out', '--limit', '--model', '--concurrency', '--timeout-ms', '--callback-port'].includes(k) && argv[i + 1] !== undefined) opts.set(k, argv[++i]!);
  else { console.error(`unknown or incomplete argument ${k}`); process.exit(2); }
}
const str = (k: string) => { const v = opts.get(k); return typeof v === 'string' ? v : undefined; };

async function main() {
  const callbackPort = parsePort(str('--callback-port'), DEFAULT_CALLBACK_PORT, '--callback-port');
  if (opts.has('--preflight')) process.exit(await runPreflight(callbackPort, [], log) ? 0 : 1);
  const holdout = str('--holdout'), out = str('--out');
  if (!holdout || !out) { console.error('usage: --holdout <model-input.json> --out <file> [--limit N] [--concurrency 1|2] [--timeout-ms N]'); process.exit(2); }
  const concurrency = str('--concurrency') === undefined ? 1 : Number(str('--concurrency'));
  if (concurrency !== 1 && concurrency !== 2) { console.error('--concurrency must be 1 or 2'); process.exit(2); }
  const timeoutMs = str('--timeout-ms') === undefined ? 45_000 : Number(str('--timeout-ms'));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300_000) { console.error('--timeout-ms must be 1000..300000'); process.exit(2); }
  const requestedModel = str('--model');
  if (requestedModel !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(requestedModel)) { console.error('--model must be a model slug like gpt-5.1'); process.exit(2); }
  let reqs = loadRequests(resolve(holdout));
  if (str('--limit') !== undefined) {
    const n = Number(str('--limit'));
    if (!Number.isInteger(n) || n < 1) { console.error('--limit must be a positive integer'); process.exit(2); }
    reqs = reqs.slice(0, n);
  }
  console.log(`\nChatGPT-plan holdout eval: ${reqs.length} request(s), concurrency ${concurrency}, per-request timeout ${timeoutMs} ms, no automatic retries.`);
  console.log('Each request counts against your ChatGPT plan allowance or credits. It stops at the first auth/plan/capability error.');
  if (!opts.has('--yes')) {
    if (!process.stdin.isTTY) { console.error('Refusing: needs an interactive terminal (or --yes).'); process.exit(2); }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question('Type "run" to sign in and start: ')).trim(); rl.close();
    if (answer !== 'run') { console.log('Cancelled. Nothing was sent.'); process.exit(0); }
  }
  const rt = createRuntime({ callbackPort, log });
  process.exitCode = await runSession({
    responses: rt.responses, reqs, out: resolve(out), requestedModel, concurrency: concurrency as 1 | 2, timeoutMs, log, print: l => console.log(l),
    signIn: async () => { const { done } = await rt.signIn.start(); return await done; },
    disconnect: async () => { await disconnect({ sessions: rt.sessions, responses: rt.responses, signIn: rt.signIn, log }); },
    onInterrupt: fn => { process.once('SIGINT', fn); return () => { process.off('SIGINT', fn); }; },
  });
}
main().then(() => process.exit(process.exitCode ?? 0), e => { console.error(String((e as Error)?.message ?? e)); process.exit(1); });
