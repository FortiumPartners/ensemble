# Lifecycle time and cost report

`ensemble implement close` generates the lifecycle report. After the close commit, the close step writes one file:
`docs/reports/<tag>-lifecycle-report.md`. The report says how long each phase of the work took and what it cost,
so a feature's real effort is on record without anyone filling in a form.

`completion-verification` (Step 5b) tells an agent to write the same report when it reaches the verdict COMPLETE. That is an earlier, optional trigger, not the path the report depends on: a closed TRD gets its report from `ensemble implement close`, and a run of the skill is not needed first. Both write the same file path, so a later run overwrites the earlier one.

## What is enforced by code and what is an instruction

- **Enforced and tested:** `ensemble implement close` generates the report in code (`engine-implement-close-report.test.js` runs a real close in a real repository); `generate` computes every figure and `mark` appends to the ledger (the CLI tests).
- **An instruction an agent follows:** the phase marks and the `completion-verification` Step 5b trigger. The tests for them prove the skill text words commands that work against the real CLI; they cannot prove an agent runs them, and nothing in the commands or skills of this package calls `completion-verification`. A run whose agent skipped the marks gets a report with those phases `no recorded activity` or `unknown`, never an invented figure. Writing the marks from engine code is tracked in #633.
- **A pinned table, not a verified one:** the shipped price list is tested for sane rate relationships and against the table reviewed on its date; it is not checked against the vendor's published prices. Maintainers update it with a release and the report states its date.

## How close produces it

- The report is generated only after the close commit, so a refused close writes no report.
- It is generated for a `COMPLETE` verdict, and also when an operator overrides an `INCOMPLETE` verdict with `--override-incomplete` (see below). A non-interactive `INCOMPLETE` is still refused and writes none.
- On success the close message adds `Lifecycle report written to <path> (not committed).` and the result carries `LIFECYCLE_REPORT_PATH`. The report is left untracked: close does not stage or commit it, so the maintainer commits it (or not) afterwards.
- On failure the close message adds `LIFECYCLE REPORT FAILED: <message>`, and the same line is added to the result's `WARNINGS` list. The verdict, the close commit and the exit status are unchanged, and no report is claimed. A report that takes longer than its 10 second budget is a failure of this kind.
- Override: when the close overrides a genuinely `INCOMPLETE` completion verdict with `--override-incomplete`, the report states that the INCOMPLETE verdict was overridden: a `## Close override` section (verdict `INCOMPLETE`, close `overridden`, gap count) and an `override` entry in the frontmatter. A close that was not overridden has neither, and neither does a close that only overrode a missing per-criterion review (verdict `COMPLETE`): it writes an ordinary report. By hand, `generate --override-incomplete [--gap-count <n>]` produces the same statement.

## What the report contains

- Four phases: **Plan** (PRD, TRD, task breakdown), **Implement** (building the work and its tests, including authoring a test task), **Test**
  (running suites, fixing what they find: marked around each test-runner delegation and the fix loop it triggers) and **Verification** (code review and completion verification).
