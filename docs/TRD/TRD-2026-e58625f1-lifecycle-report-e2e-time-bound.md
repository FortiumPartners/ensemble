---
document_id: TRD-2026-e58625f1
label: trd-lifecycle-report-e2e
kind: trd
prd_reference: docs/PRD/PRD-2026-e58625f1-lifecycle-report-e2e-time-bound.md
version: 1.0.1
status: Draft
date: 2026-12-24
design_readiness_score: 4.75
Source-Issue: #634
Constitution compliance: passed
ensemble_implement_trd_beads:
  branch_name: feature/trd-2026-e58625f1-lifecycle-report-e2e-time-bound
  use_proposed: true
  stacked_prs: false
---

# TRD: Lifecycle Report Proven End to End and Against Its 10-Second Bound

PRD: `docs/PRD/PRD-2026-e58625f1-lifecycle-report-e2e-time-bound.md` (1.0.1, Locked). Extends TRD-2026-a3e62a03 (the report) and TRD-2026-618a7d9b (generation on close).

## Architecture Decision

The report generator, the close wiring, the 6 s read cap, the 3 s run-lookup cap and the partial-source labelling all exist and are not changed. This work adds only tests, test helpers, one on-demand script, a guide section and a changelog entry.

Alternatives considered:

- **Option A: stopwatch tests with injected clocks only.** Cheapest and fully deterministic, but it is the thing the issue says is not enough: the caps hold by construction and nothing measures real file reading at size.
- **Option B: a real feature run in CI that produces a real report.** The most realistic, but it needs a live model session, network and a paid service, and it is not repeatable (PRD REQ-009 forbids it).
- **Option C (chosen): a deterministic synthetic run through the real entry point, plus a real-clock measurement on a generated large directory.** The close command is driven through `main()` in a real git repository (as `engine-implement-close-report.test.js` already does). Phase marks are written with the real `mark` command, and session transcripts in the real Claude session format are generated with known usage totals, so a figure can be checked against an independent total. The time bound is measured by running the real CLI as a child process, with process start included, on a generated directory of several hundred megabytes.

No production source file changes (PRD REQ-010). The "generation off" case in the verdict test uses a module mock of `lib/engine/lifecycle-report-step.js`, not a new switch in the product.

## Domain Analysis

Brownfield, JavaScript in `packages/development`. Domains: test fixtures (git repository, tracker stub, session transcripts), the report generator (`lib/lifecycle-report.js`, `lib/lifecycle-report-cli.js`, `lib/lifecycle-usage-sources.js`), the engine close verb, and the can-fail mutation helper. No persistence, authentication, PII, payments or external exposure, so no threat model section. No companion artifacts are needed.

## Companion Artifacts

No companion artifacts generated.

## Reused Capabilities

- Fixture repository, tracker stub and `runMain` from `packages/development/tests/helpers/engine-repo.js`, `engine-run.js` and `tests/fixtures/engine/tracker-stub.js` (reused, not duplicated).
- Mutation harness `packages/development/tests/helpers/close-report-mutation.js` (extended, TRD-010).
- Capability registry (`trd-graph-cli capabilities`): no foundational TRD provides a transcript-fixture or time-bound capability, so nothing here is reused by reference.

## System Architecture

```
tests/helpers/lifecycle-transcripts.js  --writes-->  <scratch HOME>/.claude/projects/<root-slug>/*.jsonl
tests/helpers/close-repo-fixture.js     --builds-->  git repo + TRD/PRD pair + tracker stub
tests/helpers/lifecycle-e2e.js          --marks-->   .ensemble/state/lifecycle/<tag>.jsonl   (real `mark`)
                                        --close-->   main(['implement','close', ...])          (real entry point)
                                        --reads-->   docs/reports/<tag>-lifecycle-report.md
tests/engine-lifecycle-report-e2e.test.js            figures vs transcript totals, repeatability
tests/engine-lifecycle-report-verdict.test.js        verdict with generation real / off / throwing
tests/lifecycle-report-partial.test.js               partial-source labelling
scripts/lifecycle-report-bound.js  --child-->  node lib/lifecycle-report-cli.js generate --session-dir <big dir>
tests/lifecycle-report-bound.test.js                 reduced size always, full size when LIFECYCLE_BOUND_FULL=1
tests/lifecycle-report-e2e-mutation.test.js          can-fail guard over all of the above
```

### Components and interfaces

