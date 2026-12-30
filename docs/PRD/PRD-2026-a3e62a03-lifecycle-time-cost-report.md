# PRD: Lifecycle Time and Cost Report

- **Document ID**: PRD-2026-a3e62a03
- **Label**: prd-lifecycle-report
- **Version**: 1.0.3
- **Status**: Locked
- **Date**: 2026-12-22
- **Scale Depth**: STANDARD
- **Total Requirements**: 15
- **Readiness Score**: 4.5 / 5 (Completeness 4, Testability 5, Clarity 5, Feasibility 4)
- Source-Issue: #630

## PRD Health

- Risk flags: REQ-003, REQ-004
- Dependencies: 6 cross-requirement dependencies (see Dependency Map)
- Constitution compliance: passed

## Product Summary

### Problem

When Ensemble finishes a PRD/TRD pair, nobody can say how long each part of the lifecycle took or what it cost. The only completion artefact today is a verification report that lists gaps and test results. Without time and cost per phase, a team cannot see where effort and spend go, compare one feature with another, or judge whether the planning depth of a feature was worth it.

### Solution

When a PRD/TRD pair is completed, Ensemble generates a report that shows time and cost for each of four lifecycle phases: Plan, Implement, Test and Verification. The report is stored in `docs/reports` and carries the same tag as the PRD and TRD it describes, so it sits next to the other artefacts of that pair and can be found from either document.

### Value

- A maintainer can see, per feature, which phase took the longest and which cost the most.
- Reports of different features can be compared because every report has the same phases and the same layout.
- Where time or cost cannot be known, the report says so instead of showing a figure that looks real.

### Target users

- Maintainers and tech leads who plan work and judge what the lifecycle costs.
- Operators who run Ensemble features unattended and review the outcome afterwards.

## User Analysis

| Role | Pain point | Success looks like |
|---|---|---|
| Maintainer | Cannot tell what a finished feature cost or where the time went | Opens one report and reads time and cost for each phase |
| Operator of unattended runs | Learns of runaway spend only from the invoice | Sees per-phase cost for every completed pair |
| Tech lead | Cannot compare two features | Reports share one structure and one definition of each phase |

Success metrics:

- Every completed PRD/TRD pair has exactly one such report in `docs/reports`.
- Every report shows all four phases, each with a time and a cost, or an explicit statement that the figure is unknown.

## Requirements by Feature Area

### Report content

### REQ-001: Time and cost for each lifecycle phase (Must)

When a PRD/TRD pair is completed, the system produces a report that states the elapsed time and the cost of each of four phases: Plan, Implement, Test and Verification.

- AC-001-1: Given a completed PRD/TRD pair, when its report is generated, then the report contains one section per phase for Plan, Implement, Test and Verification, each with an elapsed time and a cost.
- AC-001-2: Given a completed pair in which one phase has no recorded activity, when the report is generated, then that phase still appears, marked as having no recorded activity, and is not left out.

### REQ-002: Defined meaning of each phase (Must)

The report states which part of the lifecycle each phase covers, and the same definition applies to every report. Plan covers the work that produces the PRD, the TRD and the task breakdown, including their refinement. Implement covers building the work, including writing its tests. Test covers running test suites and fixing what they find. Verification covers checking the finished work against the PRD and TRD: code review and completion verification. Time spent writing a test counts as Implement; time spent running it and acting on its result counts as Test; review of the change always counts as Verification.

- AC-002-1: Given any generated report, when a reader looks at a phase, then the report names the lifecycle stages or activities counted in that phase.
- AC-002-2: Given two reports generated for different features, when their phase definitions are compared, then they are identical.
- AC-002-3: Given a builder dispatch for a task, a test-runner delegation with the fix loop it triggers (including a builder dispatch that fixes a failing test), and a code review, when the phase marks are written, then the builder dispatch (also when it authors a test) is Implement, the test run and its fix loop are Test, and the review is Verification.

### REQ-003: Cost attributed to a phase (Must) [RISK: the runtime may not record usage for every phase]

