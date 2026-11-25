/**
 * MOCK BFF runner (SERVER-ONLY, demo/test only). No API keys, no network: the BFF gets the
 * deterministic mock upstream as its `fetch` and placeholder keys. Never reads real key variables.
 *
 * Two commands for a local mock-mode run (two terminals, from the repo root):
 *   1) POCKETCAP_BFF_PORT=8787 POCKETCAP_MOCK_FAIL="openai:http_error,openrouter:contradiction" \
 *        npm --prefix pocketcap run bff:mock
 *   2) (cd pocketcap && POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock \
 *        ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort)
 *
 * POCKETCAP_MOCK_FAIL: comma list of `<provider>:<failure>`; providers claude|openai|openrouter,
 * failures http_error|timeout|malformed|contradiction|invented_figure. Unknown values abort.
 *
 * MOCK SPEECH (opt-in, off by default: /v1/stt then answers stt_disabled):
 *   POCKETCAP_MOCK_STT=1                       enable the mock speech route
 *   POCKETCAP_MOCK_STT_SCRIPT="a|b|c"          scripted phrases, cycled in order (default: the three
 *                                              English fixture phrases NO, YES, CLARIFY).
 *                                              An entry `!<failure>` makes that one clip fail, e.g.
 *                                              "Headphones for 150 euros|!http_error|35 euros"
 *   POCKETCAP_MOCK_FAIL="stt:http_error"       speech failures: http_error|timeout|malformed|empty|over_long
 * The speech route returns a SCRIPTED transcript. It does NOT recognise audio.
 *
 * POCKETCAP_BFF_PORT: default 8787 (0 = pick a free port; the real port is printed).
 */
import type { AddressInfo } from 'node:net';
import { EXPLAIN_PROVIDERS, type ExplainProvider } from '../src/contracts/index.ts';
import {
  createMockUpstream,
  mockExplainEnv,
  mockSpeechEnv,
  type MockFailure,
  type MockSpeechFailure,
} from '../src/bff/mockUpstream.ts';
import { startBffServer } from '../src/bff/server.ts';

const FAILURES: readonly MockFailure[] = ['http_error', 'timeout', 'malformed', 'contradiction', 'invented_figure'];

const SPEECH_FAILURES: readonly MockSpeechFailure[] = ['http_error', 'timeout', 'malformed', 'empty', 'over_long'];

export interface ParsedMockFail {
  readonly explain: Array<[ExplainProvider, MockFailure]>;
  readonly speech: MockSpeechFailure | null;
}

/** Parses POCKETCAP_MOCK_FAIL: `<provider>:<failure>` entries plus an optional `stt:<failure>`. */
export function parseMockFailures(raw: string | undefined): ParsedMockFail {
  const out: Array<[ExplainProvider, MockFailure]> = [];
  let speech: MockSpeechFailure | null = null;
  if (raw === undefined || raw.trim() === '') return { explain: out, speech };
  for (const part of raw.split(',')) {
    const [provider, failure, ...rest] = part.trim().split(':');
    if (provider === 'stt') {
      if (rest.length > 0 || !(SPEECH_FAILURES as readonly string[]).includes(failure ?? '')) {
        throw new Error(
          `POCKETCAP_MOCK_FAIL: invalid entry "${part.trim()}". Use stt:<failure>; failures: ${SPEECH_FAILURES.join('|')}`,
        );
      }
      speech = failure as MockSpeechFailure;
      continue;
    }
    if (
      rest.length > 0 ||
      !(EXPLAIN_PROVIDERS as readonly string[]).includes(provider ?? '') ||
      !(FAILURES as readonly string[]).includes(failure ?? '')
    ) {
      throw new Error(
        `POCKETCAP_MOCK_FAIL: invalid entry "${part.trim()}". Use <provider>:<failure>; providers: ${EXPLAIN_PROVIDERS.join('|')}; failures: ${FAILURES.join('|')}`,
      );
    }
    out.push([provider as ExplainProvider, failure as MockFailure]);
  }
  return { explain: out, speech };
}

export function parseMockFail(raw: string | undefined): Array<[ExplainProvider, MockFailure]> {
  return parseMockFailures(raw).explain;
}

export interface MockSttStep {
  readonly phrase: string | null;
  readonly failure: MockSpeechFailure | null;
}

