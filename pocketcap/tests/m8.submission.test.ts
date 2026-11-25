/**
 * M8 / IA-08 submission audit tests.
 *
 * Part 1: unit tests for every check on small temp-folder fixtures (each check catches its planted
 * violation and passes on clean input). Planted secrets, e-mails, home paths and bank hosts are
 * assembled at run time so this file itself holds none of them.
 *
 * Part 2: ONE real-repository test that runs the whole audit on this repo. It is EXPECTED TO FAIL
 * while owner inputs are missing or IA-01..IA-07 are not passed (or explicitly owner-waived).
 * IA-08 is decided by this audit. The real-repository test must not be weakened or skipped.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FORBIDDEN_OVERCLAIMS,
  applyGeneratedBlocks,
  extractBrowserCheckNames,
  extractVitestNames,
  failureSummary,
  findOverClaims,
  formatReport,
  missingOwnerFields,
  parseInvariantStatuses,
  parseStatusLists,
  renderDisclosureBlock,
  renderStatusBlock,
  resultLine,
  runBankGuard,
  runClaimsAudit,
  runDisclosureAudit,
  runFullAudit,
  runInvariantAudit,
  runKeylessGuard,
  runPersonalScan,
  runSecretScan,
  scopeFiles,
  shannonEntropy,
  validateClaims,
  validateSubmission,
  DEFAULT_PERSONAL_ALLOWLIST,
  DEFAULT_SECRET_ALLOWLIST,
  type Claim,
  type Submission,
} from '../scripts/submissionAudit.ts';
import { cleanEnv, formatTable, testScriptNames } from '../scripts/rehearseCleanClone.ts';

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
});

function mkRepo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm8-audit-'));
  tempDirs.push(root);
  const isDist = (rel: string) => Number(rel.startsWith('pocketcap/dist/'));
  for (const [rel, content] of Object.entries(files).sort(([a], [b]) => isDist(a) - isDist(b))) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

const FIXTURE_NOW = Date.UTC(2026, 10, 25, 12);
const FILLED: Submission = {
  productName: 'Example Name',
  priorWorkDisclosure: 'Fixture text: nothing existed before the cut-off.',
  aiAssistedCodingDisclosure: { text: 'Fixture text: written with AI agents.', confirmedByOwner: true },
  demoVideoUrl: 'https://www.youtube.com/watch?v=fixtureOnly',
  licence: 'MIT',
  publicRepoUrl: 'https://github.com/fixture-owner/fixture-repo',
  submissionScope: 'pocketcap_only',
  ownerConfirmedAtIso: '2026-11-25T11:00:00Z',
  invariantWaivers: {},
};

const EMPTY: Submission = {
  productName: null,
  priorWorkDisclosure: null,
  aiAssistedCodingDisclosure: { text: 'Fixture text: written with AI agents.', confirmedByOwner: false },
  demoVideoUrl: null,
  licence: null,
  publicRepoUrl: null,
  submissionScope: null,
  ownerConfirmedAtIso: null,
  invariantWaivers: {},
};

const CLAIMS: Claim[] = [
  {
    id: 'works-fine',
    text: 'The fixture works.',
    status: 'tested',
    evidence: [{ file: 'tests/a.test.ts', testName: 'does the thing' }],
  },
  {
    id: 'mock-thing',
    text: 'The mock thing works against a mock.',
    status: 'mock_only',
    evidence: [{ file: 'tests/browser/b.mjs', testName: 'browser ok' }],
  },
  { id: 'g2-hardware', text: 'Nothing has been run on glasses.', status: 'not_verified' },
  { id: 'live-revolut', text: 'Live Revolut and real bank data are not in this build.', status: 'not_in_build' },
];

const README_TEMPLATE = [
  '# Fixture',
  '',
  'All data is synthetic.',
  'Every provider route and the speech route are mocks.',
  'Full official simulator coverage is not verified. G2 hardware has not been tested.',
  '',
  '<!-- status:begin -->',
  '<!-- status:end -->',
  '',
  '<!-- disclosures:begin -->',
  '<!-- disclosures:end -->',
  '',
].join('\n');

const INVARIANTS = (status: (id: string) => string): string =>
  [
    '| ID | Milestone | Invariant | Exact Command | Status |',
    '|---|---|---|---|---|',
    ...['01', '02', '03', '04', '05', '06', '07', '08'].map(
      (n) => `| **IA-${n}** | M${Number(n)} | Something. | \`npm run x\` | \`${status(`IA-${n}`)}\` |`,
    ),
  ].join('\n');

interface Opts {
  claims?: Claim[];
  submission?: Submission;
  readme?: string;
  extra?: Record<string, string>;
  invariants?: (id: string) => string;
}

/** A complete repo layout that passes every check. */
function cleanFiles(o: Opts = {}): Record<string, string> {
  const claims = o.claims ?? CLAIMS;
  const submission = o.submission ?? FILLED;
  return {
    'SPEC.md': '# Spec\n\nPlain text.\n',
    '.pi/INVARIANTS.md': INVARIANTS(o.invariants ?? (() => 'passed')),
    'pocketcap/src/contracts/snapshot.ts': "export const DATA_MODES = ['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'] as const;\n",
    'pocketcap/src/app.ts': 'export const answer = 42;\n',
    'pocketcap/scripts/tool.ts': 'export const tool = 1;\n',
    'pocketcap/dist/index.html': '<html><script src="./assets/app.js"></script></html>\n',
    'pocketcap/dist/assets/app.js': 'console.log("hello");\n',
    'pocketcap/tests/a.test.ts': "import { it } from 'vitest';\nit('does the thing', () => {});\n",
    'pocketcap/tests/browser/b.mjs': "check('browser ok', true);\n",
    'pocketcap/claims.json': JSON.stringify({ claims }, null, 2),
    'pocketcap/submission.json': JSON.stringify(submission, null, 2),
    'pocketcap/README.md': o.readme ?? applyGeneratedBlocks(README_TEMPLATE, claims, submission),
    ...(o.extra ?? {}),
  };
}

