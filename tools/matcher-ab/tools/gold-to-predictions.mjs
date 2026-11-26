// Scorer self-check helper: writes the HOLDOUT gold as a prediction file in the B format.
// The output contains answers: never give it to the B participant.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { goldInterpretation, loadCorpus, stableJson, verifyLock } from './lib.mjs';

const out = resolve(process.argv[2] ?? 'out/gold-as-predictions.HOLDOUT.json');
verifyLock();
const { cases } = loadCorpus();
const predictions = cases.map((c) => {
  const i = goldInterpretation(c.gold);
  return { id: c.id, ...i, ...(i.action === 'CLARIFY' && i.amountCents === null ? { amountCents: null } : {}) };
});
writeFileSync(out, stableJson({ label: 'gold-self-check', predictions }));
console.log(`wrote ${predictions.length} holdout-derived predictions to ${out}`);