The cost of a phase is the money spent by the model work done in that phase, shown in US dollars. It is worked out from the usage the runtime recorded for that phase's work, priced from a price list the team can edit (see REQ-011). A phase's cost is measured or unknown, never estimated (a total over phases some of which are unknown is labelled partial, see REQ-005): measured means recorded usage priced from the price list; unknown means there is no recorded usage to price or a model has no price entry. The report labels each cost figure accordingly and never fills a gap with a guess.

- AC-003-1: Given a phase whose cost was measured, when the report is generated, then the figure is shown with its currency and the label "measured".
- AC-003-3: Given a phase whose cost cannot be determined, when the report is generated, then the report shows "unknown" for that phase and does not show zero.

### REQ-004: Time attributed to a phase (Must) [RISK: runs can be paused, resumed and retried]

The elapsed time of a phase is measured from when work on that phase starts to when it ends, in hours, minutes and seconds. For each phase the report shows two figures: elapsed wall-clock time, and active time, which is the time inside the phase's start and end marks. A long silent wait inside a span (for example a test run or a review that takes hours with no model activity) is work in progress and counts as active; there is no idle threshold. Only a gap between spans is removed from active time: a run that is paused, parked after a failure, or resumed later must not count that gap as active time. The report says which figure is which.

- AC-004-1: Given a phase that ran without interruption, when the report is generated, then its elapsed time and its active time both equal the interval between its start and end.
- AC-004-2: Given a phase that was parked for failure and later retried, when the report is generated, then its elapsed time includes the gap, its active time excludes the gap, and the gap is named in the report.
- AC-004-4: Given a phase span with two hours of no recorded model activity between its start and end marks, when the report is generated, then its active time equals its elapsed time and no gap is listed for the silence.
- AC-004-3: Given a phase with a missing start or end record, when the report is generated, then its time is shown as "unknown".

### REQ-005: Totals and a derived summary (Should)

The report shows a total time and a total cost for the whole pair, and each phase's share of the active time and cost totals. Total active time equals the sum of the phase figures that are known. Usage that falls outside every phase span (unattributed) is real spend: total cost equals the sum of the known phase costs plus the unattributed cost, and the unattributed usage is shown on its own line so a reader can see how much of the total no phase explains; total elapsed time is the wall-clock window (earliest start to latest end), because phase spans can overlap and summing them would exceed real time. The report says how many phases were unknown.

- AC-005-1: Given a report with four known phases and some usage outside every phase span, when a reader adds the phase costs and the unattributed cost shown on its own line, then the sum equals the stated total cost; the active-time sum equals the stated total active time; and the elapsed total is the wall-clock window and never exceeds it.
- AC-005-3: Given usage outside every phase span that cannot be priced, when the totals are shown, then the total cost is labelled partial and names the unattributed usage as left out.
- AC-005-2: Given a report with one unknown phase, when the totals are shown, then they are labelled as partial and name the phase left out.

### REQ-006: Identification of the pair and the run (Must)

The report names the PRD and the TRD it covers, the date it was generated, and the runs it draws on.

- AC-006-1: Given any generated report, when a reader opens it, then the PRD and TRD identifiers, their paths and the generation date are shown at the top.
- AC-006-2: Given a pair that was completed through more than one run, when the report is generated, then every run counted is listed.

### Placement and naming

### REQ-007: Stored in docs/reports under the shared tag (Must)

The report is stored in `docs/reports`. The tag is the part of the PRD and TRD file names the pair shares: the year, the eight-character identifier and the slug (for example `2026-a3e62a03-lifecycle-time-cost-report`). The report file is named `<tag>-lifecycle-report.md`, with no date in the name so that regenerating it keeps one file (REQ-008). The generation date is stated inside the report. The suffix keeps it distinct from the existing completion verification report.

