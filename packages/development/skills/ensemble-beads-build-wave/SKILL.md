---
name: ensemble-beads-build-wave
description: "Run a single beads-build wave (one work-graph.plan/work-graph.ready schedule + concurrent Task() dispatch + barrier) and emit a JSON summary suitable for the parent loop"
user-invocable: false
model: "sonnet"
metadata:
  version: "1.4.1"
  category: implementation
---

Single-wave primitive for the beads-build engine. Each invocation
runs one scheduling wave: the optional work-graph.plan capability (falling back to the work-graph.ready capability when plan is unavailable or errors, never on an empty plan) partitions the ready set,
the parent dispatches every track concurrently to tech-lead-orchestrator via
Task(), the parent waits for the barrier, and a structured JSON summary is
emitted so the caller can decide whether to dispatch another wave.

This command is non-recursive: it never calls itself or a sibling subagent. The caller (beads-build Execute phase) reads `remaining_scoped_count` and dispatches another wave-runner if non-zero (claude/pi/codex/opencode, universal Task() primitive).

## Capabilities

**Required:** tracker.show, tracker.set-status, tracker.close, tracker.comment, work-graph.ready, workflow.status, workflow.commit
**Optional:** work-graph.plan, tracker.list, tracker.sync, tracker.close-with-reason, workflow.merge-base

## Lifecycle marks

With a TRD path, mark `start` before and `end` after each dispatch: `Implement` for the builder (test authoring too), `Test` for each test-runner delegation and its fix loop, `Verification` for code review: `node "$LIFECYCLE_CLI" mark --tag '<tag>' --phase <Implement|Test|Verification> --event <start|end> --ref '<TRD task id>'`. `LIFECYCLE_CLI`: absolute path of `packages/development/lib/lifecycle-report-cli.js` (tool-path-resolution), matching `^/[A-Za-z0-9._/~@+=,-]+$` or no marks (null lifecycle_marks); `<tag>`: the TRD file name without the `TRD-` prefix and `.md`, matching `^[0-9]{4}-[0-9a-f]{8}-[a-z0-9-]+$`; single-quote it and the task id (`[A-Za-z0-9._-]{1,64}`) or skip the mark; never place other TRD, PRD or bead text on a command line. A failing mark prints `LIFECYCLE MARK FAILED: <message>` once; execution continues.

## Workflow

Work through the phases in order; open each phase's file under `references/` with your file-reading tool (not a shell command) when you reach it and follow it exactly.

| Phase | Instructions | Steps |
|---|---|---|
| 1. Preflight | `references/phase-1-preflight.md` | Argument Parsing; Toolchain Preflight; Working Directory and Branch Verification; Epic and TRD Resolution; Strategy Detection |
| 2. Execute | `references/phase-2-execute.md` | Single-Wave Dispatch (sync, plan, parse tracks, scope check, track payload, concurrent dispatch, barrier, empty-plan edge, JSON summary) |

## Expected Output

**Format:** Single JSON summary line, then exit

**Structure:**

- **JSON Summary**: one line; the caller reads remaining_scoped_count and terminal_state

## Expected Input

Wave-runner arguments: required `--epic` (ROOT_EPIC_ID); optional `--max-parallel` (default 3), `--trd` (TRD path), `--strategy` (tdd, characterization, bug-fix, refactor, test-after, flexible).
