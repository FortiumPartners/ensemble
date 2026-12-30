---
document_id: PRD-2026-93c74948
label: prd-pi-command-parity
version: 1.0.1
status: Locked
date: 2026-12-21
scale_depth: STANDARD
total_requirements: 11
readiness_score: 4.0
design_readiness_score: null
Source-Issue: #617
---

# PRD-2026-93c74948: Pi Slash-Command Parity and a Skill-Free Command List

## PRD Health Summary

- **Risk flags:** REQ-001, REQ-004, REQ-008
- **Dependencies:** 9 cross-requirement dependencies (see Dependency Map)
- **Unresolved clarification markers:** 1
- **Constitution compliance:** passed (`docs/standards/constitution.md`, Non-Negotiable Rules 1-9)

## Product Summary

**Problem:** Claude Code offers every Ensemble workflow as a slash command (for example `/fix-issue` and `/feature`). A person using Ensemble in Pi cannot reach the same workflows the same way: the command names differ from Claude Code's, and at least one Claude command has no Pi counterpart. Separately, Ensemble skills appear in the Pi command list even though a skill that has no slash command cannot be run by selecting it, so the list is padded with entries that do nothing useful.

**Who feels it:** People who move between Claude Code and Pi on the same project, who expect one set of command names and arguments; and maintainers, who today have no check that tells them a command was left out of Pi or that a skill leaked into the list.

**Solution:** Every Ensemble slash command that Claude Code offers is also offered in Pi under the same name and with the same arguments, running the same workflow. Skills without a slash command stay available to the agent but no longer appear in the command list. Both outcomes come from the repo's generation step, and a test fails when either is broken.

**Current-state findings (research context, not requirements):** Pi already generates one prompt per command, but names them `ensemble-<cmd>` rather than the Claude Code name. The Pi package has 110 skills, of which 82 do not declare themselves hidden from model invocation, and one self-contained package (`assess`) contributes a Claude command with no matching Pi prompt. Some commands are intentionally reachable only through a dispatcher and already carry a hidden marker.

## User Analysis

| Role | Need | Pain today |
|---|---|---|
| Ensemble user working in both Claude Code and Pi | Type the same command with the same arguments in either place | Names differ; some commands are missing in Pi |
| Pi user scanning the command list | See only things that can be run | Skills appear as entries that cannot be run as commands |
| Ensemble maintainer | Know immediately when parity or list hygiene breaks | No automated check exists |

**Success metrics:** zero Claude commands without a Pi counterpart; zero skills without a slash command in Pi's command list; both conditions enforced by a failing test.

## Goals and Non-Goals

### Goals

- A Pi user can run any Ensemble slash command Claude Code offers, by the same name, with the same arguments.
- The Pi command list contains commands only.
- A broken parity or a skill leak is caught before release.

### Non-Goals

- Changing what any workflow does.
- Removing skills from the agent's reach.
- Changing Claude Code's command names or behaviour.
- Hand-editing generated Pi output.

## Requirements by Feature Area

### Feature area: Command parity

### REQ-001: Every Claude command is offered in Pi (Must) [RISK: the Pi name form may be constrained by what Pi accepts as a command name]

A person in Pi sees each Ensemble slash command that Claude Code offers, under the same name Claude Code uses, and selecting it runs the same workflow.

- AC-001-1: Given the full set of Ensemble commands Claude Code offers, when the Pi command list is read, then every one of them appears under the same name. The contract is the standalone form `/ensemble:<name>`, which the project already documents as the form for Pi, Codex and OpenCode. [NEEDS CLARIFICATION: Can Pi register a command whose name contains a colon? If not, the nearest name Pi accepts is used and the TRD records it as the one documented exception.]
- AC-001-2: Given a command that exists in Claude Code but has no Pi counterpart today (the assessment command), when Pi's command list is read, then it appears and runs the same workflow.

### REQ-002: Same arguments and same workflow (Must)

A Pi command accepts the same arguments as its Claude Code twin and runs the same workflow, including commands that dispatch to sub-workflows by keyword.

- AC-002-1: Given a command with arguments (for example `--issue 34 --foreman`), when it is run from Pi, then the arguments reach the workflow unchanged.
- AC-002-2: Given a dispatcher command (`feature`, `new-feature`), when a keyword such as `status` is passed in Pi, then the same sub-workflow runs as in Claude Code.

### REQ-003: Intentionally hidden commands stay hidden in both runtimes (Should)

A command marked as reachable only through a dispatcher is not offered as its own entry in Pi, and parity checks do not count it as missing.

- AC-003-1: Given a command marked hidden, when the Pi command list is read, then it does not appear.
- AC-003-2: Given a hidden command, when the parity check runs, then it is not reported as a missing counterpart. Hidden commands are excluded from the parity set in both directions, so the check compares only commands that are offered in the list.

### Feature area: Command list hygiene

### REQ-004: Skills without a slash command are absent from Pi's command list (Must) [RISK: depends on how Pi decides what to list]

