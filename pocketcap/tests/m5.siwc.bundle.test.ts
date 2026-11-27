/** SIWC-02: the default (and hosted) bundle contains no SIWC endpoints or local-mode code. Needs `npm run build` first (like m1.bundle-security). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const FORBIDDEN: readonly RegExp[] = [
  /auth\.openai\.com/, /api\.openai\.com/, /chatgpt\.com/, /__siwc/i, /dynamic_agent_client/, /ext_agent_host_id/,
  /oaiapp_/, /chatgpt\.tokens/, /resource\.invoke/, /x-two-cents-siwc/i, /Continue with ChatGPT/, /Explain with ChatGPT/,
  /chatgpt-local/, /mountChatgptLocal/, /localMode/,
];
function scan(dir: string): string[] {
  const hits: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(js|mjs|html|css|json|map)$/.test(e.name)) {
        const text = fs.readFileSync(full, 'utf8');
        for (const re of FORBIDDEN) if (re.test(text)) hits.push(`${path.relative(dir, full)}: ${re}`);
      }
    }
  };
  walk(dir);
  return hits;
}

describe('SIWC-02 bundle isolation', () => {
  it('default dist has no SIWC endpoints, scopes, local-mode UI or client module', () => {
    const dist = path.resolve(import.meta.dirname, '../dist');
    expect(fs.existsSync(dist)).toBe(true);
    expect(scan(dist)).toEqual([]);
  });
  it('positive control: the owner-only flag does compile the local client (so the scan is meaningful)', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'siwc-bundle-'));
    try {
      execFileSync('./node_modules/.bin/vite', ['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
        cwd: path.resolve(import.meta.dirname, '..'), stdio: 'pipe',
        env: { ...process.env, VITE_POCKETCAP_SIWC: 'local', VITE_POCKETCAP_BFF: '' },
      });
      expect(scan(out).length).toBeGreaterThan(0);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  }, 120_000);
});
