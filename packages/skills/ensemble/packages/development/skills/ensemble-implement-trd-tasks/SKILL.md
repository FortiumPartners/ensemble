---
name: ensemble-implement-trd-tasks
description: "Implement TRD with beads project management — persistent bead hierarchy, dependency-aware execution via toolchain-cli tracker/work-graph capabilities, and cross-session resumability"
model: "sonnet"
metadata:
  version: "3.2.1"
  category: implementation
---

Implement a TRD through the deterministic engine. You do not plan, order, gate or scaffold anything yourself: you ask the engine what comes next, do exactly that, and ask again until it says it is finished. The engine refuses a step taken out of order. What stays with you is judgement: strategy, review, the PR's risk narrative, and asking the user.

Terminal states: HALT (error printed, nothing further runs), EXIT (early exit done), COMPLETE (epic closed, reported).

## Engine

Resolve ENSEMBLE_CLI (`packages/development/lib/ensemble-cli.js`) per the tool-path-resolution skill. Unresolvable or no Node.js: print 'ERROR: could not locate the ensemble engine CLI (ENSEMBLE_CLI); implement-trd-tasks runs only through it.' and HALT. Never fall back to improvising the steps. `ensemble` below means `node "$ENSEMBLE_CLI"`.

Every call prints a JSON envelope. Add `--non-interactive` to every call when INTERACTIVE is false (`--foreman`, FOREMAN_TASK_TITLE, or no AskUserQuestion); never prompt then.

## Loop

1. **Early exits.** Only for `--list`, `--status`, `--reset-task`, `--workstream`, `--generate-only` or `--legacy-multi`: `ensemble implement args <your flags>`. A refusal is printed and HALTs. `EARLY_EXIT` list: `ensemble trd list --type trd`, then ask which TRD (AskUserQuestion `trd_select`). `status`: `ensemble trd status <slug>`. `reset-task`: `ensemble implement bead-health <trd> --reset-task <id>`. Each ends in EXIT. `--workstream` and `--legacy-multi`: reference section 4.
2. **Run id.** `ensemble implement env --preflight` (add `--plan` for `--plan`): RUN_ID is `data.PREFLIGHT.RUN_ID`. Pass `--run-id "$RUN_ID"` on every later call. Unless planning only, `beads-build-wave` must be registered with the Task tool (a file on disk does not prove it); else print 'ERROR: agent beads-build-wave is not registered in this session. Run /ensemble:reinstall-plugins and re-run.' and HALT.
3. **Ask.** `ensemble implement next <trd> --run-id "$RUN_ID" --advance` with your flags (`--plan` is `--plan-only`; also `--execute`, `--strategy`, `--max-parallel`, `--branch`, `--use-current-branch`, `--foreman`, `--pr-backend`; non-Jest projects: repeatable `--test-command "<cmd>"`, `--test-file <path>`). It runs mechanical steps itself, stops where you are needed, and returns the derived context as `data.CONTEXT`.
4. **Act on the answer.**
   - `data.STATE` `STEP`: run `data.ACTION.verb` with exactly `data.ACTION.args` as JSON on stdin: `echo '<args>' | ensemble <verb> --stdin --run-id "$RUN_ID"`. Never reorder, skip or substitute a step.
   - `NEEDS_AGENT`: the verb did its mechanical part. For each `data.agents[]` read its brief (`briefPath`), do that work in the foreground (`data.dispatch`), write the result JSON to `outPath`, then run every call in `next.calls[]`, in order (`ensemble implement accept`, or the verb that collects the work). Never end your turn while an agent runs. Accept answers: `NEEDS_AGENT` from `accept` is a retry (`data.pending`: agent still working), so follow its `next` to its end BEFORE asking `next` again; `INVALID_INPUT` means the result file itself is malformed (not JSON, wrong shape, wrong step), so write what you actually found in the right shape and accept again, never changing a claimed status or exit code to pass; `REFUSED` (stale result, failed or blocked builder wave, used-up retry) is the engine's verdict: print its details and HALT. Never edit tracker or engine state by hand.
   - `NEEDS_CHOICE`: ask the user `data.CHOICE.question` with its options (AskUserQuestion, id `data.CHOICE.id`), then pass the answer as `data.CHOICE.flag` on this and every later call: the engine keeps no memory of it. Not interactive: print the question, the options and the flag, and HALT.
   - `EXIT`: print the engine's message; for `--plan` print 'Plan complete. Bead hierarchy created. Run /ensemble:implement-trd-tasks --execute to begin implementation.' EXIT.
   - `COMPLETE`: `ensemble implement report <trd>`, print its totals, the requirements as SATISFIED or NOT VERIFIED, the PR urls the steps returned, and say to merge PR 1 first. Never call a PR merged or landed; only a human confirming the merge does. COMPLETE.
   - `REFUSED`, `INVALID_INPUT`, `UNAVAILABLE`, `INTERNAL`: print `error.message` verbatim and HALT. Never repair a refusal by running another verb.