- **`lifecycle-transcripts.js`** exports `buildTranscriptDir({ dir, files, bytesPerFile, startMs, stepMs, seed, models })` returning `{ files, bytes, records, totals: { input, output, cacheRead, cacheWrite }, firstTs, lastTs, byRequest }`. Each line is one JSON object `{ timestamp, requestId, message: { id, model, usage: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens } }, <padding field> }`, the shape `readUsage` reads. A deterministic generator (seeded) writes unique request ids so `totals` is the last-wins sum the reader computes. Padding lines (no `usage`) bring a file to the requested size without adding records. Files are written by streaming (a fixed chunk), so a 300 MB directory never sits in memory.
- **`close-repo-fixture.js`** exports `closeRepo(options)` and `writeWorkflowAdapter(fx)`, moved out of `engine-implement-close-report.test.js` unchanged so that test and the new ones share one fixture.
- **`lifecycle-e2e.js`** exports `withScratchHome(fn)` (creates a scratch directory under `~/.omp/lifecycle-e2e/`, sets `HOME` to it for the call, restores `HOME`, removes the directory), `writeMarks(fx, tag, spans)` (calls the real `mark` function), `closeAndRead(fx, options)` (runs `implement close` through `main()` and returns `{ result, reportText, figures }`) and `readReportFigures(text)` (parses the machine-readable block at the top of the report and the readable body).
- **`lifecycle-report-bound.js`** (script) options: `--size-mb <n>`, `--expect complete|partial|any` (only with `--size-mb`; without it the script runs the 200 MB and 300 MB pair and expects one complete and one partial), `--budget-ms <n>` (default 10000), `--scratch <dir>` (a path under the OS temp directory is refused, unless it is under the operator's home). It builds the directory under `~/.omp/lifecycle-bound/<id>/`, creates a minimal project root beside it with the ledger marks that give a window covering the transcripts, runs `node lib/lifecycle-report-cli.js generate --trd ... --session-dir <dir>` as a child process with a wall clock around it (`process.hrtime.bigint()`), prints one JSON line `{ sizeBytes, files, elapsedMs, budgetMs, usageStatus, reason }`, removes the directory when it finishes, and exits 1 when `elapsedMs > budgetMs` or the usage status differs from `--expect`.
- **`lifecycle-report-e2e-mutation.test.js`** extends the existing helper with a `suite` argument and a `file` per mutation (the current helper mutates only `implement-close.js`).

### Data flow for the end-to-end check

1. Build the fixture repository and tracker stub for a tagged pair (TRD names its PRD).
2. `withScratchHome` sets `HOME`; `defaultSessionDir(root)` in the CLI resolves the scratch session directory, so the real close path (which passes no session directory) reads the generated transcripts.
3. Write marks with fixed timestamps for Implement, Test and Verification, and transcript records at known timestamps inside and outside those spans.
4. Run `implement close` through `main()`; read `docs/reports/<tag>-lifecycle-report.md` from disk.
5. Compare the figures with the totals returned by the transcript builder.

### Failure and error paths

- A generator failure, an unreadable transcript file or a missing session directory never changes the verdict (already true in `implement-close.js`; asserted by TRD-006).
- The bound script exits non-zero with the measured time and the status it saw, so a failure is diagnosable from its output alone.
- All scratch output lives under `~/.omp/` (AGENTS.md: never `/tmp`), is removed in `afterAll`/`finally`, and the helper refuses a path under the OS temp directory.

## Master Task List

### PR 1: Shared fixtures

**Shippable State:** A maintainer can build a deterministic Claude-session transcript directory of any size with known usage totals, and the existing close-report tests run unchanged on a fixture shared with the new tests.

- [ ] **TRD-001** Transcript builder (`packages/development/tests/helpers/lifecycle-transcripts.js`) [satisfies ARCH] (4h)
  - Validates PRD ACs: AC-004-2
  - Implementation AC:
    - [ ] Given a seed, a file count and a size per file, when the builder runs twice, then both directories hold byte-identical files and the same returned totals
    - [ ] Given the requested size, when the directory is built, then its size is within 1% of the request and no file exceeds the requested size
    - [ ] Given a 300 MB request, when the builder runs, then it never holds more than a few megabytes of lines in memory (it streams)
    - [ ] Given the returned `totals`, when `readUsage` reads the same directory, then the sums of its records equal `totals`

- [ ] **TRD-001-TEST** Transcript builder behavior [Verifies TRD-001] [Satisfies ARCH] [Depends: TRD-001] (2h)
  - Target Files: packages/development/tests/lifecycle-transcripts.test.js
  - Validates PRD ACs: AC-004-2
  - Test AC:
    - [ ] Scenario: deterministic -- Given the same seed, When the builder runs twice into two directories, Then the file bytes and totals are identical
    - [ ] Scenario: totals match the reader -- Given a small built directory, When `readUsage` reads it, Then the record sums equal the returned totals
    - [ ] Scenario: size honoured -- Given a 4 MB request over 2 files, When it is built, Then the directory size is within 1% of 4 MB

- [ ] **TRD-002** Shared close fixture (`packages/development/tests/helpers/close-repo-fixture.js`; `engine-implement-close-report.test.js` imports it) [satisfies ARCH] (2h)
  - Validates PRD ACs: AC-010-1
  - Implementation AC:
    - [ ] Given `closeRepo` and `writeWorkflowAdapter` moved verbatim into the helper, when `engine-implement-close-report.test.js` runs, then every test it had passes with no change to its assertions
    - [ ] Given the move, when `git diff` is read, then no file under `packages/development/lib` changed

- [ ] **TRD-002-TEST** Close report suite still passes on the shared fixture [Verifies TRD-002] [Satisfies ARCH] [Depends: TRD-002] (1h)
  - Target Files: packages/development/tests/engine-implement-close-report.test.js
  - Validates PRD ACs: AC-010-1
  - Test AC:
    - [ ] Scenario: unchanged suite -- Given the suite now importing the shared fixture, When it runs, Then every test passes and the test count equals the count before the move

### PR 2: A real close produces a report whose figures match the transcripts

**Shippable State:** A maintainer can run one command and see that closing a TRD through `ensemble implement close` writes a lifecycle report whose phase times and usage equal the figures recorded in the session transcripts, and that the check repeats cleanly.

- [ ] **TRD-003** End-to-end harness (`packages/development/tests/helpers/lifecycle-e2e.js`) [satisfies REQ-001] [Depends: TRD-001] [Depends: TRD-002] (5h)
  - Validates PRD ACs: AC-001-1, AC-001-2
  - Implementation AC:
    - [ ] Given `withScratchHome`, when it runs, then `HOME` points at a scratch directory under `~/.omp/lifecycle-e2e/`, and the previous `HOME` is restored and the directory removed even when the callback throws
    - [ ] Given a scratch path under the OS temp directory, when the helper is asked to use it, then it refuses
    - [ ] Given `writeMarks`, when spans are written, then each mark is written by the real `mark` function to `.ensemble/state/lifecycle/<tag>.jsonl` with the given timestamp
    - [ ] Given `closeAndRead`, when it runs, then `implement close` is invoked through `main()` with the real registry and the report text is read from disk, not from the verb's result
    - [ ] Given a report, when `readReportFigures` parses it, then it returns the phase times, the totals and the unattributed section from the machine-readable block and the same figures from the body

- [ ] **TRD-003-TEST** A closed TRD produces a report through the real entry point [Verifies TRD-003] [Satisfies REQ-001] [Depends: TRD-003] (4h)
  - Target Files: packages/development/tests/engine-lifecycle-report-e2e.test.js
  - Validates PRD ACs: AC-001-1, AC-001-2
  - Test AC:
    - [ ] Scenario: report written under the pair's tag -- Given a run with Implement, Test and Verification marks and transcripts, When the TRD is closed with `implement close`, Then `docs/reports/<tag>-lifecycle-report.md` exists on disk and states each phase's time
    - [ ] Scenario: block and body agree -- Given that report, When the machine-readable block and the readable body are parsed, Then every figure has the same value and its unit in both

- [ ] **TRD-004** Figure comparison (`readReportFigures` comparison helpers and the scenarios' expected totals in `lifecycle-e2e.js`) [satisfies REQ-002] [Depends: TRD-003] (4h)
  - Validates PRD ACs: AC-002-1, AC-002-2, AC-002-3
  - Implementation AC:
    - [ ] Given a transcript directory built with known totals and all records inside the phase spans, when the report is generated, then the report's token totals equal the builder's totals exactly
    - [ ] Given one mark moved by a known number of seconds, when the report is generated again, then the affected phase's time changes by that number of seconds and no other phase changes
    - [ ] Given a record placed outside every phase span but inside the window the generator reads (after the last mark and within its one-hour margin, in a transcript file whose first timestamp is inside the window), when the report is generated, then it is listed in the report's unattributed section, the report states that the total excludes it, and the phase totals exclude it (the behaviour of the report today; decision 4 of issue #640 will change this check)
    - [ ] Given the expected totals, when they are computed, then they are computed from the builder's own record list, never read back from the report

- [ ] **TRD-004-TEST** Reported figures agree with the transcripts [Verifies TRD-004] [Satisfies REQ-002] [Depends: TRD-004] (3h)
  - Target Files: packages/development/tests/engine-lifecycle-report-e2e.test.js
  - Validates PRD ACs: AC-002-1, AC-002-2, AC-002-3
  - Test AC:
    - [ ] Scenario: usage equals transcripts -- Given a run whose transcripts have a known total, When the report is generated, Then the reported usage equals that total
    - [ ] Scenario: moved mark changes phase time -- Given the same run with one phase mark moved, When the report is regenerated, Then that phase's time changes by the same amount
    - [ ] Scenario: unattributed usage on its own line -- Given a transcript record outside every phase span, When the report is generated, Then it appears in the unattributed section and the report states the total excludes it

- [ ] **TRD-005** Repeatable and traceless (`withScratchHome` cleanup, `.gitignore` check in the harness) [satisfies REQ-003] [Depends: TRD-003] (2h)
  - Validates PRD ACs: AC-003-1, AC-003-2
  - Implementation AC:
    - [ ] Given the end-to-end tests run twice in the same process, when the second run starts, then nothing from the first remains under `~/.omp/lifecycle-e2e/`
    - [ ] Given a finished run, when `git status --porcelain` is read in the real repository, then it shows no change caused by the test and no file under `docs/reports/`

- [ ] **TRD-005-TEST** Repeatability and no leftovers [Verifies TRD-005] [Satisfies REQ-003] [Depends: TRD-005] (2h)
  - Target Files: packages/development/tests/engine-lifecycle-report-e2e.test.js
  - Validates PRD ACs: AC-003-1, AC-003-2
  - Test AC:
    - [ ] Scenario: twice in a row -- Given the end-to-end scenario, When it runs twice in succession, Then both runs pass and the scratch directory is gone after each
    - [ ] Scenario: repository untouched -- Given a finished scenario, When the real repository's status is read, Then no tracked file changed and `docs/reports/` holds no new report

### PR 3: The verdict does not depend on generation

**Shippable State:** A maintainer can see from a test that closing the same TRD with report generation real, disabled or failing gives the same verdict and the same gaps.

- [ ] **TRD-006** Generation-mode harness (`closeWithGeneration(fx, mode)` in `packages/development/tests/helpers/lifecycle-e2e.js`) [satisfies REQ-006] [Depends: TRD-003] (3h)
  - Validates PRD ACs: AC-006-1, AC-006-2, AC-006-3
  - Implementation AC:
    - [ ] Given mode `real`, when it runs, then `implement close` runs with the real `generateForClose`
    - [ ] Given mode `off`, when it runs, then `lib/engine/lifecycle-report-step.js` is replaced by a module mock that writes nothing and reports "generation disabled"; the mock is installed with `jest.isolateModules` and `jest.doMock` before `lib/ensemble-cli` is required (the close verb requires the step at load, so a mock installed afterwards has no effect), and `jest.dontMock`/`jest.resetModules` restore it afterwards
    - [ ] Given mode `throws`, when it runs, then the mocked step throws and the close result still returns
    - [ ] Given any mode, when the result is returned, then the fields that carry the verdict (`VERDICT`, the gap list, `OVERRIDDEN`, `REVIEW`, `MODE`) are returned separately from the lifecycle fields (`MESSAGE`'s lifecycle line, `LIFECYCLE_REPORT_PATH`, `COMMIT`, `HEAD_SHA`)

- [ ] **TRD-006-TEST** Verdict is the same with generation on, off and failing [Verifies TRD-006] [Satisfies REQ-006] [Depends: TRD-006] (3h)
  - Target Files: packages/development/tests/engine-lifecycle-report-verdict.test.js
  - Validates PRD ACs: AC-006-1, AC-006-2, AC-006-3
  - Test AC:
    - [ ] Scenario: complete pair -- Given a pair that completes, When it is closed with generation real and with it off, Then the verdict fields are equal
    - [ ] Scenario: incomplete pair -- Given a pair with a gap closed with `--override-incomplete`, When it is closed with generation real and with it off, Then the verdict and the listed gaps are equal
    - [ ] Scenario: failing generation -- Given generation that throws, When the pair is closed, Then the verdict fields equal the generation-off result and the failure line is printed

### PR 4: The 10-second bound and partial sources, measured

**Shippable State:** A maintainer can run one script on a several-hundred-megabyte transcript directory and see the measured generation time and whether the usage source was complete or partial, and the ordinary test suite always runs a reduced version of the same check.

- [ ] **TRD-007** Bound script and npm script (`packages/development/scripts/lifecycle-report-bound.js`; `test:lifecycle-bound` in `packages/development/package.json`) [satisfies REQ-004] [Depends: TRD-001] (5h)
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3
  - Implementation AC:
    - [ ] Given `--size-mb 200 --expect any`, when the script runs, then it builds a directory of about 200 MB in files each under the per-file cap, runs the real CLI as a child process, prints one JSON line with `sizeBytes`, `files`, `elapsedMs`, `budgetMs`, `usageStatus` and `reason`, and removes the directory
    - [ ] Given a measured time above `--budget-ms`, when the script finishes, then it exits 1 and the printed line states the time and the budget
    - [ ] Given `--expect partial` and a directory over the total read cap, when the script runs, then it exits 0 only if the usage status is partial and the reason names the bound that stopped the read (the byte cap or the 6-second read cap; which one fires first depends on the machine, so the check accepts either and prints which)
    - [ ] Given the default sizes, when the full-size check runs, then it builds two directories: a "complete" one (below the 256 MB total cap) and a "partial" one (above it, about 300 MB), so both outcomes are exercised
    - [ ] Given the "complete" directory, when its size is chosen, then the size is calibrated in this task from a measured run on the reference machine to the largest size that still reads completely in no more than half the 10-second budget (the goal is 200 MB; if the machine reads slower, the lower size is recorded in the guide and the PRD's "several hundred megabytes" is met by the 300 MB partial case)
    - [ ] Given the "partial" directory, when generation runs, then the read is stopped by the 6-second cap or the byte cap, so the expected elapsed time is about 7 seconds or less, which is above half the budget by design and still under the 10-second bound
    - [ ] Given the scratch location, when the script runs, then it uses a directory under `~/.omp/lifecycle-bound/` and refuses a path under the OS temp directory

- [ ] **TRD-007-TEST** Large-directory generation stays within the bound [Verifies TRD-007] [Satisfies REQ-004] [Depends: TRD-007] (3h)
  - Target Files: packages/development/tests/lifecycle-report-bound.test.js
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3
  - Test AC:
    - [ ] Scenario: within the bound -- Given a generated directory (reduced size by default, 200 MB and 300 MB when `LIFECYCLE_BOUND_FULL=1`), When the script runs, Then the exit code is 0 and `elapsedMs` is at most 10000
    - [ ] Scenario: time and size printed -- Given the script's output, When it is parsed, Then it holds the directory size and the measured time
    - [ ] Scenario: margin -- Given the reference run of the "complete" directory, When the elapsed time is compared with the budget, Then it is at most half the budget on the reference machine, and every assertion in the test is against the full 10000 ms bound
    - [ ] Scenario: partial outcome -- Given the "partial" directory, When the script runs with `--expect partial`, Then the status is partial, the reason names the byte cap or the time cap, and the elapsed time is at most 10000 ms

- [ ] **TRD-008** Partial-source fixtures (`buildTranscriptDir` options `unreadable` and `oversize`; `lifecycle-e2e.js` partial scenarios) [satisfies REQ-005] [Depends: TRD-001] [Depends: TRD-003] (3h)
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-3
  - Implementation AC:
    - [ ] Given a directory built with a file over the total or per-file cap and the caps lowered through `readUsage`'s own options, when the report path reads it, then the usage source is partial with the cap named
    - [ ] Given a transcript file made unreadable (mode 000) that overlaps the run window, when the report is generated, then the source is partial; the case is skipped, with a logged reason, when the test runs as a user for whom mode 000 does not block reading
    - [ ] Given a generate time budget already exhausted (a 1 ms budget), when generation runs, then the source is partial with "the generate time budget was exhausted before the transcript read"
    - [ ] Given a partial source, when `implement close` runs, then the report is written and its cost for the pair is shown as unknown with the reason, never as a complete figure

- [ ] **TRD-008-TEST** A partial source is labelled [Verifies TRD-008] [Satisfies REQ-005] [Depends: TRD-008] (3h)
  - Target Files: packages/development/tests/lifecycle-report-partial.test.js
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-3
  - Test AC:
    - [ ] Scenario: over the caps -- Given a directory larger than the read caps, When the report is generated, Then it states the usage source is partial and gives the reason
    - [ ] Scenario: unreadable file -- Given an unreadable file that overlaps the run, When the report is generated, Then it states the source is partial and the pair's cost is not presented as complete
    - [ ] Scenario: verdict untouched -- Given a partial source, When `implement close` runs, Then the verdict and close commit are unaffected and the report is still written

- [ ] **TRD-009** Wire the checks into the suites (`packages/development/tests/lifecycle-report-bound.test.js` reduced size; `.github/workflows/release-gate.yml` "Run tests" step sets `LIFECYCLE_BOUND_FULL: '1'`; the opt-out `LIFECYCLE_BOUND_SKIP_FULL` is logged) [satisfies REQ-009] [Depends: TRD-007] [Depends: TRD-008] (3h)
  - Validates PRD ACs: AC-009-1, AC-009-2
  - Implementation AC:
    - [ ] Given a clean checkout with no network, when `npm test` runs in `packages/development`, then the new checks that are not marked full-size pass, none needs a live model session, and the reduced bound check (about 32 MB, read caps lowered in proportion) asserts the bound and reaches the partial label
    - [ ] Given `LIFECYCLE_BOUND_FULL` unset, when the suite runs, then the full-size checks do not run and the skip is printed once
    - [ ] Given `LIFECYCLE_BOUND_FULL=1`, when the suite runs, then both full-size directories are built and checked
    - [ ] Given the release gate's test step, when it runs, then `LIFECYCLE_BOUND_FULL=1` is set for it; the change to the workflow is one environment line and nothing else in the workflow changes
    - [ ] Given the whole ordinary suite, when it runs with the new checks, then its added time is under 15 seconds

- [ ] **TRD-009-TEST** The checks run in the normal suite within a bounded time [Verifies TRD-009] [Satisfies REQ-009] [Depends: TRD-009] (2h)
  - Target Files: packages/development/tests/lifecycle-report-bound.test.js
  - Validates PRD ACs: AC-009-1, AC-009-2
  - Test AC:
    - [ ] Scenario: runs offline -- Given the environment with no network access variables, When the reduced checks run, Then they pass and call no network
    - [ ] Scenario: reduced check asserts the bound and the label -- Given the reduced-size directory with lowered caps, When the check runs, Then it asserts elapsed at most 10000 ms and a partial label with the cap named
    - [ ] Scenario: full size is opt-in -- Given `LIFECYCLE_BOUND_FULL` unset, When the suite runs, Then the full-size cases are skipped with a printed reason

### PR 5: The checks can fail, and the result is documented

**Shippable State:** A maintainer can read in the lifecycle report guide how the 10-second bound was measured and what was observed, and a mutation test proves that breaking the report, its figures, its speed, its partial label or its independence from the verdict makes a check fail.

- [ ] **TRD-010** Mutation harness for the new checks (`packages/development/tests/helpers/close-report-mutation.js` gains a `suite` argument and a `file` per mutation; new mutations) [satisfies REQ-007] [Depends: TRD-003] [Depends: TRD-004] [Depends: TRD-006] [Depends: TRD-007] [Depends: TRD-008] (5h)
  - Validates PRD ACs: AC-007-1, AC-007-2, AC-007-3, AC-007-4, AC-007-5
  - Implementation AC:
    - [ ] Given the existing mutations, when the harness is generalised, then `engine-implement-close-report-mutation.test.js` still passes and its mutations still target `implement-close.js`
    - [ ] Given each new mutation, when it is applied to its file in the scratch copy, then the pattern must occur exactly once or the helper throws (a refactor fails loudly, not silently passes)
    - [ ] Given the mutations `remove-generate-call` (end-to-end), `alter-figure` (a token total in `lifecycle-report.js` changed by one), `slow-generation` (a bounded delay added to the transcript read in `lifecycle-usage-sources.js`), `drop-partial-label` (the partial reason removed from the usage source) and `verdict-from-generation` (the close verdict made to depend on the generation result), when each runs against its named suite, then that suite fails
    - [ ] Given the real tree, when the mutation tests run, then its sources are hashed before and after and are unchanged, and scratch lives under `~/.omp/`

- [ ] **TRD-010-TEST** Every new check fails when the thing it guards is broken [Verifies TRD-010] [Satisfies REQ-007] [Depends: TRD-010] (4h)
  - Target Files: packages/development/tests/lifecycle-report-e2e-mutation.test.js
  - Validates PRD ACs: AC-007-1, AC-007-2, AC-007-3, AC-007-4, AC-007-5
  - Test AC:
    - [ ] Scenario: writer removed -- Given the report writer is removed from the close path, When the end-to-end suite runs on the copy, Then it fails
    - [ ] Scenario: figure altered -- Given a figure in the generator is altered, When the figure suite runs on the copy, Then it fails
    - [ ] Scenario: generation slowed -- Given generation slowed beyond the bound, When the bound suite runs on the copy, Then it fails
    - [ ] Scenario: partial label hidden -- Given the partial label removed, When the partial-source suite runs on the copy, Then it fails
    - [ ] Scenario: verdict coupled to generation -- Given generation made to change the verdict, When the verdict suite runs on the copy, Then it fails
    - [ ] Scenario: unmutated copy passes -- Given the unmutated copy, When each suite runs, Then it passes (proving the failures come from the mutation)

- [ ] **TRD-011** Guide section and changelog entry (`docs/guides/lifecycle-report.md`, `CHANGELOG.md`) [satisfies REQ-008] [Depends: TRD-007] [Depends: TRD-008] (2h)
  - Validates PRD ACs: AC-008-1, AC-008-2
  - Implementation AC:
    - [ ] Given the guide, when it is read, then it has a "Measured time bound" section that states how the large directory is produced (the script and its options), the 10-second bound, the sizes tested and the observed times from a real run of `npm run test:lifecycle-bound`, and what the report shows when a source is partial
    - [ ] Given the changelog, when it is read, then `## [Unreleased]` has an entry referencing `#634`, above the released headings and without changing any version heading
    - [ ] Given the guide and changelog, when `npm run lint:md` runs, then it passes

- [ ] **TRD-011-TEST** Documentation names the measurement [Verifies TRD-011] [Satisfies REQ-008] [Depends: TRD-011] (1h)
  - Target Files: packages/development/tests/lifecycle-report-bound-docs.test.js
  - Validates PRD ACs: AC-008-1, AC-008-2
  - Test AC:
    - [ ] Scenario: guide names the measurement -- Given the guide, When it is searched, Then it names the script, the 10-second bound, a size in megabytes and an observed time
    - [ ] Scenario: changelog references the issue wherever it sits -- Given the changelog, When the section holding the entry is found without assuming its heading, Then it mentions `#634`

- [ ] **TRD-012** No-behaviour-change guard (checks on the final diff; no source file) [satisfies REQ-010] (1h)
  - Validates PRD ACs: AC-010-1, AC-010-2
  - Implementation AC:
    - [ ] Given the finished change, when `git diff origin/dev -- packages/development/lib packages/core packages/skills/ensemble/packages/development/lib` is read in review, then it is empty (checked by the reviewer and the pull request description, not by a test, because a test of a diff against a remote branch is vacuous once the branch merges)
    - [ ] Given a defect found while measuring, when it is outside this PRD, then it is filed as its own issue and the pull request description names it; none is fixed in this change

- [ ] **TRD-012-TEST** Report output unchanged [Verifies TRD-012] [Satisfies REQ-010] [Depends: TRD-012] (2h)
  - Target Files: packages/development/tests/lifecycle-report-render.test.js, packages/development/tests/lifecycle-report-hardening.test.js
  - Validates PRD ACs: AC-010-1, AC-010-2
  - Test AC:
    - [ ] Scenario: render unchanged -- Given the existing render and hardening suites, When they run on the final tree, Then every test passes with its assertions unchanged
    - [ ] Scenario: layout unchanged -- Given the end-to-end report, When its headings are listed, Then they appear in the same fixed order the render suite pins

- [ ] **TRD-013** Version bump for the changed package [satisfies ARCH] [Depends: TRD-011] (1h)
  - Validates PRD ACs: AC-010-1
  - Implementation AC:
    - [ ] Given the development package changed (new scripts and tests), when the version is bumped one patch above the version on `dev`, then `packages/development/package.json`, `packages/development/.claude-plugin/plugin.json`, both marketplace entries and the vendored `packages/skills/ensemble/packages/development/package.json` agree
    - [ ] Given the release set (root `package.json`, `packages/full`, the `ensemble-full` marketplace entry), when the change is finished, then it is left exactly as on `dev`
    - [ ] Given `npm run validate`, when it runs, then it passes including version sync

- [ ] **TRD-013-TEST** Versions agree [Verifies TRD-013] [Satisfies ARCH] [Depends: TRD-013] (1h)
  - Target Files: packages/development/tests/lifecycle-report-bound-docs.test.js
  - Validates PRD ACs: AC-010-1
  - Test AC:
    - [ ] Scenario: version sync -- Given the bumped files, When the five version fields of the development package (package.json, plugin.json, both marketplace entries, the vendored package.json) are read, Then they are equal

## Sprint Planning

Informational only. PR 1 (fixtures) first; PR 2 and PR 3 depend only on PR 1 and can follow in either order; PR 4 builds on PR 1 and PR 2's harness; PR 5 closes with the mutation guard, docs and version bump. All five ship as one pull request into `dev` (`stacked_prs: false`).

## Dependency Mapping and PR Boundary Design

- TRD-001 and TRD-002 have no prerequisites. TRD-003 needs both. TRD-004, TRD-005 and TRD-006 need TRD-003. TRD-007 and TRD-008 need TRD-001 (and TRD-003 for TRD-008). TRD-009 needs TRD-007 and TRD-008. TRD-010 needs every check it guards. TRD-011 needs the measurements. TRD-013 is last.
- The longest chain is TRD-001, TRD-003, TRD-008, TRD-009, TRD-010 (depth 5); each link is a test or helper in its own file, so the chain is wide and shallow rather than risky.
- No task is 8 hours or more.

## Acceptance Criteria Traceability

| REQ-NNN | Description | Implementation Tasks | Test Tasks |
|---|---|---|---|
| REQ-001 | A real run produces a report through the real entry point | TRD-003 | TRD-003-TEST |
| REQ-002 | Reported figures agree with the transcripts | TRD-004 | TRD-004-TEST |
| REQ-003 | The end-to-end check is repeatable and leaves no trace | TRD-005 | TRD-005-TEST |
| REQ-004 | Generation on a large transcript directory stays within the bound | TRD-001, TRD-007 | TRD-001-TEST, TRD-007-TEST |
| REQ-005 | A source that could not be fully read is labelled partial | TRD-008 | TRD-008-TEST |
| REQ-006 | The completion verdict is the same with and without generation | TRD-006 | TRD-006-TEST |
| REQ-007 | Every new check can be shown to fail | TRD-010 | TRD-010-TEST |
| REQ-008 | The measured result is documented | TRD-011 | TRD-011-TEST |
| REQ-009 | The checks run in the normal test suite within a bounded time | TRD-009 | TRD-009-TEST |
| REQ-010 | The work changes no report content and no shipped behaviour | TRD-002, TRD-012, TRD-013 | TRD-002-TEST, TRD-012-TEST, TRD-013-TEST |

## Quality Requirements

- **Security and privacy**: no transcript text is read into a report (existing behaviour); fixtures hold synthetic text only and no credentials. Scratch paths are validated: under `~/.omp/`, never the OS temp directory, and the helpers refuse a symlinked or escaping path.
- **Performance**: the full-size check asserts the product bound of 10 seconds; the "complete" directory is calibrated to about half of it on the reference machine, and the "partial" directory is bounded by the 6-second read cap (about 7 seconds in all); the reduced check adds under 15 seconds to the ordinary suite. Neither measurement uses an injected clock (injected clocks stay only in the existing unit tests).
- **Testing standards**: tests are plain JavaScript (no TypeScript); Jest; no live model session, network or paid service. Per constitution rule 9, no assertion pins the order of writes made by a child process; the bound script's assertions bound the child's elapsed time only. Each `-TEST` task has a `Target Files:` line.
- **Accessibility, observability**: the bound script prints one machine-readable line so a regression in time or status is visible before it crosses the bound.

## Adversarial Review and Design Gate

Self-critique, auto-applied under `--foreman`:

- **Where the session directory comes from.** The close path passes no session directory, so the end-to-end check relies on `HOME`. Resolved: `withScratchHome` sets `HOME` and restores it, `os.homedir()` follows `HOME`, and TRD-003 asserts the report really read the scratch directory (a usage total equal to the builder's total proves it).
- **Run lookup process.** The report asks the run index for plan windows through a spawned process with a 3 s cap. A scratch fixture has no run index. Resolved: the window comes from the ledger marks (`usageWindow` uses every mark), so the fixtures work without a run index, and the lookup's failure path is already covered by existing tests.
- **Flaky time assertion.** Mitigated by the half-budget sizing, the reduced check using the same 10 s bound against a far smaller input (more than 10x headroom), and the full-size check being opt-in outside the release gate.
- **The 256 MB total cap.** A "several hundred megabytes" directory is partial by design. Resolved: two directories, one below and one above the cap, so both the complete and the partial outcomes are measured.
- **Release gate edit.** One environment line in a sensitive path. The PR will be labelled `needs-human` by the review pod (LEARNED.md); it is its own task so it can be dropped without losing the on-demand check.
- **Task coverage.** Every PRD REQ has an implementation task and a test task (matrix above); no task cites a missing REQ; every `### PR N:` has a `**Shippable State:**` that a user can observe.

### Design Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Architecture completeness | 5 | Components, data flow and error paths specified; the size calibration and the partial-case time are now stated |
| Task coverage | 5 | Every REQ and AC covered with paired test tasks |
| Dependency clarity | 5 | Acyclic, shallow, explicit |
| Estimate confidence | 4 | Mutation harness generalisation is the largest unknown |
| **Overall** | **4.75** | PASS (was 4.5) |

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Time assertion flakes on a loaded runner | Medium | Medium | Calibrated half-budget sizing for the complete case, 6-second cap for the partial case, reduced check always, full-size opt-in, printed measurements |
| Transcript format drifts from the reader | Low | High | TRD-001-TEST checks the builder's totals against `readUsage` |
| `HOME` override leaks to other tests | Low | Medium | `withScratchHome` restores in `finally`; tests run one scenario at a time |
| Release-gate edit blocked as sensitive | Medium | Low | Separate task; on-demand script remains |
| Mutation test is slow | Medium | Low | One suite per mutation, `jest.setTimeout` raised as in the existing mutation test |

## Constitution Gate

Constitution Gate: running. Source `docs/standards/constitution.md`; no `.specify` copy. Checks mapped by number: rule 3 (tests accompany features) is every `-TEST` task; rule 4 (ownership boundary) is respected (no scheduler or dispatcher); rule 6 (reachable from the product entry point) is TRD-003-TEST, which closes through `main()`; rule 7 (a verification must be able to fail) is TRD-010; rule 9 (a test asserts only the order the code under test owns) is Quality Requirements. Rules 1, 2, 5 and 8 do not apply. Constitution Gate: PASSED.

## Changelog

- 2026-12-24, 1.0.0 (create-trd --foreman): initial TRD from PRD-2026-e58625f1 1.0.1. 13 implementation tasks, 13 paired test tasks, 5 PRs.
- 2026-12-24, 1.0.1 (refine-trd --foreman, auto-applied): 5 findings. (1) TRD-007: the "half the budget" margin cannot hold for the over-cap directory, whose read is stopped by the 6-second cap; the complete directory is now calibrated to half the budget and the partial one is bounded at about 7 seconds, and the partial reason may name either the byte cap or the time cap. (2) TRD-006: the generation-off mock must be installed before the registry loads. (3) TRD-012-TEST and TRD-013-TEST now name real jest files (a script is not a test target) and the git-diff check moved to review. (4) TRD-004: the unattributed record must sit inside the read window to be read at all. (5) Readiness 4.5 to 4.75. Tasks: 26 (unchanged).
