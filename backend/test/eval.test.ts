import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs script without types
import { CONCURRENCY, loadRequests, parseArgs, runLive } from '../scripts/eval-holdout.mjs';

const script = resolve(__dirname, '../scripts/eval-holdout.mjs');

describe('eval script', () => {
  it('dry run (no --live) prints plan and refuses', () => {
    const r = spawnSync('node', [script], { env: { PATH: process.env.PATH, OPENAI_API_KEY: 'sk-should-not-be-used' }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('requests: 360');
    expect(r.stdout).toMatch(/estimated input tokens/);
    expect(r.stderr).toMatch(/DRY RUN/);
  });
  it('--live without key refuses', () => {
    const r = spawnSync('node', [script, '--live'], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/OPENAI_API_KEY/);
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
});
