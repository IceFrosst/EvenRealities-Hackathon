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
});