- AC-007-1: Given a pair whose PRD and TRD share a tag, when the report is generated, then a file with that tag in its name exists in `docs/reports`.
- AC-007-2: Given a pair that already has a completion verification report, when the lifecycle report is generated, then both files exist and neither overwrites the other.
- AC-007-3: Given a pair whose PRD and TRD do not share a tag, when the report is generated, then no report is written and the reason is reported.

### REQ-008: Regeneration does not duplicate (Should)

Generating the report again for the same pair replaces or updates the earlier report for that pair instead of adding a second one.

- AC-008-1: Given a pair that already has a lifecycle report, when the report is generated again, then exactly one lifecycle report for that pair remains.

### Trigger and reachability

### REQ-009: Generated when a pair is completed, with no extra step (Must)

The report is generated as part of completing a PRD/TRD pair, by the same entry points a user already runs to complete one. It is not a separate command that someone has to remember.

- AC-009-1: Given a PRD/TRD pair that is completed through the normal completion path, when completion finishes, then the report exists without any further command.
- AC-009-2: Given a pair that is not yet complete, when the completion path declines to mark it complete, then no report is produced.

### REQ-010: A missing report is a visible failure (Should)

If the report cannot be produced, the completion result says so plainly and names the cause. A pair is never reported as fully completed with its report silently absent.

- AC-010-1: Given report generation that fails, when completion finishes, then the output names the failure and the pair's missing report.
- AC-010-2: Given report generation that fails, when the completion result is read, then it does not claim the report exists.

### Data and configuration

### REQ-011: Rates a user may want to change are editable without a rebuild (Should)

Anything a team plausibly changes lives in a file a user can edit and not in code that needs a release: the price used to turn usage into cost, and the activity descriptions printed for each phase. The four phases themselves and the grouping of stages into them are fixed (REQ-002); only the wording of each phase's activities is editable.

- AC-011-1: Given a changed price entry, when the report is generated again, then the report uses the new price without any rebuild.
- AC-011-2: Given a price entry that is missing for a model used in a phase, when the report is generated, then that phase's cost is shown as "unknown" and the missing entry is named.
- AC-011-3: Given a changed activity description for a phase, when the report is generated again, then the report prints the new description, and the four phases and their order are unchanged.

### REQ-012: No sensitive content in the report (Must)

The report contains times, costs, identifiers and paths. It contains no credentials, no prompt text and no conversation content.

- AC-012-1: Given any generated report, when its text is searched for credentials, prompt text or conversation content, then none is found.

### Non-functional

### REQ-013: Report generation is cheap and does not change the outcome (Should)

Generating the report adds no more than a few seconds to completion and never changes whether a pair is judged complete.

- AC-013-1: Given a pair of ordinary size, when completion runs with and without report generation, then the completion verdict is the same.
- AC-013-2: Given a pair of ordinary size, when the report is generated, then generation finishes within 10 seconds.

### REQ-014: Readable by people and checkable by tools (Should)

The report is a plain document a person can read on its own, and it states its figures in a consistent layout so a tool can read them too. The same figures are repeated in a machine-readable block at the top of the same file, so no second file is needed.

- AC-014-1: Given a generated report, when a reader opens it without any tooling, then every figure is readable with its unit.
- AC-014-2: Given two generated reports, when their layouts are compared, then the phase sections appear in the same order with the same headings.

### REQ-015: The check can fail (Must)

The acceptance checks for this feature can be shown to fail: removing a phase, mislabelling a measured cost, or writing the report under the wrong tag makes an acceptance check fail.

- AC-015-1: Given the report generator with the Test phase removed, when the acceptance checks run, then at least one fails.
- AC-015-2: Given the report written under a tag that differs from the pair's tag, when the acceptance checks run, then at least one fails.

## Goals and Non-Goals

### Goals

- Every completed PRD/TRD pair has a report of time and cost per phase.
- Reports are comparable across features.
- Unknown figures are shown as unknown.

### Non-Goals

- Forecasting or budgeting the time or cost of future work.
- Enforcing a spending limit or stopping a run that overspends.
- Changing how the existing completion verification verdict is decided.
- Charging or billing any person or team.
- Reporting on work that is not part of a PRD/TRD pair.

