#!/usr/bin/env node
// Field watch: records the builds other teams have submitted to the hackathon
// and reports how crowded each track and app is.
//
// It reads the public builds list on DoraHacks through the pi agent's visible
// Chrome (the same browser a person would use). If DoraHacks shows a human
// check, the script waits a few minutes for someone to solve it in the window
// and otherwise gives up for this run. It never tries to solve the check.
//
// Usage: node tools/field-watch/field-watch.mjs [--no-git] [--force]
//   --no-git  write the files but do not commit or push
//   --force   run even after the stop date

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	APPS,
	classifyApps,
	mergeSnapshot,
	renderReport,
	updateHistory,
} from "./lib.mjs";

const HACKATHON = "even-realities";
const BUILDS_URL = `https://dorahacks.io/hackathon/${HACKATHON}/build`;
// Submissions close Nov 29, 23:59 Dubai. Builds can still be approved during
// judging (Nov 30 – Dec 1), so keep checking until the end of Dec 1 Dubai time.
const STOP_AFTER = new Date("2026-12-02T00:00:00+04:00");
const HUMAN_CHECK_WAIT_MS = 3 * 60 * 1000;

const args = new Set(process.argv.slice(2));
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..");
const fieldDir = join(repo, "docs", "field");
const snapshotPath = join(fieldDir, "builds.json");
const historyPath = join(fieldDir, "history.json");
const statePath = join(fieldDir, "state.json");
const reportPath = join(repo, "docs", "FIELD_WATCH.md");
const ideaPath = join(here, "our-idea.json");
const CDP = `http://127.0.0.1:${process.env.PI_AGENT_BROWSER_PORT ?? "9222"}`;

