/**
 * Clean-clone rehearsal (M8 / IA-08). Clones the COMMITTED HEAD into a fresh temp folder, then runs
 * `npm ci`, typecheck, build and every test script except `test:submission`, with provider and key
 * environment variables removed. Prints a pass/fail table with durations and the tested commit.
 *
 *   npm --prefix pocketcap run rehearse:clean-clone [-- --keep] [-- --source <git-repo-path>]
 *
 * It covers the committed HEAD only. It refuses to run while pocketcap/, SPEC.md or the invariant
 * table have uncommitted changes, because the clone would not contain them. It never copies files from the
 * working tree, node_modules or dist. The only network use is `npm ci` against the public npm registry.
 * `--source` lets you point at another local git repository (for example a throwaway clone);
 * the same dirty-tree refusal applies to it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface StepResult {
  readonly name: string;
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly seconds: number;
  readonly tail: string;
}

const STRIPPED_ENV = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|ANTHROPIC|OPENAI|OPENROUTER|REVOLUT|PLAID|^POCKETCAP_|^VITE_|^VITEST|^INIT_CWD$/i;
const KEPT_NPM = /^npm_config_(cache|registry)$/i;

/**
 * Child environment: provider and key variables removed, npm's own run-context variables removed
 * (so the child npm is not redirected to the outer project), everything else kept.
 */
export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/^npm_/i.test(k) && !KEPT_NPM.test(k)) continue;
    if (STRIPPED_ENV.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/** Test scripts to run: every `test:*` script of the clone except `test:submission`, in file order. */
export function testScriptNames(scripts: Readonly<Record<string, string>>): string[] {
  return Object.keys(scripts).filter((n) => n.startsWith('test:') && n !== 'test:submission');
}

export function formatTable(commit: string, results: readonly StepResult[]): string {
  const rows = results.map((r) => [r.status.toUpperCase(), r.name, r.status === 'skipped' ? '-' : `${r.seconds.toFixed(1)}s`]);
  const w = Math.max(4, ...rows.map((r) => (r[1] ?? '').length));
  const lines = [`Clean-clone rehearsal of committed HEAD ${commit}`, '(covers the committed HEAD only; uncommitted work is not included)', ''];
  lines.push(`${'RESULT'.padEnd(7)} ${'STEP'.padEnd(w)} TIME`);
  for (const r of rows) lines.push(`${(r[0] ?? '').padEnd(7)} ${(r[1] ?? '').padEnd(w)} ${r[2]}`);
  const failed = results.filter((r) => r.status === 'fail').length;
  const passed = results.length > 0 && results.every((r) => r.status === 'pass');
  lines.push('', passed ? 'RESULT: PASS' : results.length === 0 ? 'RESULT: FAIL (no steps ran)' : `RESULT: FAIL (${failed} failed)`);
  return lines.join('\n');
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function runStep(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): StepResult {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 20 * 60 * 1000 });
  const seconds = (Date.now() - t0) / 1000;
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split(/\r?\n/);
  return { name, status: r.status === 0 ? 'pass' : 'fail', seconds, tail: out.slice(-8).join('\n') };
}

function main(argv: string[]): number {
  const keep = argv.includes('--keep');
  const si = argv.indexOf('--source');
  const suppliedSource = si >= 0 ? argv[si + 1] : undefined;
  if (si >= 0 && (!suppliedSource || suppliedSource.startsWith('--'))) {
    console.error('--source requires a local Git repository path');
    return 2;
  }
  const source = path.resolve(suppliedSource ?? path.resolve(import.meta.dirname, '../..'));
  if (!fs.existsSync(path.join(source, '.git')) || !fs.existsSync(path.join(source, 'pocketcap/package.json'))) {
    console.error(`Not a git repository with a pocketcap/ folder: ${source}`);
    return 2;
  }
  const dirty = git(source, ['status', '--porcelain', '--untracked-files=all', '--', 'pocketcap', 'SPEC.md', '.pi/INVARIANTS.md']);
  if (dirty !== '') {
    console.error('Refusing to run: the rehearsal inputs have uncommitted or untracked changes:');
    console.error(dirty);
    console.error('The rehearsal clones the committed HEAD only, so it would not contain these changes. Commit them first.');
    return 2;
  }
  const commit = git(source, ['rev-parse', 'HEAD']);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-rehearsal-'));
  const clone = path.join(tmpRoot, 'clone');
  const env = cleanEnv(process.env);
  const results: StepResult[] = [];
  try {
    console.log(`Cloning committed HEAD ${commit} into ${clone} (git clone --no-hardlinks)`);
    execFileSync('git', ['clone', '--no-hardlinks', '--quiet', source, clone], { stdio: 'inherit' });
    const checked = git(clone, ['rev-parse', 'HEAD']);
    if (checked !== commit) throw new Error(`clone is at ${checked}, expected ${commit}`);
    const dir = path.join(clone, 'pocketcap');
    const scripts = (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    const suites = testScriptNames(scripts);
    if (suites.length === 0) {
      console.error('Refusing to report a rehearsal pass: no test scripts were found.');
      return 1;
    }
    const steps: Array<[string, string, string[]]> = [
      ['npm ci', 'npm', ['ci', '--no-audit', '--no-fund']],
      ['typecheck', 'npm', ['run', 'typecheck']],
      ['build', 'npm', ['run', 'build']],
      ...suites.map((n): [string, string, string[]] => [n, 'npm', ['run', n]]),
    ];
    let broken = false;
    for (const [name, cmd, args] of steps) {
      if (broken) {
        results.push({ name, status: 'skipped', seconds: 0, tail: '' });
        continue;
      }
      console.log(`... ${name}`);
      const r = runStep(name, cmd, args, dir, env);
      results.push(r);
      if (r.status === 'fail') {
        console.error(`--- ${name} failed; last output:\n${r.tail}`);
        // A failed install or build makes every later step meaningless; test failures do not.
        if (name === 'npm ci' || name === 'build') broken = true;
      }
    }
  } finally {
    if (keep) console.log(`Kept clone at ${clone}`);
    else if (path.basename(tmpRoot).startsWith('pocketcap-rehearsal-') && tmpRoot.startsWith(os.tmpdir())) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
  console.log(`\n${formatTable(commit, results)}`);
  return results.every((r) => r.status === 'pass') ? 0 : 1;
}

function isEntryScript(): boolean {
  if (process.env.VITEST) return false;
  if (process.argv.slice(1).some((a) => /(^|[\\/])rehearseCleanClone\.ts$/.test(a))) return true;
  return (process.env.npm_lifecycle_script ?? '').includes('rehearseCleanClone.ts');
}

if (isEntryScript()) process.exit(main(process.argv.slice(2)));
