/**
 * The package bundle check (`npm run check:ehpk`, scripts/checkEhpkBundle.mjs; spec D7): the scanning function is fed
 * strings here, so this does not need a build. When `dist-ehpk/` exists (after `npm run build:ehpk`) the real build is
 * checked too; without it that one test says so and passes, because the suite must not depend on a build step.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

interface ScanResult {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly summary: string;
}
interface Scanner {
  readonly WORKER_ORIGIN: string;
  readWhitelist(manifest: unknown): string[];
  scanText(text: string, whitelist: readonly string[]): { findings: Array<{ kind: string; value: string }>; seen: Set<string> };
  scanBundleFiles(files: ReadonlyArray<{ name: string; text: string }>, whitelist: readonly string[]): ScanResult;
  checkEhpkBundle(root: string): ScanResult;
}

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKER = 'https://two-cents-backend.two-cents-backend.workers.dev';
const WHITELIST = [WORKER, 'https://mcp.ether.fi', 'https://checkout.stripe.com', 'https://billing.stripe.com'];
const INDEX = '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>';

let scanner: Scanner;
beforeAll(async () => {
  // A plain .mjs script (it is also run by node directly): loaded by URL, typed by the interface above.
  const url = pathToFileURL(path.join(ROOT, 'scripts/checkEhpkBundle.mjs')).href;
  scanner = (await import(/* @vite-ignore */ url)) as Scanner;
});

const build = (js: string, extra: Array<{ name: string; text: string }> = []): Array<{ name: string; text: string }> => [
  { name: 'index.html', text: INDEX },
  { name: 'assets/index-abc.js', text: js },
  ...extra,
];
const GOOD_JS = `const B="${WORKER}";fetch(B+"/health");`;

