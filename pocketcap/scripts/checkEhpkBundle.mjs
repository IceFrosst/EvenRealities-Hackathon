// Checks the Even Hub package build (`npm run build:ehpk`, output `dist-ehpk/`) against the manifest (`app.json`)
// before it is packed: the store's bundle scanner rejects a package whose code holds a URL that is not in the network
// whitelist. Run with `npm run check:ehpk`. Exit code 1 lists every finding with its file name.
//
// A finding is:
//   (a) an `http://` or `https://` literal whose origin is not in the whitelist. XML namespace names
//       (`http://www.w3.org/...`, used by createElementNS for SVG) are not network addresses and are allowed;
//   (b) a URL assembled at run time: a template remnant such as `https://${host}` or a bare scheme such as
//       `"https://" + host`, because its origin cannot be checked here (or by the store);
//   (c) the Worker origin missing from the JavaScript: the package would then still use relative URLs, which reach
//       nothing inside the Even app;
//   (d) `dist-ehpk/index.html` or its entry script missing.
//
// `scanBundleFiles` is pure (strings in, findings out) so tests/ehpk.bundle.test.ts can feed it text.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The Two Cents server: the only fetch target, and the first entry of the whitelist. */
export const WORKER_ORIGIN = 'https://two-cents-backend.two-cents-backend.workers.dev';
/** XML namespace names are identifiers, not addresses. */
export const NAMESPACE_PREFIX = 'http://www.w3.org/';
const SCANNED_EXTENSIONS = ['.js', '.html', '.css'];

// A URL literal ends at whitespace, a quote, a backtick, a bracket that cannot be part of it, or a backslash (an escape
// such as \n right after the URL in minified code). The lookahead keeps the matches independent of each other, so a
// second URL inside the tail of the first one is checked as well.
const URL_LITERAL = /(https?:\/\/)(?=([^\s"'`<>\\)]*))/g;

/** The network whitelist of a parsed app.json (throws when the manifest has none or an entry is not a bare https origin). */
export function readWhitelist(manifest) {
  const net = Array.isArray(manifest?.permissions) ? manifest.permissions.find((p) => p?.name === 'network') : undefined;
  const list = net?.whitelist;
  if (!Array.isArray(list) || list.length === 0) throw new Error('app.json: the network permission has no whitelist');
  for (const origin of list) {
    if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || new URL(origin).origin !== origin) {
      throw new Error(`app.json: whitelist entry is not a bare https origin: ${String(origin)}`);
    }
  }
  return list;
}

/**
 * Scans one text. Returns `{ kind, value }` findings (kinds: 'not-whitelisted', 'runtime-url') and the whitelisted
 * origins that were seen.
 */
export function scanText(text, whitelist) {
  const allowed = new Set(whitelist);
  const findings = [];
  const seen = new Set();
  for (const match of text.matchAll(URL_LITERAL)) {
    const rest = match[2];
    const literal = match[1] + rest;
    if (literal.startsWith(NAMESPACE_PREFIX)) continue;
    // Nothing after the scheme (`"https://"+host`), or a template expression anywhere in it: built at run time.
    if (rest === '' || literal.includes('${')) {
      findings.push({ kind: 'runtime-url', value: text.slice(match.index, match.index + Math.max(literal.length, 24)).split('\n')[0] });
      continue;
    }
    let origin = null;
    try {
      origin = new URL(literal).origin;
    } catch {
      origin = null;
    }
    if (origin !== null && allowed.has(origin)) seen.add(origin);
    else findings.push({ kind: 'not-whitelisted', value: literal });
  }
  return { findings, seen };
}

/**
 * Scans a whole build. `files` is `[{ name, text }]` (names relative to the build folder, `/` separators).
 * Returns `{ ok, problems, summary }`; `problems` is one line per finding, each starting with the file name.
 */
export function scanBundleFiles(files, whitelist, options = {}) {
  const workerOrigin = options.workerOrigin ?? WORKER_ORIGIN;
  const problems = [];
  const seenOrigins = new Set();
  let scanned = 0;
  let workerInScript = false;
  if (!whitelist.includes(workerOrigin)) problems.push(`app.json: the whitelist does not contain the Worker origin ${workerOrigin}`);
  for (const file of files) {
    if (!SCANNED_EXTENSIONS.some((ext) => file.name.endsWith(ext))) continue;
    scanned += 1;
    const { findings, seen } = scanText(file.text, whitelist);
    for (const origin of seen) seenOrigins.add(origin);
    if (file.name.endsWith('.js') && seen.has(workerOrigin)) workerInScript = true;
    const unique = new Map();
    for (const f of findings) unique.set(`${f.kind}\n${f.value}`, f);
    for (const f of unique.values()) {
      problems.push(
        f.kind === 'runtime-url'
          ? `${file.name}: URL built at run time (its origin cannot be checked): ${f.value}`
          : `${file.name}: URL whose origin is not in the app.json whitelist: ${f.value}`,
      );
    }
  }
  const index = files.find((f) => f.name === 'index.html');
  if (!index) {
    problems.push('index.html: missing from the build');
  } else {
    const entries = [...index.text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map((m) => m[1].replace(/^\.\//, ''));
    if (entries.length === 0) problems.push('index.html: no entry script');
    for (const entry of entries) {
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(entry)) problems.push(`index.html: the entry script is not a file of the package: ${entry}`);
      else if (!files.some((f) => f.name === entry)) problems.push(`index.html: entry script missing from the build: ${entry}`);
    }
  }
  if (!workerInScript) problems.push(`the JavaScript does not contain the Worker origin ${workerOrigin} (relative URLs reach nothing inside the Even app)`);
  return {
    ok: problems.length === 0,
    problems,
    summary: `${scanned} file(s) scanned; origins found: ${[...seenOrigins].sort().join(', ') || 'none'}`,
  };
}

function readBuild(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (SCANNED_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
        out.push({ name: path.relative(dir, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') });
      }
    }
  };
  walk(dir);
  return out;
}

/** Reads `<root>/app.json` and `<root>/dist-ehpk` and scans them. */
export function checkEhpkBundle(root) {
  const dist = path.join(root, 'dist-ehpk');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    return { ok: false, problems: ['dist-ehpk/index.html: missing (run `npm run build:ehpk` first)'], summary: '' };
  }
  const whitelist = readWhitelist(JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')));
  return scanBundleFiles(readBuild(dist), whitelist);
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let result;
  try {
    result = checkEhpkBundle(root);
  } catch (e) {
    result = { ok: false, problems: [e instanceof Error ? e.message : String(e)], summary: '' };
  }
  if (result.ok) {
    console.log(`check:ehpk OK: ${result.summary}`);
  } else {
    console.error(`check:ehpk FAILED (${result.problems.length}):`);
    for (const p of result.problems) console.error(`  - ${p}`);
    process.exitCode = 1;
  }
}