const audit = (root: string) => runFullAudit({ repoRoot: root, identities: [], now: FIXTURE_NOW });
const ownerFields = (submission: Submission) => missingOwnerFields(submission, FIXTURE_NOW);
const byId = (r: ReturnType<typeof audit>, id: string) => r.checks.find((c) => c.id === id)!;

// Pieces assembled at run time so this file contains no literal secret, e-mail, path or host.
const j = (...parts: string[]): string => parts.join('');
const FAKE_ANTHROPIC = j('sk', '-ant-', 'api03-', 'A1b2C3d4E5f6G7h8I9j0');
const FAKE_OPENAI = j('sk', '-proj-', 'A1b2C3d4E5f6G7h8I9j0K1l2');
const FAKE_OPENROUTER = j('sk', '-or-', 'v1-A1b2C3d4E5f6G7h8I9j0K1l2');
const FAKE_GENERIC = j('sk', '-', 'Zy9Xw8Vu7Ts6Rq5Po4Nm3Lk2Ji1');
const FAKE_BEARER = j('Bearer', ' ', 'abcdEFGH1234ijklMNOP5678qrst');
const FAKE_AWS = j('AK', 'IA', 'ABCDEFGHIJKLMNOP');
const FAKE_GH = j('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');
const FAKE_ENTROPY = j('q8Zr', '3Vt1', 'Lm9X', 'b2Kd', '7Wy4', 'Hn6P', 'c0Js');
const BANK = j('rev', 'olut');

// ---------------------------------------------------------------------------------------------
// Baseline
// ---------------------------------------------------------------------------------------------

describe('M8 baseline: a clean fixture repo passes every check', () => {
  it('passes a to g', () => {
    const root = mkRepo(cleanFiles());
    const r = audit(root);
    expect(failureSummary(r)).toEqual([]);
    expect(r.passed).toBe(true);
    expect(formatReport(r)).toContain('RESULT: PASS');
  });
});

// ---------------------------------------------------------------------------------------------
// a. Secret scan
// ---------------------------------------------------------------------------------------------

