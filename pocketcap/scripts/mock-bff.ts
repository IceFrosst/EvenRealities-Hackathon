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
 * POCKETCAP_BFF_PORT: default 8787 (0 = pick a free port; the real port is printed).
 */
import type { AddressInfo } from 'node:net';
import { EXPLAIN_PROVIDERS, type ExplainProvider } from '../src/contracts/index.ts';
import { createMockUpstream, mockExplainEnv, type MockFailure } from '../src/bff/mockUpstream.ts';
import { startBffServer } from '../src/bff/server.ts';

const FAILURES: readonly MockFailure[] = ['http_error', 'timeout', 'malformed', 'contradiction', 'invented_figure'];

export function parseMockFail(raw: string | undefined): Array<[ExplainProvider, MockFailure]> {
  const out: Array<[ExplainProvider, MockFailure]> = [];
  if (raw === undefined || raw.trim() === '') return out;
  for (const part of raw.split(',')) {
    const [provider, failure, ...rest] = part.trim().split(':');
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
  return out;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 8787;
  const n = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || n > 65535) throw new Error(`POCKETCAP_BFF_PORT: invalid port "${raw}"`);
  return n;
}

async function main(): Promise<void> {
  const failures = parseMockFail(process.env.POCKETCAP_MOCK_FAIL);
  const port = parsePort(process.env.POCKETCAP_BFF_PORT);
  const upstream = createMockUpstream();
  for (const [provider, failure] of failures) upstream.script(provider, { failure });
  const server = await startBffServer({ env: mockExplainEnv(), fetch: upstream.fetch, host: '127.0.0.1', port });
  const actual = (server.address() as AddressInfo).port;
  console.log(
    `MOCK BFF listening on http://127.0.0.1:${actual}: mock provider routes only, no keys, no network${
      failures.length > 0 ? ` (scripted failures: ${failures.map(([p, f]) => `${p}:${f}`).join(', ')})` : ''
    }`,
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

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
