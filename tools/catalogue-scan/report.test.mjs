import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, packs, render } from "./report.mjs";
import { BRING_YOUR_OWN_KEY, GROUPS, PAID, WRITES } from "./themes.mjs";

const theme = (name) => GROUPS.flatMap((g) => g.themes).find((t) => t.name === name);
const hit = (name, text) => theme(name).pattern.test(text);

test("theme patterns match the thing and not look-alike words", () => {
	assert.ok(hit("Gram Wallet / TON", "Pay with TON from your glasses"));
	assert.ok(!hit("Gram Wallet / TON", "One button to control Proton and Boston transit"));
	assert.ok(hit("Public transport departures", "Live train departures"));
	assert.ok(!hit("Public transport departures", "Interview Trainer for training"));
	assert.ok(hit("Slack", "Sort Slack unreads"));
	assert.ok(!hit("Slack", "slacken the pace"));
	assert.ok(hit("Notion", "Browse your Notion databases"));
	assert.ok(!hit("Notion", "a notional value"));
	assert.ok(hit("Trading tools (orders, positions, PnL, portfolio)", "Review trades and open positions"));
	assert.ok(!hit("Trading tools (orders, positions, PnL, portfolio)", "Trademark search and tradesman tips"));
	assert.ok(hit("Email (any provider)", "Read and reply to your Gmail emails"));
	assert.ok(!hit("Email (any provider)", "chainmail armour guide"));
	assert.ok(hit("ChatGPT", "Your own ChatGPT dot"));
	assert.ok(!hit("Coinbase", "A base of coins"));
});

test("money and action signals", () => {
	assert.ok(PAID.test("Chesly Plus adds replies. Try Plus free for 7 days."));
	assert.ok(PAID.test("IRIS Pro includes the AI and speech"));
	assert.ok(PAID.test("Only $4 per month"));
	assert.ok(!PAID.test("A simple timer for a productive day. Free and open source."));
	assert.ok(BRING_YOUR_OWN_KEY.test("uses your own Anthropic or OpenAI API key"));
	assert.ok(BRING_YOUR_OWN_KEY.test("Needs your Soniox key"));
	assert.ok(!BRING_YOUR_OWN_KEY.test("The key of C major"));
	assert.ok(WRITES.test("Reply by voice, or archive it"));
	assert.ok(WRITES.test("Approve or deny a tool call"));
	assert.ok(!WRITES.test("Shows live prices on your glasses"));
});

const apps = {
	"a.tg": { name: "G2gram", creator: "x", tagline: "Direct Telegram chats", foundBy: ["keywords", "prefixes"], description: "Read and reply by voice.", tags: [], trending: 2 },
	"a.tick": { name: "Coin | Tick", creator: "y", tagline: "Bitcoin prices", foundBy: ["keywords"], description: "Shows prices. Premium adds alerts. Mentions Telegram once.", tags: ["Crypto"] },
	"a.pet": { name: "Pet", creator: "z", tagline: "A virtual pet", foundBy: ["prefixes"], description: "", tags: [] },
	"a.mail": { name: "Mailer", creator: "w", tagline: "Gmail on G2", foundBy: ["prefixes"], description: "Needs your own API key.", tags: [] },
};
const queries = { telegram: { phase: "keywords", ids: ["a.tg"] }, a: { phase: "prefixes", ids: ["a.tg", "a.pet", "a.mail"] } };

test("analyse separates named from mentioned and measures coverage", () => {
	const result = analyse(apps, queries);
	const telegram = result.groups[0].themes.find((t) => t.name === "Telegram");
	assert.equal(telegram.headline.length, 1);
	assert.equal(telegram.anywhere.length, 2);
	assert.equal(telegram.acts, 1);
	assert.equal(result.totals.apps, 4);
	assert.equal(result.totals.described, 3);
	assert.deepEqual([result.totals.byKeywords, result.totals.byPrefixes, result.totals.both], [2, 3, 1]);
	assert.equal(result.totals.estimate, 6);
	assert.deepEqual([result.totals.relevantInPrefixSample, result.totals.relevantAlsoFoundByKeyword], [2, 1]);
	assert.deepEqual(result.totals.relevantMissed.map((a) => a.name), ["Mailer"]);
	assert.deepEqual(result.money.paid.map((a) => a.name), ["Coin | Tick"]);
	assert.deepEqual(result.money.ownKey.map((a) => a.name), ["Mailer"]);
});

test("render produces the tables, escapes app names and keeps reviewed findings", () => {
	const text = render(analyse(apps, queries), { date: "2026-11-24", findings: "1. Reviewed conclusion." });
	assert.match(text, /\*\*4 distinct apps\*\*/);
	assert.match(text, /\| \*\*Telegram\*\* \(listed app\) \| 1 \| 2 \| 1 \| 0 \| G2gram \|/);
	assert.match(text, /Coin \\\| Tick/);
	assert.match(text, /No app named for: .*Polymarket/);
	assert.match(text, /1\. Reviewed conclusion\./);
	assert.doesNotMatch(text, /undefined|NaN/);
	assert.match(render(analyse(apps, queries), { date: "x", findings: "" }), /_Not written yet\._/);
});

test("packs put each app in the tracks it matches", () => {
	const result = packs(analyse(apps, queries));
	const byTrack = Object.fromEntries(result.map((p) => [p.track, p.lines.map((l) => JSON.parse(l).name)]));
	assert.deepEqual(byTrack["Messaging & News"], ["G2gram", "Coin | Tick"]);
	assert.deepEqual(byTrack["Crypto & DeFi"], ["Coin | Tick"]);
	assert.deepEqual(byTrack["Proven on other glasses (no camera needed)"], []);
	assert.deepEqual(byTrack["AI Assistants & Work"], ["Mailer"]);
});
