#!/usr/bin/env node
// Deterministic numbers from the catalogue scan (docs/catalogue/apps.json):
// how many published apps mention each app the hackathon lists, and an
// estimate of how complete the scan is. Prints JSON; no network access.
//
// Usage: node tools/catalogue-scan/stats.mjs [--compact <file>]
//   --compact <file>  also write one line of JSON per app (description cut to
//                     400 characters) for handing to a reviewer

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APPS } from "../field-watch/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(resolve(here, "..", ".."), "docs", "catalogue");
const apps = JSON.parse(readFileSync(join(dir, "apps.json"), "utf8"));
const queries = JSON.parse(readFileSync(join(dir, "queries.json"), "utf8"));

const entries = Object.entries(apps).map(([id, a]) => ({ id, ...a }));
const text = (a) => [a.name, a.tagline, ...(a.tags ?? []), a.description ?? ""].join(" \n ");
const headline = (a) => [a.name, a.tagline, ...(a.tags ?? [])].join(" \n ");
const by = (phase) => entries.filter((a) => a.foundBy?.includes(phase));

// Per listed app: "headline" = named in the app's name, tagline or tags (the
// app is about it); "anywhere" also counts a mention in the long description.
const listedApps = APPS.map((app) => {
	const inHeadline = entries.filter((a) => app.pattern.test(headline(a)));
	const anywhere = entries.filter((a) => app.pattern.test(text(a)));
	return {
		app: app.name,
		track: app.track,
		headline: inHeadline.length,
		anywhere: anywhere.length,
		headlineApps: inHeadline.map((a) => a.name),
		descriptionOnlyApps: anywhere.filter((a) => !inHeadline.includes(a)).map((a) => a.name),
	};
});

// Completeness. The keyword list and the letter-prefix crawl are two different
// samples of the same catalogue. If the keyword list were complete for apps
// that mention a listed app, every such app the prefix crawl found would also
// have been found by a keyword.
const relevant = (a) => APPS.some((app) => app.pattern.test(text(a)));
const keywordSet = new Set(by("keywords").map((a) => a.id));
const prefixApps = by("prefixes");
const prefixRelevant = prefixApps.filter(relevant);
const overlap = prefixApps.filter((a) => keywordSet.has(a.id)).length;
const saturated = (phase) => Object.values(queries).filter((q) => q.phase === phase && q.ids.length >= 6).length;
const count = (phase) => Object.values(queries).filter((q) => q.phase === phase).length;

const result = {
	apps: entries.length,
	withDescription: entries.filter((a) => a.description).length,
	queries: { keywords: count("keywords"), prefixes: count("prefixes") },
	queriesAtTheSixResultCap: { keywords: saturated("keywords"), prefixes: saturated("prefixes") },
	foundBy: {
		keywords: keywordSet.size,
		prefixes: prefixApps.length,
		both: overlap,
		frontPage: by("frontpage").length,
		frontPageAlsoFoundBySearch: by("frontpage").filter((a) => a.foundBy.length > 1).length,
	},
	keywordRecallOnPrefixSample: {
		allApps: prefixApps.length ? +(overlap / prefixApps.length).toFixed(3) : null,
		appsMentioningAListedApp: prefixRelevant.length
			? +(prefixRelevant.filter((a) => keywordSet.has(a.id)).length / prefixRelevant.length).toFixed(3)
			: null,
		sampleSize: prefixRelevant.length,
		missedByKeywords: prefixRelevant.filter((a) => !keywordSet.has(a.id)).map((a) => `${a.name}: ${a.tagline}`),
	},
	// Two-sample (Lincoln-Petersen) estimate. Both samples favour apps the
	// search ranks well, so the true catalogue is likely larger than this.
	estimatedCatalogueSize: overlap ? Math.round((keywordSet.size * prefixApps.length) / overlap) : null,
	categories: Object.entries(
		entries.flatMap((a) => a.category ?? []).reduce((acc, c) => ({ ...acc, [c]: (acc[c] ?? 0) + 1 }), {}),
	).sort((a, b) => b[1] - a[1]),
	listedApps,
};

const compactAt = process.argv.indexOf("--compact");
if (compactAt > -1) {
	const lines = entries.map((a) =>
		JSON.stringify({
			id: a.id,
			name: a.name,
			by: a.creator,
			tagline: a.tagline,
			category: a.category ?? [],
			tags: a.tags ?? [],
			description: (a.description ?? "").replace(/\s+/g, " ").slice(0, 400),
			trending: a.trending,
		}),
	);
	writeFileSync(process.argv[compactAt + 1], `${lines.join("\n")}\n`);
}

console.log(JSON.stringify(result, null, 1));
