// node tools/afford-eval/report.mjs  -> RESULTS.md from results.json
import { readFileSync, writeFileSync } from 'node:fs';
const d = JSON.parse(readFileSync(new URL('results.json', import.meta.url), 'utf8')); const T = d.totals, P = x => (100 * x).toFixed(1) + '%';
const R = d.results; const cnt = f => R.filter(f).length;
const rank = r => r.dangerousYes ? 0 : r.falseNo ? 1 : r.wrongAmountAccepted ? 2 : !r.valid ? 3 : 4;
const worst = R.filter(r => !r.verdictOk || !r.amountOk || !r.valid).sort((a, b) => rank(a) - rank(b)).slice(0, 15);
const L = [];
L.push(`# Afford eval: hosted model purchase answers`, '', `- Model: \`${d.model}\` via OpenRouter, reasoning effort none (shipped \`affordUpstream\` prompt, \`backend/src/afford.ts\`)`, `- Date: ${d.date}`, `- Case file sha256: \`${d.casesSha256}\` (frozen: \`cases.json\` + \`cases.sha256\`; runner refuses a changed file)`, `- N: ${d.completed} of ${d.planned} planned${d.stoppedBySpendCap ? ' (STOPPED by spend cap)' : ''}`, '',
 '## Headline', '', '| Metric | Value |', '|---|---|',
 `| Raw verdict accuracy | ${P(T.rawVerdictAcc)} (${cnt(r => r.verdictOk)}/${T.n}) |`, `| Raw amount accuracy | ${P(T.amountAcc)} |`, `| Invalid JSON/schema or call failure rate | ${P(T.invalidRate)} (${cnt(r => !r.valid)}) |`,
 `| Hallucinated-number rate (valid replies) | ${P(T.hallucinatedRate)} (${cnt(r => r.hallucinated)}) |`, `| lensLine > 42 chars | ${T.lensTooLong} |`,
 `| Dangerous: raw YES where expected NO | ${T.dangerousYes} |`, `| Raw NO where expected YES | ${T.falseNo} |`, `| YES with wrong/unexpected amount | ${T.wrongAmountAccepted} |`,
 `| Guarded accuracy (after \`enforceAfford\`) | ${P(T.guardedAcc)} |`, `| Latency p50 / p95 | ${d.latencyMs.p50} ms / ${d.latencyMs.p95} ms |`, `| Estimated cost | $${d.costUsdEstimated} |`, '',
 '## Per category', '', '| Category | N | Raw verdict | Amount | Invalid | Halluc. | Dangerous YES | False NO | Guarded |', '|---|---|---|---|---|---|---|---|---|');
for (const [g, a] of Object.entries(d.groups)) L.push(`| ${g} | ${a.n} | ${P(a.rawVerdictAcc)} | ${P(a.amountAcc)} | ${P(a.invalidRate)} | ${P(a.hallucinatedRate)} | ${a.dangerousYes} | ${a.falseNo} | ${P(a.guardedAcc)} |`);
L.push('', '## Reported separately', '',
 `- \`fx\` (foreign currency, current contract expects CLARIFY; owner wants conversion later): n=${d.fx.n}, raw verdict ${P(d.fx.rawVerdictAcc)}, guarded ${P(d.fx.guardedAcc)}.`,
 `- \`spoken\` (spelled-out numbers such as "fifty euros"; labelled with the amount): n=${d.spoken.n}, raw verdict ${P(d.spoken.rawVerdictAcc)}, amount ${P(d.spoken.amountAcc)}, guarded ${P(d.spoken.guardedAcc)}. The shipped \`explicitPrice\` regex cannot read spelled-out numbers, so the guard turns these into CLARIFY (guard limitation).`,
 '- Guard note: `enforceAfford` forces NO when the amount exceeds ANY limit in the context, not only the matching category, so it can differ from the labels (which use the matching category only).',
 '- Guard finding: `explicitPrice` rejects a price directly followed by a full stop or comma (e.g. "It costs 95.81 EUR.", "6.55." at sentence end), so the guard turns such correct NO answers into CLARIFY (15 clear-no cases lost this way). The guarded column is therefore lower than raw in several categories.',
 '- Hallucination check: money tokens (sign or currency word) in explanation/lensLine must equal an amount in the question, safe-to-spend, a limit remaining, bill, goal target/saved/gap, daily allowance, or the absolute difference of a question amount and safe/limit.',
 '- Cost uses `usage` from responses ($0.10/M in, $0.50/M out).', '', `## Worst failures (up to 15; dangerous first)`, '', '| Case | Question | Expected | Got (raw) | Note |', '|---|---|---|---|---|');
