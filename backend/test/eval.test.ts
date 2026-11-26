import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs script without types
import { CONCURRENCY, PROVIDER_SPECS, costUsd, estimateInputTokens, loadRequests, parseArgs, runLive } from '../scripts/eval-holdout.mjs';

const script = resolve(__dirname, '../scripts/eval-holdout.mjs');

describe('eval script', () => {
  it('dry run (no --live) prints plan and refuses', () => {
    const r = spawnSync('node', [script], { env: { PATH: process.env.PATH, USER_AI_KEY: 'sk-should-not-be-used' }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('requests: 360');
    expect(r.stdout).toMatch(/estimated input tokens/);
    expect(r.stderr).toMatch(/DRY RUN/);
  });
  it('--live without key refuses', () => {
    const r = spawnSync('node', [script, '--live'], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/USER_AI_KEY/);
  });
  it('rejects unknown args', () => {
    expect(() => parseArgs(['--bogus'])).toThrow();
  });
  it('builds 360 requests with correct input and no answers/holdout', () => {
    const reqs = loadRequests();
    expect(reqs).toHaveLength(360);
    expect(JSON.stringify(reqs[0].body)).not.toMatch(/holdout|gold/);
    expect(CONCURRENCY).toBe(4);
  });
  it('runLive honours concurrency, spend guard and records usage (mocked fetch)', async () => {
    const reqs = loadRequests().slice(0, 12);
    let inflight = 0, peak = 0;
    const fetchImpl = async () => {
      inflight++; peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 5));
      inflight--;
      return Response.json({
        output_text: JSON.stringify({ action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' }),
        usage: { input_tokens: 1000, output_tokens: 50 },
      });
    };
    const ok = await runLive({ reqs, apiKey: 'k', maxSpend: 1, fetchImpl });
    expect(peak).toBeLessThanOrEqual(4);
    expect(ok.predictions).toHaveLength(12);
    expect(ok.metrics.usage).toEqual({ inputTokens: 12000, outputTokens: 600 });
    expect(ok.metrics.latencyMs.p50).not.toBeNull();
    const guarded = await runLive({ reqs, apiKey: 'k', maxSpend: 0.0005, fetchImpl });
    expect(guarded.metrics.abortedBySpendGuard).toBe(true);
    expect(guarded.predictions.length).toBeLessThan(12);
  });

  it.each(['openai', 'anthropic', 'openrouter'])('--provider %s: dry run shows its own plan and price, never prints the key', (p) => {
    const r = spawnSync('node', [script, '--provider', p], { env: { PATH: process.env.PATH, USER_AI_KEY: 'sk-SECRET-VALUE-123456789012345' }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain(`provider ${p}`);
    expect(r.stdout).toContain(PROVIDER_SPECS[p].model);
    expect(r.stdout + r.stderr).not.toContain('SECRET-VALUE');
  });
  it('rejects an unknown provider and refuses when the worst case exceeds --max-spend', () => {
    expect(() => parseArgs(['--provider', 'gemini'])).toThrow();
    expect(parseArgs([]).provider).toBe('openai');
    const r = spawnSync('node', [script, '--provider', 'anthropic', '--live', '--max-spend', '0.0001'], { env: { PATH: process.env.PATH, USER_AI_KEY: 'k' }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/max-spend/);
  });
  it('per-provider spend estimate uses that provider\'s pinned prices', () => {
    expect(costUsd(1_000_000, 1_000_000, 'openrouter')).toBeCloseTo(0.6);
    expect(costUsd(1_000_000, 1_000_000, 'anthropic')).toBeCloseTo(0.6);
    const reqs = loadRequests(undefined, 'openrouter');
    expect(estimateInputTokens(reqs)).toBeGreaterThan(0);
  });
  it.each([
    ['openai', { output_text: JSON.stringify({ action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' }), usage: { input_tokens: 100, output_tokens: 10 } }],
    ['anthropic', { content: [{ type: 'text', text: JSON.stringify({ action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' }) }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 } }],
    ['openrouter', { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' }) } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }],
  ])('runLive %s: pinned url, auth header, usage and the harness prediction format (mocked fetch)', async (p, reply) => {
    const reqs = loadRequests(undefined, p).slice(0, 3);
    const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
    const fetchImpl = async (url: string, init: any) => { seen.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return Response.json(reply); };
    const out = await runLive({ reqs, apiKey: 'KEY-123', maxSpend: 1, provider: p, fetchImpl });
    expect(seen.map((x) => x.url)).toEqual(Array(3).fill(PROVIDER_SPECS[p].url));
    expect(JSON.stringify(seen[0]!.headers)).toContain('KEY-123');
    expect(JSON.stringify(seen[0]!.body)).not.toContain('KEY-123');
    expect(out.metrics.usage).toEqual({ inputTokens: 300, outputTokens: 30 });
    expect(out.metrics.provider).toBe(p);
    expect(out.predictions[0]).toEqual({ id: reqs[0]!.id, action: 'CLARIFY', amountCents: null, amountSpan: null, clarifyReason: 'AMOUNT' });
    expect(JSON.stringify(out)).not.toContain('KEY-123');
  });
});
