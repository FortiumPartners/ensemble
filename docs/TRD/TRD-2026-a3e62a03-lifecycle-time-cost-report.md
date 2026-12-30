---
document_id: TRD-2026-a3e62a03
label: trd-lifecycle-report
kind: trd
prd_reference: docs/PRD/PRD-2026-a3e62a03-lifecycle-time-cost-report.md
version: 1.0.4
status: Locked
date: 2026-12-22
design_readiness_score: 4.5
Source-Issue: #630
Constitution compliance: passed
ensemble_implement_trd_beads:
  branch_name: feature/trd-2026-a3e62a03-lifecycle-time-cost-report
  use_proposed: true
  stacked_prs: false
---

# TRD-2026-a3e62a03: Lifecycle Time and Cost Report

Based on PRD: docs/PRD/PRD-2026-a3e62a03-lifecycle-time-cost-report.md

## Architecture Decision

**Chosen approach (Option C, balanced):** a small deterministic report engine in `packages/development/lib/`, driven by a CLI, called from the existing completion gate (`completion-verification`) once a pair is judged COMPLETE. Phase windows come from a span ledger that the workflow skills write through the same CLI; usage comes from the runtime's own session records; prices come from an editable JSON file.

- `lib/lifecycle-report.js` (pure functions): tag derivation and pair check, window and active-time arithmetic, usage attribution, totals, markdown rendering. No I/O except through injected readers, so it is testable without a real session.
- `lib/lifecycle-report-cli.js`: `mark` (append a phase span event) and `generate` (read ledger, run index, usage and prices; write the report), both driven by command-line flags (see Interfaces), one JSON result per call, never throws past the CLI boundary.
- `lib/lifecycle-usage-sources.js`: reads recorded usage and returns `[{ts, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens}]`. One source ships: Claude Code session transcripts for the project. Other runtimes return `unavailable`, which yields `unknown` cost, never zero.
- `config/lifecycle-report.json` (shipped default, user-overridable by `.ensemble/lifecycle-report.json`): the activity descriptions listed for each phase (the four phases, their order and the stages grouped into them are fixed; only the wording of the activities is editable), and the price list (USD per million tokens, per model id).
- `skills/completion-verification/SKILL.md` gains a Step 5b that runs `generate` only when the verdict is COMPLETE, reports a failure plainly, and never changes the verdict.

**Why code for the arithmetic, files for the policy (Constitution Rule 8):** summing tokens and clock intervals must be exact and testable, so it is code. Which model costs what, and which activity belongs to which phase, are things a maintainer plausibly changes, so they live in a JSON file edited without a rebuild.

**Alternatives rejected:**
- *Option A: derive every phase from run-index timestamps only.* Rejected: the run index records only the planning stages, so Implement, Test and Verification could not be told apart.
- *Option B: a separate `/ensemble:lifecycle-report` command.* Rejected by REQ-009: it must happen on the normal completion path, not as a step to remember.
- *A durable scheduler or collector for usage.* Rejected: Constitution Rule 4 (Ensemble is not a scheduler); the report reads what the runtime already recorded.

## Domain Analysis