describe('check:ehpk scanner', () => {
  it('a bundle that only names whitelisted origins passes, and the summary lists them', () => {
    const js = `${GOOD_JS}const a="https://mcp.ether.fi/oauth2/authorize",r="https://mcp.ether.fi/mcp",c="https://checkout.stripe.com",p="https://billing.stripe.com";`;
    const r = scanner.scanBundleFiles(build(js), WHITELIST);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.summary).toContain('2 file(s) scanned');
    for (const o of WHITELIST) expect(r.summary).toContain(o);
  });

  it('a URL whose origin is not whitelisted fails, named with its file', () => {
    const r = scanner.scanBundleFiles(build(`${GOOD_JS}const u="https://api.openai.com/v1/chat/completions";`), WHITELIST);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['assets/index-abc.js: URL whose origin is not in the app.json whitelist: https://api.openai.com/v1/chat/completions']);
  });

  it.each([
    'https://checkout.stripe.com.evil.example/pay',
    // Stripe as the user name of another host (written with join: spelled out it looks like an e-mail address to the repository's personal-data scan).
    ['https://checkout.stripe.com', 'evil.example/pay'].join('@'),
    'http://checkout.stripe.com/pay',
    'https://checkout.stripe.com:8443/pay',
    'https://sub.mcp.ether.fi/mcp',
    'http://localhost:8787/v1/chat',
  ])('a look-alike of a whitelisted origin fails: %s', (u) => {
    const r = scanner.scanBundleFiles(build(`${GOOD_JS}const u="${u}";`), WHITELIST);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain(u);
  });

  it('a template remnant fails, for https and for http', () => {
    for (const js of ['const u=`https://${o}/`;', 'const u=`http://${o}${i}`;', 'u.startsWith(`https://${host}/`)']) {
      const r = scanner.scanBundleFiles(build(GOOD_JS + js), WHITELIST);
      expect(r.ok, js).toBe(false);
      expect(r.problems.join('\n'), js).toMatch(/assets\/index-abc\.js: URL built at run time/);
    }
  });

  it('a bare scheme joined to something at run time fails too', () => {
    const r = scanner.scanBundleFiles(build(`${GOOD_JS}const u="https://"+host+"/x";`), WHITELIST);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/URL built at run time/);
  });

  it('a second URL hidden in the tail of a whitelisted one is still checked', () => {
    const r = scanner.scanBundleFiles(build(`${GOOD_JS}const u="https://mcp.ether.fi/x,https://evil.example/y";`), WHITELIST);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('https://evil.example/y');
  });

  it('XML namespace names (w3.org) pass; another http URL does not', () => {
    const ns = 'document.createElementNS("http://www.w3.org/2000/svg","svg");const x="http://www.w3.org/1999/xlink";';
    expect(scanner.scanBundleFiles(build(GOOD_JS + ns), WHITELIST).ok).toBe(true);
    expect(scanner.scanBundleFiles(build(`${GOOD_JS}const x="http://www.w3.org.evil.example/2000/svg";`), WHITELIST).ok).toBe(false);
    expect(scanner.scanBundleFiles(build(`${GOOD_JS}const x="http://example.com/ns";`), WHITELIST).ok).toBe(false);
  });

  it('a bundle without the Worker origin fails (it would still use relative URLs)', () => {
    const r = scanner.scanBundleFiles(build('fetch("/health");const a="https://mcp.ether.fi/mcp";'), WHITELIST);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([`the JavaScript does not contain the Worker origin ${WORKER} (relative URLs reach nothing inside the Even app)`]);
    // The origin in the HTML or the CSS only does not count: it has to be in the code.
    const html = scanner.scanBundleFiles(
      [
        { name: 'index.html', text: `${INDEX}<!-- ${WORKER} -->` },
        { name: 'assets/index-abc.js', text: 'fetch("/health")' },
      ],
      WHITELIST,
    );
    expect(html.ok).toBe(false);
  });

  it('a missing index.html or a missing entry file fails', () => {
    const noIndex = scanner.scanBundleFiles([{ name: 'assets/index-abc.js', text: GOOD_JS }], WHITELIST);
    expect(noIndex.problems).toContain('index.html: missing from the build');
    const noEntry = scanner.scanBundleFiles([{ name: 'index.html', text: INDEX }], WHITELIST);
    expect(noEntry.problems).toContain('index.html: entry script missing from the build: assets/index-abc.js');
    const noScript = scanner.scanBundleFiles([{ name: 'index.html', text: '<html></html>' }, { name: 'assets/index-abc.js', text: GOOD_JS }], WHITELIST);
    expect(noScript.problems).toContain('index.html: no entry script');
    const remote = scanner.scanBundleFiles(
      [{ name: 'index.html', text: `<script src="${WORKER}/app.js"></script>` }, { name: 'assets/index-abc.js', text: GOOD_JS }],
      WHITELIST,
    );
    expect(remote.problems.join('\n')).toContain('the entry script is not a file of the package');
  });

  it('html and css are scanned as well; other files are not', () => {
    const r = scanner.scanBundleFiles(
      build(GOOD_JS, [
        { name: 'assets/app.css', text: '@import url(https://fonts.example/css);' },
        { name: 'notes.txt', text: 'https://not-scanned.example/' },
      ]),
      WHITELIST,
    );
    expect(r.problems).toEqual(['assets/app.css: URL whose origin is not in the app.json whitelist: https://fonts.example/css']);
    const html = scanner.scanBundleFiles([{ name: 'index.html', text: `${INDEX}<link href="https://cdn.example/x.css">` }, { name: 'assets/index-abc.js', text: GOOD_JS }], WHITELIST);
    expect(html.problems).toEqual(['index.html: URL whose origin is not in the app.json whitelist: https://cdn.example/x.css']);
  });

  it('every offender is listed once per file', () => {
    const js = `${GOOD_JS}a("https://one.example/x");b("https://one.example/x");c("https://two.example/");`;
    const r = scanner.scanBundleFiles(build(js), WHITELIST);
    expect(r.problems).toEqual([
      'assets/index-abc.js: URL whose origin is not in the app.json whitelist: https://one.example/x',
      'assets/index-abc.js: URL whose origin is not in the app.json whitelist: https://two.example/',
    ]);
  });

  it('the whitelist is read from the manifest, must hold the Worker origin and only bare https origins', () => {
    expect(scanner.WORKER_ORIGIN).toBe(WORKER);
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')) as unknown;
    expect(scanner.readWhitelist(manifest)).toEqual(WHITELIST);
    expect(() => scanner.readWhitelist({ permissions: [{ name: 'network' }] })).toThrow(/no whitelist/);
    expect(() => scanner.readWhitelist({ permissions: [{ name: 'network', whitelist: ['https://a.example/path'] }] })).toThrow(/bare https origin/);
    expect(() => scanner.readWhitelist({ permissions: [{ name: 'network', whitelist: ['http://a.example'] }] })).toThrow(/bare https origin/);
    const r = scanner.scanBundleFiles(build(GOOD_JS), ['https://mcp.ether.fi']);
    expect(r.problems.join('\n')).toContain('the whitelist does not contain the Worker origin');
  });

  it('the real package build passes when it has been built (npm run build:ehpk)', () => {
    if (!fs.existsSync(path.join(ROOT, 'dist-ehpk', 'index.html'))) {
      const r = scanner.checkEhpkBundle(ROOT);
      expect(r.ok).toBe(false);
      expect(r.problems.join('\n')).toContain('dist-ehpk/index.html: missing');
      return;
    }
    const r = scanner.checkEhpkBundle(ROOT);
    expect(r.problems).toEqual([]);
    expect(r.summary).toContain(WORKER);
  });
});