const log = (msg) => console.log(`[field-watch ${new Date().toISOString()}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function loadPuppeteer() {
	const base =
		process.env.FIELD_WATCH_PUPPETEER ??
		join(homedir(), ".pi/agent/skills/pi-skills/browser-tools/node_modules/puppeteer-core");
	if (!existsSync(base)) throw new Error(`puppeteer-core not found at ${base} (set FIELD_WATCH_PUPPETEER)`);
	return createRequire(join(base, "package.json"))(base);
}

async function connectBrowser(puppeteer) {
	const connect = () => puppeteer.connect({ browserURL: CDP, defaultViewport: null });
	try {
		return { browser: await connect(), startedByUs: false };
	} catch {
		log("agent Chrome is not running; starting it");
		const started = spawnSync("pi-browser-start", [], { encoding: "utf8", timeout: 60_000 });
		if (started.status !== 0) {
			throw new Error(`pi-browser-start failed: ${(started.stderr || started.stdout || "").trim()}`);
		}
		return { browser: await connect(), startedByUs: true };
	}
}

const isHumanCheck = (page) =>
	page.evaluate(() => /confirm you are human/i.test(`${document.title}\n${document.body?.innerText ?? ""}`.slice(0, 2000)));

// Runs in the page. Loads the whole list, then reads every card.
async function scrapeInPage() {
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
	const cards = () => document.querySelectorAll(".buidl-card");

	for (let round = 0; round < 200; round++) {
		const more = Array.from(document.querySelectorAll("button, div, span, a"))
			.filter((e) => e.children.length <= 1 && /^View More/.test(clean(e.innerText)))
			.pop();
		if (!more) break;
		const before = cards().length;
		more.scrollIntoView({ block: "center" });
		more.click();
		for (let i = 0; i < 40 && cards().length === before; i++) await sleep(250);
		if (cards().length === before) break;
	}

	const trackBox = (card) => {
		const label = Array.from(card.querySelectorAll("span")).find((s) => clean(s.textContent) === "TRACK");
		return label ? label.parentElement : null;
	};

	const builds = [];
	for (const card of cards()) {
		const links = Array.from(card.querySelectorAll('a[href^="/build/"], a[href^="/buidl/"]'));
		const id = links[0]?.getAttribute("href").match(/\d+/)?.[0];
		if (!id) continue;
		const main = links.find((a) => a.children.length > 0) ?? links[0];
		const tagRow = main.lastElementChild;
		const tags = tagRow
			? Array.from(tagRow.querySelectorAll("span")).map((s) => clean(s.textContent)).filter((t) => t && t !== "No tags")
			: [];

		const tracks = [];
		let box = trackBox(card);
		if (box) {
			const read = () => {
				const spans = Array.from(trackBox(card)?.querySelectorAll("span") ?? []).map((s) => clean(s.textContent));
				return { name: spans[1], total: Number((spans[2] ?? "").match(/of (\d+)/)?.[1] ?? 1) };
			};
			const first = read();
			if (first.name) tracks.push(first.name);
			for (let i = 1; i < first.total; i++) {
				const next = trackBox(card)?.parentElement.querySelectorAll("button")[1];
				if (!next) break;
				const previous = read().name;
				next.click();
				for (let w = 0; w < 20 && read().name === previous; w++) await sleep(100);
				const name = read().name;
				if (name && !tracks.includes(name)) tracks.push(name);
			}
		}

		builds.push({
			id,
			title: clean(card.querySelector("span[title]")?.getAttribute("title")),
			description: clean(card.querySelector("div[title]")?.getAttribute("title")),
			builder: clean(card.querySelector('a[href^="/builder/"]')?.innerText),
			tags,
			tracks,
		});
	}

	const body = document.body.innerText;
	return {
		builds,
		listedBuilds: Number(body.match(/Builds\s+(\d+)/)?.[1] ?? NaN),
		hackers: Number(body.match(/Hackers\s+(\d+)/)?.[1] ?? NaN),
	};
}

async function scrape() {
	const puppeteer = loadPuppeteer();
	const { browser, startedByUs } = await connectBrowser(puppeteer);
	let page;
	try {
		page = await browser.newPage();
		await page.goto(BUILDS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });

		const deadline = Date.now() + HUMAN_CHECK_WAIT_MS;
		let warned = false;
		while (await isHumanCheck(page)) {
			if (!warned) log("DoraHacks is showing a human check; waiting for someone to solve it in the Chrome window");
			warned = true;
			if (Date.now() > deadline) return { status: "blocked" };
			await sleep(5000);
		}

		await page.waitForSelector(".buidl-card", { timeout: 45_000 });
		await sleep(1500);
		return { status: "ok", ...(await page.evaluate(scrapeInPage)) };
	} finally {
		await page?.close().catch(() => {});
		await browser.disconnect();
		if (startedByUs) spawnSync("pi-browser-stop", [], { timeout: 30_000 });
	}
}

function git(...gitArgs) {
	return execFileSync("git", ["-C", repo, ...gitArgs], { encoding: "utf8" }).trim();
}

function commitAndPush(message) {
	const paths = ["docs/field", "docs/FIELD_WATCH.md"];
	const branch = git("rev-parse", "--abbrev-ref", "HEAD");
	if (branch !== "main") {
		log(`on branch "${branch}", not main: files written, commit skipped`);
		return;
	}
	git("add", "--", ...paths);
	const changed = spawnSync("git", ["-C", repo, "diff", "--cached", "--quiet", "--", ...paths]).status !== 0;
	if (!changed) {
		log("no changes to commit");
		return;
	}
	// Path-limited commit: anything else that happens to be staged stays out.
	git("commit", "-q", "-m", message, "--", ...paths);
	const push = spawnSync("git", ["-C", repo, "push", "-q"], { encoding: "utf8" });
	if (push.status === 0) log(`committed and pushed ${git("rev-parse", "--short", "HEAD")}`);
	else log(`committed ${git("rev-parse", "--short", "HEAD")}, push failed (left for the next sync): ${push.stderr.trim()}`);
}

async function main() {
	const now = new Date();
	if (now > STOP_AFTER && !args.has("--force")) {
		log("hackathon judging is over; nothing to do. Remove the timer: tools/field-watch/install.sh --remove");
		return 0;
	}

	mkdirSync(fieldDir, { recursive: true });
	const state = readJson(statePath, {});
	const previous = readJson(snapshotPath, { builds: {} });
	const idea = readJson(ideaPath, { summary: "", keywords: [] });

	let result;
	try {
		result = await scrape();
	} catch (error) {
		result = { status: "error", error: String(error?.message ?? error) };
	}

	state.lastAttempt = now.toISOString();
	state.lastAttemptStatus = result.status;
	state.lastError = result.error ?? null;

	if (result.status === "ok" && result.builds.length === 0) {
		result = { status: "error", error: "the builds list loaded but no build cards were found (page layout may have changed)" };
		state.lastAttemptStatus = "error";
		state.lastError = result.error;
	}

	let snapshot = previous;
	let newIds = [];
	let history = readJson(historyPath, []);
	if (result.status === "ok") {
		const builds = result.builds.map((b) => ({ ...b, apps: classifyApps(b, APPS) }));
		({ snapshot, newIds } = mergeSnapshot(previous, builds, now.toISOString()));
		snapshot.hackathon = BUILDS_URL;
		snapshot.listedBuilds = result.listedBuilds;
		snapshot.hackers = result.hackers;
		history = updateHistory(history, snapshot, now.toISOString());
		state.lastSuccess = now.toISOString();
		state.lastNewIds = newIds;
		writeJson(snapshotPath, snapshot);
		writeJson(historyPath, history);
		log(`ok: ${result.builds.length} builds read (page says ${result.listedBuilds}), ${newIds.length} new`);
	} else {
		log(`${result.status}: ${result.error ?? "human check was not solved in time"}; snapshot left unchanged`);
	}

	writeJson(statePath, state);
	writeFileSync(reportPath, renderReport({ snapshot, history, state, idea }));

	if (!args.has("--no-git")) {
		const active = Object.values(snapshot.builds).filter((b) => !b.missingSince).length;
		const message =
			result.status === "ok"
				? `Field watch: ${active} builds, ${newIds.length} new`
				: `Field watch: check ${result.status}`;
		try {
			commitAndPush(message);
		} catch (error) {
			log(`git step failed: ${String(error?.message ?? error)}`);
			return 1;
		}
	}
	return result.status === "ok" ? 0 : 2;
}

process.exit(await main());
