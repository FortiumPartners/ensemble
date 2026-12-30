# PRD: Deterministic Work Behind the Ensemble CLI

- **Document ID**: PRD-2026-7c3d91e5
- **Label**: prd-deterministic-cli
- **Version**: 1.0.1
- **Status**: Locked
- **Date**: 2026-12-23
- **Scale Depth**: STANDARD
- **Total Requirements**: 6
- **Readiness Score**: 4 / 5 (Completeness 4, Testability 4, Clarity 4, Feasibility 4)
- Source-Issue: #658

## PRD Health

- Risk flags: REQ-003
- Dependencies: 4 cross-requirement dependencies (see Dependency Map)
- Constitution compliance: passed

## Product Summary

### Problem

Token spend and run time have grown. Part of what the model does in skills, commands, agents and the dark-factory rig roles is deterministic bookkeeping that code can do exactly and cheaply: running recipes of `gh`/`git`/`rig` commands that prose spells out step by step, parsing their JSON, applying gates and thresholds, building comment bodies. Each such step costs model turns, and each turn re-reads the whole context. Nobody has measured how much of the spend this is, so nobody can say what to move first.

### Solution

Measure where the spend goes, write the result down with its method and its limits, rank the deterministic steps by saving, and move the top tranche of clearly deterministic ones behind the `ensemble` CLI as verbs, so a skill calls one verb and reads its JSON.

### Value

- The owner sees what share of spend is not judgment, with a confidence level, and decides what to queue next from a ranked list.
- Every migrated flow loads fewer words and takes fewer model turns, and decides exactly as the prose did.

### Target users

- Maintainers who pay for and wait on Ensemble runs.
- The unattended workers and reviewers of the dark-factory rig, whose roles call these verbs.

## User Analysis

The maintainer reads the analysis once, then queues work from its ranked list. The workers run the verbs thousands of times and need the same answer for the same input.

## Requirements

### REQ-001: Spend is measured, not guessed [Must]

The analysis reports tokens and wall-clock time for the main flows from existing data (run records, the lifecycle report, telemetry, session transcripts), ranks the top sinks, and says what could not be measured.

- AC-001-1: Given the analysis document, when a reader looks at a spend figure, then it names the file or command that produced it and the period it covers.
- AC-001-2: Given a sink that could not be measured, when the analysis ranks sinks, then that sink is listed under "not measured" with the reason, and no figure is given for it.

### REQ-002: Prompt growth is shown across releases [Must]

The analysis compares the words the main flows load at several past releases with today, for the skills and rig roles the issue names.

- AC-002-1: Given the named flows, when the analysis shows growth, then each row has a word count per release measured the same way as the budget ratchet in `scripts/lib/prompt-budget.js`.
- AC-002-2: Given a flow whose size did not grow, when the table is read, then it shows the flat figure and the analysis says growth is elsewhere, rather than implying a trend.

### REQ-003: Every step is classified and the CLI's coverage is mapped [Must]

The analysis classifies the steps of the named flows as deterministic, mostly deterministic or judgment, states what the CLI already covers, and names the missing verbs.

- AC-003-1: Given a flow, when the analysis classifies it, then each classified step names the file and section it comes from.
- AC-003-2: Given a step that is a review verdict, a design choice or any decision the model is there to make, when it is classified, then it is judgment and no verb replaces it.

### REQ-004: A ranked list of candidate verbs [Must]

The analysis ranks candidate verbs by estimated tokens saved per run times how often it runs, with a risk note and an effort estimate, and states the total share of spend that is not judgment with a method and a confidence level.

- AC-004-1: Given a candidate verb, when it is listed, then it states what it replaces, the saving estimate with its basis, the risk that the verb is wrong where the model would have caught it, and the effort.
- AC-004-2: Given the remaining candidates, when the analysis ends, then each has enough detail to become its own issue, and no issue is filed.

### REQ-005: The top tranche is built as verbs [Must]

The clearly deterministic top of the ranked list is implemented as `ensemble` CLI verbs, tests first, with stable JSON output, exit codes that tell "refused" from "failed", and idempotent behaviour.

- AC-005-1: Given a verb, when it succeeds, refuses or fails, then its JSON envelope and exit code say which, and the three differ.
- AC-005-2: Given the same input twice, when a verb runs again, then it makes the same decision and repeats no write.
- AC-005-3: Given a decision the prose made, when the verb runs on the same facts, then it reaches the same decision, or the difference is named in the analysis with its reason.

### REQ-006: The saving is proven and nothing else regresses [Must]

For each migrated flow the words loaded before and after are reported, and the required check names and the word-budget ratchet hold.

- AC-006-1: Given a migrated skill, when `npm run validate` runs, then its measured size is lower than before and no skill grew.
- AC-006-2: Given `.github/workflows/test.yml`, when the change is merged, then `test (22)`, `test (24)` and `test-no-kata` keep their names and the matrix is unchanged.

## Goals and Non-Goals

Goals: a measured, ranked analysis and a first tranche of verbs. Non-goals: moving any judgment into code, filing issues for the rest, editing the rig's own role files (they live outside this repository and the owner changes them), changing CI job names.

## Approvals and Decision Ownership

The repository owner approves the ranked list and decides what to queue next. Criterion: every figure traces to a file or measurement, and no verb decides differently from the prose it replaces without saying so.

## Entry and Exit Criteria

Entry: issue #658 labelled `darkship` by an admin. Exit: the analysis document exists, the first tranche is merged with tests, `npm run validate`, `generate:validate`, `npm test` and `lint:md` pass.

## Dependency Map

- REQ-004 depends on REQ-001, REQ-002 and REQ-003.
- REQ-005 depends on REQ-004.
- REQ-006 depends on REQ-005.

## Refinement Notes (1.0.1)

- The dark-factory role files live under `~/.openrig/rigs/dark-factory/agents/*/guidance/role.md`, outside this repository, and the worker role forbids editing the rig. The roles are therefore measured (REQ-002) and their deterministic steps classified (REQ-003), the verbs are built so a role can call them, and the role-prose cut is handed to the owner in the analysis. This narrows REQ-005's "skills and roles cut to one call" to the skills and commands in this repository.
- Spend figures come from the transcripts on the machine that ran this analysis; the document states their coverage so a reader does not read them as fleet-wide.

## Readiness Scorecard

Completeness 4, Testability 4, Clarity 4, Feasibility 4. Open point: the share of spend that is not judgment can only be estimated from the transcripts that exist on this machine; the analysis says so [RISK on REQ-003].
