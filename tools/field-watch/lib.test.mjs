import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyApps, classifyThemes, matchIdea, md, mergeSnapshot, renderReport, trackCounts, updateHistory } from "./lib.mjs";

const build = (over = {}) => ({
	id: "1",
	title: "Glance",
	description: "Telegram triage on your glasses. Reply or park it.",
	builder: "someone",
	tags: [],
	tracks: ["Messaging & News"],
	...over,
});

test("classifyApps finds listed apps in title, description and tags", () => {
	assert.deepEqual(classifyApps(build()), ["Telegram"]);
	assert.deepEqual(
		classifyApps(build({ title: "HeadsUp", description: "1-tap Hyperliquid + Polymarket paper companion", tags: ["Binance"] })),
		["Polymarket", "Hyperliquid", "Binance"],
	);
	assert.deepEqual(classifyApps(build({ title: "Button", description: "Nothing relevant" })), []);
});

test("classifyApps does not match apps inside other words", () => {
	assert.deepEqual(classifyApps(build({ title: "Baton", description: "one button to slacken notional risk" })), []);
});

test("classifyThemes labels idea shapes", () => {
	assert.deepEqual(classifyThemes(build()), ["Message triage / digest", "Reply by voice or draft"]);
});

test("matchIdea is case-insensitive and ignores blank keywords", () => {
	assert.deepEqual(matchIdea(build(), ["TRIAGE", "", "calendar"]), ["TRIAGE"]);
	assert.deepEqual(matchIdea(build(), []), []);
});

test("mergeSnapshot tracks new, kept and missing builds", () => {
	const first = mergeSnapshot({ builds: {} }, [build({ id: "1" }), build({ id: "2" })], "2026-11-24T07:00:00.000Z");
	assert.deepEqual(first.newIds, ["1", "2"]);
	assert.equal(first.snapshot.builds["1"].url, "https://dorahacks.io/build/1");

	const second = mergeSnapshot(first.snapshot, [build({ id: "2" }), build({ id: "3" })], "2026-11-25T07:00:00.000Z");
	assert.deepEqual(second.newIds, ["3"]);
	assert.equal(second.snapshot.builds["2"].firstSeen, "2026-11-24T07:00:00.000Z");
	assert.equal(second.snapshot.builds["2"].lastSeen, "2026-11-25T07:00:00.000Z");
	assert.equal(second.snapshot.builds["1"].missingSince, "2026-11-25T07:00:00.000Z");

	const third = mergeSnapshot(second.snapshot, [build({ id: "1" })], "2026-11-26T07:00:00.000Z");
	assert.equal(third.snapshot.builds["1"].missingSince, undefined, "a build that reappears is active again");
	assert.deepEqual(third.newIds, []);
	assert.equal(third.snapshot.builds["2"].missingSince, "2026-11-26T07:00:00.000Z");
});

test("trackCounts counts a two-track build in both and skips missing builds", () => {
	const { snapshot } = mergeSnapshot(
		{ builds: { 9: build({ id: "9", missingSince: "x" }) } },
		[build({ id: "1" }), build({ id: "2", tracks: ["Messaging & News", "Crypto & DeFi"] }), build({ id: "3", tracks: [] })],
		"2026-11-24T07:00:00.000Z",
	);
	assert.deepEqual(trackCounts(snapshot), {
		"Messaging & News": 2,
		"Crypto & DeFi": 1,
		"Exchanges & Stocks": 0,
		"AI Assistants & Work": 0,
		"(no track shown)": 1,
	});
});

test("updateHistory keeps one entry per day", () => {
	const { snapshot } = mergeSnapshot({ builds: {} }, [build()], "2026-11-24T07:00:00.000Z");
	let history = updateHistory([], snapshot, "2026-11-24T07:00:00.000Z");
	history = updateHistory(history, snapshot, "2026-11-24T19:00:00.000Z");
	history = updateHistory(history, snapshot, "2026-11-25T07:00:00.000Z");
	assert.deepEqual(history.map((h) => h.date), ["2026-11-24", "2026-11-25"]);
	assert.equal(history[0].builds, 1);
});

test("md neutralises markup and newlines from third-party text", () => {
	assert.equal(md("a | b\n[x](http://evil) <script> `c`"), "a \\| b \\[x\\](http://evil) \\<script\\> \\`c\\`");
	assert.equal(md("x".repeat(300)).length, 220);
});

test("renderReport shows concentration, unused apps, overlap and failures", () => {
	const { snapshot, newIds } = mergeSnapshot(
		{ builds: {} },
		[
			build({ id: "1" }),
			build({ id: "2", title: "Pipe | Break", description: "Polymarket odds", tracks: ["Crypto & DeFi", "Messaging & News"] }),
		],
		"2026-11-24T07:00:00.000Z",
	);
	snapshot.listedBuilds = 3;
	snapshot.hackers = 442;
	const history = updateHistory([], snapshot, "2026-11-24T07:00:00.000Z");
	const report = renderReport({
		snapshot,
		history,
		state: { lastSuccess: "2026-11-24T07:00:00.000Z", lastAttemptStatus: "blocked", lastAttempt: "2026-11-25T07:00:00.000Z", lastNewIds: newIds },
		idea: { summary: "meeting brief", keywords: ["odds"] },
	});
	assert.match(report, /\| Messaging & News \| 2 \| 100% \| n\/a \|/);
	assert.match(report, /Least crowded: \*\*(Exchanges & Stocks|AI Assistants & Work)\*\* \(0\)/);
	assert.match(report, /No build mentions: .*Binance/);
	assert.match(report, /Last attempt FAILED/);
	assert.match(report, /differs from the page counter/);
	assert.match(report, /\[Pipe \\\| Break\]\(https:\/\/dorahacks\.io\/build\/2\) \| Crypto & DeFi, Messaging & News \| odds \|/);
	assert.doesNotMatch(report, /undefined|NaN/);

	const empty = renderReport({ snapshot: { builds: {} }, history: [], state: {}, idea: {} });
	assert.match(empty, /Last successful check: never/);
	assert.match(empty, /Not set yet/);
});
