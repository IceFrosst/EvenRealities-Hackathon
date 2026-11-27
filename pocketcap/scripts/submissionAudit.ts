/**
 * M8 / IA-08 submission audit. Pure functions plus a small CLI that prints a checklist.
 *
 *   npm --prefix pocketcap run audit:submission                  # run all checks, exit 1 on any failure
 *   npm --prefix pocketcap run audit:submission -- --write-readme # regenerate the generated README blocks
 *
 * Checks (each is reported separately):
 *   a secret scan        b personal-data / machine-detail scan   c live-bank guard
 *   d keyless-default guard (built dist)   e claims audit   f disclosure audit   g invariant audit
 *
 * HONESTY RULE: the audit exists so that a submission cannot look more finished or more verified
 * than it is. It fails while anything the owner must supply is missing or is a placeholder.
 * Nothing here invents owner facts. Findings name file, line and pattern, never the matched value.
 * When in doubt a check fails and says why.
 *
 * WHAT IT CANNOT KNOW: it cannot tell who edited submission.json. `confirmedByOwner`, the sign-off
 * time and any invariant waiver are claims by whoever filled the file.
 * Uses the project's existing TypeScript parser; no dependency on src/.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

export interface Finding {
  readonly file: string;
  readonly line?: number;
  readonly pattern: string;
  readonly detail?: string;
}

export interface CheckResult {
  readonly id: 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';
  readonly title: string;
  readonly passed: boolean;
  readonly findings: readonly Finding[];
  /** Plain-language notes that are not failures (counts, scope). */
  readonly notes: readonly string[];
}

/** An owner waiver that was applied to an invariant status (printed in the result). */
export interface AppliedWaiver {
  readonly id: string;
  readonly status: string;
  readonly reason: string;
}

export interface AuditReport {
  readonly checks: readonly CheckResult[];
  /**
   * Whole-repo passes for a and b. They never decide `passed`, except that with
   * submissionScope 'whole_repo' the whole-repo scans ARE checks a and b and this list is empty.
   */
  readonly informational: readonly CheckResult[];
  /** Waivers that turned an invariant into an accepted pass. Non-empty means "PASS WITH OWNER WAIVERS". */
  readonly waivers: readonly AppliedWaiver[];
  /** The scope the owner declared in submission.json (null while undecided). */
  readonly scope: 'whole_repo' | 'pocketcap_only' | null;
  readonly passed: boolean;
}

export interface AuditOptions {
  readonly repoRoot: string;
  /** Clock for the sign-off date check (ms since epoch). Default: Date.now(). */
  readonly now?: number;
  /** Names that must not appear in tracked files. Default: the OS user name and host name. */
  readonly identities?: readonly string[];
  readonly secretAllowlist?: readonly AllowEntry[];
  readonly personalAllowlist?: readonly AllowEntry[];
}

export interface AllowEntry {
  /** Repo-relative posix path, exact. */
  readonly file: string;
  /** The matched text. */
  readonly string: string;
  /** Only 'exact' exists: the matched text must equal `string`. Prefix or substring matching would hide real secrets. */
  readonly mode: 'exact';
  readonly reason: string;
}

export type ClaimStatus = 'tested' | 'mock_only' | 'harness_only' | 'not_verified' | 'not_in_build';
export const CLAIM_STATUSES: readonly ClaimStatus[] = ['tested', 'mock_only', 'harness_only', 'not_verified', 'not_in_build'];

export interface ClaimEvidence {
  readonly file: string;
  readonly testName: string;
}

export interface Claim {
  readonly id: string;
  readonly text: string;
  readonly status: ClaimStatus;
  readonly evidence?: readonly ClaimEvidence[];
}

export interface Submission {
  readonly productName: string | null;
  readonly priorWorkDisclosure: string | null;
  readonly aiAssistedCodingDisclosure: { readonly text: string | null; readonly confirmedByOwner: boolean };
  readonly demoVideoUrl: string | null;
  readonly licence: string | null;
  readonly publicRepoUrl: string | null;
  readonly submissionScope: 'whole_repo' | 'pocketcap_only' | null;
  readonly ownerConfirmedAtIso: string | null;
  /** Explicit owner waivers, keyed by invariant id IA-01..IA-07. `{}` means none. */
  readonly invariantWaivers: Readonly<Record<string, InvariantWaiver>>;
}

export interface InvariantWaiver {
  readonly reason: string;
  /** The exact status string being waived (it must start with "passed ("). */
  readonly acceptedStatus: string;
}

// ---------------------------------------------------------------------------------------------
// Allowlists (explicit; every entry says why)
// ---------------------------------------------------------------------------------------------

/**
 * The mock placeholder key prefix. It is used by the keyless-dist guard (it must never reach dist).
 * It is NOT allowlisted for the secret scan: no secret pattern triggers on the real literals in
 * src/bff/mockUpstream.ts or tests/m5.speech.test.ts (22 characters, no digits, no `Bearer` text),
 * so there is nothing to excuse. An allowlist entry must be an EXACT literal that a pattern really
 * matches; a prefix or `contains` entry would hide a real secret placed next to the placeholder.
 */
export const MOCK_KEY_PLACEHOLDER = 'mock-key-not-a-secret-';

/**
 * Secret allowlist: exact file + exact matched text + reason. Empty on purpose: every entry that
 * existed before could not be triggered by any pattern, so it only widened the hole. Add an entry
 * only after a real false positive, with the exact matched text and a reason it is safe.
 */
export const DEFAULT_SECRET_ALLOWLIST: readonly AllowEntry[] = [];

/**
 * Personal-data allowlist: exact file + exact string + reason. Only fixtures that intentionally
 * hold an IBAN-like or name-like string for a rejection test belong here.
 */
export const DEFAULT_PERSONAL_ALLOWLIST: readonly AllowEntry[] = [
  {
    file: 'pocketcap/tests/m5.integration.test.ts',
    string: ['DE00', '0000', '0000', '0000', '0000', '00'].join(''), // assembled so this file holds no IBAN-shaped literal
    mode: 'exact',
    reason:
      'all-zero IBAN-shaped placeholder (not a real account) planted on purpose to prove the BFF rejects an iban field with 400; appears at two lines (top level and inside facts)',
  },
];

// ---------------------------------------------------------------------------------------------
// File listing and line scanning
// ---------------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|woff2?|ttf|otf|pdf|zip|gz|ehpk)$/i;
const MAX_BYTES = 4 * 1024 * 1024;

function walk(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const r = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(root, r));
    else out.push(r);
  }
  return out;
}

function isGitRepo(root: string): boolean {
  return fs.existsSync(path.join(root, '.git'));
}

/**
 * Tracked files of the repo (git ls-files). `includeUntracked` also lists files that are not yet
 * tracked and not ignored, so that new work is scanned before it is committed. Without a .git
 * folder (unit-test fixtures) every file outside node_modules/dist/.git is listed.
 */
export function listFiles(root: string, includeUntracked: boolean): string[] {
  let files: string[];
  if (isGitRepo(root)) {
    const args = ['-C', root, 'ls-files', '-z'];
    if (includeUntracked) args.push('--cached', '--others', '--exclude-standard');
    files = execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  } else {
    files = walk(root);
  }
  return [...new Set(files)].filter((f) => fs.existsSync(path.join(root, f))).sort();
}

export function scopeFiles(root: string, scope: 'pocketcap' | 'repo', includeUntracked: boolean): string[] {
  const all = listFiles(root, includeUntracked);
  if (scope === 'repo') return all;
  return all.filter((f) => f.startsWith('pocketcap/') || f === 'SPEC.md');
}

export function readText(root: string, rel: string): string | null {
  if (BINARY_EXT.test(rel)) return null;
  const full = path.join(root, rel);
  const st = fs.statSync(full);
  if (!st.isFile() || st.size > MAX_BYTES) return null;
  const buf = fs.readFileSync(full);
  if (buf.includes(0)) return null;
  return buf.toString('utf8');
}

interface LinePattern {
  readonly name: string;
  readonly regex: RegExp;
  /** Extra filter on a match (return false to ignore it). */
  readonly accept?: (m: RegExpExecArray, line: string) => boolean;
}

interface RawHit {
  readonly file: string;
  readonly line: number;
  readonly pattern: string;
  readonly matched: string;
}

function scanText(file: string, text: string, patterns: readonly LinePattern[]): RawHit[] {
  const hits: RawHit[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const p of patterns) {
      const re = new RegExp(p.regex.source, p.regex.flags.includes('g') ? p.regex.flags : `${p.regex.flags}g`);
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        if (m[0] === '') {
          re.lastIndex += 1;
          continue;
        }
        if (p.accept && !p.accept(m, line)) continue;
        hits.push({ file, line: i + 1, pattern: p.name, matched: m[0] });
      }
    }
  });
  return hits;
}

function allowed(hit: RawHit, allow: readonly AllowEntry[]): boolean {
  return allow.some((a) => a.file === hit.file && a.mode === 'exact' && hit.matched === a.string);
}

function toFinding(h: RawHit): Finding {
  return { file: h.file, line: h.line, pattern: h.pattern };
}

export function shannonEntropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

// ---------------------------------------------------------------------------------------------
// a. Secret scan
// ---------------------------------------------------------------------------------------------

