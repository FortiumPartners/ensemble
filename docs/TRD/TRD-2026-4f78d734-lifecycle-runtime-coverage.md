---
document_id: TRD-2026-4f78d734
label: trd-lifecycle-runtime-coverage
kind: trd
prd_reference: docs/PRD/PRD-2026-4f78d734-lifecycle-runtime-coverage.md
version: 1.0.2
status: Draft
date: 2026-12-24
design_readiness_score: 4.3
Source-Issue: #637
Constitution compliance: passed
ensemble_implement_trd_beads:
  branch_name: feature/trd-2026-4f78d734-lifecycle-runtime-coverage
  use_proposed: true
  stacked_prs: false
---

# TRD-2026-4f78d734: Lifecycle Report Runtime Coverage

Based on PRD: docs/PRD/PRD-2026-4f78d734-lifecycle-runtime-coverage.md

## Architecture Decision

**Chosen approach (Option C, balanced):** keep the report engine of TRD-2026-a3e62a03 and extend it in three small, separately testable places: a source registry that names every usage source as read or not read, a session-location resolver that finds a project's records in worktrees and in a relocated configuration directory, and a Codex bundle that ships the lifecycle tooling its skills already call. OpenCode is brought into a bundle check rather than given tooling it has no instructions for.

- `lib/lifecycle-usage-sources.js` gains a source registry. Each source is `{runtime, read(opts), attribution}`; `readUsageSources()` returns one status per registered source (`read` with records, or `not-read` with a reason) and the merged records of the sources that were read. Claude Code is the one shipped reader. Codex, OpenCode, Pi, OMP and Foreman are registered as `not-read` with the reason "no verified usage record" until a reader is added and verified (PRD REQ-002 is Could). The existing `readUsage` stays as the Claude Code reader.
- `lib/lifecycle-session-locations.js` (new, pure and injectable): `resolveSessionLocations({root, env, home, exec})` returns the project directories to read, each with the reason it was chosen: the project's own directory, plus the directory of every git worktree of the same repository. The configuration directory is `CLAUDE_CONFIG_DIR` when set (validated), else `~/.claude`.
- `lib/lifecycle-report-cli.js` `generate` reads every location through the registry within the shared 10-second budget and passes the per-source statuses and checked-location count to the report.
- `lib/lifecycle-report.js` renders a "Usage sources" block in the body and `usage_sources` in the frontmatter, and the notes for locations checked.
- Codex bundle: `scripts/generate-codex` vendors the lifecycle CLI and config next to the toolchain it already vendors, and `tool-path-resolution` gains a Codex vendor tier so the skills' `$LIFECYCLE_CLI` resolves there.
- A bundle check reads each runtime bundle's lifecycle instructions and fails when a command they name is not in the same bundle.

**Why code for the arithmetic and file for the policy (Constitution Rule 8):** which directories hold records and how a source is labelled are enforcement of a guarantee ("never zero, never another project"), so they are code. Prices and activity wording stay in the user-editable config file as before.

**Alternatives rejected:**
- *Option A: only make the Codex and OpenCode skills skip Step 5b and marks quietly.* Rejected as the default: it removes the false failure but leaves Codex users with no report, which PRD value says they should get. It stays the fallback for any runtime whose tooling cannot be shipped (the bundle check enforces whichever is true).
- *Option B: scan every directory under `~/.claude/projects` for records that mention the project.* Rejected: it can count another project's work (AC-003-2) and reads far more than the 10-second budget allows.
- *Detect which runtimes took part in a pair.* Rejected for this version: the marks do not record a runtime, and inventing one would add a write path. The report lists every registered source's status instead, so a reader sees what was and was not read.

## Domain Analysis