5. Repeat from 3.

With `--foreman` and FOREMAN_ARTIFACT_PATH set, write the report of step 4 to that exact path at every terminal state (HALT included, with the error); never alter the path. Kata (0.23.0+, `.kata.toml`): `implement-trd-tasks-reference/reference/kata-starting-point.md`.

## Judgement

Read where a step needs them:

| Need | Read |
|---|---|
| Phase map and the engine verb behind each | `references/phase-1-preflight.md`, `references/phase-2-scaffold.md`, `references/phase-3-execute.md`, `references/phase-4-quality-gate.md`, `references/phase-5-completion.md` |
| Which strategy fits, and when to ask | `implement-trd-tasks-reference` section 2 |
| Review criteria and PR risk narrative | `implement-trd-tasks-reference` section 3 |
| Combined workstream and `--legacy-multi` | `implement-trd-tasks-reference` section 4 |
| Recovery, Foreman, kata | `implement-trd-tasks-reference` sections 5 to 8 |

## Capabilities

**Required:** tracker.list, tracker.create, tracker.comment, tracker.close, test-runner.run, package-runner.run-script, workflow.commit, workflow.merge-base
`implement env --preflight` runs: node "$TOOLCHAIN_CLI" preflight --require tracker.list --require tracker.create --require tracker.comment --require tracker.close --require test-runner.run --require package-runner.run-script --require workflow.commit --require workflow.merge-base --non-interactive --json

**Optional:** work-graph.plan, work-graph.ready, tracker.create-detailed, tracker.find-by-key, work-graph.graph-health, tracker.stage-export, tracker.comments, tracker.dep-add, tracker.sync, tracker.close-with-reason

## Arguments

- **`workstream`** (boolean, optional, default: `false`): With two or more TRD paths, generate one normalized executable workstream TRD (node "$TRD_CLI" create-workstream-trd) and implement that single TRD.
- **`generate-only`** (boolean, optional, default: `false`): Only with --workstream and two or more TRD paths (replaces the removed /ensemble:create-workstream-trd). Generate the workstream TRD, report, and EXIT before any tracker/git/branch/scaffold/commit/PR side effect. Accepts --out <path> and --allow-invalid.
- **`foreman`** (boolean, optional, default: `false`): Force non-interactive mode (INTERACTIVE=false) for Foreman orchestration: `--foreman` or non-empty env FOREMAN_TASK_TITLE (same grants as the flag; CI/ENSEMBLE_NON_INTERACTIVE never imply it); `--foreman` below means it. No HALT behavior changes: an unresolved PR backend and failed completion verification still HALT; unresolved branch intent is not one, the engine takes the proposed branch. When FOREMAN_ARTIFACT_PATH is set and non-empty, also write the phase report to that exact path; never alter it.

## Expected Output

**Format:** Beads hierarchy, feature branch(es) and PR(s), closed beads with quality-gate comments, TRD checkboxes synced, completion verification report and requirement satisfaction report

**Structure:**

- **Workstream TRD (--workstream --generate-only)**: Generated workstream TRD under docs/TRD/workstreams/ (or the --out path)

## Expected Input

- **format**: Technical Requirements Document (TRD) with a Master Task List