/**
 * Steps separated by `|`; empty pieces are dropped. A step is a scripted phrase, or `!<failure>`
 * for one clip that fails (failures: http_error|timeout|malformed|empty|over_long). Unknown
 * failures throw. undefined/blank = no steps.
 */
export function parseMockSttSteps(raw: string | undefined): MockSttStep[] {
  if (raw === undefined || raw.trim() === '') return [];
  const steps: MockSttStep[] = [];
  for (const piece of raw.split('|')) {
    const p = piece.trim();
    if (p === '') continue;
    if (p.startsWith('!')) {
      const failure = p.slice(1).trim();
      if (!(SPEECH_FAILURES as readonly string[]).includes(failure)) {
        throw new Error(
          `POCKETCAP_MOCK_STT_SCRIPT: unknown failure "${p}". Use !<failure>; failures: ${SPEECH_FAILURES.join('|')}`,
        );
      }
      steps.push({ phrase: null, failure: failure as MockSpeechFailure });
    } else {
      steps.push({ phrase: p, failure: null });
    }
  }
  return steps;
}

/** Scripted phrases only (`!<failure>` entries are not phrases); undefined = use the default script. */
export function parseMockSttScript(raw: string | undefined): string[] | undefined {
  const phrases = parseMockSttSteps(raw).flatMap((s) => (s.phrase !== null ? [s.phrase] : []));
  return phrases.length > 0 ? phrases : undefined;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 8787;
  const n = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || n > 65535) throw new Error(`POCKETCAP_BFF_PORT: invalid port "${raw}"`);
  return n;
}

async function main(): Promise<void> {
  const parsed = parseMockFailures(process.env.POCKETCAP_MOCK_FAIL);
  const failures = parsed.explain;
  const speechOn = process.env.POCKETCAP_MOCK_STT === '1';
  const sttSteps = parseMockSttSteps(process.env.POCKETCAP_MOCK_STT_SCRIPT);
  const script = parseMockSttScript(process.env.POCKETCAP_MOCK_STT_SCRIPT);
  const port = parsePort(process.env.POCKETCAP_BFF_PORT);
  const upstream = createMockUpstream(script ? { mockSpeechScript: script } : {});
  for (const [provider, failure] of failures) upstream.script(provider, { failure });
  // One-shot behaviors, one per scripted step, only when the script contains a failing clip.
  if (speechOn && sttSteps.some((st) => st.failure !== null)) {
    for (const st of sttSteps) upstream.queueSpeech(st.failure !== null ? { failure: st.failure } : {});
  }
  if (speechOn && parsed.speech !== null) upstream.scriptSpeech({ failure: parsed.speech });
  const server = await startBffServer({
    env: speechOn ? mockSpeechEnv() : mockExplainEnv(),
    fetch: upstream.fetch,
    host: '127.0.0.1',
    port,
  });
  const actual = (server.address() as AddressInfo).port;
  console.log(
    `MOCK BFF listening on http://127.0.0.1:${actual}: mock provider routes only, no keys, no network${
      failures.length > 0 ? ` (scripted failures: ${failures.map(([p, f]) => `${p}:${f}`).join(', ')})` : ''
    }`,
  );
  console.log(
    speechOn
      ? `MOCK SPEECH route ON: POST /v1/stt returns a SCRIPTED transcript and does not recognise audio${
          parsed.speech !== null ? ` (scripted failure: stt:${parsed.speech})` : ''
        }`
      : 'MOCK SPEECH route off (set POCKETCAP_MOCK_STT=1): /v1/stt answers stt_disabled',
  );
  let closing = false;
  const stop = (): void => {
    if (closing) return;
    closing = true;
    server.closeAllConnections();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

/**
 * True only when this file is run as the entry script, not when imported for its pure helpers
 * (tests set VITEST). vite-node strips the script name from argv, so it is also recognised by the
 * npm script text or by being launched through the vite-node binary.
 */
function isEntryScript(): boolean {
  if (process.env.VITEST) return false;
  if (process.argv.slice(1).some((a) => /(^|[\\/])mock-bff\.ts$/.test(a))) return true;
  if ((process.env.npm_lifecycle_script ?? '').includes('mock-bff.ts')) return true;
  return /(^|[\\/])vite-node(\.[cm]?js)?$/.test(process.argv[1] ?? '');
}

if (isEntryScript()) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
