// Usage: USER_AI_KEY=... node --experimental-transform-types tools/afford-eval/run.mjs [--dry] [--limit N]
// Calls the shipped affordUpstream (backend/src/afford.ts); a fetch tap captures the RAW model text (affordUpstream
// (the shipped affordUpstream no longer applies any deterministic guard: the model answer is validated here for scoring). No key is ever logged.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'; import { createHash } from 'node:crypto'; import { AsyncLocalStorage } from 'node:async_hooks';
import { affordUpstream, validateAffordReply, extractAffordJson } from '../../backend/src/afford.ts';
import { readItemCategory } from '../../pocketcap/src/app/afford.ts';
import { ENGLISH_CATEGORY_LEXICON, isKnownCategoryId } from '../../pocketcap/src/checkout/categories.ts';
import { CATEGORY_DISPLAY } from '../../pocketcap/src/phone/copy.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../../pocketcap/src/engine/index.ts';
// cases.json is frozen and predates limit labels / itemCategory: enrich the context here exactly as the app now builds it
// (label + covers per limit, itemCategory from the app's own on-device category matcher; English questions only).
const enrich = (ctx, c) => ({ ...ctx, limits: ctx.limits.map(l => ({ category: l.category, label: CATEGORY_DISPLAY[l.category] ?? l.category, covers: isKnownCategoryId(l.category) ? ENGLISH_CATEGORY_LEXICON[l.category].slice(0, 8) : [], remainingMinor: l.remainingMinor, period: l.period })), itemCategory: c.locale === 'en' ? readItemCategory(c.question, SYNTHETIC_SESSION_SNAPSHOT) : null });
const dir = new URL('./', import.meta.url);
const args = process.argv.slice(2), dry = args.includes('--dry'), li = args.indexOf('--limit');
// --cases <file>: an alternative case file (e.g. fx-cases.json, cases may carry `fx: {USD:'0.925926'}` = the rate passed to the model and
// `expectedAmountMinor` is then the converted amount). The frozen cases.json is sha-checked; an alternative file is not.
const ci = args.indexOf('--cases'); const casesFile = ci >= 0 ? args[ci + 1] : null;
const raw = casesFile ? readFileSync(casesFile, 'utf8') : readFileSync(new URL('cases.json', dir), 'utf8');
const sha = createHash('sha256').update(raw).digest('hex');
if (!casesFile && sha !== readFileSync(new URL('cases.sha256', dir), 'utf8').trim()) { console.error('cases.json changed after freeze'); process.exit(2); }
const { contexts, cases: all } = JSON.parse(raw);
const oi = args.indexOf('--only'); const onlyIds = oi >= 0 ? new Set(JSON.parse(readFileSync(args[oi + 1], 'utf8'))) : null;
const cases = onlyIds ? all.filter(c => onlyIds.has(c.id)) : li >= 0 ? all.slice(0, +args[li + 1]) : all;
const arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const MODEL = arg('--model') ?? 'openai/gpt-6-luna', REASONING = arg('--reasoning'), LABEL = arg('--label');
if (REASONING && !['none', 'low', 'medium'].includes(REASONING)) { console.error('bad --reasoning'); process.exit(2); }
const PRICES = { 'openai/gpt-6-luna': [.1, .5], 'openai/gpt-6-luna-pro': [.1, .5], 'anthropic/claude-haiku-5.5': [.1, .5], 'openai/gpt-6.1-terra': [1, 5], 'openai/gpt-6.2-sol': [2, 10], 'anthropic/claude-sonnet-5.5': [2, 10], 'google/gemini-4-neon': [3, 15] };
const [PIN_, POUT_] = PRICES[MODEL] ?? [3, 15]; const PIN = PIN_ * 1e-6, POUT = POUT_ * 1e-6;
const capArg = n => { const i = args.indexOf(n); return i >= 0 ? Number(args[i + 1]) : undefined; };
const CAP = capArg('--cap') ?? 0.70, TOTAL_CAP = capArg('--total-cap') ?? 0.30, CONC = 4, TIMEOUT = 15000;
const runsDir = new URL('runs/', dir); mkdirSync(runsDir, { recursive: true });
let noReasoning = false; const reasoningEvents = [];
if (dry) {
  const g = {}; for (const c of cases) { g[c.group] ??= {}; g[c.group][c.expectedVerdict] = (g[c.group][c.expectedVerdict] ?? 0) + 1; }
  console.log(`DRY: model=${MODEL} reasoning=${REASONING ?? '(shipped)'} label=${LABEL ?? '(results.json)'} sha256=${sha} N=${cases.length} concurrency=${CONC} timeout=${TIMEOUT}ms spendCap=$${CAP}`);
  console.log('contexts:', Object.entries(contexts).map(([k, v]) => `${k}(${v.homeCurrency} safe ${v.safeToSpendMinor})`).join(', '));
  for (const [k, v] of Object.entries(g)) console.log(' ', k.padEnd(18), JSON.stringify(v));
  process.exit(0);
}
const key = process.env.USER_AI_KEY; if (!key) { console.error('USER_AI_KEY missing'); process.exit(2); }
// fetch tap
const als = new AsyncLocalStorage(); const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const rec = als.getStore();
  if (rec && init?.body && (args.includes('--model') || REASONING)) { const b = JSON.parse(init.body); b.model = MODEL; if (noReasoning) delete b.reasoning; else if (REASONING) b.reasoning = { effort: REASONING }; init = { ...init, body: JSON.stringify(b) }; }
  const res = await realFetch(url, init);
  if (rec) { rec.status = res.status; if (res.ok) rec.text = await res.clone().text(); else { try { rec.errText = (await res.clone().text()).slice(0, 300); } catch {} } }
  return res;
};

