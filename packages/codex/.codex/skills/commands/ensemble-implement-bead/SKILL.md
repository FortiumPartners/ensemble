---
name: ensemble-implement-bead
description: "Implement one bead by ID on a feature branch using the same branching and commit policy as beads-build and implement-trd-tasks, opening its change request through the configured host adapter"
model: "sonnet"
metadata:
  version: "2.3.0"
  category: implementation
---

Single-bead entry to the beads engine: runs one bead as a one-bead
track with the same tech-lead-orchestrator quality loop and Commit Gate as
/ensemble:beads-build. Branching and the change request go through the
workflow.*/host.* toolchain capabilities (see Preflight), not beads-build's
resolve-sdlc branching/PR_BACKEND policy. Use /ensemble:beads-build for an epic or
multi-bead scope and /ensemble:implement-trd-tasks for a TRD.

Shared engine rules: bead reads/writes use the tracker.* toolchain capabilities (never the tracker binary); stage explicit
paths only (never blanket, whole-directory or `.beads/` (beads-only), see docs/guides/beads-tracked-export.md);
close the bead only after its work is committed.

## Capabilities

**Required:** tracker.show, tracker.set-status, tracker.close, tracker.comment, host.change-request-create, workflow.branch-create, workflow.status, workflow.commit, workflow.push
**Optional:** tracker.sync, tracker.close-with-reason, workflow.merge-base

## Lifecycle marks

With a TRD path, build `lifecycle_marks` (the ready-to-run mark command, tag and task-id checks) per the beads-build-wave skill's "Lifecycle marks"; the orchestrator runs it around each builder (`Implement`), test-runner and fix-loop (`Test`) and code-review (`Verification`) dispatch. A failing mark prints `LIFECYCLE MARK FAILED: <message>` once; execution continues.

## Workflow

Work through the phases in numbered order. Each phase's full instructions are in its own file under `references/`, in this skill's directory: open the file with your file-reading tool (not a shell command) when you reach that phase and follow it exactly. Resolve the paths below relative to this SKILL.md.

| Phase | Instructions | Steps |
|---|---|---|
| 1. Preflight | `references/phase-1-preflight.md` | Arguments and Toolchain Preflight; Branch and Working Tree |
| 2. Execute | `references/phase-2-execute.md` | Run the Bead as a One-Bead Track; Commit Gate and Close |
| 3. Pull Request | `references/phase-3-pull-request.md` | Open the Change Request |

## Expected Output

**Format:** Pull Request

**Structure:** feature branch (bead/<ID>-<slug>), committed changes with tests, a closed bead, and a PR via the host adapter (manual fallback when none resolves).

## Expected Input

A single bead ID, e.g. `/ensemble:implement-bead beads-042` or `42`.

## Validation

Required tools: Bash, Read, Write, Edit, Grep, Glob, Task. External: toolchain-cli and git 2.0+.