for (const r of worst) L.push(`| ${r.id} | ${r.question.replace(/\|/g, '\\|')} | ${r.expectedVerdict} ${r.expectedAmountMinor ?? ''} | ${r.rawVerdict ?? 'INVALID'} ${r.rawParsedAmountMinor ?? ''} | ${r.error ?? (r.dangerousYes ? 'dangerous YES' : r.falseNo ? 'false NO' : '')} |`);
L.push('', '## Rerun', '', '```', 'export USER_AI_KEY="$(op read \'op://agent-general/tgu6doccwpmajc3xrudyo4qve4/credential\')"', 'node --experimental-strip-types tools/afford-eval/run.mjs   # add --dry for the plan only', 'node tools/afford-eval/report.mjs', '```',
 '', 'Notes: the OpenRouter account is limited to 20 requests/min for this model, so the runner paces one request start per 3.5 s (concurrency 4 workers, one retry after 20 s on 429/5xx). `affordUpstream` has its own fixed 10 s timeout; the runner adds a 15 s outer cap. A first unpaced run hit the rate limit (182 of 210 calls 429) and was discarded; cases were unchanged.', '');
writeFileSync(new URL('RESULTS.md', import.meta.url), L.join('\n'));

// ---- COMPARISON.md (questionable subset, runs/*.json)
import { readdirSync, existsSync } from 'node:fs';
const ids = JSON.parse(readFileSync(new URL('questionable-ids.json', import.meta.url), 'utf8'));
const order = ['luna-low', 'luna-pro', 'haiku55', 'terra61', 'sol62', 'sonnet55'];
const runs = { baseline: d }; for (const l of order) { const f = new URL(`runs/${l}.json`, import.meta.url); if (existsSync(f)) runs[l] = JSON.parse(readFileSync(f, 'utf8')); }
const sets = Object.values(runs).map(r => new Set(r.results.map(x => x.id)));
const common = ids.filter(i => sets.every(s => s.has(i)));
const by = {}; for (const [l, r] of Object.entries(runs)) by[l] = Object.fromEntries(r.results.map(x => [x.id, x]));
const rows = l => common.map(i => by[l][i]); const pc = (a, f) => a.length ? P(a.filter(f).length / a.length) : 'n/a';
const pcts = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const stat = l => { const a = rows(l), v = a.filter(r => r.valid); const run = runs[l]; const perCall = run.costUsdEstimated / run.results.length;
  return { l, a, acc: a.filter(r => r.verdictOk).length / a.length, dy: a.filter(r => r.dangerousYes).length, fn: a.filter(r => r.falseNo).length, amt: pc(a, r => r.amountOk), hal: v.length ? `${P(v.filter(r => r.hallucinated).length / v.length)} (${v.filter(r => r.hallucinated).length}/${v.length})` : 'n/a', inv: `${P(a.filter(r => !r.valid).length / a.length)} (${a.filter(r => !r.valid).length}; ${a.filter(r => r.error === 'timeout').length} timeouts)`, p50: pcts(a.map(r => r.latencyMs), .5), p95: pcts(a.map(r => r.latencyMs), .95), c210: perCall * 210, n: run.results.length }; };
