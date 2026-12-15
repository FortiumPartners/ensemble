---
name: implement-trd-tasks-reference
description: 'On-demand reference for /ensemble:implement-trd-tasks: stacked-PR branches, PR creation per backend, combined-workstream mode, resume and failure recovery. Read only the section the command points you at.'
---

# implement-trd-tasks reference

The engine does the mechanical work (`ensemble implement <verb>`); this file holds what it leaves to you. Read the section a step names.

## 1. Asking the user

Ask only what the engine returns as `NEEDS_CHOICE`, in its words, one question at a time through AskUserQuestion (its `id`); a choice that offers no safe default is never answered for the user. Not interactive: print the options and the flag that answers them, then HALT. Examples: PR backend (`ado`, `manual`, `proceed with gh anyway (not recommended)`, abort), branch intent (interactive only: use proposed, specify an existing branch, use current, abort; non-interactive takes the proposed branch), a red gate (fix, skip, abort), incomplete verification (override or stop).

## 2. Strategy guidance

The engine resolves the strategy (argument, TRD, constitution, detection) and returns it; it never invents one. Help the user choose when asked:
- `tdd`: new behaviour with a clear contract; the default.
- `characterization`: legacy or brownfield code with no tests; pin what it does before changing it. Its gate is informational.
- `bug-fix`: reproduce with a failing test first, then fix.
- `refactor`: behaviour must not change; the existing tests are the gate.
- `test-after`: prototypes and spikes only.
- `flexible`: an informational gate for work that cannot be tested first.
Say which one applies and why; never switch strategy mid-run to make a gate pass.

## 3. Review criteria and PR risk narrative

Local review (`review run`): judge the diff against the TRD's task and acceptance criteria, then correctness, tests that could fail, security and secrets, and unrelated changes. Report concrete findings with file and line; never fix during review, and never mark the review complete to unblock the run. A blocked review stands until the findings are fixed and it runs fresh.

PR prose (role `pr-prose`) is the one thing the model writes in a pull request; the engine fills in everything else and inserts your text unedited:
- **Risk**: what this change could break, its blast radius and severity. Write 'Low: <reason>' rather than leaving it empty.
- **How to revert**: the exact undo (reverting the merge commit, or the revert button) plus any migration, data or config step that reverting alone does not undo.
Both must say something real; the engine refuses a body whose sections are empty. `Directed by:` is the authenticated GitHub login, set by the engine, never by you.

## 4. Combined workstream mode (`--workstream` / `--legacy-multi`)

Two or more TRD paths without either flag HALT before side effects, pointing at `--workstream --generate-only` / `--workstream`.
- `--workstream`: `node "$TRD_CLI" create-workstream-trd <paths...>` -> `{ok,path}`; failure -> print and HALT; continue as a normal single-TRD run on that path. With `--generate-only` (plus optional `--out <path>`, `--allow-invalid`) stop after reporting. Output `docs/TRD/workstreams/TRD-YYYY-<8hex>-workstream-<slug>.md` holds: Source TRD Manifest, normalized Master Task List, source provenance, verbatim source task markdown, and per PRD acceptance criterion implementation, test and validation tasks.
- `--legacy-multi` (deprecated; print a DEPRECATED notice listing each TRD): `COMBINED_WORKSTREAM_MODE=true`, `SOURCE_TRD_PATHS` = ordered paths.
- Validation: `node "$TRD_CLI" validate-workstream <paths...>` is all-or-nothing before any tracker/branch/scaffold side effect; `ok:false` -> print every failing TRD and HALT.
- Scaffold (`workstream-plan`, release train, `GLOBAL_BEAD_MAP`, cross-TRD edges) and `--status` (`workstream-status`): read `reference/workstream-scaffold.md` before running either.

## 5. Recovery

- Never stash, commit, checkout or clean the user's paths to satisfy a gate. A dirty tree on a fresh run is the user's to resolve.
- Re-running the gate resumes at the blocked review; re-running completion reviews fresh.
- A blocked wave is reported by the engine as `EXECUTION BLOCKED`; resolve the open blockers or run /ensemble:refine-beads, then ask `next` again.

## 6. Foreman mode

`--foreman` (or FOREMAN_TASK_TITLE) is non-interactive. The engine tags dispatch beads (`implement bead-health --foreman`) and verifies the tag count; without `--foreman` it adds no label. With FOREMAN_ARTIFACT_PATH set, the report goes to that exact path.

## 8. Kata projects

Prerequisites (kata 0.23.0 or later, the binding step, `tracker: kata`), the fresh-project walkthrough and the unbound-workspace message: read `reference/kata-starting-point.md` when the tracker is kata or preflight reports an unbound kata workspace.