- **Phase windows.** Plan: from the run's creation to the `beads_plan` artifact in the run index (existing data, no marks needed). `mark --phase Plan` is accepted, and Plan time falls back to such marks when no run is found, but no shipped skill writes Plan marks: the fallback serves marks written by hand, and without a run or marks Plan is `unknown`. Implement, Test and Verification: spans written by `mark` around task dispatch (a builder dispatch is Implement, including authoring a `TRD-NNN-TEST` task, as PRD REQ-002 counts writing a test as Implement; a test-runner delegation and the fix loop it triggers is Test) and around code review and completion verification (Verification). Spans may overlap when tasks run concurrently, so usage and time are attributed by a sweep line to the earliest-started covering span; instants covered by no span are reported as `unattributed`; that usage is added to the total cost and shown on its own line, so the total is the real spend.
- **Active time.** A phase's active time is the time inside its start/end spans: a silent wait inside a span (no model activity for any length of time) is active, and there is no idle threshold. Only a gap between spans (parked, resumed later) and an interrupted attempt before a retry are removed from active time, and each is named in the report as `parked` or `interrupted`.
- **Usage record format (verified in refinement against a live session directory).** Each assistant line of a Claude Code session file carries `timestamp`, `message.model`, `requestId` and `message.usage` with `input_tokens`, `output_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens`; sub-agent sessions are separate files under `<session>/subagents/`. This is an undocumented runtime detail, so the reader is isolated and tolerant (see Risk Register).
- **Cost label.** `measured` = recorded usage priced from the price list; `unknown` = no usage source, or a model with no price entry. There is no `estimated` label (PRD 1.0.2, owner decision in #640): a cost is measured or unknown. A report total over phases of which some are `unknown` is labelled `partial`.
- **Tag.** The PRD and TRD file names share `<year>-<micro_uuid>-<slug>`; that is the tag. A pair whose stems differ gets no report (AC-007-3).

## Companion Artifacts

None. This TRD creates no standalone design documents.

## Reused Capabilities

- `lib/run-trace.js` conventions for append-only JSONL, the monotonic and wall clock rule, and "tracing never breaks the traced flow".
- `lib/run-index-cli.js` (`load`/`find-active`) for Plan window data.
- `lib/trd-cli.js parse` and `lib/trd-parser.js` for the PRD reference and task ids.
- `completion-verification` Step 5 report location (`docs/reports/`).

## System Architecture

### Components

| Component | Responsibility |
|---|---|
| `lib/lifecycle-report.js` | Tag, windows, active time, attribution, totals, render |
| `lib/lifecycle-usage-sources.js` | Recorded usage per runtime; `unavailable` when none |
| `lib/lifecycle-report-cli.js` | `mark` and `generate`, JSON in/out, exit codes |
| `config/lifecycle-report.json` | Default phases, USD price list |
| `.ensemble/lifecycle-report.json` | Optional per-project override, merged over the default |
| `.ensemble/state/lifecycle/<tag>.jsonl` | Append-only phase span ledger |
| `skills/completion-verification/SKILL.md` | Step 5b entry point |
| `ensemble-beads-build`, `-wave`, `ensemble-implement-bead` | Call `mark` around builder and code-review dispatch (TRD-008) |

### Data flow

1. Workflow steps call `mark --tag T --phase P --event start|end --ref R` (flags, not stdin JSON; `P` is `Plan`, `Implement`, `Test` or `Verification`; appends one JSON line; failure to append is swallowed with one notice).
2. `completion-verification` reaches verdict COMPLETE, writes its own report, then runs `generate --trd <path>` (the engine's `implement close` also runs it, see TRD-2026-618a7d9b).
3. `generate` derives the tag, checks the PRD and TRD share it, reads ledger, run index, usage and prices, computes the figures, and writes `docs/reports/<tag>-lifecycle-report.md` (overwriting the same path on regeneration).
4. The CLI result `{ok, reportPath, unknownPhases[]}` or `{ok:false, code, message}` is printed by the skill. A failure prints `LIFECYCLE REPORT FAILED: <message>` and does not change the verdict or block completion.

### Interfaces

- `mark --tag <tag> --phase <Plan|Implement|Test|Verification> --event <start|end> [--ref <id>] [--root <dir>]`: flags, with capitalised phase ids; no stdin JSON and no caller-supplied timestamp (the CLI stamps it). Validation: `tag` matches `^[0-9]{4}-[0-9a-f]{8}-[a-z0-9-]+$`; `ref` is at most 64 characters of `[A-Za-z0-9._-]`; anything else returns `{ok:false, code:"INVALID_INPUT"}`.
- `generate --trd <path> [--prd <path>] [--root <dir>] [--session-dir <dir>] [--override-incomplete [--gap-count <n>]]`: flags, not stdin JSON. The PRD is read from the TRD's own `prd_reference`; `--prd` is for explicit use by a person only. The write target is always `docs/reports/<tag>-lifecycle-report.md` under the project root; a tag or path that would escape `docs/reports` is refused (`PATH_ESCAPE`).
- Report: a frontmatter block with the machine-readable figures (`plan_elapsed_s`, `plan_active_s`, `plan_cost_usd`, `plan_cost_basis`, and the same for the other phases, plus totals), then a human table and the phase definitions.

### Error handling

- Missing ledger spans for a phase: that phase shows `no recorded activity` when no span and no usage fall in it, `unknown` when a start has no end.
- Usage source unavailable or price missing: cost `unknown` for the affected phase, missing model named.
- Unreadable input or write failure: `{ok:false}` with a code; completion is unaffected.
- The report contains only identifiers, paths, timestamps, token counts, model ids and dollar figures. Conversation text is never read into the report: the usage reader keeps only timestamp, model and token counts.

### Threat notes

The report engine reads local session records and writes one markdown file. No network, no credentials, no PII. The two boundary risks are covered in tasks: tag and `ref` validation (no path traversal, TRD-001/002), and the usage reader dropping message content (TRD-004).

## Master Task List

### PR 1: Report engine, CLI and price file

**Shippable State:** A maintainer can run `lifecycle-report-cli generate` on a completed pair and get `docs/reports/<tag>-lifecycle-report.md` with time and cost for the four phases, with unknown figures shown as unknown; nothing in the completion flow changes yet.

- [ ] **TRD-001** Tag derivation, pair check and input validation (`packages/development/lib/lifecycle-report.js`) [satisfies REQ-006] [satisfies REQ-007] (2h)
  - Validates PRD ACs: AC-006-1, AC-007-1, AC-007-3
  - Implementation AC:
    - [ ] Given a TRD path whose PRD reference has the same `<year>-<micro_uuid>-<slug>` stem, when the tag is derived, then the tag equals that stem
    - [ ] Given a PRD and TRD with different stems, when generation is requested, then no file is written and the code is `TAG_MISMATCH` with both stems named
    - [ ] Given a tag or `ref` outside the allowed pattern, when it is validated, then it is refused and no path is built from it

- [ ] **TRD-001-TEST** Tag and validation behavior [Verifies TRD-001] [Satisfies REQ-006] [Satisfies REQ-007] [Depends: TRD-001] (2h)
  - Target Files: packages/development/tests/lifecycle-report-tag.test.js
  - Validates PRD ACs: AC-006-1, AC-007-1, AC-007-3
  - Test AC:
    - [ ] Scenario: shared stem -- Given PRD-2026-a3e62a03-x and TRD-2026-a3e62a03-x, When the tag is derived, Then it is 2026-a3e62a03-x
    - [ ] Scenario: mismatch -- Given stems that differ, When generation runs, Then nothing is written and TAG_MISMATCH names both
    - [ ] Scenario: traversal -- Given a tag containing `../`, When validated, Then it is refused

- [ ] **TRD-002** Phase span ledger and the `mark` command (`packages/development/lib/lifecycle-report-cli.js`, `lifecycle-report.js`) [satisfies REQ-002] [Depends: TRD-001] (3h)
  - Validates PRD ACs: AC-002-1, AC-002-2
  - Implementation AC:
    - [ ] Given a valid mark, when `mark` runs, then one JSON line with phase, event, ref and timestamp is appended to `.ensemble/state/lifecycle/<tag>.jsonl`
    - [ ] Given an invalid phase, event or ref, when `mark` runs, then `{ok:false, code:"INVALID_INPUT"}` is returned and the ledger is unchanged
    - [ ] Given the ledger directory is unwritable, when `mark` runs, then the CLI returns `{ok:false}` and does not throw
    - [ ] Given the shipped config, when the phase definitions are read, then Plan, Implement, Test and Verification each list the activities counted in them

- [ ] **TRD-002-TEST** Ledger and definitions [Verifies TRD-002] [Satisfies REQ-002] [Depends: TRD-002] (2h)
  - Target Files: packages/development/tests/lifecycle-report-ledger.test.js
  - Validates PRD ACs: AC-002-1, AC-002-2
  - Test AC:
    - [ ] Scenario: append -- Given a valid mark, When run, Then exactly one line is appended with the stamped timestamp
    - [ ] Scenario: rejection -- Given phase `deploy`, When run, Then INVALID_INPUT and no new line
    - [ ] Scenario: identical definitions -- Given two reports for different features, When their phase definitions are compared, Then they are equal

- [ ] **TRD-003** Window, elapsed time and active time (`lifecycle-report.js`) [satisfies REQ-004] [Depends: TRD-002] (4h)
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3, AC-004-4
  - Implementation AC:
    - [ ] Given an uninterrupted phase, when time is computed, then elapsed equals active and both equal end minus start
    - [ ] Given a gap between two spans, when time is computed, then elapsed includes it, active excludes it, and the gap is listed as `parked`
    - [ ] Given a long silence inside one span (no usage records for hours), when time is computed, then active equals elapsed and no gap is listed (AC-004-4)
    - [ ] Given a span start without an end, when time is computed, then both figures are `unknown`
    - [ ] Given the Plan phase and a run index record, when time is computed, then the window runs from run creation to the `beads_plan` artifact
    - [ ] Given a negative wall delta, when time is computed, then it is clamped to 0 as `run-trace.js` does
    - [ ] Given a pair, when its runs are looked up, then every run whose indexed artifacts include the pair's PRD or TRD path is found through `run-index-cli resolve-by-artifact`, and each run id is returned for the report; with no such run, Plan time is taken from `Plan` marks if present (none is written by a shipped skill; see Domain Analysis), else `unknown`

- [ ] **TRD-003-TEST** Time arithmetic [Verifies TRD-003] [Satisfies REQ-004] [Depends: TRD-003] (3h)
  - Target Files: packages/development/tests/lifecycle-report-time.test.js
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3
  - Test AC:
    - [ ] Scenario: uninterrupted -- Given spans from 10:00 to 11:00, When computed, Then elapsed and active are 3600 s
    - [ ] Scenario: parked gap -- Given a 2 h gap with no activity and a 30 min threshold, When computed, Then elapsed includes 2 h, active excludes it and the gap is named
    - [ ] Scenario: unfinished -- Given a start with no end, When computed, Then both are unknown

- [ ] **TRD-004** Usage source, price list and cost labels (`lifecycle-usage-sources.js`, `config/lifecycle-report.json`) [satisfies REQ-003] [satisfies REQ-011] [satisfies REQ-012] [Depends: TRD-002] (5h)
  - Validates PRD ACs: AC-003-1, AC-003-3, AC-011-1, AC-011-2, AC-011-3, AC-012-1
  - Implementation AC:
    - [ ] Given recorded usage and a price for its model, when cost is computed, then the figure is USD, labelled `measured`
    - [ ] Given no usage source for the runtime, when cost is computed, then the phase cost is `unknown`, never zero
    - [ ] Given a model with no price entry, when cost is computed, then that phase cost is `unknown` and the model id is named
    - [ ] Given a project override of a price, when the report is generated again, then the new price applies with no rebuild
    - [ ] Given a project override of a phase's activity descriptions, when the report is generated again, then the new wording is printed and the four phases and their order are unchanged
    - [ ] Given a transcript line, when the usage reader returns it, then only timestamp, model and token counts are kept; no message content leaves the reader
    - [ ] Given the project's session directory (`~/.claude/projects/<encoded-cwd>/`), when usage is read, then both `<session>.jsonl` and `<session>/subagents/*.jsonl` are read, each line's `message.usage` fields `input_tokens`, `output_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens` are kept, and a record repeated under the same `requestId` is counted once
    - [ ] Given a price entry, when it is read, then it carries separate USD-per-million-token rates for input, output, cache write and cache read, and a model missing any rate it needs is `unknown`
    - [ ] Given a transcript line that cannot be parsed, when usage is read, then it is skipped and counted, and the count is shown in the report when non-zero

- [ ] **TRD-004-TEST** Cost and privacy [Verifies TRD-004] [Satisfies REQ-003] [Satisfies REQ-011] [Satisfies REQ-012] [Depends: TRD-004] (3h)
  - Target Files: packages/development/tests/lifecycle-report-usage.test.js, packages/development/tests/lifecycle-report-deadline-config.test.js
  - Validates PRD ACs: AC-003-1, AC-003-3, AC-011-1, AC-011-2, AC-011-3, AC-012-1
  - Test AC:
    - [ ] Scenario: measured -- Given 1,000,000 input tokens at a stated price, When priced, Then the figure matches and is `measured`
    - [ ] Scenario: unknown not zero -- Given an unavailable source, When priced, Then cost is unknown
    - [ ] Scenario: missing price -- Given an unpriced model, When priced, Then unknown and the model is named
    - [ ] Scenario: override -- Given a changed price in the project file, When regenerated, Then the figure changes
    - [ ] Scenario: activity override -- Given custom activity wording in the project file, When regenerated, Then the report prints it and the phases stay the four fixed ones in order
    - [ ] Scenario: no content -- Given a transcript containing a secret-looking string in message text, When the report is generated, Then the string is absent from the report
    - [ ] Scenario: sub-agents and repeats -- Given a session with a sub-agent file and one request recorded twice, When usage is read, Then both files are counted and the repeat once
    - [ ] Scenario: synthetic fixtures -- Given the test suite, When it runs, Then it reads only fixture transcripts under the tests directory, never the developer's own session directory

- [ ] **TRD-005** Attribution to phases and totals (`lifecycle-report.js`) [satisfies REQ-001] [satisfies REQ-005] [Depends: TRD-003, TRD-004] (4h)
  - Validates PRD ACs: AC-001-1, AC-001-2, AC-005-1, AC-005-2, AC-005-3
  - Implementation AC:
    - [ ] Given overlapping spans, when usage is attributed, then each usage record counts once, in the earliest-started covering span, and uncovered usage is reported as `unattributed`
    - [ ] Given a phase with no span and no usage, when the report is built, then it is present and marked `no recorded activity`
    - [ ] Given four known phases and usage outside every span, when totals are built, then total cost equals the phase costs plus the unattributed cost (shown on its own line), active time equals the sum of the phase figures, and total elapsed is the wall-clock window
    - [ ] Given unattributed usage that cannot be priced, when totals are built, then the total cost is labelled partial and names the unattributed usage (AC-005-3)
    - [ ] Given an unknown phase, when totals are built, then they are labelled partial and name the phase left out

- [ ] **TRD-005-TEST** Attribution and totals [Verifies TRD-005] [Satisfies REQ-001] [Satisfies REQ-005] [Depends: TRD-005] (3h)
  - Target Files: packages/development/tests/lifecycle-report-attribution.test.js
  - Validates PRD ACs: AC-001-1, AC-001-2, AC-005-1, AC-005-2
  - Test AC:
    - [ ] Scenario: no double count -- Given overlapping spans, When attributed, Then total cost equals the sum of all usage once
    - [ ] Scenario: empty phase kept -- Given no Test activity, When built, Then Test appears as no recorded activity
    - [ ] Scenario: partial totals -- Given one unknown phase, When totals are built, Then they say partial and name it

- [ ] **TRD-006** Render and write the report (`lifecycle-report.js`) [satisfies REQ-001] [satisfies REQ-006] [satisfies REQ-007] [satisfies REQ-008] [satisfies REQ-012] [satisfies REQ-014] [Depends: TRD-005] (4h)
  - Validates PRD ACs: AC-001-1, AC-006-1, AC-006-2, AC-007-1, AC-007-2, AC-008-1, AC-012-1, AC-014-1, AC-014-2
  - Implementation AC:
    - [ ] Given computed figures, when the report is rendered, then a frontmatter block repeats every figure in machine-readable form and the body shows each with its unit
    - [ ] Given the PRD and TRD, when rendered, then their ids, paths, the generation date, every run counted and the date of the price list used are at the top
    - [ ] Given a pair with a completion verification report, when the lifecycle report is written, then it goes to `docs/reports/<tag>-lifecycle-report.md` and the other file is untouched
    - [ ] Given a second generation for the same pair, when written, then the same single file is replaced
    - [ ] Given any report, when its sections are listed, then Plan, Implement, Test, Verification appear in that order with the same headings

- [ ] **TRD-006-TEST** Rendering and placement [Verifies TRD-006] [Satisfies REQ-001] [Satisfies REQ-006] [Satisfies REQ-007] [Satisfies REQ-008] [Satisfies REQ-012] [Satisfies REQ-014] [Depends: TRD-006] (3h)
  - Target Files: packages/development/tests/lifecycle-report-render.test.js
  - Validates PRD ACs: AC-001-1, AC-006-1, AC-006-2, AC-007-1, AC-007-2, AC-008-1, AC-012-1, AC-014-1, AC-014-2
  - Test AC:
    - [ ] Scenario: layout -- Given two reports, When their headings are compared, Then they match in order
    - [ ] Scenario: both files -- Given an existing completion report, When generated, Then both exist
    - [ ] Scenario: idempotent -- Given two generations, When docs/reports is listed, Then one lifecycle report exists
    - [ ] Scenario: machine block -- Given a report, When its frontmatter is parsed, Then it holds the same figures as the body

- [ ] **TRD-007** The `generate` command, exit codes and time bound (`lifecycle-report-cli.js`) [satisfies REQ-013] [Depends: TRD-006] (2h)
  - Validates PRD ACs: AC-013-1, AC-013-2
  - Implementation AC:
    - [ ] Given a valid request, when `generate` runs, then it prints `{ok:true, reportPath, unknownPhases}`
    - [ ] Given any failure, when `generate` runs, then it prints `{ok:false, code, message}` and exits 0 or 1 without throwing
    - [ ] Given an ordinary-sized pair, when `generate` runs, then it finishes within 10 seconds

- [ ] **TRD-007-TEST** CLI contract [Verifies TRD-007] [Satisfies REQ-013] [Depends: TRD-007] (2h)
  - Target Files: packages/development/tests/lifecycle-report-cli.test.js
  - Validates PRD ACs: AC-013-1, AC-013-2
  - Test AC:
    - [ ] Scenario: success shape -- Given a fixture pair, When generate runs, Then ok is true and the file exists
    - [ ] Scenario: failure shape -- Given a missing TRD, When generate runs, Then ok is false with a code
    - [ ] Scenario: bounded -- Given a fixture of ordinary size, When generate runs, Then it completes within 10 s

### PR 2: Reachable from completion, marks, mutation checks and generated output

**Shippable State:** Completing a PRD/TRD pair through `completion-verification` produces the lifecycle report with no extra step, a failing report is stated plainly without changing the verdict, and the generated artifacts for every runtime match their sources.

- [ ] **TRD-008** Write phase marks in the build engine and completion gate (`packages/development/skills/ensemble-beads-build/SKILL.md`, `ensemble-beads-build-wave/SKILL.md`, `ensemble-implement-bead/SKILL.md`, `completion-verification/SKILL.md`) [satisfies REQ-002] [Depends: TRD-007] (3h)
  - Validates PRD ACs: AC-002-1, AC-002-3
  - Implementation AC:
    - [ ] Given the builder step of `ensemble-beads-build`, `ensemble-beads-build-wave` or `ensemble-implement-bead`, when a task bead is dispatched, then an `implement` start and end mark are written (also for a `TRD-NNN-TEST` task, which is test authoring), and each test-runner delegation with the fix loop it triggers writes `test` marks, with the task id as `ref`
    - [ ] Given the code-review step of those skills and `completion-verification`, when they run, then `verification` marks are written
    - [ ] Given a skill is run for a pair, when it resolves the tag, then it derives it from the TRD path the same way `generate` does
    - [ ] Given the `mark` command fails, when a skill runs, then the skill continues and prints the notice once

- [ ] **TRD-008-TEST** Marks are written by the real skills [Verifies TRD-008] [Satisfies REQ-002] [Depends: TRD-008] (2h)
  - Target Files: packages/development/tests/lifecycle-report-marks-skills.test.js
  - Validates PRD ACs: AC-002-1, AC-002-3
  - Test AC:
    - [ ] Scenario: skill text -- Given each source SKILL.md, When read, Then it invokes the `mark` command for its phase
    - [ ] Scenario: mark failure tolerated -- Given a failing `mark`, When the skill text is read, Then it states execution continues
    - [ ] Scenario: phase attribution -- Given each build skill, When read, Then the builder dispatch (test authoring too) is marked Implement, each test-runner delegation with its fix loop is marked Test and the code review is marked Verification

- [ ] **TRD-009** Step 5b in `completion-verification`: generate on COMPLETE, state failures (`packages/development/skills/completion-verification/SKILL.md`) [satisfies REQ-009] [satisfies REQ-010] [satisfies REQ-013] [Depends: TRD-007] (3h)
  - Validates PRD ACs: AC-009-1, AC-009-2, AC-010-1, AC-010-2, AC-013-1
  - Implementation AC:
    - [ ] Given verdict COMPLETE, when Step 5 finishes, then Step 5b runs `generate` and the final output names the lifecycle report path
    - [ ] Given verdict INCOMPLETE, when Step 5 finishes, then `generate` is not run and no lifecycle report is written
    - [ ] Given `generate` fails, when the skill finishes, then it prints `LIFECYCLE REPORT FAILED: <message>`, the verdict is unchanged and the output does not claim the report exists
    - [ ] Given the return contract, when read, then it carries `lifecycleReportPath` only when the report was written

- [ ] **TRD-009-TEST** Reachable through the entry point [Verifies TRD-009] [Satisfies REQ-009] [Satisfies REQ-010] [Satisfies REQ-013] [Depends: TRD-009] (3h)
  - Target Files: packages/development/tests/lifecycle-report-completion-step5b.test.js, packages/development/tests/engine-lifecycle-report-step.test.js
  - Validates PRD ACs: AC-009-1, AC-009-2, AC-010-1, AC-010-2, AC-013-1
  - Test AC:
    - [ ] Scenario: COMPLETE path -- Given the skill text and a fixture pair, When Step 5b is followed with the CLI, Then the report exists
    - [ ] Scenario: INCOMPLETE path -- Given an INCOMPLETE verdict, When the skill text is read, Then Step 5b is gated on COMPLETE
    - [ ] Scenario: failure text -- Given a failing CLI, When the skill text is read, Then the failure line and the unchanged verdict are specified
    - [ ] Scenario: same verdict either way (AC-013-1) -- Given the close-time report step run once with a generator that succeeds and once with one that fails, When the two results are compared, Then they differ only in `ok`, `reportPath` and `message`, so neither can change the completion verdict

- [ ] **TRD-010** Mutation checks proving the acceptance checks can fail (`packages/development/tests/helpers/lifecycle-report-mutations.js`: the mutations, the temp copy and the suite runner) [satisfies REQ-015] [Depends: TRD-009] (3h)
  - Target Files: packages/development/tests/helpers/lifecycle-report-mutations.js
  - Validates PRD ACs: AC-015-1, AC-015-2
  - Implementation AC:
    - [ ] Given the generator with the Test phase removed, when the suite runs against it, then at least one check fails
    - [ ] Given a report written under a tag other than the pair's, when the suite runs, then at least one check fails
    - [ ] Given a `measured` label replaced by any other label, when the suite runs, then at least one check fails

- [ ] **TRD-010-TEST** The mutation harness itself [Verifies TRD-010] [Satisfies REQ-015] [Depends: TRD-010] (1h)
  - Target Files: packages/development/tests/lifecycle-report-mutation.test.js
  - Validates PRD ACs: AC-015-1, AC-015-2
  - Test AC:
    - [ ] Scenario: unmutated passes -- Given the real generator, When the suite runs, Then it passes
    - [ ] Scenario: each mutation fails -- Given each mutated generator, When the suite runs, Then the suite fails

- [ ] **TRD-011** Generated artifacts, docs, changelog and version sync [satisfies REQ-011] [Depends: TRD-010] (2h)
  - Validates PRD ACs: AC-011-1, AC-011-3
  - Implementation AC:
    - [ ] Given the changed source skills, when `npm run generate` and its runtime variants run, then the generated Pi, Codex and OpenCode output matches the sources
    - [ ] Given the changed package, when versions are read, then `package.json`, `.claude-plugin/plugin.json` and the `marketplace.json` entry agree
    - [ ] Given the user guide, when read, then it explains the report, the price file and how active time and unattributed usage are counted

- [ ] **TRD-011-TEST** Repository gates pass [Verifies TRD-011] [Satisfies REQ-011] [Depends: TRD-011] (1h)
  - Validates PRD ACs: AC-011-1, AC-011-3
  - Test AC:
    - [ ] Scenario: generation drift -- Given a clean tree after generation, When `npm run generate:validate` runs, Then it exits 0
    - [ ] Scenario: validate -- Given the changes, When `npm run validate` runs, Then it exits 0

## Sprint Planning

### Sprint 1: Engine (PR 1)

TRD-001 to TRD-007 and their tests. Informational grouping only.

### Sprint 2: Wiring (PR 2)

TRD-008 to TRD-011 and their tests. Informational grouping only.

## Dependency Mapping and PR Boundary Design

- **Serial:** TRD-001 -> TRD-002 -> TRD-003 and TRD-004 (parallel, both need TRD-002) -> TRD-005 -> TRD-006 -> TRD-007.
- **PR 2:** TRD-008 and TRD-009 both depend on TRD-007 and are independent of each other; TRD-010 follows TRD-009; TRD-011 follows TRD-010.
- **PR boundary shippability:** PR 1 adds only new files, so the completion flow is untouched until PR 2 wires it. PR 2 changes no behavior unless the CLI from PR 1 exists.
- **No cycles:** every task depends only on lower-numbered tasks. Longest chain: 7 tasks (TRD-001..007) before wiring; the depth is deliberate and each step is independently tested.

## Acceptance Criteria Traceability

| REQ | Description | Implementation Tasks | Test Tasks |
|-----|-------------|----------------------|------------|
| REQ-001 | Time and cost for each phase | TRD-005, TRD-006 | TRD-005-TEST, TRD-006-TEST |
| REQ-002 | Defined meaning of each phase | TRD-002, TRD-008 | TRD-002-TEST, TRD-008-TEST |
| REQ-003 | Cost attributed to a phase | TRD-004 | TRD-004-TEST |
| REQ-004 | Time attributed to a phase | TRD-003 | TRD-003-TEST |
| REQ-005 | Totals and derived summary | TRD-005 | TRD-005-TEST |
| REQ-006 | Identification of pair and run | TRD-001, TRD-006 | TRD-001-TEST, TRD-006-TEST |
| REQ-007 | Stored under the shared tag | TRD-001, TRD-006 | TRD-001-TEST, TRD-006-TEST |
| REQ-008 | Regeneration does not duplicate | TRD-006 | TRD-006-TEST |
| REQ-009 | Generated on completion, no extra step | TRD-009 | TRD-009-TEST |
| REQ-010 | A missing report is a visible failure | TRD-009 | TRD-009-TEST |
| REQ-011 | Editable rates and wording | TRD-004, TRD-011 | TRD-004-TEST, TRD-011-TEST |
| REQ-012 | No sensitive content | TRD-004, TRD-006 | TRD-004-TEST, TRD-006-TEST |
| REQ-013 | Cheap, never changes the verdict | TRD-007, TRD-009 | TRD-007-TEST, TRD-009-TEST |
| REQ-014 | Readable by people and tools | TRD-006 | TRD-006-TEST |
| REQ-015 | The check can fail | TRD-010 | TRD-010-TEST |

Traceability check: 15 requirements covered, 0 uncovered, 0 orphaned annotations.

## Quality Requirements

- Security: tag and `ref` validated against fixed patterns; the write target is built only from a validated tag under `docs/reports`; the usage reader keeps only timestamp, model and token counts.
- Performance: `generate` within 10 seconds for an ordinary pair; transcripts are streamed line by line, not loaded whole.
- Testing: unit tests per task as listed; coverage targets of the constitution apply (unit 60%, integration 50%); mutation checks in TRD-010.
- Documentation: user guide section for the report, the price file, active time and unattributed usage (TRD-011).

## Adversarial Review and Design Gate

Issues found and resolved in the draft:

1. *Concurrent tasks would double count usage.* Resolved: earliest-started attribution and an `unattributed` bucket (TRD-005).
2. *Idle detection could drop real long-running work.* Resolved by removing idle detection inside a span (owner decision 3 of #640): only gaps between spans are removed, and each is named (TRD-003).
3. *Cost could be shown as zero when no source exists.* Resolved: `unknown`, covered by a test (TRD-004).
4. *Report failure could block completion.* Resolved: failure prints a line and leaves the verdict alone (TRD-009).
5. *Skills edited but generated output stale.* Resolved: TRD-011 regenerates and validates.

Known limitation recorded: only Claude Code session records are read in this version; other runtimes show `unknown` cost until a source is added.

### Design Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Architecture completeness | 5 | Run lookup, usage format, sub-agents and cache rates now specified |
| Task coverage | 5 | Every REQ has an implementation and a test task |
| Dependency clarity | 4 | One 7-task chain, each independently tested |
| Estimate confidence | 4 | Usage record format is an undocumented runtime detail |
| **Overall** | **4.5** | PASS (was 4.3) |

## Risk Register

| Risk | Mitigation |
|---|---|
| Transcript format changes | Reader isolated in `lifecycle-usage-sources.js`; unreadable lines are skipped and counted, cost becomes `unknown` rather than wrong |
| Marks missing for a phase | Phase shows `no recorded activity` or `unknown`, never a guess |
| Price list goes stale | Editable file, and the report prints the price file date used |

## Constitution Gate

Constitution Gate: running. Rules checked: 1 (no secrets: none handled), 2 (input validation at the CLI boundary: TRD-001, TRD-002), 3 (tests accompany every task), 4 (no scheduler: the report reads recorded data on completion), 5 (not applicable: no tool grants), 6 (reachable from the entry point: TRD-009, TRD-009-TEST), 7 (checks can fail: TRD-010), 8 (policy in a user-editable file: TRD-004), 9 (no test pins another actor's write order). Constitution Gate: PASSED.
Constitution compliance: passed

## Changelog

- 2026-12-22, 1.0.0: created from PRD-2026-a3e62a03 v1.0.1 under `--foreman`; architecture Option C auto-selected.
- 2026-12-22, 1.0.1 (refine-trd --foreman, 5 findings auto-applied): (1) TRD-003 now finds the pair's runs through `resolve-by-artifact` and returns run ids for AC-006-2; (2) TRD-008 now names the real dispatch points (`ensemble-beads-build`, `-wave`, `ensemble-implement-bead`, `completion-verification`) instead of `implement-trd-tasks`; (3) TRD-004 reads sub-agent session files, counts a repeated request once, keeps the four token fields and counts unparseable lines, and tests use synthetic fixtures only; (4) price entries carry separate input, output, cache write and cache read rates; (5) the report states the date of the price list. Usage record format verified against a live session directory. No tasks added or removed (22); estimates unchanged; readiness 4.3 to 4.5.
- 2026-12-22, 1.0.2 (during implementation): added `Target Files` to TRD-001-TEST through TRD-010-TEST so the phase quality gate runs the lifecycle test files; without them the gate ran `jest .` over all 734 repository test files and its JSON output overflowed the runner. No task, estimate or acceptance criterion changed.
- 2026-12-24, 1.0.4 (#640 decisions 3 and 4; no task added or removed, 22): (1) active time counts silent waits inside a span, the idle threshold and `idleThresholdSec` are removed (TRD-003, new AC-004-4); (2) unattributed usage is added to the total cost and shown on its own line, partial when it cannot be priced (TRD-005, new AC-005-3); (3) the Domain Analysis, Technical Decisions and risk text follow.
- 2026-12-24, 1.0.3 (#638, owner decisions in #640; no task added or removed, 22): (1) the `estimated` cost label is dropped: cost is measured or unknown, AC-003-2 removed (PRD 1.0.2); (2) REQ-011: only activity wording, prices and the idle threshold are editable, the phase grouping is fixed, new AC-011-3 covered by TRD-004/TRD-004-TEST; (3) the `mark` and `generate` interfaces now describe the shipped CLI: flags, capitalised phase ids, no stdin JSON; (4) traceability: TRD-011 satisfies REQ-011 (the guide documents the price file, activities and threshold), not REQ-009; TRD-008 also validates the new AC-002-3 (phase attribution); AC-013-1 now has a measurable check (`engine-lifecycle-report-step.test.js`, "same verdict either way"); TRD-010 now delivers the harness in `tests/helpers/lifecycle-report-mutations.js` and TRD-010-TEST runs it in `lifecycle-report-mutation.test.js`, so they no longer share a target file; the Plan-marks fallback is stated as serving hand-written marks, since no skill writes them; (5) the header status is Locked to match the PRD. Decisions 3 and 4 of #640 (active time, unattributed usage) are separate changes and not made here.
