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
    // Only the exchange Connect step (Bitpanda / Coinbase / Bybit read-only keys) asks for a credential; the rest never does.
    expect(all).not.toMatch(/api_key|Authorization|Bearer|window\.open|openrouter\.ai|robinhood\.com|sk-or-/i);
    const view0 = fs.readFileSync(path.join(dir, 'view.ts'), 'utf8');
    const sourceStep = view0.slice(view0.indexOf('const source = (): HTMLElement =>'), view0.indexOf('const provider = (): HTMLElement =>'));
    expect(sourceStep.length).toBeGreaterThan(100);
    expect(sourceStep).not.toMatch(/password|apiKey|apiSecret|privateKey|textarea/);
    const view = fs.readFileSync(path.join(dir, 'view.ts'), 'utf8');
    // Providers that are not built (ChatGPT, OpenRouter) are not offered in the first run at all.
    expect(all).not.toMatch(/ChatGPT|OpenRouter|ai-chatgpt|ai-openrouter/);
    expect(view).not.toMatch(/'ai-(none|device)'/);
  });
});