- **Source status.** `read` = the source's records were opened and parsed (even if zero records fell in the window); `not-read` = the source has no verified reader, its location is missing or unusable, or a bound was hit. The reason is a short fixed sentence and never contains an absolute path or home directory.
- **Locations.** Claude Code names a project's directory by replacing every non-alphanumeric character of the project's absolute path with `-`. The candidate directories are the encodings of the project root and of each worktree path reported by `git worktree list --porcelain` run at the root. Only those exact names are opened, so a similarly named directory of another project is never read (AC-003-2). A worktree that no longer exists on disk is still a candidate: its records may remain.
- **Configuration directory.** `CLAUDE_CONFIG_DIR` set and non-empty must be an absolute path to an existing directory with no NUL byte; the records live under its `projects/` directory. Unset or empty means `~/.claude`. A set but unusable value gives `not-read` (`configuration directory not usable`) and no fallback, so a mistyped value is visible (PRD AC-004-3).
- **Attribution.** Each source declares `attribution`: `exact` (records can be tied to the pair's own sessions) or `shared` (records cannot be told apart from other work in the period). A `shared` source's cost is labelled "includes other sessions", the wording decided in issue #640 and delivered for Claude Code by issue #635 (pull request #672, which sets `cost.includesOtherSessions` and prints `(includes other sessions)`). This TRD sets the same flag and prints the same text for a `shared` source; if #672 has not merged when TRD-002 starts, TRD-002 defines the flag with that name and text so the two merge without a conflict in meaning.
- **Keyed sessions (issue #635).** Once #672 is on `dev`, `generate` prices only the session ids recorded on the ledger marks. A mark written in a worktree session names a session whose transcript lives in that worktree's project directory, so each id is looked up in every resolved location and a transcript found in any of them counts; this is what makes REQ-003 work together with #635 and is why TRD-005 reads the locations before keying.
- **Budget.** One 10-second budget covers the run lookup and every location (existing rule). Locations are read in order, the project's own first, then at most 20 worktrees; a location not reached is `not-read` with the budget reason, never a partial figure.
- **Privacy.** Every reader keeps only timestamp, model id and token counts. Reasons and notes carry no absolute path; a location is shown as `~/.claude/projects/<encoded>` or `<config>/projects/<encoded>`, or as a count.

## Companion Artifacts

None. This TRD creates no standalone design documents.

## Reused Capabilities

- `lib/lifecycle-usage-sources.js` `readUsage`, `priceUsage` and `loadPriceList` (unchanged behaviour for Claude Code).
- `lib/lifecycle-report.js` `buildPhaseReport`, `renderReport` and the 10-second budget wiring in `lifecycle-report-cli.js`.
- `scripts/lib/toolchain-vendor.js` file-copy helpers and the Codex generator's `vendorCodexToolchain`.
- The Pi bundle's `lib-bundler` vendoring of the lifecycle files (the model for what the Codex copy must contain) and `lifecycle-report-pi-bundle.test.js` as the check pattern.
- `skills/tool-path-resolution` tiers.

## System Architecture

### Components

| Component | Responsibility |
|---|---|
| `lib/lifecycle-usage-sources.js` | Source registry, per-source status, Claude Code reader |
| `lib/lifecycle-session-locations.js` | Candidate project directories (own, worktrees) and the configuration directory |
| `lib/lifecycle-report-cli.js` | Reads all locations through the registry within one budget |
| `lib/lifecycle-report.js` | Renders usage sources, locations checked and the "includes other sessions" label |
| `scripts/lib/lifecycle-vendor.js` (new) | Copies the lifecycle CLI, modules and config into a generator's vendor tree |
| `scripts/generate-codex/index.js` | Calls the lifecycle vendor step beside `vendorCodexToolchain` |
| `skills/tool-path-resolution/SKILL.md` | Codex vendor tier |
| `tests/helpers/lifecycle-bundle-check.js` (new) | Reads a bundle's lifecycle instructions and checks each named tool is present in it |

### Data flow

1. `generate` resolves locations (`resolveSessionLocations`), then calls `readUsageSources` with the locations and the remaining budget.
2. Each registered source returns `read` with records or `not-read` with a reason; Claude Code reads every location, merges records and counts a repeated request once across locations.
3. `buildPhaseReport` prices the merged records as today. A phase whose only usage came from a `shared` source is labelled "includes other sessions".
4. `renderReport` writes the sources block, the locations checked count and, when no location held records, the "no records found" reason with the count.
5. In a Codex install the skills resolve `$LIFECYCLE_CLI` from `.codex/skills/vendor/lib/lifecycle-report-cli.js` (tier added to tool-path-resolution) and run it unchanged.

### Interfaces

- `resolveSessionLocations({root, env?, home?, exec?})` returns `{ok:true, configRoot, locations:[{encoded, kind:'project'|'worktree'}], notes[]}` or `{ok:false, code:'CONFIG_DIR_UNUSABLE', message}`. `exec` runs `git worktree list --porcelain` with a 2-second timeout; a git failure leaves only the project's own location and adds a note.
- `readUsageSources({locations, configRoot, windowStartMs?, windowEndMs?, maxMs?, clock?, sources?})` returns `{sources:[{runtime, status:'read'|'not-read', reason?, files?, skippedLines?}], records[], checkedLocations, foundLocations}`. `sources` defaults to the shipped registry; a test or a later runtime passes more.
- Report frontmatter gains `usage_sources` (list of `{runtime, status, reason}`) and `usage_locations_checked`.
- No new CLI flag. `--session-dir` still overrides the location list with one explicit directory (existing behaviour, unchanged).

### Error handling

- `CLAUDE_CONFIG_DIR` set but not an absolute existing directory, or containing NUL: Claude Code source `not-read`, cost `unknown`, reason `configuration directory not usable`; no fallback.
- Git unavailable or `worktree list` failing: only the project's own directory is read and a note says worktrees could not be listed.
- No location holds records: cost `unknown`, reason `no session records found in N locations`.
- A registered source with no reader: `not-read`, `no verified usage record for <runtime>`.
- An unreadable or unrecognised record in a read source: that source is `not-read` with the reason, no partial figure (existing rule extended to every source).

### Threat notes

The new inputs are an environment variable and the output of `git worktree list`. Both are untrusted paths. The environment value is checked (absolute, exists, directory, no NUL) before use; worktree paths are only ever encoded into a directory name and joined under `<config>/projects/`, never executed, never read as a path of their own; `git` runs through `execFile` with a fixed argument vector. Records are read with the existing bounded streaming reader and keep only timestamp, model and token counts. The Codex vendor copy adds files from this repository only.

## Master Task List

### PR 1: Find the records and name what was read

**Shippable State:** `generate` finds a project's usage in worktrees and in a relocated configuration directory, and every report names each usage source as read or not read; the Codex and OpenCode bundles are untouched, so nothing else changes.

- [ ] **TRD-001** Source registry with read and not-read status (`packages/development/lib/lifecycle-usage-sources.js`) [satisfies REQ-001] (3h)
  - Validates PRD ACs: AC-001-1, AC-001-2
  - Implementation AC:
    - [ ] Given the shipped registry, when `readUsageSources` runs, then it returns one entry per registered runtime (Claude Code, Codex, OpenCode, Pi, OMP, Foreman) with a status and a fixed-sentence reason for each `not-read`
    - [ ] Given a runtime with no reader, when usage is read, then its status is `not-read` with `no verified usage record for <runtime>` and it contributes no records and no zero cost
    - [ ] Given Claude Code records that were opened, when usage is read, then its status is `read` even when no record fell in the window
    - [ ] Given any reason or note, when it is built, then it contains no absolute path and no home directory

- [ ] **TRD-001-TEST** Source naming [Verifies TRD-001] [Satisfies REQ-001] [Depends: TRD-001] (2h)
  - Target Files: packages/development/tests/lifecycle-usage-sources-registry.test.js
  - Validates PRD ACs: AC-001-1, AC-001-2
  - Test AC:
    - [ ] Scenario: not read named -- Given the shipped registry, When usage is read, Then Codex, OpenCode, Pi, OMP and Foreman are `not-read` with a reason and Claude Code is `read`
    - [ ] Scenario: unknown not zero -- Given only a `not-read` source, When priced, Then cost is unknown, never zero
    - [ ] Scenario: no paths -- Given a read from a temp home, When the statuses are serialized, Then no path or home directory appears

- [ ] **TRD-002** Extension point for further runtimes, with attribution (`packages/development/lib/lifecycle-usage-sources.js`) [satisfies REQ-002] [Depends: TRD-001] (3h)
  - Validates PRD ACs: AC-002-1, AC-002-2, AC-002-3
  - Implementation AC:
    - [ ] Given a source object `{runtime, read, attribution}` passed in `sources`, when usage is read, then its records are merged and priced from the price list exactly as Claude Code records are, and its status is `read`
    - [ ] Given a source whose `read` throws or returns an unrecognised shape, when usage is read, then that source is `not-read` with a reason and contributes no partial figure
    - [ ] Given a source with `attribution: 'shared'`, when a phase's usage came only from it, then the cost carries the label "includes other sessions"
    - [ ] Given a model with no price entry in a further source, when priced, then the cost is unknown and the model is named

- [ ] **TRD-002-TEST** Extension point [Verifies TRD-002] [Satisfies REQ-002] [Depends: TRD-002] (3h)
  - Target Files: packages/development/tests/lifecycle-usage-extension.test.js
  - Validates PRD ACs: AC-002-1, AC-002-2, AC-002-3
  - Test AC:
    - [ ] Scenario: second source measured -- Given a synthetic second source and a priced model, When usage is read, Then the cost is measured and both sources are `read`
    - [ ] Scenario: broken source -- Given a source that throws, When usage is read, Then it is `not-read` with a reason and the other source's figure is unchanged
    - [ ] Scenario: shared label -- Given a `shared` source, When priced, Then the label "includes other sessions" is present
    - [ ] Scenario: unpriced model -- Given a model with no price, When priced, Then unknown and the model is named

- [ ] **TRD-003** Worktree-aware session locations (`packages/development/lib/lifecycle-session-locations.js`) [satisfies REQ-003] (4h)
  - Validates PRD ACs: AC-003-1, AC-003-2, AC-003-3
  - Implementation AC:
    - [ ] Given a project root with linked worktrees, when locations are resolved, then the project's own directory and one directory per worktree path are returned, each as the exact encoded name
    - [ ] Given a similarly named directory of another project under the same projects directory, when locations are resolved and read, then it is never opened
    - [ ] Given `git worktree list` fails or git is absent, when locations are resolved, then only the project's own location is returned with a note
    - [ ] Given no candidate directory exists, when usage is read, then the reason is `no session records found in N locations` with N the number of candidates
    - [ ] Given a worktree path, when it is turned into a directory name, then it is never executed and never read as a path of its own
    - [ ] Given a repository with more than 20 worktrees, when locations are resolved, then the project's own location and the first 20 worktrees are read, the rest are counted in a note, and the 10-second budget still holds

- [ ] **TRD-003-TEST** Worktree locations [Verifies TRD-003] [Satisfies REQ-003] [Depends: TRD-003] (3h)
  - Target Files: packages/development/tests/lifecycle-session-worktrees.test.js
  - Validates PRD ACs: AC-003-1, AC-003-2, AC-003-3
  - Test AC:
    - [ ] Scenario: worktree counted -- Given a temp repository with a linked worktree and records for the worktree's directory, When the report is generated from the main root, Then that usage is counted
    - [ ] Scenario: lookalike ignored -- Given a records directory of another project with a similar name, When generated, Then none of its usage is counted
    - [ ] Scenario: none found -- Given no matching directory, When generated, Then cost is unknown and the reason names the count of locations
    - [ ] Scenario: git failing -- Given an `exec` that fails, When resolved, Then only the own location is returned and a note says so
    - [ ] Scenario: many worktrees -- Given 25 worktree entries, When resolved, Then 21 locations are returned and a note counts the 5 skipped

- [ ] **TRD-004** Configuration directory honoured and validated (`packages/development/lib/lifecycle-session-locations.js`) [satisfies REQ-004] [Depends: TRD-003] (3h)
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3, AC-004-4
  - Implementation AC:
    - [ ] Given `CLAUDE_CONFIG_DIR` set to an absolute existing directory, when locations are resolved, then records are read under its `projects/` directory
    - [ ] Given the variable unset or empty, when locations are resolved, then `~/.claude/projects` is used
    - [ ] Given the variable set to a missing or unreadable directory, when usage is read, then the Claude Code source is `not-read` with `configuration directory not usable` and the default location is not tried
    - [ ] Given the variable set to a relative path or a value containing NUL, when locations are resolved, then it is refused with `INVALID_INPUT` and the report says the setting is invalid

- [ ] **TRD-004-TEST** Configuration directory [Verifies TRD-004] [Satisfies REQ-004] [Depends: TRD-004] (3h)
  - Target Files: packages/development/tests/lifecycle-session-configdir.test.js
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3, AC-004-4
  - Test AC:
    - [ ] Scenario: override used -- Given the variable names a temp directory holding the project's records, When generated, Then that usage is counted
    - [ ] Scenario: default -- Given the variable unset, When generated, Then the default location is used
    - [ ] Scenario: unusable no fallback -- Given a missing directory and valid records in the default location, When generated, Then cost is unknown with the setting named and the default records are not counted
    - [ ] Scenario: invalid -- Given a relative path and a NUL-containing value, When resolved, Then both are refused and no path is built from them

- [ ] **TRD-005** Wire locations and sources into `generate`, render them, keep the bounds (`packages/development/lib/lifecycle-report-cli.js`, `lifecycle-report.js`) [satisfies REQ-001] [satisfies REQ-008] [satisfies REQ-009] [Depends: TRD-001, TRD-002, TRD-004] (5h)
  - Validates PRD ACs: AC-001-3, AC-008-1, AC-008-2, AC-009-1, AC-009-2
  - Implementation AC:
    - [ ] Given the registry statuses, when the report is rendered, then the body lists each source as read or not read with its reason and the frontmatter `usage_sources` holds the same list
    - [ ] Given several locations and sources, when `generate` runs, then all share the one 10-second budget and a location not reached is `not-read` with the budget reason
    - [ ] Given a record whose message text or a secret-looking value is present, when the report is generated, then that text is absent from the report
    - [ ] Given a location outside the project root, when the report is generated, then no absolute path or home directory appears in the report
    - [ ] Given a source that fails to read, when completion runs, then `generate` still returns a result and the completion verdict path is unchanged
    - [ ] Given `--session-dir`, when `generate` runs, then that one directory is read as before
    - [ ] Given ledger marks that record session ids (once #672 is on `dev`), when a session's transcript exists only in a worktree location, then the id is found there and its usage is counted

- [ ] **TRD-005-TEST** Report and bounds [Verifies TRD-005] [Satisfies REQ-001] [Satisfies REQ-008] [Satisfies REQ-009] [Depends: TRD-005] (4h)
  - Target Files: packages/development/tests/lifecycle-report-runtime-coverage.test.js
  - Validates PRD ACs: AC-001-3, AC-008-1, AC-008-2, AC-009-1, AC-009-2
  - Test AC:
    - [ ] Scenario: body equals block -- Given a report, When its frontmatter is parsed, Then `usage_sources` lists the same sources and statuses as the body
    - [ ] Scenario: bounded -- Given a fake clock that exhausts the budget after the first location, When generated, Then the later locations are `not-read` with the budget reason and the figure is not partial
    - [ ] Scenario: no content -- Given a transcript with a secret-looking string in message text, When generated, Then it is absent
    - [ ] Scenario: no paths -- Given records under a temp config directory, When generated, Then the report holds no absolute path
    - [ ] Scenario: keyed id in a worktree -- Given marks naming a session whose transcript is only in a worktree directory, When generated, Then that session is priced (skipped as not applicable until #672 is on `dev`, and then required)
    - [ ] Scenario: same verdict -- Given a failing source, When the close-time step runs, Then its result differs from the passing case only in ok, reportPath and message

### PR 2: Bundles that can carry out their own instructions

**Shippable State:** The Codex bundle ships the lifecycle CLI and config and resolves them, OpenCode's bundle is checked and consistent, and a bundle check fails whenever a bundle names a lifecycle command it does not ship; PR 1 is not needed for this PR to be correct.

- [ ] **TRD-006** Ship the lifecycle tooling in the Codex bundle and resolve it (`scripts/lib/lifecycle-vendor.js`, `scripts/generate-codex/index.js`, `packages/development/skills/tool-path-resolution/SKILL.md`) [satisfies REQ-005] (4h)
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-4
  - Implementation AC:
    - [ ] Given the Codex generator, when it runs, then `.codex/skills/vendor/lib/` holds `lifecycle-report-cli.js`, `lifecycle-report.js` and `lifecycle-usage-sources.js`, and `.codex/skills/vendor/config/lifecycle-report.json` exists beside it
    - [ ] Given `tool-path-resolution`, when its tiers are read, then a Codex vendor tier resolves a `packages/development/lib/<file>` target to `<project>/.codex/skills/vendor/lib/<file>`, else `${CODEX_HOME:-~/.codex}/skills/vendor/lib/<file>`, after the plugin and Pi tiers (the Codex installer copies `.codex/` into the target project)
    - [ ] Given a Codex install, when a completion's Step 5b and a dispatch's mark run with the vendored CLI, then a report is written and a mark is appended with no failure line
    - [ ] Given the vendored CLI present and generation failing for a real reason, when Step 5b runs, then `LIFECYCLE REPORT FAILED` is still printed

- [ ] **TRD-006-TEST** Codex bundle [Verifies TRD-006] [Satisfies REQ-005] [Depends: TRD-006] (3h)
  - Target Files: packages/development/tests/lifecycle-report-codex-bundle.test.js
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-4
  - Test AC:
    - [ ] Scenario: files shipped -- Given the generated Codex output, When listed, Then the three modules and the config are under the vendor tree
    - [ ] Scenario: runs from the bundle -- Given a temp project and a copy of the Codex output, When `mark` and `generate` run from the vendored path, Then a ledger line and a report exist
    - [ ] Scenario: genuine failure still stated -- Given the vendored CLI and a TRD with no PRD, When `generate` runs, Then it returns `ok:false` and the skill text prints the failure line

- [ ] **TRD-007** Establish and fix what the OpenCode bundle carries (`packages/opencode/lib/skill-copier.js` only if a gap is found; `packages/development/tests/helpers/lifecycle-bundle-check.js`) [satisfies REQ-005] [Depends: TRD-006] (3h)
  - Validates PRD ACs: AC-005-3
  - Implementation AC:
    - [ ] Given the OpenCode generator's output, when it is read, then it is recorded whether it contains the Step 5b text or the lifecycle mark text, and that finding is stated in the user guide
    - [ ] Given an OpenCode bundle that contains lifecycle instructions, when they are read, then every lifecycle command they name is shipped in that bundle, or the instructions are removed from it
    - [ ] Given an OpenCode bundle with no lifecycle instructions, when a completion or dispatch runs, then no lifecycle message is printed

- [ ] **TRD-007-TEST** OpenCode bundle [Verifies TRD-007] [Satisfies REQ-005] [Depends: TRD-007] (2h)
  - Target Files: packages/development/tests/lifecycle-report-opencode-bundle.test.js
  - Validates PRD ACs: AC-005-3
  - Test AC:
    - [ ] Scenario: consistent -- Given the generated OpenCode output, When scanned for lifecycle instructions, Then either none exist or each command named is shipped beside them
    - [ ] Scenario: no stray failure text -- Given the OpenCode output, When scanned, Then no instruction promises a report or mark whose tool is absent

- [ ] **TRD-008** Bundle consistency check for every runtime (`packages/development/tests/helpers/lifecycle-bundle-check.js`) [satisfies REQ-006] [Depends: TRD-006, TRD-007] (3h)
  - Validates PRD ACs: AC-006-1, AC-006-2
  - Implementation AC:
    - [ ] Given a bundle root, when its lifecycle instructions are read, then each `lifecycle-report-cli.js` command and the config file they name is looked up in that same bundle by the bundle's own resolution order
    - [ ] Given a missing tool or config file, when the check runs, then it fails and names the bundle and the missing item
    - [ ] Given the Claude Code plugin, Pi, Codex and OpenCode outputs, when the check runs, then it passes for each

- [ ] **TRD-008-TEST** Bundle check [Verifies TRD-008] [Satisfies REQ-006] [Depends: TRD-008] (3h)
  - Target Files: packages/development/tests/lifecycle-report-bundle-consistency.test.js
  - Validates PRD ACs: AC-006-1, AC-006-2
  - Test AC:
    - [ ] Scenario: all bundles pass -- Given the generated outputs, When the check runs on each, Then it passes
    - [ ] Scenario: missing tool fails -- Given a copy of the Codex output with the CLI deleted, When the check runs, Then it fails naming Codex and the file
    - [ ] Scenario: missing config fails -- Given a copy with the config deleted, When the check runs, Then it fails naming the config

- [ ] **TRD-009** Check through each runtime's entry point (`packages/development/tests/helpers/lifecycle-bundle-entry.js`) [satisfies REQ-011] [Depends: TRD-008] (4h)
  - Validates PRD ACs: AC-011-1, AC-011-2
  - Implementation AC:
    - [ ] Given a bundle's own completion-verification text, when the harness follows its Step 5b and mark commands exactly as written against a fixture pair, then the outcome is the report or silence, never a tooling-missing failure
    - [ ] Given the harness, when it resolves `$LIFECYCLE_CLI`, then it uses the bundle's own resolution order and not a repository path

- [ ] **TRD-009-TEST** Entry-point checks [Verifies TRD-009] [Satisfies REQ-011] [Depends: TRD-009] (3h)
  - Target Files: packages/development/tests/lifecycle-report-bundle-entry.test.js
  - Validates PRD ACs: AC-011-1, AC-011-2
  - Test AC:
    - [ ] Scenario: Codex completion -- Given the Codex output and a fixture pair, When Step 5b is followed from the bundle, Then a report exists and no failure line is produced
    - [ ] Scenario: Codex dispatch -- Given the Codex output, When the mark command is followed, Then a ledger line is appended and no failure line is produced
    - [ ] Scenario: reads the bundle text -- Given the checks, When read, Then each runs the instructions found in the bundle, not a hardcoded command

- [ ] **TRD-010** Mutation checks for the new behaviour (`packages/development/tests/helpers/lifecycle-coverage-mutations.js`) [satisfies REQ-010] [Depends: TRD-005, TRD-009] (3h)
  - Validates PRD ACs: AC-010-1, AC-010-2, AC-010-3
  - Implementation AC:
    - [ ] Given the generator with the "not read" naming removed, when the coverage suite runs, then at least one check fails
    - [ ] Given the generator counting another project's directory, when the coverage suite runs, then at least one check fails
    - [ ] Given a Codex output copy with the lifecycle CLI removed, when the bundle checks run, then at least one fails

- [ ] **TRD-010-TEST** The mutation harness [Verifies TRD-010] [Satisfies REQ-010] [Depends: TRD-010] (2h)
  - Target Files: packages/development/tests/lifecycle-report-coverage-mutation.test.js
  - Validates PRD ACs: AC-010-1, AC-010-2, AC-010-3
  - Test AC:
    - [ ] Scenario: unmutated passes -- Given the real code, When the coverage suite runs, Then it passes
    - [ ] Scenario: each mutation fails -- Given each mutated copy, When the suite runs, Then it fails and the real files are unchanged

- [ ] **TRD-011** User guide for runtime coverage (`docs/guides/lifecycle-report.md`) [satisfies REQ-007] [Depends: TRD-005, TRD-006] (2h)
  - Validates PRD ACs: AC-007-1, AC-007-2
  - Implementation AC:
    - [ ] Given the guide, when read, then a table states per runtime whether the report is produced and whether cost is read
    - [ ] Given the guide, when read, then it explains worktree sessions, the configuration-directory setting and the "not read" and "includes other sessions" wording

- [ ] **TRD-011-TEST** Guide content [Verifies TRD-011] [Satisfies REQ-007] [Depends: TRD-011] (1h)
  - Target Files: packages/development/tests/lifecycle-report-runtime-docs.test.js
  - Validates PRD ACs: AC-007-1, AC-007-2
  - Test AC:
    - [ ] Scenario: runtime table -- Given the guide, When read, Then every registered runtime has a row stating produced and read
    - [ ] Scenario: locations -- Given the guide, When read, Then it names worktrees and `CLAUDE_CONFIG_DIR`

- [ ] **TRD-012** Generated output, changelog and version sync [satisfies REQ-012] [Depends: TRD-011] (2h)
  - Validates PRD ACs: AC-012-1, AC-012-2
  - Implementation AC:
    - [ ] Given the changed sources, when `npm run generate` and its runtime variants run, then every packaged copy (Pi vendor, Codex vendor, skills bundle) matches its source
    - [ ] Given the changed packages, when versions are read, then `package.json`, `.claude-plugin/plugin.json` and the `marketplace.json` entry agree for each

- [ ] **TRD-012-TEST** Repository gates pass [Verifies TRD-012] [Satisfies REQ-012] [Depends: TRD-012] (1h)
  - Target Files: packages/development/tests/lifecycle-report-bundle-sync.test.js
  - Validates PRD ACs: AC-012-1, AC-012-2
  - Test AC:
    - [ ] Scenario: vendored copies match -- Given the generated Pi and Codex vendor trees, When the lifecycle files are compared with their sources, Then they are byte-identical
    - [ ] Scenario: versions agree -- Given the changed packages, When their versions are read, Then the three files agree

## Sprint Planning

### Sprint 1: Records and naming (PR 1)

TRD-001 to TRD-005 and their tests. Informational grouping only.

### Sprint 2: Bundles (PR 2)

TRD-006 to TRD-012 and their tests. Informational grouping only.

## Dependency Mapping and PR Boundary Design

- **Serial (PR 1):** TRD-001 -> TRD-002; TRD-003 -> TRD-004; TRD-005 needs TRD-001, TRD-002 and TRD-004.
- **PR 2:** TRD-006 and TRD-007 are independent of PR 1; TRD-008 needs both; TRD-009 follows TRD-008; TRD-010 needs TRD-005 (PR 1) and TRD-009; TRD-011 needs TRD-005 and TRD-006; TRD-012 follows TRD-011.
- **PR boundary shippability:** PR 1 changes only the report engine and its tests; PR 2 changes only generators, skill resolution text, tests and the guide. PR 2's TRD-010 and TRD-011 read PR 1's behaviour, so PR 1 merges first.
- **Interaction with open work:** pull request #672 (issue #635, keying cost to the run's own sessions) and #673 (issue #633, marks from engine dispatches) change `lifecycle-usage-sources.js`, `lifecycle-report.js` and nearby files. TRD-001, TRD-002 and TRD-005 rebase onto them if they merge first; the "includes other sessions" label is taken from #672 rather than redefined (TRD-002).
- **No cycles:** every task depends only on lower-numbered tasks. Longest chain: TRD-001, TRD-002, TRD-005, TRD-010 (4 tasks), and TRD-006, TRD-008, TRD-009, TRD-010, with their tests.

## Acceptance Criteria Traceability

| REQ | Description | Implementation Tasks | Test Tasks |
|-----|-------------|----------------------|------------|
| REQ-001 | Report names sources read and not read | TRD-001, TRD-005 | TRD-001-TEST, TRD-005-TEST |
| REQ-002 | Further runtimes read where recorded | TRD-002 | TRD-002-TEST |
| REQ-003 | Worktree sessions found | TRD-003 | TRD-003-TEST |
| REQ-004 | Configured records location honoured | TRD-004 | TRD-004-TEST |
| REQ-005 | No tooling-missing failure on Codex or OpenCode | TRD-006, TRD-007 | TRD-006-TEST, TRD-007-TEST |
| REQ-006 | Every bundle instruction can be carried out | TRD-008 | TRD-008-TEST |
| REQ-007 | What each runtime supports is stated | TRD-011 | TRD-011-TEST |
| REQ-008 | No sensitive content from further sources | TRD-005 | TRD-005-TEST |
| REQ-009 | Bounded, never blocks completion | TRD-005 | TRD-005-TEST |
| REQ-010 | Each acceptance check can fail | TRD-010 | TRD-010-TEST |
| REQ-011 | Reachable from each runtime's entry point | TRD-009 | TRD-009-TEST |
| REQ-012 | Generated output matches sources | TRD-012 | TRD-012-TEST |

Traceability check: 12 requirements covered, 0 uncovered, 0 orphaned annotations.

## Quality Requirements

- Security: the configuration directory is validated (absolute, existing, no NUL) before use; worktree paths become directory names only and are never executed; `git` runs through `execFile` with a fixed vector; readers keep only timestamp, model and token counts; reasons and notes carry no absolute path.
- Performance: one 10-second budget for the run lookup and every location; locations are read in order and a location not reached is reported, never guessed.
- Testing: unit tests per task as listed, using synthetic fixtures under the tests directory and temp homes only; constitution coverage targets apply; mutation checks in TRD-010.
- Documentation: user guide table and wording in TRD-011.

## Adversarial Review and Design Gate

Issues found and resolved in the draft:

1. *Scanning all of `~/.claude/projects` would count other projects' work.* Resolved: only the exact encoded names of the root and its worktrees are opened (TRD-003, AC-003-2).
2. *A mistyped configuration directory silently falling back to the default would hide the mistake and could count a different user's records.* Resolved: no fallback (TRD-004).
3. *"Which runtimes took part" cannot be known because marks carry no runtime.* Resolved: list every registered source's status and say participation is not detected, rather than invent a write path (Architecture, Alternatives).
4. *Shipping only the CLI to Codex would still fail because the CLI reads `../config/lifecycle-report.json`.* Resolved: the config is vendored beside it and checked by the bundle check (TRD-006, TRD-008).
5. *The Codex skills resolve tools by a fixed tier list with no Codex tier, so vendoring alone would not fix the failure.* Resolved: a Codex vendor tier is added to tool-path-resolution (TRD-006).
6. *Overlap with pull requests #672 and #673 on the same files.* Resolved: documented rebase rule and the label is reused, not redefined.
7. *Plan time in a Codex install depends on the run-index CLI, which the Codex vendor tree does not contain.* Verified: the report's default run reader executes `run-index-cli.js` from the report module's own directory, and a failed lookup is already a stated note. Resolved as a stated limit: Plan time then comes from marks and is `unknown` without them, with the existing failed-lookup note (Known limitation below).

Known limitations recorded: Claude Code is the only usage reader shipped; other runtimes are `not-read` until a reader is added and verified; a Codex install has no run-index lookup, so Plan time may read `unknown`; which runtimes took part in a pair is not detected.

### Design Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Architecture completeness | 4 | Locations, sources, bundles and resolution all specified; OpenCode's current content is established in TRD-007 |
| Task coverage | 5 | Every REQ and every AC has an implementation and a test task |
| Dependency clarity | 4 | Two PRs, one cross-PR read; overlap with #672 and #673 noted |
| Estimate confidence | 4 | Codex vendoring follows an existing pattern; worktree discovery is bounded |
| **Overall** | **4.3** | PASS |

## Risk Register

| Risk | Mitigation |
|---|---|
| Another runtime's record format is undocumented or changes | Not shipped as read until verified; an unreadable record makes that source `not-read`, never a partial figure |
| Claude Code changes how it names a project's directory | Encoding lives in one function with a test; a miss gives `no session records found in N locations`, not a wrong figure |
| Merge conflicts with #672 and #673 | Rebase onto `dev` before each wave; reuse their label and mark behaviour |
| Codex bundle layout differs between install modes | The tier checks the project's `.codex/` and the Codex home; the entry check (TRD-009) runs the bundle's own text |

## Constitution Gate

Constitution Gate: running. Rules checked: 1 (no secrets: none handled; reasons carry no paths), 2 (input validation at the boundary: the environment value and worktree paths are validated, TRD-003, TRD-004), 3 (tests accompany every task), 4 (no scheduler or dispatcher: the report reads recorded data on completion), 5 (not applicable: no tool grants), 6 (reachable from each runtime's entry point: TRD-009, TRD-009-TEST), 7 (checks can fail: TRD-010), 8 (user-owned policy stays in the config file: prices and activity wording; locations and labels are enforcement and stay in code), 9 (no test pins another actor's write order: the bundle checks assert presence, not order). Constitution Gate: PASSED.
Constitution compliance: passed

## Changelog

- 2026-12-24, 1.0.0: created from PRD-2026-4f78d734 v1.0.1 under `--foreman`; architecture Option C auto-selected.
- 2026-12-24, 1.0.1 (refine-trd --foreman, 5 findings auto-applied; no task added or removed, 24; estimates unchanged): (1) the "includes other sessions" label is tied to the flag and text pull request #672 sets, with a fallback that defines them identically; (2) session ids recorded on marks (issue #635) are looked up in every resolved location, with an AC and a scenario in TRD-005; (3) the Codex tier names its two paths (`<project>/.codex/...`, `${CODEX_HOME:-~/.codex}/...`) after the installer's layout; (4) worktree discovery is bounded to 20 with a counted note (TRD-003); (5) the Plan-time limit for Codex was verified against the default run reader. Readiness 4.3 unchanged.
- 2026-12-24, 1.0.2 (during implementation): renamed the PRD and TRD files from `...-lifecycle-report-runtime-coverage` to `...-lifecycle-runtime-coverage`. The engine labels every bead with the TRD file's slug and the tracker refuses a label over 50 characters; the old slug was 51. Document ids, tasks, estimates and acceptance criteria are unchanged.
