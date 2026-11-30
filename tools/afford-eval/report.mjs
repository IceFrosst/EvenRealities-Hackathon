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
