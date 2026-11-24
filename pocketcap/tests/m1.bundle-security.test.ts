import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SECRET_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: 'Anthropic key prefix', regex: /sk-ant-[A-Za-z0-9_-]+/ },
  { name: 'OpenAI key prefix', regex: /sk-proj-[A-Za-z0-9_-]+/ },
  { name: 'OpenRouter key prefix', regex: /sk-or-[A-Za-z0-9_-]+/ },
  { name: 'ANTHROPIC_API_KEY identifier', regex: /ANTHROPIC_API_KEY/ },
  { name: 'OPENAI_API_KEY identifier', regex: /OPENAI_API_KEY/ },
  { name: 'OPENROUTER_API_KEY identifier', regex: /OPENROUTER_API_KEY/ },
  { name: 'Revolut env/secret identifier', regex: /REVOLUT_[A-Z0-9_]+/ },
  { name: 'Bearer token literal', regex: /Bearer\s+[A-Za-z0-9._-]{12,}/ },
];

function collectFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

describe('M1 Built Client Bundle Secret-Pattern Scan', () => {
  it('contains 0 secret patterns in built dist/ client assets', () => {
    const distDir = path.resolve(import.meta.dirname, '../dist');
    expect(fs.existsSync(distDir)).toBe(true);

    const files = collectFiles(distDir).filter((f) => /\.(js|mjs|html|css|json)$/.test(f));
    expect(files.length).toBeGreaterThan(0);

    const findings: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const { name, regex } of SECRET_PATTERNS) {
        if (regex.test(content)) {
          findings.push(`${path.relative(distDir, file)}: matched ${name}`);
        }
      }
    }

    expect(findings).toEqual([]);
  });
});