- Per phase: elapsed time (the phase's own span; spans of different phases can overlap, for example when Implement and Test alternate per task), active time (the time inside its spans, with gaps between spans removed), its share of total active time, cost in USD, and whether the cost is `measured`,
  `partial` or `unknown`. A figure that cannot be measured is shown as `unknown`, never as zero.
- Totals (the cost total includes any usage that no phase span covers; that usage is also listed on its own as unattributed, and is left out of the total only when it cannot be priced), the usage source, the date of the price
  list, and the definition of each phase. Each phase section carries a `Definition:` line (and an `activities` list in the
  frontmatter) read from the shipped config, identical for every report unless the project overrides it. To change the activities listed for each phase, give `phases` in `.ensemble/lifecycle-report.json` in the same shape as the shipped file (all four phases, in order, each with a non-empty `activities` list). The phase names and the marks that feed them are fixed.
- A frontmatter block with the same figures in machine-readable form.

The report holds identifiers, paths (relative to the project root, never an absolute path or home directory), timestamps, token counts, model ids and dollar figures only. Conversation
text is never read into it.

## The tag

The tag is the shared stem of the pair: `PRD-2026-a3e62a03-demo.md` and `TRD-2026-a3e62a03-demo.md` give the tag
`2026-a3e62a03-demo`. If the two stems differ, no report is written and the failure says so.

## Where the time comes from

The build skills (`ensemble-beads-build`, `ensemble-beads-build-wave`, `ensemble-implement-bead`) and
`completion-verification` tell the agent to record phase marks with `lifecycle-report-cli.js mark`, and the engine writes the marks around the dispatches it makes itself (issue #633): the builder wave is **Implement** (`implement delegate` to `implement accept`), the criteria review is **Verification**, and the suite run of `implement verify` is **Test**. The engine's start is written at hand-off and its end when the result is accepted, so a dispatch that never comes back leaves an open start and the phase reads `unknown`. The Test and Verification dispatches inside a builder wave are made by the skill, not the engine, so those marks still depend on it, and so does a code review dispatched by `ensemble review run`: that verb is keyed by a PR, not a TRD, so it has no report tag to mark under. `generate` reports a phase with no mark at all (this is the whole check: it is given no list of the beads or dispatches that were expected, so a bead or dispatch with no mark of its own is not reported while another one in the same phase has a mark) as a `Mark check` note in the report and as `missingMarks` in its output. Marks are appended to
`.ensemble/state/lifecycle/<tag>.jsonl`. A failing mark prints `LIFECYCLE MARK FAILED: <message>` once and the
work continues. Plan time comes from the beads plan run records of a `/new-feature` run; only when no run is found does it use `Plan` marks in the ledger, and it is `unknown` with neither. No skill or command writes `Plan` marks; they exist only when a person ran `mark` (see Pairs authored by hand). A phase with no marks and no recorded usage shows `no recorded activity`; a phase that started
but never ended shows `unknown`. A start pairs with the next end that has the same `--ref` (the task id), so parallel build tracks that
each write their own start and end are paired correctly; their overlapping time is counted once, as a union, not added up.
Marks with no ref pair in order. A trailing start with no later mark for its ref, or an end with no start for its ref, makes only that phase `unknown`.
A start that a later start for the same ref supersedes is an interrupted attempt (crashed, parked, retried): it does not make the phase `unknown`.
The report counts it under `Interrupted attempts`, the time from that start to the first completed segment stays in elapsed time as an `interrupted` gap, and active time excludes it. An interrupted attempt that began after the phase's first completed segment lies inside the phase's span; it is counted in `Interrupted attempts`, but its time is not listed as a gap.
Marks are only ever appended, so the retry's end is what turns the phase from `unknown` to known.

## Pairs authored by hand

A pair written with `create-prd`, `create-trd` and `implement-trd-tasks` instead of `/ensemble-feature new` has no run record and no Plan marks, so its Plan time and cost are `unknown`, and the report says so with the reason `no new-feature run records this pair and no Plan marks were written`. The other three phases are measured as usual. This is deliberate: nothing in the repository can tell when planning started or stopped for such a pair (file or commit times span days of unrelated work and would give a wrong time and, through the transcript window, a wrong cost). To get a Plan figure, either run the pair through `/ensemble-feature new`, or record the span yourself, once, with the same CLI the other marks use:

```
node packages/development/lib/lifecycle-report-cli.js mark --tag '<tag>' --phase Plan --event start
node packages/development/lib/lifecycle-report-cli.js mark --tag '<tag>' --phase Plan --event end
```

`<tag>` is the shared stem of the pair (see The tag). Run the first when planning starts and the second when it ends; the report then reads Plan from the ledger.

## Totals

Total elapsed time is the wall-clock window: the earliest start to the latest end across all phases, never the sum of phase spans, so it cannot exceed real time.
Shares are computed on active time, which sums correctly across phases; if overlapping phase segments would push total active time past the wall-clock window, it is limited to the window and the report says so. Shares still use the unclamped phase figures, and parallel tracks of different phases that overlap are not de-duplicated beyond that limit.

## Shell safety

A shell expands `$(...)` and backticks inside double quotes before any program sees the argument, so a check inside the CLI cannot protect a command line that already carries hostile text. The skills therefore never put text taken from a TRD, PRD or bead on a command line. `generate` is given only the TRD path the run supplied (single-quoted; a path containing `'` or characters outside the safe set is not run) and reads the PRD path from the TRD's `prd_reference` itself, refusing one with characters outside letters, digits and `. _ - / \ : @ + ~ = ,` or a space with `INVALID_INPUT`. `--prd <path>` exists for explicit use by a person and is never filled from TRD or PRD content. Marks place only the tag (from the TRD file name, pattern-checked), a task id matching `[A-Za-z0-9._-]{1,64}` and the absolute path of the lifecycle CLI, single-quoted. The CLI path must match `^/[A-Za-z0-9._/~@+=,-]+$` (no quote, no space); a checkout path outside that set gives no marks rather than a broken command.
A `mark` refuses a symlinked ledger directory or ledger file with `PATH_ESCAPE`.

## Price file

Cost is computed from recorded token counts and a USD price list shipped in
`packages/development/config/lifecycle-report.json` (USD per million tokens, with separate `input`, `output`,
`cacheWrite` and `cacheRead` rates per model, and a `date`). Treat the shipped list as a starting point and check
it against current published prices.

All cache-creation tokens are priced at the single `cacheWrite` rate (the 5-minute cache-write rate). The transcripts
kept by the reader do not separate 1-hour cache writes, which are billed higher, and long-context price tiers are not
modelled, so a `measured` cost can understate real spend. The report says so in its Notes.

To change a price or add a model for one project, create `.ensemble/lifecycle-report.json`:

```json
{
  "priceList": {
    "date": "2026-12-22",
    "models": {
      "my-model-id": { "input": 3, "output": 15, "cacheWrite": 3.75, "cacheRead": 0.3 }
    }
  }
}
```

The file is merged over the shipped list per model and per rate, and is re-read on every run. A model with no
entry prices as `unknown`, and the report names it.

## Usage source

`generate` reads Claude Code session transcripts for the project, but only those that can overlap the work: the window is the earliest to the latest ledger mark plus the Plan run's window, widened by one hour each side. A transcript last modified before the window, or born (and, for a copied file, starting) after it, is never opened; the report counts nothing from it. Transcripts are read in bounded chunks, never loaded whole, and the size limits apply to the files that remain: a file over 64 MiB, more than 256 MiB in total or more than 6 seconds of reading makes the usage source `partial`. A transcript that overlaps the window but cannot be read also makes it `partial`, naming how many files. In both cases cost is `unknown` with that reason, never a partial figure or zero, and the report notes the skipped files and lines. A model id is copied into the report only when it is letters, digits and `. _ : / -` (up to 100 characters). With no marks and no Plan run there is no window and every transcript is read.

**Which sessions are priced.** Each mark records the session id it was written from (`ENSEMBLE_SESSION_ID`, `CLAUDE_SESSION_ID` or `CLAUDE_CODE_SESSION_ID`, when set and file-name safe). `generate` prices only those sessions and their subagents, so other sessions running at the same time are not counted. The cost is keyed only when every mark names a session, there are at most 50 of them, the Plan run found in the run index names its sessions (that run writes no marks, and the index does not record its sessions today, so a pair with a Plan run is priced from every session and labelled), and each recorded session has a transcript. If a recorded session has no transcript and the time budget is spent before every session can be read, the cost is `unknown`. When any mark has no session id, the Plan run names no session, a recorded session has no transcript, or there are more than 50, keying would give a figure that is too low and still looks measured, so every session in the window is priced instead and the report says the cost "includes other sessions", with the reason (in the phase and total cost lines, the Usage source section and the Notes); it can then be too high. When no transcript is found at all the cost is `unknown`.

**Parallel tracks.** Spans of different phases can overlap, and a usage record does not say which track made it. A record covered by several spans is assigned to the earliest-started one and counted: the phase then notes how many of its records fell in overlapping spans and that the split between phases is not exact. The total is exact either way.

## Runtime coverage

The report engine is the same for every runtime. What differs is whether the runtime's bundle can run the lifecycle tooling, and whether its usage (tokens, so cost) is read. Today only Claude Code usage is read. Every other runtime is registered as `not read` with the reason "no verified usage record" until a reader is added and verified.

| Runtime | Report produced | Cost read | Notes |
|---|---|---|---|
| Claude Code | Yes | Yes | Reads Claude Code session transcripts for the project (see Record locations). |
| Codex | Yes | No (`not read`) | The Codex bundle vendors the lifecycle tooling under `.codex/skills/vendor`, and `tool-path-resolution` resolves `$LIFECYCLE_CLI` there. Phase times come from marks and the Plan run records (the run-index tool the lookup runs is vendored beside them); cost is `unknown`. |
| OpenCode | No (no report text, no marks) | No (`not read`) | The bundle ships the tooling under `.opencode/skill/vendor` but not `tool-path-resolution`, so `$LIFECYCLE_CLI` is not resolved and the mark instructions take their no-marks path. A bundle check fails if the bundle names a command it does not contain. |
| Pi | Yes | No (`not read`) | Tooling is in the Pi vendor bundle. |
| OMP | Yes | No (`not read`) | Uses the Pi vendor bundle. |
| Foreman | Not verified | No (`not read`) | Registered as a source only; no usage record is verified. |

A cost of `unknown` is never zero. The report's "Usage sources" block lists every registered runtime as `read` or `not read` with its reason, so a reader can see what was and was not counted.

### Record locations

For Claude Code, `generate` looks for session records in the project's own directory under `<config dir>/projects` and in the directory of every git worktree of the same repository, so work done in a worktree session is counted. At most 20 worktrees are checked; any not checked are named in the Notes. If `git worktree list` fails, only the project's own directory is read and the Notes say so. The report states how many locations were checked.

The configuration directory is `CLAUDE_CONFIG_DIR` when set, otherwise `~/.claude`. The setting must be an absolute path. A relative one is reported as `not read` ("CLAUDE_CONFIG_DIR is invalid: it must be an absolute directory path"), and a set directory that does not exist or cannot be read as `not read` ("configuration directory not usable"); in both cases the report is still written and the cost is `unknown`; the setting is not silently replaced by `~/.claude`, so a mistyped setting stays visible. Only directories that exactly match the project or one of its worktrees are read, so another project's records are not counted.

### Wording in the report

- `not read`: the runtime's usage was not read, with the reason. Its cost is `unknown`, not zero.
- `includes other sessions`: the usage came from a source whose records cannot be told apart from other sessions, so the figure may include work outside this run.

## OpenCode bundle

Finding for the generated OpenCode output: it does not contain the Step 5b report text (the completion-verification skill is not part of the bundle), but it does contain the lifecycle mark text in the `ensemble-beads-build-wave` and `ensemble-implement-bead` skills and the tech-lead-orchestrator agent. The OpenCode generator therefore ships the lifecycle report tooling (`lifecycle-report-cli.js`, `lifecycle-report.js`, `lifecycle-usage-sources.js`, `lifecycle-session-locations.js`, the run-index tool it spawns for Plan time, and `lifecycle-report.json`) under `.opencode/skill/vendor`, beside the toolchain. The `tool-path-resolution` skill is not shipped in the OpenCode bundle, so `$LIFECYCLE_CLI` is not resolved there: the marks instructions then take their stated path of no marks, and a completion or dispatch prints no lifecycle message. A lifecycle failure line appears only if a mark genuinely fails with the tooling present.

## Active time

Active time is the time inside a phase's start and end marks. A long silent wait inside a span, such as a test run or a review that takes hours with no model activity, is work in progress and counts as active; there is no idle threshold. Only a gap between spans is removed (parked for a failure and resumed later), and an interrupted attempt before a retry; the report lists each removed gap with its kind (`parked` or `interrupted`). An `idleThresholdSec` left in `.ensemble/lifecycle-report.json` by an earlier version is ignored.

## Time limit

`generate` has one overall limit of 10 seconds. Each run lookup is capped at 3 seconds and remembered (a failed lookup is not repeated), and the transcript read gets what is left, up to 6 seconds. When the limit is reached the affected source is reported as unknown or `partial` with the reason (a Notes line for a failed Plan run lookup, the usage source status for the transcript read), never silently.

## Measured time bound

The 10-second limit above is measured, not assumed. `packages/development/scripts/lifecycle-report-bound.js` (run as `npm run test:lifecycle-bound` in `packages/development`) builds a directory of streamed synthetic transcripts under `~/.omp/lifecycle-bound/`, runs the real `lifecycle-report-cli.js generate` as a child process with process start included in the measured time, prints one JSON line per directory and removes the directory. It exits 1 when a run is over the budget or does not give the expected usage status.

Options: `--size-mb <n>` builds one directory of about that size; `--expect any|complete|partial` states the usage status the run must show (default `any` with `--size-mb`); `--budget-ms <n>` changes the bound (default 10000); `--scratch <dir>` moves the scratch directory (a path under the OS temp directory is refused). With no `--size-mb`, the script builds the full-size pair. The test `tests/lifecycle-report-bound.test.js` uses a reduced size by default and runs the full-size pair only when `LIFECYCLE_BOUND_FULL=1` is set. The release gate sets it. `LIFECYCLE_BOUND_SKIP_FULL=1` opts out of the full-size pair even when `LIFECYCLE_BOUND_FULL=1` is set; the decision is printed either way.

Observed on 2026-12-23 with `npm run test:lifecycle-bound` (no `--size-mb`, so the full pair) on an Apple M5 Max, 18 cores, macOS 27.3, Node 26.15.1:

| Directory | Size | Files | Observed time | Usage source |
|---|---|---|---|---|
| complete | 200 MB | 7 | 4.4 s (4436 ms) | `available` |
| partial | 300 MB | 10 | 3.3 s (3324 ms) | `partial` |

Both are inside the 10-second bound. Times vary with the machine and disk, so treat them as one reference measurement. On a machine slow enough to reach the 6-second read cap before the 200 MB directory is read, the check still passes when the report is labelled partial for the time cap and generation stays inside the bound. The 300 MB directory is above the 256 MiB total read cap, so the transcript read stops at the cap and the run is faster than the complete one.

When a source is partial, as in the 300 MB run, cost is `unknown` with the reason (here `usage source partial: ... pushes the total past the 268435456 byte limit`), the report notes the skipped files and lines, and the bound is never reported as met by dropping data silently.

## Failure never blocks completion

If the report cannot be written, `ensemble implement close` prints `LIFECYCLE REPORT FAILED: <message>`, adds it to `WARNINGS`, leaves the
verdict and the close commit unchanged and does not claim a report exists. The `completion-verification` step prints the same line when it is the one that failed. An INCOMPLETE verdict writes no report unless the close was overridden.

## Running it by hand

```bash
node packages/development/lib/lifecycle-report-cli.js generate --trd docs/TRD/TRD-<tag>.md
```

The PRD is read from the TRD's `prd_reference` (add `--prd <path>` to name it yourself). A flag with no value, or whose value starts with `--`, is refused with `INVALID_INPUT`. The command prints one JSON object: `{ok:true, reportPath, unknownPhases}` or `{ok:false, code, message}`.
Regenerating overwrites the same path. An unreadable `.ensemble/lifecycle-report.json` makes `generate` fail with `CONFIG_ERROR`.