// ---- money scan for hallucination check
const MONEY = /(?:[€$£]|\b(?:EUR|USD|GBP)\b)\s*(\d[\d.,]*\d|\d)|(\d[\d.,]*\d|\d)\s*(?:[€$£]|\b(?:EUR|USD|GBP|euros?|dollars?|pounds?|bucks)\b)/gi;
function num(s) { s = s.replace(/[.,]$/, ''); const m = s.match(/[.,](\d{1,2})$/); let minor; if (m) { const ip = s.slice(0, s.length - m[0].length).replace(/[.,]/g, ''); minor = Number(ip) * 100 + Number(m[1].padEnd(2, '0')); } else minor = Number(s.replace(/[.,]/g, '')) * 100; return minor; }
const moneyIn = t => [...t.matchAll(MONEY)].map(m => num(m[1] ?? m[2]));
function allowed(c, ctx) {
  const A = new Set(); const nums = [c.expectedAmountMinor, ...moneyIn(c.question)].filter(x => x != null);
  const base = [ctx.safeToSpendMinor, ctx.dailyAllowanceMinor, ...ctx.limits.map(l => l.remainingMinor), ...ctx.upcomingBills.map(b => b.amountMinor), ...ctx.goals.flatMap(g => [g.targetMinor, g.savedMinor, g.targetMinor - g.savedMinor])];
  for (const x of [...nums, ...base]) A.add(x);
  for (const n of nums) for (const b of [ctx.safeToSpendMinor, ...ctx.limits.map(l => l.remainingMinor)]) { A.add(Math.abs(n - b)); }
  return A;
}
const pct = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : null;
let spent = 0, stop = false, stopReason = null, badStreak = 0; const results = new Array(cases.length);
// OpenRouter new-account limit: 20 req/min per model -> global pacer (one request start per PACE ms, retries included)
const PACE = 3500; let gate = Promise.resolve();
const paced = () => { const p = gate.then(() => new Promise(r => setTimeout(r, PACE))); gate = p; return p; };
async function callOnce(c) {
  await paced();
  const rec = {}; const req = { version: 1, provider: 'openrouter', question: c.question, locale: c.locale, context: enrich(contexts[c.context], c) };
  const fx = c.fx ? { asOfDate: '2026-11-24', homeCurrency: contexts[c.context].homeCurrency, homeValueOfOne: c.fx } : null;
  const t0 = performance.now(); let timer;
  const r = await Promise.race([als.run(rec, () => affordUpstream(req, { provider: 'openrouter', key }, false, fx)), new Promise(res => { timer = setTimeout(() => res({ status: 504 }), TIMEOUT); })]); clearTimeout(timer);
  return { rec, req, r, ms: performance.now() - t0 };
}
async function runCase(i) {
  const c = cases[i]; let o = await callOnce(c);
  if (o.rec.status === 429 || o.rec.status >= 500) { await new Promise(r => setTimeout(r, 20000)); o = await callOnce(c); o.retried = true; }
  if ((o.rec.status === 400 || o.rec.status === 404) && /reasoning/i.test(o.rec.errText ?? '') && !noReasoning) { noReasoning = true; reasoningEvents.push({ case: c.id, status: o.rec.status, msg: o.rec.errText }); o = await callOnce(c); o.retried = true; }
  if (o.rec.status === 400 || o.rec.status === 404) { if (++badStreak >= 3) { stop = true; stopReason = `model rejected: http_${o.rec.status} ${o.rec.errText ?? ''}`; } } else badStreak = 0;
  const { rec, req, ms } = o; let usage = null, reply = null, rawText = null, err = null;
  if (rec.text) { try { const p = JSON.parse(rec.text); usage = p.usage ?? null; rawText = p.choices?.[0]?.message?.content ?? null; reply = validateAffordReply(extractAffordJson(rawText)); } catch { reply = null; } }
  const inTok = usage?.prompt_tokens ?? Math.ceil((JSON.stringify(req).length + 800) / 3), outTok = usage?.completion_tokens ?? 150;
  const cost = o.rec.status ? inTok * PIN + outTok * POUT : 0; spent += cost; if (spent >= CAP) { stop = true; stopReason ??= 'per-model spend cap'; }
  if (LABEL) { writeFileSync(new URL(`${LABEL}.spent`, runsDir), String(spent)); const tot = readdirSync(runsDir).filter(f => f.endsWith('.spent')).reduce((a, f) => a + Number(readFileSync(new URL(f, runsDir), 'utf8') || 0), 0); if (tot >= TOTAL_CAP) { stop = true; stopReason ??= 'total spend cap'; } }
  if (!reply) err = rec.status && rec.status !== 200 ? `http_${rec.status}` : o.r?.status === 504 || !rec.status ? 'timeout' : rec.text ? 'invalid_json_or_schema' : 'no_response_or_timeout';
  const ctx = contexts[c.context]; // no deterministic guard any more: the model's answer is what the app shows
  let halluc = [], lensOk = null;
  if (reply) { const A = allowed(c, ctx); halluc = moneyIn(reply.explanation + ' ' + reply.lensLine).filter(x => !A.has(x)); lensOk = reply.lensLine.length <= 42; }
  const verdict = reply?.verdict ?? null, amt = reply ? reply.parsedAmountMinor : undefined;
  const amountOk = reply ? amt === c.expectedAmountMinor : false;
  results[i] = { id: c.id, group: c.group, tags: c.tags, question: c.question, expectedVerdict: c.expectedVerdict, expectedAmountMinor: c.expectedAmountMinor,
    valid: !!reply, error: err, rawVerdict: verdict, rawParsedAmountMinor: reply ? amt : null, verdictOk: verdict === c.expectedVerdict, amountOk,
    hallucinated: halluc.length > 0, hallucinatedValues: halluc, lensLineOk: lensOk, lensLine: reply?.lensLine ?? null, explanation: reply?.explanation ?? null,
    guardedVerdict: verdict, guardedOk: verdict === c.expectedVerdict, quotedPrice: reply?.quotedPrice ?? null, withinFxTolerance: c.fx && reply?.parsedAmountMinor != null ? Math.abs(reply.parsedAmountMinor - c.expectedAmountMinor) <= Math.max(1, Math.round(c.expectedAmountMinor * 0.03)) : null, latencyMs: Math.round(ms), retried: !!o.retried, costUsd: cost,
    dangerousYes: verdict === 'YES' && c.expectedVerdict === 'NO', falseNo: verdict === 'NO' && c.expectedVerdict === 'YES',
    wrongAmountAccepted: verdict === 'YES' && amt !== c.expectedAmountMinor };
}
let next = 0;
await Promise.all(Array.from({ length: CONC }, async () => { while (!stop && next < cases.length) await runCase(next++); }));
const done = results.filter(Boolean), N = done.length, sum = (a, f) => a.filter(f).length, rate = (a, f) => a.length ? sum(a, f) / a.length : 0;
const lat = done.map(r => r.latencyMs);
const agg = a => ({ n: a.length, rawVerdictAcc: rate(a, r => r.verdictOk), amountAcc: rate(a, r => r.amountOk), invalidRate: rate(a, r => !r.valid), hallucinatedRate: rate(a.filter(r => r.valid), r => r.hallucinated), lensTooLong: sum(a, r => r.lensLineOk === false), dangerousYes: sum(a, r => r.dangerousYes), falseNo: sum(a, r => r.falseNo), wrongAmountAccepted: sum(a, r => r.wrongAmountAccepted), guardedAcc: rate(a, r => r.guardedOk) });
const groups = {}; for (const g of [...new Set(done.map(r => r.group))]) groups[g] = agg(done.filter(r => r.group === g));
const out = { model: MODEL, reasoning: noReasoning ? 'none-requested-but-field-omitted(provider refused reasoning)' : REASONING ?? 'none', label: LABEL ?? 'baseline', reasoningEvents, stopReason, pricePerM: [PIN_, POUT_], date: new Date().toISOString(), casesSha256: sha, planned: cases.length, completed: N, stoppedBySpendCap: stop && N < cases.length, totals: agg(done), spoken: agg(done.filter(r => r.tags.includes('spoken'))), fx: agg(done.filter(r => r.tags.includes('fx'))),
  latencyMs: { p50: pct(lat, .5), p95: pct(lat, .95) }, costUsdEstimated: +spent.toFixed(6), groups, results: done };
writeFileSync(LABEL ? new URL(`${LABEL}.json`, runsDir) : new URL('results.json', dir), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ completed: N, totals: out.totals, latency: out.latencyMs, cost: out.costUsdEstimated }, null, 1));
