# PRD: Lifecycle Report Runtime Coverage

- **Document ID**: PRD-2026-4f78d734
- **Label**: prd-lifecycle-runtime-coverage
- **Version**: 1.0.1
- **Status**: Locked
- **Date**: 2026-12-24
- **Scale Depth**: STANDARD
- **Total Requirements**: 12
- **Readiness Score**: 4.0 / 5 (Completeness 4, Testability 4, Clarity 4, Feasibility 4)
- Source-Issue: #637

## PRD Health

- Risk flags: REQ-002, REQ-004
- Dependencies: 7 cross-requirement dependencies (see Dependency Map)
- Constitution compliance: passed

## Product Summary

### Problem

The lifecycle time and cost report (PRD-2026-a3e62a03) was built and tested against one setup: Claude Code, a single checkout, and the default configuration directory. Outside that setup it either shows less than it should or fails loudly:

- Cost is read only from Claude Code's own records, so a pair built with Codex, OpenCode, Pi, OMP or a Foreman-launched run shows "unknown" cost with no explanation of which part was not read.
- The records of a session are looked up from the directory the work ran in. Work done in a worktree session whose directory differs from the project root is not found, and a user who keeps Claude Code's configuration somewhere other than the default location is not honoured.
- The Codex bundle carries the instructions to write phase marks and to generate the report at completion, but not the tooling they call. Every Codex completion therefore prints a report failure and every Codex dispatch prints a mark failure, although nothing is wrong with the work. Whether the OpenCode bundle carries the completion instructions at all has never been checked.

### Solution

Make the report honest and quiet on every supported runtime and checkout layout. Where usage can be read, read it and find it wherever the session really ran. Where it cannot be read, say so by name, as "not read", instead of a bare "unknown". On Codex and OpenCode, either ship what the instructions call so the report works, or leave the instructions out, so that no run prints a lifecycle failure caused only by missing tooling.

### Value

- A maintainer who builds with a runtime other than Claude Code can tell which part of a cost figure is missing and why.
- Work done in a worktree, or with a relocated configuration directory, is counted instead of silently dropped.
- Operators of Codex and OpenCode see no false failure lines on every completion and dispatch.

### Target users

- Maintainers and tech leads who read the lifecycle report to judge what a feature cost.
- Operators who run Ensemble on Codex or OpenCode, or run features in worktrees.

## User Analysis

| Role | Pain point | Success looks like |
|---|---|---|
| Maintainer using worktrees | Cost shows "unknown" or a low figure because the session ran in another directory | The report finds the session wherever it ran and the cost is measured |
| Operator on Codex or OpenCode | Sees a lifecycle failure on every completion and dispatch | Sees a report, or sees nothing, never a failure caused by missing tooling |
| Tech lead comparing features | Cannot tell whether "unknown" means no usage or usage nobody read | Each report names the runtimes whose usage was read and those that were not |

Success metrics:

- No completion or dispatch on a supported runtime prints a lifecycle failure caused only by tooling missing from that runtime's bundle.
- Every report names, for each runtime that took part, whether its usage was read.
- Work done in a worktree session of the project is counted in the report of its pair.

## Requirements by Feature Area

### Naming what was and was not read

### REQ-001: The report names the usage sources it read and did not read (Must)

For every report the cost section states which runtimes' usage records were read and which were not. A runtime whose usage cannot be read is named as "not read", with the reason, and its cost is "unknown", never zero and never silently omitted.

- AC-001-1: Given a pair built partly on a runtime whose usage records are not read, when the report is generated, then the cost is "unknown" for the affected phases and the report names that runtime as "not read" with the reason.
- AC-001-2: Given a pair built only on a runtime whose usage records are read, when the report is generated, then the cost is measured and the report names that runtime as read.
- AC-001-3: Given a report, when its figures are compared with its machine-readable block, then the list of read and not-read runtimes is the same in both.

### REQ-002: Usage is read for further runtimes where the runtime records it (Could) [RISK: other runtimes may keep no readable usage record, or a format that changes]

Where a further runtime (Codex, OpenCode, Pi, OMP, or a Foreman-launched run) keeps a record of the model and token counts it used, the report reads it and prices it from the same price list, under the same rules as today: a model with no price entry gives "unknown" and names the model. Which runtimes keep such a record in a readable form is established and verified during design, one runtime at a time; a runtime whose record has not been verified stays "not read" (REQ-001), so Claude Code remains the only source the report is promised to read.

- AC-002-1: Given a runtime whose usage records are read, when the report is generated, then each phase's cost is priced from the price list and labelled measured, exactly as for Claude Code.
- AC-002-2: Given a record that cannot be read or whose format is not recognised, when the report is generated, then the affected cost is "unknown" with the reason and no partial figure is shown.
- AC-002-3: Given a runtime whose records cannot be told apart from other work done in the same period, when the report is generated, then the cost is labelled as including other sessions, following the decision recorded in issue #640.