export const SECRET_PATTERNS: readonly LinePattern[] = [
  { name: 'Anthropic key shape (sk-ant-)', regex: /sk-ant-[A-Za-z0-9_-]{10,}/ },
  { name: 'OpenAI project key shape (sk-proj-)', regex: /sk-proj-[A-Za-z0-9_-]{10,}/ },
  { name: 'OpenRouter key shape (sk-or-)', regex: /sk-or-[A-Za-z0-9_-]{10,}/ },
  { name: 'Generic sk- key shape', regex: /(?<![A-Za-z0-9])sk-(?!ant-|proj-|or-)[A-Za-z0-9_-]{20,}/ },
  { name: 'Bearer token', regex: /Bearer\s+[A-Za-z0-9._~+/-]{20,}=*/ },
  { name: 'Private key block', regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/ },
  { name: 'AWS access key id', regex: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { name: 'GCP API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'GCP service-account file', regex: /"type"\s*:\s*"service_account"/ },
  { name: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: 'GitHub fine-grained token', regex: /\bgithub_pat_[A-Za-z0-9_]{22,}/ },
  { name: 'PGP private key block', regex: /-----BEGIN[ ]PGP PRIVATE KEY BLOCK-----/ },
  // Raw JSON Web Token: header.payload.signature, header and payload both base64url JSON ("eyJ").
  { name: 'JSON Web Token', regex: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  {
    name: 'Credentials inside a URL (user:password@host)',
    regex: /\b[a-z][a-z0-9+.-]{1,15}:\/\/([^\s/:@'"`<>()]+):([^\s/@'"`<>()]{3,})@[^\s'"`<>/]+/i,
    // Template or placeholder text such as ${user}:${pass}@host or <user>:<pass>@host is not a credential.
    accept: (m) => !/[${}<>*%[\]]/.test(`${m[1] ?? ''}${m[2] ?? ''}`),
  },
  {
    name: 'Secret in a URL query parameter',
    regex: /[?&](?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|id[_-]?token|refresh[_-]?token|token|client[_-]?secret|secret|password|passwd|pwd|key)=([^\s&#'"`<>()]{8,})/i,
    accept: (m) => {
      const v = m[1] ?? '';
      if (/^[${<%[]/.test(v) || v.includes('${')) return false;
      return v.length >= 16 || (/[0-9]/.test(v) && /[A-Za-z]/.test(v));
    },
  },
  {
    // Env style: NAME_KEY=value, export API_SECRET=value, TOKEN = value (no quotes). Upper-case names only,
    // so ordinary code such as `const apiKey = readKey()` is not a hit.
    name: 'Unquoted value assigned to KEY/SECRET/TOKEN/PASSWORD name (env style)',
    regex: /(?<![A-Za-z0-9_])(?:[A-Z][A-Z0-9_]*)?(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*[ \t]*=(?!=)[ \t]*([^\s'"`#,;(){}<>$%[\]]{12,})/,
    accept: (m) => {
      const v = m[1] ?? '';
      if (/^(?:your|change|example|placeholder|dummy|xxxx|process\.|import\.)/i.test(v)) return false;
      return /[0-9]/.test(v) && /[A-Za-z]/.test(v) && shannonEntropy(v) >= 3.0;
    },
  },
  {
    name: 'High-entropy value assigned to key/secret/token/password name',
    regex: /[A-Za-z0-9_.-]*(?:key|secret|token|password)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']([A-Za-z0-9+/_=-]{24,})["']/i,
    accept: (m) => {
      const v = m[1] ?? '';
      return /[0-9]/.test(v) && /[A-Za-z]/.test(v) && shannonEntropy(v) >= 3.5;
    },
  },
];

/** Hits for the `.env` file rule: any `.env` or `.env.*` file except `.env.example`. */
export function isEnvFile(rel: string): boolean {
  const base = rel.split('/').pop() ?? '';
  return (base === '.env' || base === '.envrc' || base.startsWith('.env.')) && base !== '.env.example';
}

export function runSecretScan(
  root: string,
  files: readonly string[],
  allowlist: readonly AllowEntry[] = DEFAULT_SECRET_ALLOWLIST,
): Finding[] {
  const findings: Finding[] = [];
  for (const f of files) {
    if (isEnvFile(f)) findings.push({ file: f, pattern: '.env file is tracked' });
    const text = readText(root, f);
    if (text === null) continue;
    for (const h of scanText(f, text, SECRET_PATTERNS)) {
      if (!allowed(h, allowlist)) findings.push(toFinding(h));
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// b. Personal data and machine details
// ---------------------------------------------------------------------------------------------

/** Private project folders that are known to be referenced from this repo (name parts joined at runtime). */
const KNOWN_PRIVATE_PROJECTS: readonly string[] = [['BS', 'PROOF'].join('-')];

const COMMON_NAMES = new Set(['root', 'user', 'admin', 'localhost', 'runner', 'ubuntu', 'node', 'test', 'dev']);

export function defaultIdentities(): string[] {
  const out: string[] = [];
  try {
    out.push(os.userInfo().username);
  } catch {
    /* no passwd entry */
  }
  out.push(os.hostname());
  return out.filter((n) => n.length >= 3 && !COMMON_NAMES.has(n.toLowerCase()));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function personalPatterns(identities: readonly string[]): LinePattern[] {
  const pats: LinePattern[] = [
    { name: 'e-mail address', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/ },
    { name: 'phone number (international)', regex: /(?<![\w.])\+\d{1,3}[ -]?\(?\d{1,4}\)?(?:[ -]?\d{2,4}){2,4}(?![\w])/ },
    { name: 'phone number (grouped digits)', regex: /(?<![\w.])(?:\(\d{3}\)\s?|\d{3}[-. ])\d{3}[-. ]\d{4}(?![\w])/ },
    { name: 'IBAN-shaped string', regex: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/ },
    { name: 'absolute home-directory path (/home)', regex: /\/home\/[A-Za-z0-9._-]+/ },
    { name: 'absolute home-directory path (/Users)', regex: /\/Users\/[A-Za-z0-9._-]+/ },
    { name: 'absolute home-directory path (Windows)', regex: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/ },
    {
      name: 'path under the home directory (outside this repo)',
      regex: /(?:\$\{process\.env\.HOME\}|\$\{HOME\}|\$HOME|~)\/[A-Za-z0-9._/-]+/,
    },
    { name: 'sibling project folder reference', regex: /\bProjects\/[A-Za-z0-9._-]+/ },
    { name: 'machine host name (.local/.lan/.internal)', regex: /\b[a-z0-9-]+\.(?:local|lan|internal|home\.arpa)\b/i, accept: (m) => m[0].toLowerCase() !== 'env.local' },
  ];
  for (const p of KNOWN_PRIVATE_PROJECTS) {
    pats.push({ name: 'reference to another private project', regex: new RegExp(escapeRe(p), 'i') });
  }
  for (const id of identities) {
    pats.push({
      name: 'local user name or host name',
      regex: new RegExp(`(?<![A-Za-z0-9])${escapeRe(id)}(?![A-Za-z0-9])`, 'i'),
    });
  }
  return pats;
}

export function runPersonalScan(
  root: string,
  files: readonly string[],
  identities: readonly string[],
  allowlist: readonly AllowEntry[] = DEFAULT_PERSONAL_ALLOWLIST,
): Finding[] {
  const pats = personalPatterns(identities);
  const findings: Finding[] = [];
  for (const f of files) {
    const text = readText(root, f);
    if (text === null) continue;
    for (const h of scanText(f, text, pats)) {
      if (!allowed(h, allowlist)) findings.push(toFinding(h));
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// c. Live-bank guard
// ---------------------------------------------------------------------------------------------

const BANK_NAMES = 'revolut|plaid|truelayer|gocardless|nordigen|yapily|saltedge|tink|openbanking|open-banking|enablebanking|finapi|bunq|monzo';

export const BANK_PATTERNS: readonly LinePattern[] = [
  {
    name: 'bank / open-banking host',
    regex: new RegExp(`[a-z0-9-]*(?:${BANK_NAMES})[a-z0-9.-]*\\.(?:com|co|io|eu|org|net|uk|app|dev|de|fr|lt)\\b`, 'i'),
  },
  {
    name: 'bank / open-banking SDK import',
    regex: new RegExp(`(?:from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*)['"][^'"]*(?:${BANK_NAMES})[^'"]*['"]`, 'i'),
  },
  {
    name: 'bank / open-banking env name',
    regex: /\b(?:REVOLUT|PLAID|TRUELAYER|GOCARDLESS|NORDIGEN|YAPILY|SALTEDGE|TINK|OPENBANKING|OPEN_BANKING|ENABLEBANKING|FINAPI|BUNQ|MONZO)_[A-Z0-9_]+/,
  },
  { name: 'bank / open-banking endpoint', regex: /\/(?:open-banking|openbanking|psd2|aisp|pisp)\//i },
];

/** Plain-word mentions (informational only, they never fail the guard). */
const BANK_WORD = new RegExp(`\\b(?:${BANK_NAMES})\\b`, 'i');

const ALLOWED_DATA_MODES = ['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'];

export function readDataModes(root: string): string[] | null {
  const p = path.join(root, 'pocketcap/src/contracts/snapshot.ts');
  if (!fs.existsSync(p)) return null;
  const m = /DATA_MODES\s*=\s*\[([^\]]*)\]/.exec(fs.readFileSync(p, 'utf8'));
  if (!m) return null;
  return [...(m[1] ?? '').matchAll(/['"]([A-Za-z0-9_]+)['"]/g)].map((x) => x[1] ?? '');
}

function distFiles(root: string): string[] {
  const dist = path.join(root, 'pocketcap/dist');
  if (!fs.existsSync(dist)) return [];
  return walk(dist).map((f) => `pocketcap/dist/${f}`);
}

/** Sources whose change means the built dist is out of date. */
const DIST_SOURCE_FILES = ['index.html', 'vite.config.ts', 'package.json', 'tsconfig.json'];

export interface DistState {
  readonly files: string[];
  readonly findings: Finding[];
  readonly notes: string[];
}

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * Is pocketcap/dist present, non-empty and at least as new as its sources? The checks that read
 * dist (c and d) are only worth anything if dist was built from the current source, so a missing,
 * empty or stale dist FAILS instead of being trusted.
 */
export function inspectDist(root: string): DistState {
  const files = distFiles(root);
  const findings: Finding[] = [];
  const notes: string[] = [];
  if (files.length === 0) {
    findings.push({ file: 'pocketcap/dist', pattern: 'built dist is missing or empty (run the build first, with VITE_POCKETCAP_BFF unset)' });
    return { files, findings, notes: ['0 dist files scanned'] };
  }
  let newestSrc: { rel: string; ms: number } | null = null;
  const srcRels = [
    ...(fs.existsSync(path.join(root, 'pocketcap/src')) ? walk(root, 'pocketcap/src') : []),
    ...DIST_SOURCE_FILES.map((f) => `pocketcap/${f}`).filter((f) => fs.existsSync(path.join(root, f))),
  ];
  for (const rel of srcRels) {
    const ms = fs.statSync(path.join(root, rel)).mtimeMs;
    if (newestSrc === null || ms > newestSrc.ms) newestSrc = { rel, ms };
  }
  const oldestDist = Math.min(...files.map((f) => fs.statSync(path.join(root, f)).mtimeMs));
  if (newestSrc === null) {
    findings.push({ file: 'pocketcap/src', pattern: 'no source files found to compare the built dist against' });
  } else if (newestSrc.ms > oldestDist) {
    findings.push({
      file: newestSrc.rel,
      pattern: 'built dist is stale (older than its sources; rebuild with VITE_POCKETCAP_BFF unset)',
      detail: `newest source ${iso(newestSrc.ms)}, oldest dist file ${iso(oldestDist)}`,
    });
  }
  notes.push(`${files.length} dist files scanned (oldest ${iso(oldestDist)}${newestSrc ? `; newest source ${newestSrc.rel} ${iso(newestSrc.ms)}` : ''})`);
  return { files, findings, notes };
}

export const README_NO_LIVE_BANK = /Live Revolut and real bank data are not in this build/i;

export function runBankGuard(root: string, readme: string | null): { findings: Finding[]; notes: string[] } {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const scanDirs = ['pocketcap/src', 'pocketcap/scripts'];
  const files: string[] = [];
  for (const d of scanDirs) {
    if (fs.existsSync(path.join(root, d))) files.push(...walk(root, d));
  }
  const distState = inspectDist(root);
  const dist = distState.files;
  findings.push(...distState.findings);
  notes.push(...distState.notes);
  const wordMentions: string[] = [];
  for (const f of [...files, ...dist]) {
    if (/pocketcap\/scripts\/submissionAudit\.ts$/.test(f)) continue; // the guard's own pattern list
    const text = readText(root, f);
    if (text === null) continue;
    for (const h of scanText(f, text, BANK_PATTERNS)) findings.push(toFinding(h));
    text.split(/\r?\n/).forEach((l, i) => {
      if (BANK_WORD.test(l)) wordMentions.push(`${f}:${i + 1}`);
    });
  }
  if (wordMentions.length > 0) notes.push(`plain-word bank mentions (not hosts, imports, env names or endpoints): ${wordMentions.length}`);
  const modes = readDataModes(root);
  if (modes === null) {
    findings.push({ file: 'pocketcap/src/contracts/snapshot.ts', pattern: 'DATA_MODES not found' });
  } else {
    for (const m of modes) {
      if (!ALLOWED_DATA_MODES.includes(m)) findings.push({ file: 'pocketcap/src/contracts/snapshot.ts', pattern: `data mode is not synthetic or keyless fixture: ${m}` });
    }
    notes.push(`data modes: ${modes.join(', ')}`);
  }
  if (readme === null) findings.push({ file: 'pocketcap/README.md', pattern: 'README is missing' });
  else if (!README_NO_LIVE_BANK.test(readme)) {
    findings.push({ file: 'pocketcap/README.md', pattern: 'README does not say live bank data is not in this build' });
  }
  return { findings, notes };
}

// ---------------------------------------------------------------------------------------------
// d. Keyless-default guard (built dist, flag unset)
// ---------------------------------------------------------------------------------------------

/** Same needles as the existing dist assertions (m5.integration, m5.proxy), plus the /v1 prefix. */
export const KEYLESS_DIST_FORBIDDEN: readonly string[] = [
  '/v1',
  // (the speech consent header is NOT listed: the hosted build sends it with the user's own key to /v1/stt)
  'credentials:"omit"',
  'credentials: "omit"',
  'api.anthropic.com',
  'api.openai.com',
  'openrouter.ai',
  '/v1/audio/transcriptions',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'mock-key',
  MOCK_KEY_PLACEHOLDER,
  'mock_http_error',
  'mock malformed shape',
  'mock_unauthorized_or_bad_request',
  'mock upstream: URL not allowed',
  'route: holding off on',
];

export const MOCK_MODE_DIST_PATTERN = 'dist looks like a mock-mode build (it contains a "/v1" path): rebuild with VITE_POCKETCAP_BFF unset';

export function runKeylessGuard(root: string): { findings: Finding[]; notes: string[] } {
  const state = inspectDist(root);
  const findings: Finding[] = [...state.findings];
  const notes: string[] = [...state.notes];
  const dist = state.files.filter((f) => /\.(js|mjs|html|css|json|map)$/.test(f));
  for (const f of dist) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    for (const needle of KEYLESS_DIST_FORBIDDEN) {
      if (!text.includes(needle)) continue;
      findings.push(
        needle === '/v1'
          ? { file: f, pattern: MOCK_MODE_DIST_PATTERN }
          : { file: f, pattern: `dist contains forbidden text: ${JSON.stringify(needle)}` },
      );
    }
  }
  return { findings, notes };
}

// ---------------------------------------------------------------------------------------------
// Claims register, README rendering and parsing
// ---------------------------------------------------------------------------------------------

export const STATUS_GROUPS: ReadonlyArray<{ readonly heading: string; readonly statuses: readonly ClaimStatus[] }> = [
  { heading: 'Works and is tested', statuses: ['tested'] },
  { heading: 'Works only against mocks or in the harness', statuses: ['mock_only', 'harness_only'] },
  { heading: 'Not verified / not in this build', statuses: ['not_verified', 'not_in_build'] },
];

const EVIDENCE_STATUSES: readonly ClaimStatus[] = ['tested', 'mock_only', 'harness_only'];
const CLAIM_KEYS = ['id', 'text', 'status', 'evidence'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Schema check for claims.json. Returns problems (empty = valid). */
export function validateClaims(raw: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(raw) || !Array.isArray(raw.claims)) return ['claims.json must be an object with a "claims" array'];
  for (const k of Object.keys(raw)) if (k !== 'claims' && k !== 'note') problems.push(`unknown top-level key: ${k}`);
  const seen = new Set<string>();
  raw.claims.forEach((c: unknown, i: number) => {
    const where = `claims[${i}]`;
    if (!isRecord(c)) {
      problems.push(`${where} must be an object`);
      return;
    }
    for (const k of Object.keys(c)) if (!CLAIM_KEYS.includes(k)) problems.push(`${where}: unknown key ${k}`);
    if (typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(c.id)) problems.push(`${where}: id must be a kebab-case string`);
    else if (seen.has(c.id)) problems.push(`${where}: duplicate id ${c.id}`);
    else seen.add(c.id);
    if (typeof c.text !== 'string' || c.text.trim() === '' || /[\r\n]/.test(c.text)) problems.push(`${where}: text must be one plain line`);
    if (typeof c.status !== 'string' || !(CLAIM_STATUSES as readonly string[]).includes(c.status)) {
      problems.push(`${where}: status must be one of ${CLAIM_STATUSES.join(', ')}`);
      return;
    }
    const needs = EVIDENCE_STATUSES.includes(c.status as ClaimStatus);
    const ev = c.evidence;
    if (needs) {
      if (!Array.isArray(ev) || ev.length === 0) problems.push(`${where} (${String(c.id)}): status ${c.status} needs a non-empty evidence list`);
    } else if (ev !== undefined && !(Array.isArray(ev) && ev.length === 0)) {
      problems.push(`${where} (${String(c.id)}): status ${c.status} must not carry evidence`);
    }
    if (Array.isArray(ev)) {
      ev.forEach((e: unknown, j: number) => {
        if (!isRecord(e)) {
          problems.push(`${where}.evidence[${j}] must be an object`);
          return;
        }
        for (const k of Object.keys(e)) if (k !== 'file' && k !== 'testName') problems.push(`${where}.evidence[${j}]: unknown key ${k}`);
        if (typeof e.file !== 'string' || e.file === '') problems.push(`${where}.evidence[${j}]: file must be a string`);
        if (typeof e.testName !== 'string' || e.testName === '') problems.push(`${where}.evidence[${j}]: testName must be a string`);
      });
    }
  });
  return problems;
}

/** Describe modifiers after which the suite's tests do not (or may not) run. */
const DISABLED_SUITE_MODIFIERS = new Set(['skip', 'todo', 'fails', 'skipIf', 'runIf', 'only']);

/**
 * Names of vitest tests that really run: the first string literal of `it(` / `test(` and of
 * `it.each(table)(` / `test.each(table)(`, outside comments and strings. Never `.skip`, `.todo`,
 * `.fails`, `.skipIf`, `.runIf`, `.only`, never a `describe` name, and never a test inside a skipped
 * describe. A file that uses `.only` anywhere yields no names (it would silence its other tests).
 */
export function extractVitestNames(source: string): Set<string> {
  const tree = ts.createSourceFile('evidence.test.ts', source, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  let focused = false;
  function visit(node: ts.Node, disabled = false): void {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'only') {
      let base: ts.Expression = node.expression;
      while (ts.isPropertyAccessExpression(base) || ts.isCallExpression(base)) base = base.expression;
      if (ts.isIdentifier(base) && ['it', 'test', 'describe'].includes(base.text)) focused = true;
    }
    if (ts.isCallExpression(node)) {
      let callee = node.expression;
      const mods: string[] = [];
      while (ts.isCallExpression(callee) || ts.isPropertyAccessExpression(callee) || ts.isTaggedTemplateExpression(callee)) {
        if (ts.isPropertyAccessExpression(callee)) {
          mods.unshift(callee.name.text);
          callee = callee.expression;
        } else if (ts.isTaggedTemplateExpression(callee)) {
          callee = callee.tag;
        } else {
          callee = callee.expression;
        }
      }
      if (ts.isIdentifier(callee)) {
        if (callee.text === 'describe' && mods.some((m) => DISABLED_SUITE_MODIFIERS.has(m))) disabled = true;
        if (!disabled && ['test', 'it'].includes(callee.text) && node.arguments.length >= 2) {
          const direct = ts.isIdentifier(node.expression);
          const builder = node.expression;
          const table = ts.isCallExpression(builder) ? builder.expression : ts.isTaggedTemplateExpression(builder) ? builder.tag : undefined;
          const each = table !== undefined && ts.isPropertyAccessExpression(table) && ts.isIdentifier(table.expression) && table.name.text === 'each';
          const title = node.arguments[0];
          if ((direct || each) && title && ts.isStringLiteralLike(title)) names.add(title.text);
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, disabled));
  }
  visit(tree);
  return focused ? new Set() : names;
}

/**
 * Names of browser-script checks: the first argument of a real `check(` call outside comments.
 * That argument is either a string literal or a one-call wrapper around one, such as `p('name')`.
 * Other strings on the line (selectors, details) are not names.
 */
export function extractBrowserCheckNames(source: string): Set<string> {
  const tree = ts.createSourceFile('evidence.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'check' && node.arguments.length >= 2) {
      let title = node.arguments[0];
      if (title && ts.isCallExpression(title) && ts.isIdentifier(title.expression) && title.expression.text === 'p' && title.arguments.length === 1) {
        title = title.arguments[0];
      }
      if (title && ts.isStringLiteralLike(title)) names.add(title.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return names;
}

export function readClaims(pocketcapDir: string): { claims: Claim[]; problems: string[] } {
  const p = path.join(pocketcapDir, 'claims.json');
  if (!fs.existsSync(p)) return { claims: [], problems: ['pocketcap/claims.json is missing'] };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return { claims: [], problems: [`claims.json is not valid JSON: ${(e as Error).message}`] };
  }
  const problems = validateClaims(raw);
  const claims = problems.length === 0 ? ((raw as { claims: Claim[] }).claims) : [];
  return { claims, problems };
}

function mdEscape(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export function renderStatusBlock(claims: readonly Claim[]): string {
  const out: string[] = [
    '<!-- status:begin (generated from claims.json; run `npm --prefix pocketcap run audit:submission -- --write-readme`) -->',
  ];
  for (const g of STATUS_GROUPS) {
    out.push(`### ${g.heading}`, '');
    const rows = claims.filter((c) => g.statuses.includes(c.status));
    if (rows.length === 0) out.push('- (none)');
    for (const c of rows) out.push(`- \`${c.id}\`: ${mdEscape(c.text)}`);
    out.push('');
  }
  out.push('<!-- status:end -->');
  return out.join('\n');
}

export const SUBMISSION_KEYS = [
  'productName',
  'priorWorkDisclosure',
  'aiAssistedCodingDisclosure',
  'demoVideoUrl',
  'licence',
  'publicRepoUrl',
  'submissionScope',
  'ownerConfirmedAtIso',
  'invariantWaivers',
] as const;

const NEEDED = (field: string): string => `OWNER INPUT REQUIRED: ${field}`;

function waiverLines(s: Submission): string[] {
  const ids = Object.keys(s.invariantWaivers).sort();
  if (ids.length === 0) return ['- Invariant waivers: none'];
  return [
    '- Invariant waivers (written by the owner; each waives one exact status):',
    ...ids.map((id) => `  - ${id}: ${mdEscape(s.invariantWaivers[id]?.reason ?? '')} (waived status: ${mdEscape(s.invariantWaivers[id]?.acceptedStatus ?? '')})`),
  ];
}

export function renderDisclosureBlock(s: Submission): string {
  const val = (field: string, v: string | null): string => (v === null || v.trim() === '' ? NEEDED(field) : mdEscape(v));
  const out: string[] = [
    '<!-- disclosures:begin (rendered from submission.json; run `npm --prefix pocketcap run audit:submission -- --write-readme`) -->',
    '### Prior work',
    '',
    val('priorWorkDisclosure', s.priorWorkDisclosure),
    '',
    '### AI-assisted coding',
    '',
    val('aiAssistedCodingDisclosure', s.aiAssistedCodingDisclosure.text),
  ];
  if (!s.aiAssistedCodingDisclosure.confirmedByOwner) out.push('', NEEDED('aiAssistedCodingDisclosure.confirmedByOwner'));
  out.push(
    '',
    '### Submission details',
    '',
    `- Product name: ${val('productName', s.productName)}`,
    `- Demo video: ${val('demoVideoUrl', s.demoVideoUrl)}`,
    `- Licence: ${val('licence', s.licence)}`,
    `- Public repository: ${val('publicRepoUrl', s.publicRepoUrl)}`,
    `- Submission scope: ${val('submissionScope', s.submissionScope)}`,
    `- Owner confirmed at: ${val('ownerConfirmedAtIso', s.ownerConfirmedAtIso)}`,
    ...waiverLines(s),
    '<!-- disclosures:end -->',
  );
  return out.join('\n');
}

const STATUS_BLOCK_RE = /<!-- status:begin[^>]*-->[\s\S]*?<!-- status:end -->/;
const DISCLOSURE_BLOCK_RE = /<!-- disclosures:begin[^>]*-->[\s\S]*?<!-- disclosures:end -->/;

export function applyGeneratedBlocks(readme: string, claims: readonly Claim[], s: Submission): string {
  return readme
    .replace(STATUS_BLOCK_RE, () => renderStatusBlock(claims))
    .replace(DISCLOSURE_BLOCK_RE, () => renderDisclosureBlock(s));
}

export function parseStatusLists(readme: string): Map<string, Array<{ id: string; text: string }>> | null {
  const m = STATUS_BLOCK_RE.exec(readme);
  if (!m) return null;
  const lists = new Map<string, Array<{ id: string; text: string }>>();
  let current: string | null = null;
  for (const line of m[0].split(/\r?\n/)) {
    const h = /^### (.+)$/.exec(line);
    if (h) {
      current = (h[1] ?? '').trim();
      lists.set(current, []);
      continue;
    }
    const item = /^- `([^`]+)`: (.*)$/.exec(line);
    if (item && current !== null) lists.get(current)?.push({ id: item[1] ?? '', text: (item[2] ?? '').trim() });
  }
  return lists;
}

// ---------------------------------------------------------------------------------------------
// e. Claims audit
// ---------------------------------------------------------------------------------------------

export interface OverClaim {
  readonly name: string;
  readonly regex: RegExp;
  /** The README may use the phrase (un-negated) only if a claim with this id has status 'tested'. */
  readonly claimId: string;
}

const PHONE = '(?:a |the |your |any )?(?:smart ?)?phone';
const BANKS = 'revolut|your bank|a bank|banks?|open banking|plaid|truelayer|gocardless|nordigen|yapily|saltedge|tink|enablebanking|finapi|bunq|monzo|your accounts?';
const PROVIDERS = 'claude|chatgpt|gpt-?\\d*|openai|openrouter|anthropic|gemini';
const DEVICE = '(?:the |a |an |real |actual |physical )*(?:even )?(?:hub )?(?:g2|g1|glasses|smart glasses|hardware|device)';

/**
 * Phrases that claim more than this build has. A phrase list cannot be complete: it catches the
 * wordings a marketer is likely to reach for, nothing more. The claims register and the README
 * review are the real control.
 */
export const FORBIDDEN_OVERCLAIMS: readonly OverClaim[] = [
  // speech
  { name: 'real-time speech recognition', regex: /real[- ]time\s+(?:speech|voice)(?:\s+recognition)?/i, claimId: 'real-speech-recognition' },
  { name: 'speech recognised', regex: /(?:speech|voice|audio)\s+(?:is |are )?recogni[sz]ed/i, claimId: 'real-speech-recognition' },
  { name: 'transcribed / transcribes speech', regex: /\btranscri(?:be|bes|bed|bing|ption)\b/i, claimId: 'real-speech-recognition' },
  { name: 'understands / recognises spoken input', regex: /\b(?:understands?|recogni[sz]es?|listens? to|hears?)\s+(?:your |what you |the )?(?:spoken|speech|voice|say|audio)/i, claimId: 'real-speech-recognition' },
  { name: 'voice-controlled / speech-to-text', regex: /voice[- ](?:controlled|activated|driven|powered)|speech[- ]to[- ]text/i, claimId: 'real-speech-recognition' },
  // devices and simulator
  { name: 'verified on G2 / glasses / hardware', regex: new RegExp(`(?:verified|validated|confirmed|proven|certified)\\s+(?:on|in|with)\\s+${DEVICE}`, 'i'), claimId: 'g2-hardware' },
  { name: 'verified on the simulator', regex: /(?:verified|validated|confirmed|proven|certified)\s+(?:on|in|with)\s+(?:the\s+)?(?:official\s+)?(?:even\s+)?(?:hub\s+)?simulator/i, claimId: 'official-simulator' },
  { name: 'tested / runs on G2 or hardware', regex: new RegExp(`(?:tested|works|runs|running|demoed|demonstrated|shown|deployed|live)\\s+(?:on|with|in)\\s+${DEVICE}`, 'i'), claimId: 'g2-hardware' },
  { name: 'tested / runs on the simulator', regex: /(?:tested|works|runs|running|demoed|demonstrated)\s+(?:on|in|with)\s+(?:the\s+)?(?:official\s+)?(?:even\s+)?(?:hub\s+)?simulator/i, claimId: 'official-simulator' },
  // comparison with a phone
  { name: 'faster / quicker than a phone', regex: new RegExp(`(?:faster|quicker|speedier|more convenient|easier)\\s+than\\s+${PHONE}`, 'i'), claimId: 'phone-vs-glasses-trial' },
  { name: 'beats a phone', regex: new RegExp(`\\b(?:beats?|beating|outperforms?|outpaces?|replaces?)\\s+(?:checking |using |reaching for |pulling out |a |the |your )*(?:smart ?)?phone`, 'i'), claimId: 'phone-vs-glasses-trial' },
  { name: 'saves time over a phone', regex: new RegExp(`saves?\\s+(?:you\\s+)?(?:\\w+\\s+){0,2}(?:over|versus|compared (?:to|with)|instead of)\\s+${PHONE}`, 'i'), claimId: 'phone-vs-glasses-trial' },
  // providers
  { name: 'live Claude / ChatGPT / OpenAI / OpenRouter', regex: /(?:live|real)\s+(?:claude|chatgpt|openai|openrouter)/i, claimId: 'live-providers' },
  { name: 'powered by a model provider', regex: new RegExp(`(?:powered|driven|backed|built) (?:by|on|with)\\s+(?:real |live )?(?:${PROVIDERS})\\b`, 'i'), claimId: 'live-providers' },
  { name: 'asks / calls a model provider', regex: new RegExp(`\\b(?:asks?|calls?|queries|talks? to|uses?|answers? (?:with|using))\\s+(?:the )?(?:real |live )?(?:${PROVIDERS})\\b`, 'i'), claimId: 'live-providers' },
  // bank
  { name: 'bank-connected', regex: /bank[- ](?:connected|linked|synced|integrated)|connected to\s+(?:your |a )?(?:real )?bank/i, claimId: 'live-revolut' },
  { name: 'live bank', regex: /\b(?:live|real[- ]time)\s+bank(?:ing)?\b/i, claimId: 'live-revolut' },
  { name: 'syncs / connects / links with a bank', regex: new RegExp(`\\b(?:sync(?:s|ed|ing)?|connect(?:s|ed|ing)?|link(?:s|ed|ing)?|integrat(?:es|ed|ing|ion)|reads?|imports?|pulls?)\\s+(?:up |down )?(?:with|to|from|into|your|real)\\s+(?:your |real |own )*(?:${BANKS})\\b`, 'i'), claimId: 'live-revolut' },
  { name: 'Revolut integration', regex: /revolut[- ](?:connected|integration|integrated|powered|linked|enabled)|(?:works|compatible) with revolut/i, claimId: 'live-revolut' },
  // readiness and security
  { name: 'production-ready', regex: /production[- ]ready|ready for (?:production|release|launch|real use)|battle[- ]tested|enterprise[- ]grade|fully (?:tested|verified|functional)/i, claimId: 'production-ready' },
  { name: 'secure storage', regex: /secure(?:ly)?\s+stor(?:age|ed|es|ing)|encrypted\s+(?:storage|at rest|on[- ](?:the )?device|locally)|(?:end[- ]to[- ]end|e2e)\s+encrypt/i, claimId: 'secure-storage' },
  { name: 'bank-grade security', regex: /(?:bank|military)[- ](?:grade|level)\s+(?:security|encryption)/i, claimId: 'secure-storage' },
  { name: 'guarantee / always correct', regex: /\bguarantee[sd]?\b|100\s?%\s+(?:accurate|correct|private|secure|safe)|always\s+(?:right|correct|accurate)|never\s+wrong/i, claimId: 'accuracy-guarantee' },
  // translations
  { name: 'native-reviewed translations', regex: /native[- ](?:speaker[- ])?(?:reviewed|checked|verified|quality)|professionally\s+translated|human[- ]reviewed/i, claimId: 'native-speaker-review' },
  // money and advice
  { name: 'gives financial advice', regex: /\b(?:gives?|provides?|offers?)\s+(?:you\s+)?(?:\w+\s+)?financial\s+advice/i, claimId: 'financial-advice' },
  { name: 'moves or holds money', regex: /\b(?:holds?|moves?|transfers?|sends?|pays?|manages?)\s+(?:your\s+)?(?:money|funds|payments?)/i, claimId: 'moves-money' },
];

const NEGATIONS = new Set([
  'not', 'never', 'no', 'nothing', 'none', 'neither', 'nor', 'without', 'cannot', "can't", "isn't", "aren't", "hasn't", "haven't",
  "wasn't", "weren't", "doesn't", "don't", "didn't", 'nowhere',
]);
/** Words that may sit between a negation and the phrase it governs ("has not yet been verified on ..."). */
const NEGATION_FILLER = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'yet', 'ever', 'currently', 'claimed', 'claim', 'claims', 'to', 'a', 'an', 'the',
  'any', 'as', 'that', 'it', 'this', 'here', 'has', 'have', 'had', 'does', 'do', 'did', 'really', 'actually', 'real', 'live', 'or', 'nor',
  'and', 'been', 'offer', 'offers', 'provide', 'provides', 'say', 'says', 'state', 'states',
]);
const CLAUSE_BREAK = /[.!?;:,()\n]|\s[-–—]+\s|\s(?:but|however|although|though|whereas|while)\s/g;

/**
 * True when a negation directly governs the phrase: the negation word is reached from the phrase
 * by walking back through filler words only, inside the same clause. "With no setup required,
 * PocketCap is production-ready" is NOT negated: a comma ends the clause, and "setup required" is not filler.
 */
function negationGoverns(prefix: string): boolean {
  let start = 0;
  for (const b of prefix.matchAll(CLAUSE_BREAK)) {
    const at = b.index ?? 0;
    if (b[0] === '.' && !/^\.(?:\s|$)/.test(prefix.slice(at, at + 2))) continue; // a dot inside a word, not a sentence end
    start = at + b[0].length;
  }
  const words = prefix
    .slice(start)
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z']+|[^a-z']+$/g, ''))
    .filter((w) => w !== '');
  for (let k = words.length - 1, steps = 0; k >= 0 && steps <= 6; k--, steps++) {
    const w = words[k] as string;
    if (NEGATIONS.has(w)) return true;
    if (!NEGATION_FILLER.has(w)) return false;
  }
  return false;
}

/** Blank out the generated blocks (keep line numbers) so only hand-written README text is scanned. */
function withoutGeneratedBlocks(readme: string): string {
  const blank = (block: string): string => block.replace(/[^\n]/g, ' ');
  return readme.replace(STATUS_BLOCK_RE, blank).replace(DISCLOSURE_BLOCK_RE, blank);
}

/** Joins wrapped paragraph lines with a space (so a phrase split over two lines is still seen) and records each character's line. */
function logicalText(readme: string): { text: string; lineAt: number[] } {
  const lines = readme.split(/\r?\n/);
  let text = '';
  const lineAt: number[] = [];
  const push = (s: string, line: number): void => {
    text += s;
    for (let k = 0; k < s.length; k++) lineAt.push(line);
  };
  const STARTS_BLOCK = /^\s*(?:[-*+]\s|#|\||\d+\.\s|```|<!--)/;
  lines.forEach((raw, i) => {
    const t = raw.trim();
    const prev = i > 0 ? (lines[i - 1] as string).trim() : '';
    const join = i > 0 && t !== '' && prev !== '' && !STARTS_BLOCK.test(raw) && !/^(?:#|\||```)/.test(prev);
    push(i === 0 ? '' : join ? ' ' : '\n', i + 1);
    push(raw, i + 1);
  });
  return { text, lineAt };
}

/** Over-claim hits in hand-written README text. A phrase that a negation directly governs is not a claim. */
export function findOverClaims(readme: string, claims: readonly Claim[]): Finding[] {
  const findings: Finding[] = [];
  const { text, lineAt } = logicalText(withoutGeneratedBlocks(readme));
  for (const oc of FORBIDDEN_OVERCLAIMS) {
    const re = new RegExp(oc.regex.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === '') {
        re.lastIndex += 1;
        continue;
      }
      if (negationGoverns(text.slice(0, m.index))) continue;
      const backed = claims.some((c) => c.id === oc.claimId && c.status === 'tested');
      if (!backed) findings.push({ file: 'pocketcap/README.md', line: lineAt[m.index] ?? 1, pattern: `over-claim: ${oc.name}` });
    }
  }
  return findings;
}

export function runClaimsAudit(root: string, readme: string | null): { findings: Finding[]; notes: string[] } {
  const pocketcapDir = path.join(root, 'pocketcap');
  const findings: Finding[] = [];
  const notes: string[] = [];
  const { claims, problems } = readClaims(pocketcapDir);
  for (const p of problems) findings.push({ file: 'pocketcap/claims.json', pattern: 'schema', detail: p });
  if (problems.length > 0) return { findings, notes };

  const cache = new Map<string, Set<string> | null>();
  const namesOf = (file: string): Set<string> | null => {
    if (cache.has(file)) return cache.get(file) ?? null;
    const full = path.join(pocketcapDir, file);
    let names: Set<string> | null = null;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const src = fs.readFileSync(full, 'utf8');
      names = /\.test\.ts$/.test(file) ? extractVitestNames(src) : /\.mjs$/.test(file) ? extractBrowserCheckNames(src) : null;
    }
    cache.set(file, names);
    return names;
  };

  let evidenceCount = 0;
  for (const c of claims) {
    for (const ev of c.evidence ?? []) {
      evidenceCount += 1;
      const names = namesOf(ev.file);
      if (names === null) findings.push({ file: `pocketcap/${ev.file}`, pattern: `evidence file missing or not a .test.ts / .mjs file (claim ${c.id})` });
      else if (!names.has(ev.testName)) findings.push({ file: `pocketcap/${ev.file}`, pattern: `evidence name not found (claim ${c.id}): ${JSON.stringify(ev.testName)}` });
    }
    if (c.status === 'tested' && !(c.evidence ?? []).some((e) => /\.test\.ts$/.test(e.file))) {
      findings.push({ file: 'pocketcap/claims.json', pattern: `tested claim has no vitest evidence: ${c.id}` });
    }
  }
  notes.push(`${claims.length} claims, ${evidenceCount} evidence entries`);

  if (readme === null) {
    findings.push({ file: 'pocketcap/README.md', pattern: 'README is missing' });
    return { findings, notes };
  }
  const lists = parseStatusLists(readme);
  if (lists === null) {
    findings.push({ file: 'pocketcap/README.md', pattern: 'README has no generated status block' });
  } else {
    const claimIds = new Set(claims.map((c) => c.id));
    for (const g of STATUS_GROUPS) {
      const want = claims.filter((c) => g.statuses.includes(c.status));
      const got = lists.get(g.heading);
      if (got === undefined) {
        findings.push({ file: 'pocketcap/README.md', pattern: `README status list missing: ${g.heading}` });
        continue;
      }
      for (const c of want) {
        const hit = got.find((x) => x.id === c.id);
        if (!hit) findings.push({ file: 'pocketcap/README.md', pattern: `README list "${g.heading}" lacks claim ${c.id}` });
        else if (hit.text !== mdEscape(c.text)) findings.push({ file: 'pocketcap/README.md', pattern: `README sentence differs from claims.json: ${c.id}` });
      }
      for (const x of got) {
        if (!want.some((c) => c.id === x.id)) {
          findings.push({
            file: 'pocketcap/README.md',
            pattern: claimIds.has(x.id) ? `README lists claim ${x.id} in the wrong group "${g.heading}"` : `README lists unknown claim id ${x.id}`,
          });
        }
      }
      if (new Set(got.map((x) => x.id)).size !== got.length) findings.push({ file: 'pocketcap/README.md', pattern: `README list "${g.heading}" has duplicate ids` });
    }
    for (const h of lists.keys()) {
      if (!STATUS_GROUPS.some((g) => g.heading === h)) findings.push({ file: 'pocketcap/README.md', pattern: `README has an unknown status list: ${h}` });
    }
    // The block must be exactly what claims.json renders: no extra line, bullet or comment can ride along.
    const block = STATUS_BLOCK_RE.exec(readme);
    if (block && block[0] !== renderStatusBlock(claims)) {
      findings.push({
        file: 'pocketcap/README.md',
        pattern: 'README status block is not exactly what claims.json renders (regenerate it with --write-readme; do not edit it by hand)',
      });
    }
  }
  for (const marker of ['status:begin', 'disclosures:begin']) {
    if (readme.split(`<!-- ${marker}`).length > 2) findings.push({ file: 'pocketcap/README.md', pattern: `README has more than one generated ${marker.split(':')[0]} block` });
  }
  findings.push(...findOverClaims(readme, claims));
  return { findings, notes };
}

// ---------------------------------------------------------------------------------------------
// f. Disclosure audit
// ---------------------------------------------------------------------------------------------

export function readSubmission(pocketcapDir: string): { submission: Submission | null; problems: string[] } {
  const p = path.join(pocketcapDir, 'submission.json');
  if (!fs.existsSync(p)) return { submission: null, problems: ['pocketcap/submission.json is missing'] };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return { submission: null, problems: [`submission.json is not valid JSON: ${(e as Error).message}`] };
  }
  const problems = validateSubmission(raw);
  return { submission: problems.length === 0 ? (raw as Submission) : null, problems };
}

const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

/** Schema check for submission.json: rejects unknown keys and wrong types. */
export function validateSubmission(raw: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(raw)) return ['submission.json must be an object'];
  for (const k of Object.keys(raw)) if (!(SUBMISSION_KEYS as readonly string[]).includes(k)) problems.push(`unknown key: ${k}`);
  for (const k of SUBMISSION_KEYS) if (!(k in raw)) problems.push(`missing key: ${k}`);
  for (const k of ['productName', 'priorWorkDisclosure', 'demoVideoUrl', 'licence', 'publicRepoUrl', 'ownerConfirmedAtIso'] as const) {
    if (k in raw && !strOrNull(raw[k])) problems.push(`${k} must be a string or null`);
  }
  const s = raw.submissionScope;
  if ('submissionScope' in raw && !(s === null || s === 'whole_repo' || s === 'pocketcap_only')) {
    problems.push("submissionScope must be 'whole_repo', 'pocketcap_only' or null");
  }
  const w = raw.invariantWaivers;
  if ('invariantWaivers' in raw) {
    if (!isRecord(w)) problems.push('invariantWaivers must be an object keyed by invariant id (use {} for none)');
    else {
      for (const [id, v] of Object.entries(w)) {
        if (!/^IA-0[1-7]$/.test(id)) {
          problems.push(`invariantWaivers: ${id} is not a waivable invariant id (IA-01..IA-07; IA-08 is decided by this audit)`);
          continue;
        }
        if (!isRecord(v)) {
          problems.push(`invariantWaivers.${id} must be an object { reason, acceptedStatus }`);
          continue;
        }
        for (const k of Object.keys(v)) if (k !== 'reason' && k !== 'acceptedStatus') problems.push(`invariantWaivers.${id}: unknown key ${k}`);
        if (typeof v.reason !== 'string') problems.push(`invariantWaivers.${id}.reason must be a string`);
        if (typeof v.acceptedStatus !== 'string') problems.push(`invariantWaivers.${id}.acceptedStatus must be a string`);
      }
    }
  }
  const ai = raw.aiAssistedCodingDisclosure;
  if ('aiAssistedCodingDisclosure' in raw) {
    if (!isRecord(ai)) problems.push('aiAssistedCodingDisclosure must be an object { text, confirmedByOwner }');
    else {
      for (const k of Object.keys(ai)) if (k !== 'text' && k !== 'confirmedByOwner') problems.push(`aiAssistedCodingDisclosure: unknown key ${k}`);
      if (!strOrNull(ai.text)) problems.push('aiAssistedCodingDisclosure.text must be a string or null');
      if (typeof ai.confirmedByOwner !== 'boolean') problems.push('aiAssistedCodingDisclosure.confirmedByOwner must be a boolean');
    }
  }
  return problems;
}

/** Placeholder words that are never an owner answer. */
const PLACEHOLDER_WHOLE = /^(?:tbd|tba|todo|fixme|n\/?a|na|pending|none|null|nil|undefined|unknown|tbc|xxx+|\?+|-+|\.+|_+|placeholder|changeme|lorem ipsum.*|insert .*|your .* here|to be (?:decided|determined|filled in|announced|confirmed))\.?$/i;

/** True when the text is a placeholder rather than an answer. */
export function isPlaceholder(v: string): boolean {
  const t = v.trim();
  if (t === '') return true;
  if (PLACEHOLDER_WHOLE.test(t)) return true;
  if (/owner input required/i.test(t)) return true;
  if (/<[^<>]*>/.test(t)) return true; // angle-bracket text such as <your link>
  if (/\b(?:tbd|todo|fixme|tba)\b/i.test(t)) return true;
  return false;
}

export const MIN_PROSE_CHARS = 30;
export const MIN_NAME_CHARS = 2;
export const MIN_WAIVER_REASON_CHARS = 30;

/** Licences the audit accepts: an SPDX identifier from this list, or the literal 'All rights reserved'. */
export const ACCEPTED_LICENCES: readonly string[] = [
  'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MPL-2.0', '0BSD', 'Unlicense', 'CC0-1.0',
  'GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later',
  'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'AGPL-3.0-only', 'AGPL-3.0-or-later', 'All rights reserved',
];

const BLOCKED_HOST_SUFFIXES = ['example.com', 'example.org', 'example.net', 'example.edu', 'localhost', 'example', 'test', 'invalid', 'local', 'internal', 'lan', 'home.arpa'];

/** Why this is not a usable public https URL, or null when it is. */
export function urlProblem(v: string): string | null {
  const t = v.trim();
  if (t === '') return 'not filled in';
  if (t !== v || /\s/.test(t)) return 'contains whitespace';
  if (isPlaceholder(t) || /[<>{}]/.test(t) || /\b(?:placeholder|changeme|yourname|your-)/i.test(t)) return 'placeholder text';
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return 'not a valid URL';
  }
  if (u.protocol !== 'https:') return 'must be https';
  if (u.username !== '' || u.password !== '') return 'must not contain credentials';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.')) return 'host is not a dotted host name';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) return 'host must be a name, not an IP address';
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return 'host is not a valid public host name';
  if (BLOCKED_HOST_SUFFIXES.some((b) => host === b || host.endsWith(`.${b}`))) return 'host is local, reserved or an example domain';
  if (u.pathname === '/' && u.search === '') return 'has no path (a bare site address is not the demo or repository)';
  return null;
}

const SIGN_OFF_NOT_BEFORE = Date.UTC(2026, 10, 23); // 2026-11-23
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

/** Why this is not a usable sign-off timestamp, or null when it is. */
export function timestampProblem(v: string, now: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(v);
  if (!m) return 'must look like 2026-11-30T12:00:00Z';
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const ms = Date.UTC(y, mo - 1, d, h, mi, se, Number((m[7] ?? '').padEnd(3, '0')));
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || back.getUTCMinutes() !== mi || back.getUTCSeconds() !== se) {
    return 'is not a real calendar date and time';
  }
  if (ms < SIGN_OFF_NOT_BEFORE) return 'is before 2026-11-23 (the event start)';
  if (ms > now + CLOCK_TOLERANCE_MS) return 'is in the future';
  return null;
}

export interface OwnerProblem {
  readonly field: string;
  readonly reason: string;
}

/** Every owner field that is missing, a placeholder or malformed, with the reason. */
export function ownerFieldProblems(s: Submission, now: number = Date.now()): OwnerProblem[] {
  const out: OwnerProblem[] = [];
  const prose = (field: string, v: string | null, min: number): void => {
    if (v === null || v.trim() === '') out.push({ field, reason: 'not filled in' });
    else if (isPlaceholder(v)) out.push({ field, reason: 'placeholder text' });
    else if (v.trim().length < min) out.push({ field, reason: `too short (needs at least ${min} characters)` });
  };
  prose('productName', s.productName, MIN_NAME_CHARS);
  prose('priorWorkDisclosure', s.priorWorkDisclosure, MIN_PROSE_CHARS);
  prose('aiAssistedCodingDisclosure.text', s.aiAssistedCodingDisclosure.text, MIN_PROSE_CHARS);
  if (!s.aiAssistedCodingDisclosure.confirmedByOwner) out.push({ field: 'aiAssistedCodingDisclosure.confirmedByOwner', reason: 'not confirmed' });
  for (const [field, v] of [['demoVideoUrl', s.demoVideoUrl], ['publicRepoUrl', s.publicRepoUrl]] as const) {
    const p = v === null ? 'not filled in' : urlProblem(v);
    if (p !== null) out.push({ field, reason: p });
  }
  if (s.licence === null || s.licence.trim() === '') out.push({ field: 'licence', reason: 'not filled in' });
  else if (!ACCEPTED_LICENCES.includes(s.licence)) out.push({ field: 'licence', reason: `not an accepted SPDX identifier or "All rights reserved"` });
  if (s.submissionScope === null) out.push({ field: 'submissionScope', reason: 'not decided' });
  if (s.ownerConfirmedAtIso === null || s.ownerConfirmedAtIso.trim() === '') out.push({ field: 'ownerConfirmedAtIso', reason: 'not filled in' });
  else {
    const p = timestampProblem(s.ownerConfirmedAtIso, now);
    if (p !== null) out.push({ field: 'ownerConfirmedAtIso', reason: p });
  }
  return out;
}

/** Fields the owner still has to supply or fix (name each one). */
export function missingOwnerFields(s: Submission, now: number = Date.now()): string[] {
  return ownerFieldProblems(s, now).map((p) => p.field);
}

/** Static README disclosures that must always be present (plain phrases, case-insensitive). */
export const README_REQUIRED_PHRASES: ReadonlyArray<{ readonly name: string; readonly regex: RegExp }> = [
  { name: 'prior-work disclosure heading', regex: /^### Prior work$/m },
  { name: 'AI-assisted coding disclosure heading', regex: /^### AI-assisted coding$/m },
  { name: 'synthetic-data disclosure', regex: /All data is synthetic/i },
  { name: 'mock-routes disclosure', regex: /Every provider route and the speech route are mocks/i },
  { name: 'not-verified-on-device disclosure', regex: /Full official simulator coverage is not verified\. G2 hardware has not been tested\./i },
];

export function runDisclosureAudit(root: string, readme: string | null, now: number = Date.now()): { findings: Finding[]; notes: string[] } {
  const findings: Finding[] = [];
  const notes: string[] = [
    'This audit cannot know who edited submission.json: confirmedByOwner, the sign-off time and any waiver are claims by whoever filled the file.',
  ];
  const { submission, problems } = readSubmission(path.join(root, 'pocketcap'));
  for (const p of problems) findings.push({ file: 'pocketcap/submission.json', pattern: 'schema', detail: p });
  if (submission !== null) {
    for (const p of ownerFieldProblems(submission, now)) {
      findings.push({ file: 'pocketcap/submission.json', pattern: `owner input missing: ${p.field}`, detail: p.reason });
    }
  }
  if (readme === null) {
    findings.push({ file: 'pocketcap/README.md', pattern: 'README is missing' });
    return { findings, notes };
  }
  for (const r of README_REQUIRED_PHRASES) {
    if (!r.regex.test(readme)) findings.push({ file: 'pocketcap/README.md', pattern: `README lacks the ${r.name}` });
  }
  if (submission !== null) {
    const m = DISCLOSURE_BLOCK_RE.exec(readme);
    if (!m) findings.push({ file: 'pocketcap/README.md', pattern: 'README has no generated disclosure block' });
    else if (m[0] !== renderDisclosureBlock(submission)) {
      findings.push({ file: 'pocketcap/README.md', pattern: 'README disclosure block is out of date with submission.json' });
    }
  }
  return { findings, notes };
}

// ---------------------------------------------------------------------------------------------
// g. Invariant audit
// ---------------------------------------------------------------------------------------------

export const INVARIANT_IDS = ['IA-01', 'IA-02', 'IA-03', 'IA-04', 'IA-05', 'IA-06', 'IA-07', 'IA-08'] as const;

export function parseInvariantStatuses(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of md.split(/\r?\n/)) {
    const m = /^\|\s*\*\*(IA-\d{2})\*\*\s*\|.*\|\s*`([^`]*)`\s*\|\s*$/.exec(line);
    if (m) out.set(m[1] ?? '', m[2] ?? '');
  }
  return out;
}

export interface InvariantAuditResult {
  readonly findings: Finding[];
  readonly notes: string[];
  readonly waivers: AppliedWaiver[];
}

/**
 * IA-01..IA-07 must read exactly `passed`, unless the owner has written an explicit waiver for that
 * id in submission.json (`invariantWaivers`). A waiver applies only while the status in
 * .pi/INVARIANTS.md equals its `acceptedStatus` exactly, only to a status that starts with
 * "passed (", and only with a real reason. A partial, pending or failed status can never be waived.
 * Every applied waiver is returned so the result line can show it. IA-08 is decided by this audit.
 */
export function runInvariantAudit(root: string): InvariantAuditResult {
  const p = path.join(root, '.pi/INVARIANTS.md');
  if (!fs.existsSync(p)) return { findings: [{ file: '.pi/INVARIANTS.md', pattern: 'file is missing' }], notes: [], waivers: [] };
  const statuses = parseInvariantStatuses(fs.readFileSync(p, 'utf8'));
  const { submission } = readSubmission(path.join(root, 'pocketcap'));
  const waivers = submission?.invariantWaivers ?? {};
  const findings: Finding[] = [];
  const notes: string[] = [];
  const applied: AppliedWaiver[] = [];
  for (const id of INVARIANT_IDS) {
    const s = statuses.get(id);
    if (s === undefined) {
      findings.push({ file: '.pi/INVARIANTS.md', pattern: `${id} status not found` });
      continue;
    }
    notes.push(`${id}: ${s}`);
    // IA-08 is the invariant this audit implements: its own status cannot be a precondition
    // of the audit that decides it. It is reported, never required.
    if (id === 'IA-08') {
      notes.push('IA-08 is decided by this audit and is not required to be "passed" beforehand.');
      continue;
    }
    if (s === 'passed') {
      if (waivers[id] !== undefined) notes.push(`${id} has a waiver in submission.json that is not needed (status is exactly "passed").`);
      continue;
    }
    const w = waivers[id];
    if (w === undefined) {
      findings.push({ file: '.pi/INVARIANTS.md', pattern: `${id} is not passed`, detail: s });
      continue;
    }
    // A waiver exists: it must be valid, and it must match this exact status.
    const why: string[] = [];
    if (!s.startsWith('passed (')) why.push('only a status that starts with "passed (" can be waived; partial, pending and failed cannot');
    if (w.acceptedStatus !== s) why.push('acceptedStatus does not equal the current status exactly');
    if (isPlaceholder(w.reason) || w.reason.trim().length < MIN_WAIVER_REASON_CHARS) {
      why.push(`reason must be real prose of at least ${MIN_WAIVER_REASON_CHARS} characters, not a placeholder`);
    }
    if (why.length > 0) {
      findings.push({ file: '.pi/INVARIANTS.md', pattern: `${id} is not passed and its waiver is refused`, detail: `${s} | ${why.join('; ')}` });
      continue;
    }
    applied.push({ id, status: s, reason: w.reason.trim() });
    notes.push(`${id} is accepted ONLY by an owner waiver in submission.json (status "${s}").`);
  }
  return { findings, notes, waivers: applied };
}

// ---------------------------------------------------------------------------------------------
// Full audit
// ---------------------------------------------------------------------------------------------

function result(id: CheckResult['id'], title: string, findings: readonly Finding[], notes: readonly string[] = []): CheckResult {
  return { id, title, passed: findings.length === 0, findings, notes };
}

export function readReadme(root: string): string | null {
  const p = path.join(root, 'pocketcap/README.md');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

/** How many of these files the text scans could not read (binary extension, over 4 MiB, or a NUL byte). */
function unscannedCount(root: string, files: readonly string[]): number {
  return files.filter((f) => readText(root, f) === null).length;
}

export function runFullAudit(opts: AuditOptions): AuditReport {
  const root = opts.repoRoot;
  const identities = opts.identities ?? defaultIdentities();
  const secretAllow = opts.secretAllowlist ?? DEFAULT_SECRET_ALLOWLIST;
  const personalAllow = opts.personalAllowlist ?? DEFAULT_PERSONAL_ALLOWLIST;
  const now = opts.now ?? Date.now();
  const readme = readReadme(root);
  const scope = readSubmission(path.join(root, 'pocketcap')).submission?.submissionScope ?? null;

  const scoped = scopeFiles(root, 'pocketcap', true);
  const wholeTracked = scopeFiles(root, 'repo', false);
  const wholeDecisive = scopeFiles(root, 'repo', true);
  const aFiles = scope === 'whole_repo' ? wholeDecisive : scoped;

  const bank = runBankGuard(root, readme);
  const keyless = runKeylessGuard(root);
  const claims = runClaimsAudit(root, readme);
  const disclosure = runDisclosureAudit(root, readme, now);
  const inv = runInvariantAudit(root);

  const scopeNote =
    scope === 'whole_repo'
      ? 'scope: whole_repo. The whole repository (tracked and new files) is published, so these findings decide the result.'
      : scope === 'pocketcap_only'
        ? 'scope: pocketcap_only (pocketcap/ plus SPEC.md). The rest of the repository must not be published; its whole-repo scan below is informational only.'
        : 'scope: not decided yet (submission.json submissionScope is null); only pocketcap/ plus SPEC.md decides, the whole-repo scan is informational.';
  const scanTitle = scope === 'whole_repo' ? 'whole repository, tracked and new files' : 'pocketcap/ + SPEC.md; tracked and new files';
  const scanNotes = (files: readonly string[]): string[] => {
    const skipped = unscannedCount(root, files);
    return [
      `${files.length} files scanned`,
      ...(skipped > 0 ? [`${skipped} of them are not text-scanned (binary extension, over 4 MiB, or a NUL byte)`] : []),
      scopeNote,
    ];
  };

  const checks: CheckResult[] = [
    result('a', `Secret scan (${scanTitle})`, runSecretScan(root, aFiles, secretAllow), scanNotes(aFiles)),
    result('b', `Personal-data and machine-detail scan (${scanTitle})`, runPersonalScan(root, aFiles, identities, personalAllow), scanNotes(aFiles)),
    result('c', 'Live-bank guard (src, scripts, dist, data modes, README)', bank.findings, bank.notes),
    result('d', 'Keyless-default guard (built dist, flag unset)', keyless.findings, keyless.notes),
    result('e', 'Claims audit (evidence, README lists, over-claims)', claims.findings, claims.notes),
    result('f', 'Disclosure audit (README disclosures, submission.json filled)', disclosure.findings, disclosure.notes),
    result('g', 'Invariant audit (IA-01..IA-07 exactly "passed" or owner-waived; IA-08 decided by this audit)', inv.findings, inv.notes),
  ];
  const informational: CheckResult[] =
    scope === 'whole_repo'
      ? []
      : [
          result('a', 'INFO whole-repo secret scan (tracked files)', runSecretScan(root, wholeTracked, secretAllow), [`${wholeTracked.length} files scanned`]),
          result('b', 'INFO whole-repo personal-data scan (tracked files)', runPersonalScan(root, wholeTracked, identities, personalAllow), [`${wholeTracked.length} files scanned`]),
        ];
  return { checks, informational, waivers: inv.waivers, scope, passed: checks.every((c) => c.passed) };
}

/** One line per failed check, for test messages. */
export function failureSummary(report: AuditReport): string[] {
  const out: string[] = [];
  for (const c of report.checks) {
    if (c.passed) continue;
    for (const f of c.findings) out.push(`${c.id}: ${f.file}${f.line ? `:${f.line}` : ''} ${f.pattern}${f.detail ? ` [${f.detail}]` : ''}`);
  }
  return out;
}

/** The last line of the report. A waiver can never hide inside a plain PASS. */
export function resultLine(report: AuditReport): string {
  if (!report.passed) return 'RESULT: FAIL (see the findings above; owner-supplied items stay missing until filled in)';
  if (report.waivers.length > 0) return `RESULT: PASS WITH OWNER WAIVERS (${report.waivers.map((w) => w.id).join(', ')})`;
  return 'RESULT: PASS';
}

export function formatReport(report: AuditReport): string {
  const lines: string[] = ['PocketCap submission audit (IA-08)', ''];
  const emit = (c: CheckResult): void => {
    lines.push(`[${c.passed ? 'PASS' : 'FAIL'}] ${c.id}. ${c.title}${c.findings.length > 0 ? ` (${c.findings.length} finding${c.findings.length === 1 ? '' : 's'})` : ''}`);
    for (const n of c.notes) lines.push(`        note: ${n}`);
    for (const f of c.findings) lines.push(`        - ${f.file}${f.line ? `:${f.line}` : ''}  ${f.pattern}${f.detail ? `  [${f.detail}]` : ''}`);
  };
  for (const c of report.checks) emit(c);
  if (report.informational.length > 0) lines.push('', 'Informational (never decides the result):');
  for (const c of report.informational) {
    lines.push(`[${c.passed ? 'PASS' : 'FAIL'}] ${c.id}. ${c.title}${c.findings.length > 0 ? ` (${c.findings.length} findings)` : ''}`);
    for (const n of c.notes) lines.push(`        note: ${n}`);
    const byFile = new Map<string, { n: number; first: number | undefined; patterns: Set<string> }>();
    for (const f of c.findings) {
      const e = byFile.get(f.file) ?? { n: 0, first: f.line, patterns: new Set<string>() };
      e.n += 1;
      e.patterns.add(f.pattern);
      byFile.set(f.file, e);
    }
    for (const [file, e] of byFile) lines.push(`        - ${file}${e.first ? `:${e.first}` : ''}  ${e.n}x: ${[...e.patterns].join('; ')}`);
  }
  if (report.waivers.length > 0) {
    lines.push('', 'Owner waivers applied (written in submission.json; the audit cannot verify who wrote them):');
    for (const w of report.waivers) lines.push(`        - ${w.id}: status "${w.status}" accepted because: ${w.reason}`);
  }
  lines.push('', 'The audit cannot know who edited submission.json: confirmedByOwner and the sign-off are claims by whoever filled the file.');
  lines.push('', resultLine(report));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

function repoRootFromHere(): string {
  return path.resolve(import.meta.dirname, '../..');
}

function main(argv: string[]): number {
  const root = repoRootFromHere();
  if (argv.includes('--write-readme')) {
    const pocketcap = path.join(root, 'pocketcap');
    const { claims, problems } = readClaims(pocketcap);
    const { submission, problems: sp } = readSubmission(pocketcap);
    if (problems.length > 0 || sp.length > 0 || submission === null) {
      console.error([...problems, ...sp].join('\n') || 'cannot read inputs');
      return 1;
    }
    const readmePath = path.join(pocketcap, 'README.md');
    const current = fs.readFileSync(readmePath, 'utf8');
    const next = applyGeneratedBlocks(current, claims, submission);
    if (next !== current) fs.writeFileSync(readmePath, next);
    console.log(next !== current ? 'README generated blocks updated.' : 'README generated blocks already up to date.');
    return 0;
  }
  const report = runFullAudit({ repoRoot: root });
  console.log(formatReport(report));
  return report.passed ? 0 : 1;
}

function isEntryScript(): boolean {
  if (process.env.VITEST) return false;
  if (process.argv.slice(1).some((a) => /(^|[\\/])submissionAudit\.ts$/.test(a))) return true;
  return (process.env.npm_lifecycle_script ?? '').includes('submissionAudit.ts');
}

if (isEntryScript()) {
  process.exit(main(process.argv.slice(2)));
}