## Approvals and Decision Ownership

- Product decision owner: the maintainer who owns the Ensemble lifecycle commands.
- The owner judges the report against: all four phases always shown, no invented figures, and the report stored under the shared tag. The same owner approves changes to the existing completion verification report, since both are completion artefacts of a pair.

## Entry and Exit Criteria

Entry:

- A PRD and a TRD exist for the pair and share a tag.
- The pair has reached the point where completion is declared.

Exit:

- A report exists in `docs/reports` under the pair's tag and shows time and cost for Plan, Implement, Test and Verification.
- The report is produced by the normal completion path with no extra step.
- Every acceptance criterion above holds, including those that show the check can fail.

## Dependency Map

| REQ | Depends On | Notes |
|---|---|---|
| REQ-001 | REQ-002, REQ-003, REQ-004 | A phase figure needs a phase definition, a time basis and a cost basis |
| REQ-005 | REQ-001 | Totals sum the phase figures |
| REQ-006 | REQ-007 | The pair identity and the tag come from the same source |
| REQ-008 | REQ-007 | Regeneration relies on the report's name being stable |
| REQ-010 | REQ-009 | Failure is reported on the completion path |
| REQ-011 | REQ-003 | Editable prices feed cost |

Cluster to deliver together: REQ-001, REQ-002, REQ-003, REQ-004 (what the report says), then REQ-007, REQ-009, REQ-010 (where it goes and when). No circular dependencies found.

## Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Completeness | 4 | All four phases, placement, trigger and failure covered |
| Testability | 5 | Every Must and Should requirement has a Given/When/Then criterion |
| Clarity | 5 | All seven markers from create-prd resolved with stated defaults |
| Feasibility | 4 | Depends on the runtime recording usage per phase (REQ-003) |
| **Overall** | **4.5** | PASS (was 4.0) |

## Notes

- Auto-applied under `--foreman`: no interview was held. The depth defaults to STANDARD.
- Context from the repository, not a requirement: PRD and TRD files of a pair share their file-name stem, for example `PRD-2026-1d3e0dd6-new-feature-foreman-flag.md` and `TRD-2026-1d3e0dd6-new-feature-foreman-flag.md`.

## Changelog

- 2026-12-24, 1.0.3 (#640 decisions 3 and 4): REQ-004 no longer removes idle gaps inside a span: a silent wait between a phase's start and end marks is active time, only gaps between spans are removed (AC-004-1 to AC-004-3 unchanged, new AC-004-4); the idle-gap threshold is removed from REQ-011's editable settings. REQ-005: unattributed usage is part of the total cost and shown on its own line (AC-005-1 reworded, new AC-005-3).
- 2026-12-24, 1.0.2 (#638, owner decisions in #640): the "estimated" cost label is dropped (REQ-003; AC-003-2 is removed and its id is not reused; REQ-015 wording); REQ-011 says the grouping of stages into phases is fixed and only the activity wording is editable (new AC-011-3); AC-002-3 added so the phase attribution in REQ-002 has an acceptance check. Decisions 3 and 4 of #640 (active time, unattributed cost) are separate changes and not made here.
- 2026-12-22, 1.0.1 (refine-prd --foreman, auto-applied): resolved all 7 [NEEDS CLARIFICATION] markers with best-effort defaults. REQ-002: review counts as Verification, writing tests as Implement, running tests as Test. REQ-003: cost in US dollars from recorded usage and an editable price list. REQ-004: both wall-clock and active time shown. REQ-007: file named `<tag>-lifecycle-report.md`. REQ-013: 10-second limit kept. REQ-014: machine-readable block inside the same file. Approvals: same owner as the completion verification report. Total Requirements set to 15; readiness 4.0 to 4.5.
- Context from the repository, not a requirement: the existing completion verification report is stored in `docs/reports/` as `<tag>-completion-<date>.md`, and the run index already records when each stage of a run was reached.