### Finding the records

### REQ-003: Work done in a worktree session is found (Must)

When the work of a pair ran in a worktree of the project, or in any directory that belongs to the same project, the usage recorded for it is found and counted even if that directory differs from the project root the report is generated for. Directories of other projects are never counted.

- AC-003-1: Given work that ran in a worktree of the project, when the report is generated from the project root, then that session's usage is found and counted.
- AC-003-2: Given a session recorded for a different project whose directory name resembles the project's, when the report is generated, then its usage is not counted.
- AC-003-3: Given no session record is found in any location checked, when the report is generated, then the cost is "unknown" and the report states that no records were found and how many locations were checked.

### REQ-004: The runtime's configured location for its records is honoured (Must) [RISK: a user-set location is outside the project and unvalidated input]

When the user has told the runtime to keep its records somewhere other than the default (for Claude Code, its configuration-directory setting), the report looks there. An unset setting means the default location. The location is checked before use and only records for the project are read from it.

- AC-004-1: Given the configuration-directory setting names a directory holding the project's records, when the report is generated, then that usage is found and counted.
- AC-004-2: Given the setting is unset, when the report is generated, then the default location is used, as today.
- AC-004-3: Given the setting names a directory that does not exist or cannot be read, when the report is generated, then the cost is "unknown" with that reason and the report names the setting; it does not fall back to the default location, so a mistyped setting is visible rather than quietly replaced.
- AC-004-4: Given a setting that is not a plain directory path, when the report is generated, then it is refused as invalid input and the report says so.

### Runtime bundles

### REQ-005: A Codex or OpenCode run never prints a report failure caused by missing tooling (Must)

On Codex and OpenCode, a completion and a dispatch either produce what the instructions promise (the report, the phase mark) or say nothing about the lifecycle report. A lifecycle failure line appears only when generation or marking genuinely fails with the tooling present.

- AC-005-1: Given an installed Codex bundle, when a pair is completed, then either a report is written or no lifecycle message is printed, and no failure message names missing tooling.
- AC-005-2: Given an installed Codex bundle, when a task is dispatched, then either a phase mark is written or no mark message is printed.
- AC-005-3: Given an installed OpenCode bundle, when a pair is completed or a task is dispatched, then the same two outcomes hold.
- AC-005-4: Given a bundle whose tooling is present but whose generation fails, when a pair is completed, then the failure is still stated plainly, as for any other runtime.

### REQ-006: Every instruction in a bundle can be carried out from that bundle (Must)

Every lifecycle command a runtime's bundle tells the agent to run is present in that bundle. A bundle that tells the agent to run something it does not ship is a defect found before release.

- AC-006-1: Given each runtime bundle, when its lifecycle instructions are read, then every tool and configuration file they name is present in the same bundle.
- AC-006-2: Given a bundle that names a tool it does not ship, when the checks run, then at least one fails and names the bundle and the missing item.

### REQ-007: What each runtime supports is stated (Should)

The user guide states, for each runtime, whether the report is produced, whose usage is read, and where records are looked for, including worktrees and the configuration-directory setting.

- AC-007-1: Given the user guide, when a reader looks up a runtime, then it states whether the report is produced and whether cost is read for it.
- AC-007-2: Given the user guide, when a reader looks up record locations, then it explains worktree sessions and the configuration-directory setting.

### Safety and bounds

### REQ-008: Reading further sources adds no sensitive content (Must)

Reading usage for any additional runtime keeps only timestamps, model ids and token counts. No prompt text, conversation content, credentials or absolute home-directory paths reach the report.

- AC-008-1: Given a usage record that contains message text or a secret-looking string, when the report is generated, then that string does not appear in the report.
- AC-008-2: Given a record found outside the project root, when the report is generated, then the report shows no absolute path or home directory.

### REQ-009: Report generation stays bounded and never blocks completion (Must)

Looking in more locations and reading more sources keeps generation within the existing 10-second limit and never changes whether a pair is judged complete. A slow or unreadable source is reported as unknown or partial, with the reason.

- AC-009-1: Given several locations and sources to read, when the report is generated, then it finishes within 10 seconds or reports the unread source as unknown with the reason.
- AC-009-2: Given a source that fails to read, when completion runs, then the completion verdict is the same as without it.

### Verification

### REQ-010: Each acceptance check can fail (Must)

The checks for this feature can be shown to fail: leaving a usage source unlabelled, counting a record from another project, ignoring the configuration-directory setting, or dropping a tool from a bundle makes a check fail.

