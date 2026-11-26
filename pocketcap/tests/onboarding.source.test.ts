import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = path.resolve(import.meta.dirname, '../src/onboarding');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));

describe('onboarding has no egress, storage or payment surface', () => {
  it.each(files)('%s', (f) => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|history\.(push|replace)State|location\.(href|search|hash)|<a\b|href|createElement\('a'\)/);
  });
  it('view renders no link or payment control', () => {
    const src = fs.readFileSync(path.join(dir, 'view.ts'), 'utf8');
    expect(src).not.toMatch(/checkout\.stripe|payment|subscribe|buy/i);
  });
  it('AI and Robinhood options collect no keys or credentials and open nothing', () => {
    const all = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    expect(all).not.toMatch(/type\s*=\s*'password'|apiKey|api_key|Authorization|Bearer|window\.open|openrouter\.ai|robinhood\.com|sk-or-/i);
    const view = fs.readFileSync(path.join(dir, 'view.ts'), 'utf8');
    // Both external AI buttons are rendered disabled and have no click handler.
    for (const v of ['gb', 'ob']) {
      expect(view).toMatch(new RegExp(`${v}\\.disabled = true;`));
      expect(view).not.toMatch(new RegExp(`${v}\\.addEventListener`));
    }
  });
});
