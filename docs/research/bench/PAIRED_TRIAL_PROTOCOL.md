# Paired phone-vs-G2 trial protocol (human-run)

**Status: not done.** The code in this repository cannot run this test: it has no access to Even G2 glasses, the official simulator or a phone workflow. Until a person has completed this protocol and the results are written down in the JSON shape below, **no phone-versus-glasses claim may be made** (not faster, not slower, not "about the same"). Numbers from `npm --prefix pocketcap run bench:harness` or from `m7-latency.mjs` are harness pipeline overhead with mock routes. They are not device, simulator, provider or speech latency and must never be put next to these results.

## What the tester needs

- One tester (the same person for both devices), a quiet room, a stopwatch or a phone/screen recording that shows time.
- The phone workflow being compared (write down the phone model, app and version).
- A pair of Even G2 glasses with the PocketCap build under test (write down the glasses, firmware, app build and which routes were enabled: keyless, mock or live).
- The fixed task list below, printed or on a second screen.
- A sheet or spreadsheet to record each trial straight away.

## Fixed task list (same amounts and rules on both devices)

Use the same synthetic starting state for every trial (reset before each repetition). Say or type the phrase exactly. Task ids are plain text: at most 80 characters, no `|`, no backticks, no control characters.

| taskId | What to say or enter | Expected verdict in the synthetic session |
|---|---|---|
| `headphones_150` | "Headphones for 150 euros" | NO |
| `groceries_18_50` | "Groceries eighteen fifty euros" | YES |
| `amount_only_35` | "35 euros" | CLARIFY (no category) |

The phone workflow must apply the same rules and amounts. If it cannot express a task, stop and write that down; do not change the task.

## Order: alternate

For repetition 1 use the phone first and the glasses second. For repetition 2 use the glasses first and the phone second. Keep alternating for every repetition of every task. Record `orderInPair` (1 = this device went first, 2 = second) for each trial. The comparison helper refuses data whose order does not alternate or whose repetitions do not line up between the two devices.

## How to time: two separate measures

Each trial belongs to exactly one measure, and the run file says which (`"measure"`). The two measures are recorded in **separate files** and are never mixed or compared with each other: the comparison helper refuses a phone run and a glasses run whose `measure` differ.

### Primary: `cold_start_to_verdict` (paired cold-start checkout trial)

The trial begins **before either app is opened**, so launch cost counts.

- **Start (device at rest, app closed):**
  - *Phone:* the phone is unlocked and showing its home screen or launcher; the phone workflow app (and, if it is a web page, its browser tab) is fully closed, i.e. swiped away from the recent-apps list, not merely in the background. Start the clock at your first touch to open it.
  - *Glasses:* the glasses are worn, on and connected, showing their normal resting display (the default home/dashboard), with the glasses' app menu **not** open and PocketCap **not** launched or running. The Even companion app on the phone stays in its normal connected state; PocketCap must not already be loaded in it. Start the clock at the first gesture that opens the glasses menu.
- **Stop:** the moment the authoritative verdict (YES, NO or CLARIFY) is visible on the device.
- Between repetitions return the device to this state (close the app again) and reset the synthetic session. Alternate the device order as described above.
- In the run JSON set `"measure": "cold_start_to_verdict"`. This is the **primary** paired result.

### Secondary: `input_end_to_verdict` (warm)

- **Start:** the moment you finish speaking (voice) or tap submit (typed or tapped input), with the app already open and ready.
- **Stop:** the moment the authoritative verdict is visible.
- In the run JSON set `"measure": "input_end_to_verdict"`. Report it as a clearly separate second measure, never as the cold-start result.

### For both measures

- Use a stopwatch, or a screen recording and read the frame times afterwards. Write times in milliseconds.
- Do not time the explanation sentence. Only the verdict counts here.
- `coldStartMenuToReadyMs` (the instrumented menu-to-press-to-talk number) is not a stopwatch measure: leave it `[]` in these files.

## Errors and clarifications

- **Error:** no verdict appeared, the wrong task was understood, the device froze, or you had to retry. Set `error: true` and `elapsedMs: null`. Do not retry inside the same repetition; the failed trial stays in the data.
- **Clarification:** the device asked you to say or enter something again before giving a verdict. Set `clarification: true`. If the task itself is expected to produce a CLARIFY, that is the expected verdict, not an extra clarification: leave `clarification` false.
- Never delete a bad trial. The error rate is computed from all trials.

## Minimum sample

At least **10 repetitions per device per task**. The report marks any cell with fewer than 10 as too few for any claim.

## JSON to fill in

One file per device **per measure**, in the shape of `BenchRun` (`pocketcap/src/bench/report.ts`). Both files of a pair must list the same `taskList` in the same order, have the same `measure`, and number repetitions once per task (no duplicate task ids, no duplicate repetition numbers).

```json
{
  "schemaVersion": 1,
  "environment": "phone_baseline",
  "routes": "keyless",
  "deviceLabel": "<phone model, app and version>",
  "inputMethod": "manual_stopwatch",
  "measure": "cold_start_to_verdict",
  "collectedBy": "human",
  "collectedAtIso": "<full UTC timestamp of the session, e.g. 2026-01-31T09:30:00.000Z>",
  "notes": "<optional one-line note; delete this field if unused>",
  "sampleSize": 30,
  "coldStartMenuToReadyMs": [],
  "taskList": ["headphones_150", "groceries_18_50", "amount_only_35"],
  "trials": [],
  "manualTrials": [
    { "taskId": "headphones_150", "repetition": 1, "orderInPair": 1, "elapsedMs": "<positive ms, or null with error true>", "error": false, "clarification": false }
  ]
}
```

- Use `"environment": "g2_hardware"` for the glasses file, with your glasses and build in `deviceLabel`. Use `routes` that matches what was really enabled (`keyless`, `mock` or `live`). Use `official_simulator` only for a run in the official simulator.
- `measure` is required: `cold_start_to_verdict` or `input_end_to_verdict`. It applies to every trial in the file.
- `collectedAtIso` must be a full ISO-8601 UTC timestamp ending in `Z`; loose strings are rejected.
- `notes` is optional free text for anything unusual (for example a changed room or a restarted device). At most 500 characters, a single line, with no `|` and no backticks; it is printed under the table as plain text and is not verified. The validator rejects every other unknown field.
- `sampleSize` must equal the number of entries in `manualTrials`. `trials` stays an empty array.
- `elapsedMs` is a positive number, or `null` together with `"error": true`.
- `collectedBy` must be `"human"`. The validator rejects an automated hardware, simulator or phone run.
- The `elapsedMs` above is a placeholder (replace it with a number), not a result. No numbers are suggested or implied here. The first trial is shown only to give the shape: add every trial.

Check and compare with `validateBenchRun` and `comparePaired` / `renderPairedMarkdown` from `pocketcap/src/bench/report.ts`. `renderPairedMarkdown` renders only the object that `comparePaired` returned; a hand-written comparison is refused. The comparison prints medians side by side with the timed n behind each median, the error rate with its trial total, and states that it makes no claim about which device is faster.

## Before anything is published

State the device labels, which measure each table is (cold start or input end), the number of trials per cell, the error rate, and that the data are human-timed. Do not describe harness numbers as hardware numbers.