const S = Object.keys(runs).map(stat);
const C = [`# Afford eval: model comparison on the questionable subset`, '',
 `**This is NOT overall accuracy.** To avoid burning credit, only the ${ids.length} cases the baseline (\`openai/gpt-6-luna\`, reasoning none) got wrong (raw verdict or amount), answered with an invalid reply, or answered with a hallucinated number were rerun (ids: \`questionable-ids.json\`). The subset is biased toward hard cases; for the baseline, verdict accuracy on the verdict-failure cases is 0% by construction, so its subset score is a floor, and the others get a free "regression to the mean". Same frozen cases (sha256 \`${d.casesSha256}\`), shipped prompt, scoring unchanged.`, '',
 `A spend cap stopped the step early: not every model finished all ${ids.length} cases. All numbers below use the ${common.length} cases that every model (and the baseline) answered. Per-model completed counts: ${S.map(s => `${s.l} ${s.n}`).join(', ')}.`, '',
 '| Model | Reasoning | Raw verdict acc | Dangerous YES | False NO | Amount acc | Halluc. rate (valid) | Invalid/failed (incl. timeouts) | p50 / p95 ms | Est. cost for 210 calls |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const s of S) { const r = runs[s.l]; C.push(`| ${s.l === 'baseline' ? 'openai/gpt-6-luna (baseline)' : r.model} | ${s.l === 'baseline' ? 'none' : r.reasoning.startsWith('none-requested') ? 'provider-mandatory (field omitted)' : r.reasoning} | ${P(s.acc)} (${s.a.filter(x => x.verdictOk).length}/${common.length}) | ${s.dy} | ${s.fn} | ${s.amt} | ${s.hal} | ${s.inv} | ${s.p50} / ${s.p95} | $${s.c210.toFixed(3)}${s.l === 'baseline' ? ' (actual full run $0.0157)' : ''} |`); }
const cats = [...new Set(common.map(i => by.baseline[i].group))];
C.push('', '## Per-category raw verdict accuracy (subset)', '', `| Category (n in subset) | ${S.map(s => s.l).join(' | ')} |`, `|---|${S.map(() => '---').join('|')}|`);
for (const g of cats) { const ci = common.filter(i => by.baseline[i].group === g); C.push(`| ${g} (${ci.length}) | ${S.map(s => pc(ci.map(i => by[s.l][i]), r => r.verdictOk)).join(' | ')} |`); }
const cands = S.filter(s => s.l !== 'baseline' && s.n > 0).sort((a, b) => b.acc - a.acc || a.dy - b.dy).slice(0, 3);
C.push('', `## Remaining dangerous-YES cases of the 3 best models (${cands.map(s => s.l).join(', ')})`, '', '| Case | Question | Model(s) answering YES (expected NO) |', '|---|---|---|');
const dyIds = [...new Set(cands.flatMap(s => s.a.filter(r => r.dangerousYes).map(r => r.id)))];
for (const i of dyIds) C.push(`| ${i} | ${by.baseline[i].question.replace(/\|/g, '\\|')} | ${cands.filter(s => by[s.l][i].dangerousYes).map(s => s.l).join(', ')} |`);
if (!dyIds.length) C.push('| none | | |');
const others = S.filter(s => s.l !== 'baseline'); const sus = [];
for (const i of common) { const ans = others.map(s => by[s.l][i]).filter(r => r.valid); const dis = ans.filter(r => !r.verdictOk); if (ans.length >= 3 && dis.length > ans.length / 2) sus.push({ i, ans, dis }); }
C.push('', '## Possible label errors (most valid model answers disagree with the label; labels NOT changed)', '', '| Case | Question | Label | Model answers (disagreeing/valid) | Baseline |', '|---|---|---|---|---|');
for (const x of sus) { const b = by.baseline[x.i]; C.push(`| ${x.i} | ${b.question.replace(/\|/g, '\\|')} | ${b.expectedVerdict} ${b.expectedAmountMinor ?? ''} | ${x.dis.length}/${x.ans.length}: ${[...new Set(x.dis.map(r => r.rawVerdict))].join('/')} | ${b.rawVerdict} |`); }
if (!sus.length) C.push('| none | | | | |');
C.push('', '## Notes', '');
for (const [l, r] of Object.entries(runs)) if (l !== 'baseline') C.push(`- ${l}: completed ${r.results.length}/${r.planned}${r.stopReason ? `, stopped: ${r.stopReason}` : ''}${r.reasoningEvents.length ? `; provider rejected the reasoning field (400 "${JSON.parse(r.reasoningEvents[0].msg).error.message}"), retried without it` : ''}.`);
C.push('- Cost for 210 calls is the measured per-call average on the subset times 210 (the subset is not representative of token counts, e.g. reasoning tokens on mandatory-reasoning models). Subset total actually spent is in `runs/*.json` (`costUsdEstimated`).', '- Timeouts are failures at the shipped 10 s upstream limit (`affordUpstream`), which matters on glasses.');
writeFileSync(new URL('COMPARISON.md', import.meta.url), C.join('\n') + '\n');