describe('M8 a: secret scan', () => {
  const scan = (files: Record<string, string>, allow = DEFAULT_SECRET_ALLOWLIST) => {
    const root = mkRepo(files);
    return runSecretScan(root, scopeFiles(root, 'pocketcap', true), allow);
  };

  it('passes on clean input', () => {
    expect(scan({ 'pocketcap/src/a.ts': 'export const x = 1;\n', 'SPEC.md': 'text\n' })).toEqual([]);
  });

  it.each([
    ['Anthropic key shape', FAKE_ANTHROPIC],
    ['OpenAI project key shape', FAKE_OPENAI],
    ['OpenRouter key shape', FAKE_OPENROUTER],
    ['Generic sk- key shape', FAKE_GENERIC],
    ['Bearer token', FAKE_BEARER],
    ['AWS access key id', FAKE_AWS],
    ['GitHub token', FAKE_GH],
  ])('catches a planted %s with file and line, and never prints the value', (name, value) => {
    const f = scan({ 'pocketcap/src/leak.ts': `const a = 1;\nconst k = "${value}";\n` });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ file: 'pocketcap/src/leak.ts', line: 2 });
    expect(f[0]?.pattern).toContain(name.split(' ')[0] as string);
    expect(JSON.stringify(f)).not.toContain(value);
  });

  it('catches a private key block', () => {
    const f = scan({ 'pocketcap/src/k.txt': `${j('-----BEGIN ', 'RSA PRIVATE', ' KEY-----')}\nabc\n` });
    expect(f.map((x) => x.pattern)).toEqual(['Private key block']);
  });

  it('catches a tracked .env file but not .env.example', () => {
    const f = scan({ 'pocketcap/.env': 'A=1\n', 'pocketcap/.env.local': 'A=1\n', 'pocketcap/.env.example': 'A=\n' });
    expect(f.map((x) => x.file).sort()).toEqual(['pocketcap/.env', 'pocketcap/.env.local']);
  });

  it('catches a long high-entropy value assigned to a key/secret/token/password name', () => {
    const f = scan({ 'pocketcap/src/c.ts': `const apiToken = '${FAKE_ENTROPY}';\n` });
    expect(f).toHaveLength(1);
    expect(f[0]?.pattern).toContain('High-entropy');
    expect(JSON.stringify(f)).not.toContain(FAKE_ENTROPY);
  });

  it('ignores low-entropy and short values and ordinary names', () => {
    expect(
      scan({
        'pocketcap/src/c.ts': "const tokenName = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa';\nconst key = 'short1';\nconst label = 'q8Zr3Vt1Lm9Xb2Kd7Wy4Hn6Pc0Js';\n",
      }),
    ).toEqual([]);
    expect(shannonEntropy('aaaa')).toBe(0);
  });

  it('does not excuse a token near or appended to a mock placeholder', () => {
    const file = 'pocketcap/src/bff/mockUpstream.ts';
    const prefix = 'mock-key-not-a-secret-';
    expect(scan({ [file]: `const MOCK_KEY_PREFIX = '${prefix}';` })).toEqual([]);
    expect(scan({ [file]: `const k = "Bearer ${prefix}${FAKE_ENTROPY}";` }).map((f) => f.pattern)).toContain('Bearer token');
    expect(scan({ [file]: `const k = { '${prefix}key': '${FAKE_ENTROPY}' };` }).map((f) => f.pattern)).toContain('High-entropy value assigned to key/secret/token/password name');
  });

  it.each([
    ['JSON Web Token', ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJmaXh0dXJlIn0', 'SIGNATURE1234567'].join('.')],
    ['Unquoted value', `API_SECRET${'='}${FAKE_ENTROPY}`],
    ['Unquoted value', `KEY${'='}${FAKE_ENTROPY}`],
    ['Secret in a URL query parameter', `https://example.com/path?token${'='}${FAKE_ENTROPY}`],
    ['Credentials inside a URL', `https://fixture:${FAKE_ENTROPY}@example.com/`],
    ['PGP private key block', j('-----BEGIN ', 'PGP PRIVATE ', 'KEY BLOCK-----')],
  ])('catches %s without disclosing the value', (pattern, planted) => {
    const hits = scan({ 'pocketcap/src/leak.txt': planted });
    expect(hits.some((f) => f.pattern.startsWith(pattern))).toBe(true);
    expect(JSON.stringify(hits)).not.toContain(planted);
  });

  it('keeps the allowlist explicit: every entry names a file, a string and a reason', () => {
    expect(DEFAULT_SECRET_ALLOWLIST).toEqual([]);
    for (const a of [...DEFAULT_SECRET_ALLOWLIST, ...DEFAULT_PERSONAL_ALLOWLIST]) {
      expect(a.mode).toBe('exact');
      expect(a.string.length).toBeGreaterThan(5);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });

  it('skips node_modules, dist and binary files in fixtures; scope is pocketcap/ plus SPEC.md', () => {
    const root = mkRepo({
      'pocketcap/node_modules/x/index.js': `const k = "${FAKE_ANTHROPIC}";\n`,
      'pocketcap/dist/a.js': `const k = "${FAKE_ANTHROPIC}";\n`,
      'docs/note.md': `${FAKE_ANTHROPIC}\n`,
      'SPEC.md': 'ok\n',
      'pocketcap/src/a.ts': 'ok\n',
    });
    expect(scopeFiles(root, 'pocketcap', true)).toEqual(['SPEC.md', 'pocketcap/src/a.ts']);
    expect(scopeFiles(root, 'repo', false)).toContain('docs/note.md');
  });

  it('the whole-audit result for a planted key is a failed check a', () => {
    const root = mkRepo(cleanFiles({ extra: { 'pocketcap/src/leak.ts': `const k = "${FAKE_ANTHROPIC}";\n` } }));
    const r = audit(root);
    expect(byId(r, 'a').passed).toBe(false);
    expect(r.passed).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// b. Personal data and machine details
// ---------------------------------------------------------------------------------------------

describe('M8 b: personal-data and machine-detail scan', () => {
  const scan = (files: Record<string, string>, identities: string[] = [], allow = DEFAULT_PERSONAL_ALLOWLIST) => {
    const root = mkRepo(files);
    return runPersonalScan(root, scopeFiles(root, 'pocketcap', true), identities, allow);
  };
  const one = (text: string, identities: string[] = []) => scan({ 'pocketcap/src/p.ts': text }, identities, []);

  it('passes on clean input', () => {
    expect(one('export const price = 15000; // EUR cents\nconst url = "http://127.0.0.1:8787";\n')).toEqual([]);
  });

  it('catches a planted e-mail address', () => {
    const f = one(`// contact ${j('someone', '@', 'example', '.com')}\n`);
    expect(f).toEqual([{ file: 'pocketcap/src/p.ts', line: 1, pattern: 'e-mail address' }]);
  });

  it('catches a planted absolute home path (Linux, macOS, Windows)', () => {
    expect(one(`const p = "${j('/ho', 'me/', 'someone', '/work')}";\n`).map((x) => x.pattern)).toContain('absolute home-directory path (/home)');
    expect(one(`const p = "${j('/Us', 'ers/', 'someone', '/work')}";\n`).map((x) => x.pattern)).toContain('absolute home-directory path (/Users)');
    expect(one(`const p = "${j('C:', '\\', 'Users', '\\', 'someone')}";\n`).map((x) => x.pattern)).toContain('absolute home-directory path (Windows)');
  });

  it('catches a path under the home directory and a sibling project folder', () => {
    const f = one(`const m = \`${j('$', '{process.env.HOME}')}/${j('Proj', 'ects')}/Other-Thing/node_modules/x\`;\n`);
    expect(f.map((x) => x.pattern)).toEqual(
      expect.arrayContaining(['path under the home directory (outside this repo)', 'sibling project folder reference']),
    );
  });

  it('catches a planted phone number and an IBAN-shaped string', () => {
    expect(one(`call ${j('+', '44 20 7946 0958')}\n`).map((x) => x.pattern)).toContain('phone number (international)');
    expect(one(`call ${j('555', '-', '123', '-', '4567')}\n`).map((x) => x.pattern)).toContain('phone number (grouped digits)');
    expect(one(`const a = "${j('GB82', 'WEST', '1234', '5698', '7654', '32')}";\n`).map((x) => x.pattern)).toContain('IBAN-shaped string');
  });

  it('catches a planted user name or host name (given identities), whole word only', () => {
    expect(one('owner is zorbleflux here\n', ['zorbleflux']).map((x) => x.pattern)).toEqual(['local user name or host name']);
    expect(one('owner is zorblefluxes here\n', ['zorbleflux'])).toEqual([]);
    expect(one(`host ${j('laptop-9', '.local')}\n`).map((x) => x.pattern)).toContain('machine host name (.local/.lan/.internal)');
  });

  it('catches the known other private project name', () => {
    const f = one(`// uses ${j('BS', '-', 'PROOF')} checkout\n`);
    expect(f.map((x) => x.pattern)).toContain('reference to another private project');
  });

  it('allowlists a synthetic rejection fixture only by exact file and exact string', () => {
    const iban = j('DE00', '0000', '0000', '0000', '0000', '00');
    const allow = [{ file: 'pocketcap/tests/fx.test.ts', string: iban, mode: 'exact' as const, reason: 'fixture for a rejection test, not a real account' }];
    const files = { 'pocketcap/tests/fx.test.ts': `const bad = { iban: '${iban}' };\n`, 'pocketcap/src/x.ts': `const bad = '${iban}';\n` };
    const f = scan(files, [], allow);
    expect(f.map((x) => x.file)).toEqual(['pocketcap/src/x.ts']);
  });

  it('the real allowlist has exactly one entry: the all-zero IBAN placeholder in the m5 integration test', () => {
    expect(DEFAULT_PERSONAL_ALLOWLIST.map((a) => `${a.file}|${a.mode}`)).toEqual(['pocketcap/tests/m5.integration.test.ts|exact']);
  });

  it('a planted home path fails check b in the whole audit', () => {
    const root = mkRepo(cleanFiles({ extra: { 'pocketcap/src/p.ts': `const p = "${j('/ho', 'me/', 'someone')}";\n` } }));
    expect(byId(audit(root), 'b').passed).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// c. Live-bank guard
// ---------------------------------------------------------------------------------------------

describe('M8 c: live-bank guard', () => {
  const readme = 'Live Revolut and real bank data are not in this build.\n';
  const run = (extra: Record<string, string>, text: string | null = readme) => {
    const root = mkRepo({ ...cleanFiles(), ...extra });
    return runBankGuard(root, text);
  };

  it('passes on clean input and reports the data modes', () => {
    const r = run({});
    expect(r.findings).toEqual([]);
    expect(r.notes.join(' ')).toContain('SYNTHETIC_SESSION, KEYLESS_FIXTURE');
  });

  it('catches a bank host in src', () => {
    const f = run({ 'pocketcap/src/net.ts': `fetch("https://api.${BANK}.com/v1/accounts");\n` }).findings;
    expect(f).toEqual([{ file: 'pocketcap/src/net.ts', line: 1, pattern: 'bank / open-banking host' }]);
  });

  it('catches an SDK import, an env name and an endpoint in src and scripts', () => {
    const f = run({
      'pocketcap/src/a.ts': `import { Client } from '@${BANK}/sdk';\n`,
      'pocketcap/scripts/b.ts': `const t = process.env.${BANK.toUpperCase()}_TOKEN;\n`,
      'pocketcap/src/c.ts': 'const p = "/open-banking/v3.1/aisp/accounts";\n',
    }).findings.map((x) => `${x.file}: ${x.pattern}`);
    expect(f).toEqual(
      expect.arrayContaining([
        'pocketcap/src/a.ts: bank / open-banking SDK import',
        'pocketcap/scripts/b.ts: bank / open-banking env name',
        'pocketcap/src/c.ts: bank / open-banking endpoint',
      ]),
    );
  });

  it('catches a bank host in the built dist', () => {
    const f = run({ 'pocketcap/dist/assets/app.js': `x("https://${BANK}.com/api");\n` }).findings;
    expect(f.map((x) => x.file)).toEqual(['pocketcap/dist/assets/app.js']);
  });

  it('a plain-word mention in a comment is only a note, not a failure', () => {
    const r = run({ 'pocketcap/src/a.ts': `// ${BANK} is out of scope\n` });
    expect(r.findings).toEqual([]);
    expect(r.notes.join(' ')).toContain('plain-word bank mentions');
  });

  it('fails when a data mode is not synthetic or keyless fixture', () => {
    const f = run({ 'pocketcap/src/contracts/snapshot.ts': "export const DATA_MODES = ['SYNTHETIC_SESSION', 'LIVE_BANK'] as const;\n" }).findings;
    expect(f.map((x) => x.pattern)).toEqual(['data mode is not synthetic or keyless fixture: LIVE_BANK']);
  });

  it('fails when the README does not say live bank data is not in this build, or is missing', () => {
    expect(run({}, 'Nothing about banks here.\n').findings.map((x) => x.pattern)).toEqual([
      'README does not say live bank data is not in this build',
    ]);
    expect(run({}, null).findings.map((x) => x.pattern)).toEqual(['README is missing']);
  });

  it('fails when dist is missing', () => {
    const root = mkRepo({ 'pocketcap/src/contracts/snapshot.ts': cleanFiles()['pocketcap/src/contracts/snapshot.ts'] as string });
    expect(runBankGuard(root, readme).findings.some((x) => x.pattern.startsWith('built dist is missing'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// d. Keyless-default guard
// ---------------------------------------------------------------------------------------------

describe('M8 d: keyless-default guard', () => {
  const run = (dist: Record<string, string>) => {
    const files: Record<string, string> = { 'pocketcap/src/app.ts': 'export const app = true;' };
    for (const [k, v] of Object.entries(dist)) files[`pocketcap/dist/${k}`] = v;
    return runKeylessGuard(mkRepo(files)).findings;
  };

  it('passes on a clean dist', () => {
    expect(run({ 'index.html': '<html></html>', 'assets/app.js': 'console.log(1)' })).toEqual([]);
  });

  it('catches a /v1 reference, a provider host and a mock key', () => {
    const f = run({
      'assets/a.js': 'fetch("/v1/explain")',
      'assets/b.js': 'const u="https://api.openai.com/x"',
      'assets/c.js': `const k="${j('mock-key-not-a-', 'secret-claude')}"`,
    });
    expect(f.map((x) => x.file)).toEqual(
      expect.arrayContaining(['pocketcap/dist/assets/a.js', 'pocketcap/dist/assets/b.js', 'pocketcap/dist/assets/c.js']),
    );
    expect(f.some((x) => x.pattern.includes('/v1'))).toBe(true);
  });

  it('fails when the dist folder is missing', () => {
    const r = runKeylessGuard(mkRepo({ 'pocketcap/src/a.ts': 'x\n' }));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.pattern).toMatch(/^built dist is missing/);
  });

  it('refuses an empty bundle and a bundle older than build inputs in both guards', () => {
    const empty = mkRepo({});
    fs.mkdirSync(path.join(empty, 'pocketcap/dist'), { recursive: true });
    expect(runKeylessGuard(empty).findings[0]?.pattern).toMatch(/missing|empty/);
    const root = mkRepo(cleanFiles({ extra: { 'pocketcap/tsconfig.json': '{}' } }));
    for (const file of ['dist/index.html', 'dist/assets/app.js']) {
      fs.utimesSync(path.join(root, 'pocketcap', file), 1000, 1000);
    }
    expect(runKeylessGuard(root).findings.some((f) => /stale/.test(f.pattern))).toBe(true);
    expect(runBankGuard(root, '').findings.some((f) => /stale/.test(f.pattern))).toBe(true);
    expect(runKeylessGuard(root).notes.join(' ')).toMatch(/2.*dist|dist.*2/i);
  });

  it('explains how to rebuild after a mock-mode bundle is detected', () => {
    const root = mkRepo({ 'pocketcap/dist/a.js': 'fetch("/v1/stt")' });
    expect(JSON.stringify(runKeylessGuard(root))).toContain('VITE_POCKETCAP_BFF');
  });
});

// ---------------------------------------------------------------------------------------------
// e. Claims audit
// ---------------------------------------------------------------------------------------------

describe('M8 e: claims audit', () => {
  const claimsFindings = (o: Opts) => runClaimsAudit(mkRepo(cleanFiles(o)), o.readme ?? applyGeneratedBlocks(README_TEMPLATE, o.claims ?? CLAIMS, FILLED)).findings;

  it('passes on clean input', () => {
    expect(claimsFindings({})).toEqual([]);
  });

  it('extracts vitest and browser-check names, including escaped quotes and templates', () => {
    const names = extractVitestNames("describe('suite', () => {\n  it('it\\'s ok', () => {});\n  it.each([1])(`tpl ${x}`, () => {});\n  test(\n    'multi line',\n    () => {},\n  );\n});\n");
    expect([...names]).toEqual(["it's ok", 'multi line']);
    const b = extractBrowserCheckNames("check(p('inner name'), ok);\ncheck(`${label}: x`, ok);\nconst other = 'not a check';\n");
    expect(b.has('inner name')).toBe(true);
    expect(b.has('not a check')).toBe(false);
  });

  it.each([
    "it.skip('does the thing', () => {});", "it.todo('does the thing');",
    "test.fails('does the thing', () => {});", "test.skipIf(false)('does the thing', () => {});",
    "test.runIf(true)('does the thing', () => {});", "// it('does the thing', () => {});",
    "/* it('does the thing', () => {}); */", `const s = "it('does the thing', () => {})";`,
    "describe('does the thing', () => {});", "describe.skip('outer', () => it('does the thing', () => {}));",
    "describe.skipIf(true)('outer', () => it('does the thing', () => {}));",
  ])('rejects non-running Vitest evidence %s', (source) => {
    expect(claimsFindings({ extra: { 'pocketcap/tests/a.test.ts': source } }).map((f) => f.pattern).join()).toContain('evidence name not found');
  });

  it.each([
    "// check('browser ok', true);", "check('other', true, 'browser ok');", "check(selector('browser ok'), true);",
    `const s = "check('browser ok', true)";`, "check('browser ok' + suffix, true);",
  ])('rejects misleading browser evidence %s', (source) => {
    expect(claimsFindings({ extra: { 'pocketcap/tests/browser/b.mjs': source } }).map((f) => f.pattern).join()).toContain('evidence name not found');
  });

  it('fails when an evidence entry points at a test that was renamed or deleted', () => {
    const claims: Claim[] = [{ ...(CLAIMS[0] as Claim), evidence: [{ file: 'tests/a.test.ts', testName: 'does the old thing' }] }, ...CLAIMS.slice(1)];
    const f = claimsFindings({ claims });
    expect(f.map((x) => x.pattern).join('\n')).toContain('evidence name not found (claim works-fine)');
  });

  it('fails when an evidence file is missing', () => {
    const claims: Claim[] = [{ ...(CLAIMS[0] as Claim), evidence: [{ file: 'tests/gone.test.ts', testName: 'x' }] }, ...CLAIMS.slice(1)];
    expect(claimsFindings({ claims }).map((x) => x.pattern).join('\n')).toContain('evidence file missing');
  });

  it('fails when a tested claim has only browser-script evidence', () => {
    const claims: Claim[] = [{ ...(CLAIMS[0] as Claim), evidence: [{ file: 'tests/browser/b.mjs', testName: 'browser ok' }] }, ...CLAIMS.slice(1)];
    expect(claimsFindings({ claims }).map((x) => x.pattern)).toContain('tested claim has no vitest evidence: works-fine');
  });

  it('rejects schema violations: unknown key, bad status, missing or extra evidence, duplicate id', () => {
    expect(validateClaims({ claims: [{ id: 'a', text: 'x', status: 'tested', evidence: [{ file: 'f', testName: 't' }], extra: 1 }] }).join()).toContain('unknown key extra');
    expect(validateClaims({ claims: [{ id: 'a', text: 'x', status: 'great' }] }).join()).toContain('status must be one of');
    expect(validateClaims({ claims: [{ id: 'a', text: 'x', status: 'mock_only' }] }).join()).toContain('needs a non-empty evidence list');
    expect(validateClaims({ claims: [{ id: 'a', text: 'x', status: 'not_verified', evidence: [{ file: 'f', testName: 't' }] }] }).join()).toContain('must not carry evidence');
    expect(validateClaims({ claims: [{ id: 'a', text: 'x', status: 'not_verified' }, { id: 'a', text: 'y', status: 'not_verified' }] }).join()).toContain('duplicate id');
    expect(validateClaims([])).toHaveLength(1);
  });

  it('fails when a README status list is out of sync: missing claim, changed sentence, wrong group, unknown id', () => {
    const base = applyGeneratedBlocks(README_TEMPLATE, CLAIMS, FILLED);
    const patterns = (readme: string) => claimsFindings({ readme }).map((x) => x.pattern);
    expect(patterns(base.replace(/^- `mock-thing`.*\n/m, '')).join('\n')).toContain('lacks claim mock-thing');
    expect(patterns(base.replace('The fixture works.', 'The fixture works great.')).join('\n')).toContain('README sentence differs from claims.json: works-fine');
    const moved = base.replace(/^- `works-fine`.*\n/m, '').replace('### Not verified / not in this build\n', '### Not verified / not in this build\n\n- `works-fine`: The fixture works.\n');
    expect(patterns(moved).join('\n')).toContain('wrong group');
    expect(patterns(base.replace('### Not verified', '- `invented-claim`: Something new.\n\n### Not verified')).join('\n')).toContain('unknown claim id invented-claim');
    expect(patterns('# No block\n').join('\n')).toContain('no generated status block');
    expect(patterns(base.replace('<!-- status:end -->', '- Hand-edited claim\n<!-- status:end -->')).join('\n')).toMatch(/generated|status block/);
  });

  it('renders and parses the status lists symmetrically, in three groups', () => {
    const lists = parseStatusLists(renderStatusBlock(CLAIMS))!;
    expect([...lists.keys()]).toEqual(['Works and is tested', 'Works only against mocks or in the harness', 'Not verified / not in this build']);
    expect(lists.get('Works only against mocks or in the harness')?.map((x) => x.id)).toEqual(['mock-thing']);
  });

  it.each([
    ['Real-time speech recognition on the glasses.'],
    ['It is verified on G2 hardware.'],
    ['Verified on the official simulator.'],
    ['It is faster than a phone.'],
    ['Uses live Claude for answers.'],
    ['A bank-connected budget tool.'],
    ['This is production-ready.'],
    ['Data is kept in secure storage.'],
    ['Native-reviewed translations in seven languages.'],
    ['With no setup required, it is verified on G2 hardware.'],
    ['Without pulling out your phone, it is faster than a phone.'],
    ['Our audio is transcribed.'],
    ['It beats a phone.'],
    ['The app uses live bank data.'],
    [`The app syncs with ${BANK}.`],
  ])('flags the over-claim "%s" when no tested claim backs it', (sentence) => {
    const f = claimsFindings({ readme: `${applyGeneratedBlocks(README_TEMPLATE, CLAIMS, FILLED)}\n${sentence}\n` });
    expect(f.some((x) => x.pattern.startsWith('over-claim:'))).toBe(true);
  });

  it('lets a phrase through when it is negated or when a tested claim backs it', () => {
    const base = applyGeneratedBlocks(README_TEMPLATE, CLAIMS, FILLED);
    expect(findOverClaims('Nothing is verified on G2 hardware.\nNo real-time speech recognition exists here.\n', CLAIMS)).toEqual([]);
    expect(findOverClaims(`${base}\nIt is verified on G2 hardware.\n`, CLAIMS)).not.toEqual([]);
    const backed: Claim[] = [{ id: 'g2-hardware', text: 'It was run on glasses.', status: 'tested', evidence: [{ file: 'tests/a.test.ts', testName: 'does the thing' }] }];
    expect(findOverClaims('It is verified on G2 hardware.\n', backed)).toEqual([]);
    const mockOnly: Claim[] = [{ id: 'g2-hardware', text: 'Mock only.', status: 'mock_only', evidence: [{ file: 'tests/a.test.ts', testName: 'does the thing' }] }];
    expect(findOverClaims('It is verified on G2 hardware.\n', mockOnly)).not.toEqual([]);
  });

  it('every forbidden over-claim names the claim id that would allow it', () => {
    expect(FORBIDDEN_OVERCLAIMS.length).toBeGreaterThanOrEqual(10);
    for (const oc of FORBIDDEN_OVERCLAIMS) expect(oc.claimId).toMatch(/^[a-z0-9-]+$/);
  });
});

// ---------------------------------------------------------------------------------------------
// f. Disclosure audit
// ---------------------------------------------------------------------------------------------

describe('M8 f: disclosure audit', () => {
  const run = (submission: unknown, readme?: string) => {
    const root = mkRepo({
      ...cleanFiles(),
      'pocketcap/submission.json': JSON.stringify(submission),
      ...(readme === undefined ? {} : { 'pocketcap/README.md': readme }),
    });
    return runDisclosureAudit(root, readme ?? fs.readFileSync(path.join(root, 'pocketcap/README.md'), 'utf8'), FIXTURE_NOW).findings.map((x) => x.pattern);
  };

  it('passes when every field is filled and the README block matches', () => {
    expect(run(FILLED)).toEqual([]);
  });

  it('fails and names every missing owner field when nothing is filled', () => {
    const readme = applyGeneratedBlocks(README_TEMPLATE, CLAIMS, EMPTY);
    expect(ownerFields(EMPTY)).toEqual([
      'productName',
      'priorWorkDisclosure',
      'aiAssistedCodingDisclosure.confirmedByOwner',
      'demoVideoUrl',
      'publicRepoUrl',
      'licence',
      'submissionScope',
      'ownerConfirmedAtIso',
    ]);
    expect(run(EMPTY, readme)).toEqual(ownerFields(EMPTY).map((f) => `owner input missing: ${f}`));
  });

  it('shows a visible OWNER INPUT REQUIRED line for each null field in the rendered README block', () => {
    const block = renderDisclosureBlock(EMPTY);
    for (const f of ['priorWorkDisclosure', 'productName', 'demoVideoUrl', 'licence', 'publicRepoUrl', 'submissionScope', 'ownerConfirmedAtIso', 'aiAssistedCodingDisclosure.confirmedByOwner']) {
      expect(block).toContain(`OWNER INPUT REQUIRED: ${f}`);
    }
    expect(renderDisclosureBlock(FILLED)).not.toContain('OWNER INPUT REQUIRED');
  });

  it('rejects an unconfirmed AI disclosure, a non-https video link and a malformed timestamp', () => {
    expect(ownerFields({ ...FILLED, aiAssistedCodingDisclosure: { text: 'x', confirmedByOwner: false } })).toEqual(['aiAssistedCodingDisclosure.text', 'aiAssistedCodingDisclosure.confirmedByOwner']);
    expect(ownerFields({ ...FILLED, demoVideoUrl: 'not a url' })).toEqual(['demoVideoUrl']);
    expect(ownerFields({ ...FILLED, ownerConfirmedAtIso: '2026-11-30' })).toEqual(['ownerConfirmedAtIso']);
  });

  it.each(['TBD', 'TODO', 'FIXME', 'N/A', 'pending', 'none', 'OWNER INPUT REQUIRED', '<fill this in>', 'Short.'])('rejects placeholder or insufficient prose %s', (text) => {
    expect(ownerFields({ ...FILLED, priorWorkDisclosure: text })).toEqual(['priorWorkDisclosure']);
  });

  it.each(['https://TBD', 'https://example.com/v', 'https://localhost/a', 'https://127.0.0.1/a'])('rejects a non-public or placeholder URL %s', (url) => {
    expect(ownerFields({ ...FILLED, demoVideoUrl: url, publicRepoUrl: url })).toEqual(['demoVideoUrl', 'publicRepoUrl']);
  });

  it.each(['9999-99-99T99:99:99Z', '2026-11-31T12:00:00Z', '2026-11-25T12:06:00Z', '2026-11-22T23:59:59Z'])('rejects an invalid or out-of-range sign-off %s', (ownerConfirmedAtIso) => {
    expect(ownerFields({ ...FILLED, ownerConfirmedAtIso })).toEqual(['ownerConfirmedAtIso']);
  });

  it('requires a supported SPDX identifier or the exact rights-reserved notice', () => {
    expect(ownerFields({ ...FILLED, licence: 'MIT' })).toEqual([]);
    expect(ownerFields({ ...FILLED, licence: 'All rights reserved' })).toEqual([]);
    expect(ownerFields({ ...FILLED, licence: 'N/A' })).toEqual(['licence']);
    expect(ownerFields({ ...FILLED, licence: 'Personal Licence' })).toEqual(['licence']);
  });

  it('gates outside files only for a whole-repository submission', () => {
    const extra = { 'docs/leak.txt': `${FAKE_OPENAI}\n${j('/ho', 'me/', 'somebody')}` };
    const narrow = audit(mkRepo(cleanFiles({ extra })));
    expect(narrow.passed).toBe(true);
    expect(narrow.informational.every((c) => !c.passed)).toBe(true);
    expect(byId(narrow, 'a').notes.join(' ')).toContain('must not be published');
    const wide = audit(mkRepo(cleanFiles({ extra, submission: { ...FILLED, submissionScope: 'whole_repo' } })));
    expect(wide.informational).toEqual([]);
    expect([byId(wide, 'a').passed, byId(wide, 'b').passed, wide.passed]).toEqual([false, false, false]);
  });

  it('schema check rejects unknown keys and wrong types', () => {
    expect(validateSubmission({ ...FILLED, extra: 1 })).toContain('unknown key: extra');
    expect(validateSubmission({ ...FILLED, productName: 5 })).toContain('productName must be a string or null');
    expect(validateSubmission({ ...FILLED, submissionScope: 'everything' }).join()).toContain('submissionScope');
    expect(validateSubmission({ ...FILLED, aiAssistedCodingDisclosure: 'text' }).join()).toContain('must be an object');
    expect(validateSubmission({ ...FILLED, aiAssistedCodingDisclosure: { text: 'x', confirmedByOwner: 'yes' } }).join()).toContain('confirmedByOwner must be a boolean');
    const { productName: _omit, ...rest } = FILLED;
    void _omit;
    expect(validateSubmission(rest)).toContain('missing key: productName');
    expect(validateSubmission(FILLED)).toEqual([]);
    expect(validateSubmission(EMPTY)).toEqual([]);
  });

  it('fails when the README lacks a required disclosure or its block is stale', () => {
    const noSynthetic = applyGeneratedBlocks(README_TEMPLATE.replace('All data is synthetic.', ''), CLAIMS, FILLED);
    expect(run(FILLED, noSynthetic)).toContain('README lacks the synthetic-data disclosure');
    const noMock = applyGeneratedBlocks(README_TEMPLATE.replace('Every provider route and the speech route are mocks.', ''), CLAIMS, FILLED);
    expect(run(FILLED, noMock)).toContain('README lacks the mock-routes disclosure');
    const noDevice = applyGeneratedBlocks(README_TEMPLATE.replace('Full official simulator coverage is not verified. G2 hardware has not been tested.', ''), CLAIMS, FILLED);
    expect(run(FILLED, noDevice)).toContain('README lacks the not-verified-on-device disclosure');
    const stale = applyGeneratedBlocks(README_TEMPLATE, CLAIMS, EMPTY);
    expect(run(FILLED, stale)).toContain('README disclosure block is out of date with submission.json');
  });

  it('fails when submission.json is missing', () => {
    const files = cleanFiles();
    delete files['pocketcap/submission.json'];
    const root = mkRepo(files);
    expect(runDisclosureAudit(root, files['pocketcap/README.md'] as string).findings.map((x) => x.pattern)).toContain('schema');
  });
});

// ---------------------------------------------------------------------------------------------
// g. Invariant audit
// ---------------------------------------------------------------------------------------------

describe('M8 g: invariant audit', () => {
  const run = (status: (id: string) => string) => runInvariantAudit(mkRepo(cleanFiles({ invariants: status })));

  it('passes when IA-01..IA-07 are "passed"; IA-08 is reported but never required', () => {
    const all = run(() => 'passed');
    expect(all.findings).toEqual([]);
    expect(all.notes.filter((n) => /^IA-0\d: /.test(n))).toHaveLength(8);
    // IA-08 is the invariant this audit decides: pending, partial or anything else is not a finding.
    for (const own of ['pending', 'partial: x', 'failed']) {
      const r = run((id) => (id === 'IA-08' ? own : 'passed'));
      expect(r.findings, own).toEqual([]);
      expect(r.notes).toContain(`IA-08: ${own}`);
      expect(r.notes.some((n) => /decided by this audit/.test(n))).toBe(true);
    }
  });

  it('rejects unwaived reduced scope, partial, pending and malformed statuses', () => {
    const r = run((id) => ({ 'IA-03': 'passed (keyless preview)', 'IA-05': 'partial: mocks only', 'IA-06': 'pending', 'IA-08': 'pending' })[id] ?? 'passed');
    expect(r.notes).toContain('IA-03: passed (keyless preview)');
    expect(r.findings.map((x) => x.pattern)).toEqual(['IA-03 is not passed', 'IA-05 is not passed', 'IA-06 is not passed']);
    for (const bad of ['passed?', 'passed ()', 'passedish', 'passed (a) and partial', 'Passed', 'passed - mostly', '']) {
      const x = run((id) => (id === 'IA-02' ? bad : 'passed'));
      expect(x.findings.map((f) => f.pattern), JSON.stringify(bad)).toEqual(['IA-02 is not passed']);
    }
  });

  const accepted = 'passed (keyless preview)';
  const reason = 'The fixture intentionally covers only the keyless preview.';
  const withWaiver = (status: string, acceptedStatus = accepted, waiverReason = reason) => audit(mkRepo(cleanFiles({
    invariants: (id) => id === 'IA-03' ? status : 'passed',
    submission: { ...FILLED, invariantWaivers: { 'IA-03': { reason: waiverReason, acceptedStatus } } },
  })));

  it('reports an exact-match waiver explicitly instead of reporting an ordinary pass', () => {
    const r = withWaiver(accepted);
    expect(r.passed).toBe(true);
    expect(r.waivers).toEqual([{ id: 'IA-03', reason, status: accepted }]);
    expect(resultLine(r)).toBe('RESULT: PASS WITH OWNER WAIVERS (IA-03)');
    expect(formatReport(r)).toContain(reason);
    expect(resultLine(audit(mkRepo(cleanFiles())))).toBe('RESULT: PASS');
  });

  it.each([
    ['partial: mocks only', 'partial: mocks only', reason], ['pending', 'pending', reason],
    [accepted, 'passed (different scope)', reason], [accepted, accepted, 'Too short.'],
    [accepted, accepted, 'OWNER INPUT REQUIRED: please write a reason here.'],
  ])('refuses a waiver for %s when status or reason is invalid', (status, acceptedStatus, waiverReason) => {
    const r = withWaiver(status, acceptedStatus, waiverReason);
    expect(r.waivers).toEqual([]);
    expect(byId(r, 'g').findings.map((f) => f.pattern)).toEqual(['IA-03 is not passed and its waiver is refused']);
    expect(resultLine(r)).toMatch(/^RESULT: FAIL/);
  });

  it('fails when an invariant row is missing', () => {
    const root = mkRepo({ '.pi/INVARIANTS.md': '| **IA-01** | M1 | x | `c` | `passed` |\n' });
    expect(runInvariantAudit(root).findings.map((x) => x.pattern)).toContain('IA-02 status not found');
  });

  it('parses the real table row shape', () => {
    const m = parseInvariantStatuses('| **IA-05** | M5 | text with `code` inside. | `npm run t` | `partial: x` |\n');
    expect(m.get('IA-05')).toBe('partial: x');
  });
});

// ---------------------------------------------------------------------------------------------
// D5 helpers
// ---------------------------------------------------------------------------------------------

describe('M8 D5: clean-clone rehearsal helpers', () => {
  it('removes provider, key and npm run-context variables, keeps the rest', () => {
    const env = cleanEnv({
      PATH: '/usr/bin',
      HOME: '/h',
      ANTHROPIC_API_KEY: 'x',
      OPENAI_API_KEY: 'x',
      OPENROUTER_API_KEY: 'x',
      REVOLUT_CLIENT: 'x',
      MY_SECRET: 'x',
      GH_TOKEN: 'x',
      POCKETCAP_BFF_PORT: '1',
      VITE_POCKETCAP_BFF: 'mock',
      npm_config_prefix: '/outer',
      npm_lifecycle_script: 'x',
      npm_config_registry: 'https://registry.npmjs.org/',
    });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'PATH', 'npm_config_registry']);
  });

  it('runs every test script except test:submission and prints a table with the commit', () => {
    expect(testScriptNames({ dev: 'a', 'test:m1': 'a', 'test:submission': 'b', 'test:bench': 'c', 'bench:harness': 'd' })).toEqual(['test:m1', 'test:bench']);
    const t = formatTable('abc123', [
      { name: 'npm ci', status: 'pass', seconds: 3.21, tail: '' },
      { name: 'test:m1', status: 'fail', seconds: 1, tail: '' },
      { name: 'test:cash', status: 'skipped', seconds: 0, tail: '' },
    ]);
    expect(t).toContain('abc123');
    expect(t).toContain('FAIL    test:m1');
    expect(t).toContain('RESULT: FAIL (1 failed)');
    expect(formatTable('abc123', [])).toContain('RESULT: FAIL (no steps ran)');
  });
});

// ---------------------------------------------------------------------------------------------
// Part 2: the real repository
// ---------------------------------------------------------------------------------------------

describe('M8 real repository (IA-08)', () => {
  it('the full submission audit passes on this repository (EXPECTED TO FAIL until owner inputs and invariants are done)', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const report = runFullAudit({ repoRoot });
    // The failure list is the assertion message: every finding with check id, file, line and pattern.
    expect(failureSummary(report)).toEqual([]);
    expect(report.passed).toBe(true);
  }, 120_000);
});