No skill that lacks a slash command appears in Pi's command list. The agent can still find and use every skill.

- AC-004-1: Given a skill with no slash command, when the Pi command list is read, then the skill does not appear.
- AC-004-2: Given the same skill, when the agent looks for it by name or description, then it is still found and usable.
- AC-004-3: Given a skill that does have a slash command, when the Pi command list is read, then it appears exactly once, as that command.

### REQ-005: Other runtimes that list skills as commands follow the same rule (Should)

Any other Ensemble runtime output that lists skills as commands also leaves out skills with no slash command. Pi is in scope for certain; the TRD audits Codex and OpenCode output and applies the rule wherever the same leak exists.

- AC-005-1: Given a runtime that lists skills as commands, when its list is read, then no skill without a slash command appears.

### Feature area: Generation and enforcement

### REQ-006: Output comes from the generation step (Must)

The Pi output changes only through the repo's generation step from its source files, and the generated-output validation passes.

- AC-006-1: Given the sources, when generation runs twice, then the second run changes nothing.
- AC-006-2: Given the generated Pi output, when the generation validation runs, then it passes.
- AC-006-3: Given a hand edit to generated Pi output, when the generation validation runs, then it fails.

### REQ-007: A test fails if a skill leaks into the command list (Must)

- AC-007-1: Given a skill with no slash command that is made to appear in the Pi command list, when the test suite runs, then a test fails and names the skill.
- AC-007-2: Given the unmodified repo, when the test suite runs, then the test passes.

### REQ-008: A test fails if a Claude command has no Pi counterpart (Must) [RISK: the test must derive the Claude command set from its sources, not from a copy]

- AC-008-1: Given a Claude command whose Pi counterpart is removed, when the test suite runs, then a test fails and names the command.
- AC-008-2: Given a newly added Claude command, when generation runs and the test suite runs, then the command has a Pi counterpart and the test passes with no edit to the test.

### Feature area: Compatibility and release

### REQ-009: Existing Pi users are not stranded (Should)

A person who already uses the current Pi command names is told what changed and where the old names went. The current `ensemble-<cmd>` names are replaced outright, not kept as aliases, because aliases would put every command in the list twice and defeat the list-hygiene goal.

- AC-009-1: Given a release that renames Pi commands, when a user reads the changelog, then the old-to-new names are listed.

### REQ-010: Documentation matches behaviour (Should)

- AC-010-1: Given the Pi README, when read, then it states how commands are named, which are hidden, and how skills are reached by the agent.

### REQ-011: Pi package versioning (Must)

- AC-011-1: Given a changed Pi package, when version validation runs, then the package version, plugin version and marketplace entry agree.

## Approvals and Decision Ownership

The Ensemble maintainer group approves the command-naming decision (REQ-001, REQ-009), judged against parity with Claude Code and the least surprise to existing Pi users. The approver role is the repository maintainers (admin and maintain permission holders).

## Entry and Exit Criteria

**Entry:** The Pi runtime's rules for what it lists as a command are known. The target is the Pi range the package already declares (`engines.pi`), and the TRD records the listing rules it relies on.

**Exit:** REQ-001 to REQ-008 and REQ-011 hold on the dev branch, `npm run generate:validate` and `npm test` pass, and the two new tests have been shown to fail when the thing they guard is broken.

## Dependency Map

- REQ-002 depends on REQ-001
- REQ-003 depends on REQ-001
- REQ-004 is independent of REQ-001
- REQ-005 depends on REQ-004
- REQ-006 constrains REQ-001, REQ-004
- REQ-007 depends on REQ-004
- REQ-008 depends on REQ-001, REQ-003
- REQ-009 depends on REQ-001
- REQ-010 depends on REQ-001, REQ-004

Cluster A (parity): REQ-001, 002, 003, 008, 009. Cluster B (list hygiene): REQ-004, 005, 007.

## Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Completeness | 4 | Both issue asks and all four acceptance criteria are covered |
| Testability | 4 | Every Must has observable ACs |
| Clarity | 4 | The name form and Pi's listing rules are open |
| Feasibility | 3 | Depends on what Pi lets a package control |
| **Overall** | **4.0** | PASS after refinement; one open question (colon names in Pi) is marked inline |

Self-critique (auto-applied under foreman): added the dispatcher case (AC-002-2), the hidden-command carve-out (REQ-003), compatibility for existing users (REQ-009), and the requirement that the test derive the command set from sources (AC-008-2). Gaps left as markers rather than guessed.

## Notes

Source: GitHub issue #617. Total [NEEDS CLARIFICATION] markers: 1.

## Version History

- 1.0.1 (2026-12-21): refine pass under foreman mode. Resolved five clarification markers with repo-grounded defaults (standalone name form, hidden-command parity rule, runtime audit scope, replace-not-alias, approver role, target Pi range). Readiness 3.5 -> 4.0. Status set to Locked.
- 1.0.0 (2026-12-21): created from issue #617.
