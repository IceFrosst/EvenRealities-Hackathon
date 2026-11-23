#!/usr/bin/env node
// Catalogue scan: collects as much of the public Even Hub catalogue as its
// search allows, so "is there already an app for X" can be answered from data.
//
// The search returns at most 6 apps per query and has no paging, so one query
// proves little. This script unions many queries:
//   1. keywords: a targeted list per hackathon track (keywords.mjs)
//   2. prefixes: every single letter and every two-letter prefix, as an
//      unbiased second sample (used to estimate how much the keywords missed)
//   3. details: description, category and tags for every app found
//
// It is resumable: finished queries and details are skipped on the next run.
// Requests are spaced out and back off when the API says "rate limit exceeded".
//
// Usage: node tools/catalogue-scan/scan.mjs [keywords] [prefixes] [details]
//        (no arguments = all three phases)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYWORDS } from "./keywords.mjs";

const API = "https://hub.evenrealities.com/api/v1/storefront";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
const SPACING_MS = Number(process.env.SCAN_SPACING_MS ?? 2200);
const BACKOFF_MS = Number(process.env.SCAN_BACKOFF_MS ?? 65_000);

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(resolve(here, "..", ".."), "docs", "catalogue");
const appsPath = join(outDir, "apps.json");
const queriesPath = join(outDir, "queries.json");
mkdirSync(outDir, { recursive: true });

const read = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
const apps = read(appsPath, {});
const queries = read(queriesPath, {});
const save = () => {
	writeFileSync(appsPath, `${JSON.stringify(apps, null, 1)}\n`);
	writeFileSync(queriesPath, `${JSON.stringify(queries, null, 1)}\n`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(`[scan ${new Date().toISOString().slice(11, 19)}] ${msg}`);

let lastCall = 0;
async function call(path) {
	for (let attempt = 0; attempt < 8; attempt++) {
		const wait = lastCall + SPACING_MS - Date.now();
		if (wait > 0) await sleep(wait);
		lastCall = Date.now();
		let body;
		try {
			const res = await fetch(`${API}${path}`, { headers: { "user-agent": UA, accept: "application/json" } });
			body = await res.json();
		} catch (error) {
			log(`network error on ${path}: ${error.message}; retrying`);
			await sleep(10_000);
			continue;
		}
		if (body.code === 0) return body.data;
		if (/rate limit/i.test(body.message ?? "")) {
			log("rate limited; pausing");
			await sleep(BACKOFF_MS);
			continue;
		}
		throw new Error(`${path}: code ${body.code} ${body.message}`);
	}
	throw new Error(`${path}: gave up after repeated rate limits`);
}

async function search(query, phase) {
	if (queries[query]) return;
	const data = await call(`/search?q=${encodeURIComponent(query)}`);
	const items = data?.items ?? [];
	queries[query] = { phase, ids: items.map((i) => i.package_id) };
	for (const item of items) {
		const app = (apps[item.package_id] ??= { name: item.name, creator: item.creator_name, tagline: item.tagline, foundBy: [] });
		if (!app.foundBy.includes(phase)) app.foundBy.push(phase);
	}
}

async function runQueries(list, phase) {
	const todo = list.filter((q) => !queries[q]);
	log(`${phase}: ${todo.length} queries to run (${list.length - todo.length} already done)`);
	for (const [i, query] of todo.entries()) {
		await search(query, phase);
		if (i % 20 === 19) {
			save();
			log(`${phase}: ${i + 1}/${todo.length}, ${Object.keys(apps).length} apps so far`);
		}
	}
	save();
}

async function runDiscovery() {
	const data = await call("/discovery");
	for (const plugin of data?.plugins ?? []) {
		const app = (apps[plugin.package_id] ??= { name: plugin.name, creator: plugin.creator_name, tagline: plugin.tagline, foundBy: [] });
		if (!app.foundBy.includes("frontpage")) app.foundBy.push("frontpage");
	}
	for (const [list, entries] of Object.entries(data?.rankings ?? {})) {
		for (const [rank, entry] of entries.entries()) if (apps[entry.package_id]) apps[entry.package_id][list] = rank + 1;
	}
	save();
}

async function runDetails() {
	const todo = Object.keys(apps).filter((id) => apps[id].description === undefined);
	log(`details: ${todo.length} apps to fetch`);
	for (const [i, id] of todo.entries()) {
		try {
			const d = await call(`/detail?package_id=${encodeURIComponent(id)}`);
			Object.assign(apps[id], { description: d?.description ?? "", category: d?.category ?? [], tags: d?.tags ?? [] });
		} catch (error) {
			log(`detail failed for ${id}: ${error.message}`);
			apps[id].description = "";
		}
		if (i % 20 === 19) {
			save();
			log(`details: ${i + 1}/${todo.length}`);
		}
	}
	save();
}

const letters = "abcdefghijklmnopqrstuvwxyz".split("");
const prefixes = [...letters, ...letters.flatMap((a) => letters.map((b) => a + b))];
const phases = process.argv.slice(2);
const want = (name) => phases.length === 0 || phases.includes(name);

if (want("keywords")) {
	await runDiscovery();
	await runQueries([...new Set(KEYWORDS.map((k) => k.toLowerCase()))], "keywords");
}
if (want("prefixes")) await runQueries(prefixes, "prefixes");
if (want("details")) await runDetails();
log(`done: ${Object.keys(apps).length} apps, ${Object.keys(queries).length} queries`);