- AC-010-1: Given the generator with the "not read" naming removed, when the acceptance checks run, then at least one fails.
- AC-010-2: Given the generator counting records from another project, when the acceptance checks run, then at least one fails.
- AC-010-3: Given a bundle with a named tool removed, when the acceptance checks run, then at least one fails.

### REQ-011: The result is reachable from each runtime's real entry point (Must)

The behaviour is checked through the path a user on each runtime actually follows to complete a pair or dispatch a task, not only through the tooling called directly.

- AC-011-1: Given a completion started through the entry point of each supported runtime bundle, when it finishes, then the outcome in REQ-005 holds.
- AC-011-2: Given the checks for REQ-005, when they are read, then each exercises the bundle's own instructions and not only the underlying tool.

### REQ-012: Generated output matches its sources (Should)

Every packaged copy of a changed skill or tool for every runtime matches its source, and versions agree across the changed packages.

- AC-012-1: Given the changed sources, when the generators and the generation check run, then no packaged copy differs from its source.
- AC-012-2: Given the changed packages, when the version check runs, then it passes.

## Goals and Non-Goals

### Goals

- No false lifecycle failure on Codex or OpenCode.
- Usage is found in worktrees and in a relocated configuration directory.
- Every report says which usage was read and which was not.

### Non-Goals

- Matching usage to the pair's own sessions where several pairs share a period. That is decided and delivered separately (issue #635); this PRD only follows its labelling rule (AC-002-3).
- Writing phase marks from engine dispatches (issue #633).
- Changing the price list, its owner, or how it is dated.
- Forecasting, budgeting, or limiting spend.
- Adding runtimes beyond those named.

## Approvals and Decision Ownership

- Product decision owner: the maintainer who owns the Ensemble lifecycle commands, who also owns PRD-2026-a3e62a03.
- The owner judges the result against: no false failure line on any runtime, nothing counted from another project, and "not read" always named, never a bare unknown.

## Entry and Exit Criteria

Entry:

- The lifecycle report of PRD-2026-a3e62a03 and its engine close wiring are on the development branch.
- The owner decisions of issue #640 are recorded.

Exit:

- A completion and a dispatch on each of Codex and OpenCode print no tooling-missing lifecycle failure.
- A worktree session and a relocated configuration directory are covered by checks.
- Every acceptance criterion above holds, including those that show the checks can fail.

## Dependency Map

| REQ | Depends On | Notes |
|---|---|---|
| REQ-001 | REQ-003, REQ-004 | The "not read" naming covers locations that were checked and empty |
| REQ-002 | REQ-001 | A newly read runtime is named as read |
| REQ-003 | REQ-004 | Both decide where records are looked for |
| REQ-005 | REQ-006 | Bundle completeness is what keeps failure lines away |
| REQ-008 | REQ-002, REQ-003, REQ-004 | Every new source and location keeps the same privacy rule |
| REQ-009 | REQ-002, REQ-003 | More sources and locations must stay within the limit |
| REQ-010 | REQ-001, REQ-003, REQ-006 | Each check proves a guarded behaviour can fail |

Cluster to deliver together: REQ-005, REQ-006, REQ-011 (the bundles), then REQ-003, REQ-004 (finding records), then REQ-001, REQ-002 (naming and reading sources). No circular dependencies found.

## Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Completeness | 4 | All three gaps of the issue covered, plus checks and documentation |
| Testability | 4 | Every Must and Should requirement has a Given/When/Then criterion |
| Clarity | 4 | The two clarification markers of 1.0.0 are resolved with stated defaults |
| Feasibility | 4 | Every Must is achievable with Claude Code records alone; reading other runtimes (REQ-002) is Could and defaults to "not read" |
| **Overall** | **4.0** | PASS (was 3.8) |

## Notes

- Auto-applied under `--foreman`: no interview was held. The depth defaults to STANDARD.
- Both clarification markers of 1.0.0 were resolved in 1.0.1 with best-effort defaults (see Changelog); none remain.
- Context from the repository, not a requirement: PRD-2026-a3e62a03 (the lifecycle report) is the parent of this effort; open pull requests for issues #633 and #635 touch nearby files.

## Changelog

- 2026-12-24, 1.0.0: created under `--foreman` from issue #637 and the owner decisions of issue #640.
- 2026-12-24, 1.0.1 (refine-prd --foreman, auto-applied): resolved the 2 [NEEDS CLARIFICATION] markers with best-effort defaults. REQ-002: other runtimes are read only once their usage record is verified during design, otherwise they stay "not read". AC-004-3: an unusable location setting gives "unknown" with the reason and never falls back to the default location. Feasibility 3 to 4, readiness 3.8 to 4.0. Status set to Locked.
