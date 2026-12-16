### Phase 1: Preflight

#### Step 1.1: Argument Parsing

Parse epic-id or slug pattern (positional or --epic), --max-parallel (or free-text max parallel N), --trd path, --strategy, --team-roles, deprecated --builder, and --defer-completion

- Parse $ARGUMENTS: if --epic <value> is present, RAW_INPUT=<value>; otherwise take the first token as RAW_INPUT (no epic argument if it is absent or starts with "--"). EPIC_ID_MODE (direct bead id vs. slug pattern) is determined in Preflight step 2 via tracker.show, once TOOLCHAIN_CLI and RUN_ID are available. Never infer this from how the token is spelled.
- Parse --trd <path> from $ARGUMENTS (optional); if present set TRD_MODE=true and TRD_PATH=<path>; if absent set TRD_MODE=false
- Parse --strategy <value> from $ARGUMENTS (optional); valid values: tdd, characterization, bug-fix, refactor, test-after, flexible
- Parse --label <L> from $ARGUMENTS (optional); if present set LABEL=<L>. LABEL scopes work-graph plans and scoped bead counts to one TRD; Epic Discovery resolves and verifies it.
- Parse --team-roles <json> from $ARGUMENTS (optional); if present parse as TEAM_ROLES object. If absent, parse deprecated --builder <agent> and synthesize compatibility TEAM_ROLES={lead:{agents:[\"tech-lead-orchestrator\"],owns:[\"planning\",\"escalation\"]},builder:{agents:[<builder>],owns:[\"implementation\"]},architect:{agents:[\"architect\"],owns:[\"task-design\"]},documentation:{agents:[\"documentation-specialist\"],owns:[\"pr-boundary-doc-maintenance\"]}}. If neither flag is present, set TEAM_ROLES={} and continue — standalone beads-build may still run without team metadata.
- Parse --max-parallel <N> from $ARGUMENTS; if absent, also accept the free-text form "max parallel N" (e.g., "max parallel 3"). Set MAX_PARALLEL=N; default MAX_PARALLEL=3 if neither is present
- Parse --defer-completion from $ARGUMENTS (optional flag, no value): if present set DEFER_COMPLETION=true, else DEFER_COMPLETION=false. A caller that owns completion verification and epic closure (implement-trd-tasks) passes it; standalone invocations leave it unset.
- Parse --plan from $ARGUMENTS (optional flag, no value): if present set PLAN_ONLY=true, else PLAN_ONLY=false. Plan mode prints the tracker/work-graph analysis for the epic and never mutates beads, git or files.

#### Step 1.2: Tool Capability Preflight

Resolve toolchain-cli, preflight the command's required capabilities, and detect epic-id vs slug-pattern mode via tracker.show

- Resolve TOOLCHAIN_CLI (RELATIVE_PATH packages/development/lib/toolchain-cli.js) with the tool-path-resolution skill (skills/tool-path-resolution/SKILL.md). If it does not resolve print "ERROR: could not locate toolchain-cli" and HALT.
- Detect AskUserQuestion availability: INTERACTIVE=true if available, else false (covers --foreman callers too). Set NON_INTERACTIVE_ARGS=--non-interactive when INTERACTIVE=false, else empty; append it to every toolchain-cli call below; never prompt when it is set.
- Run: node "$TOOLCHAIN_CLI" preflight --require tracker.show --require tracker.list --require tracker.comment --require tracker.close --require work-graph.ready --require workflow.status --require workflow.remote-url --require workflow.commit $NON_INTERACTIVE_ARGS --json; parse PREFLIGHT_RESULT. {ok:false} -> print error.message and HALT before any bead is read or changed. {ok:true} -> RUN_ID=PREFLIGHT_RESULT.runId; pass --run-id "$RUN_ID" on every later toolchain-cli call. tracker.sync is optional (not preflighted; skips on {ok:false}).
- Every later node "$TOOLCHAIN_CLI" run, confirm-status and confirm-record call carries --run-id "$RUN_ID" $NON_INTERACTIVE_ARGS --json even where not spelled out.
- Run: node "$TOOLCHAIN_CLI" run tracker.show --arg id=<RAW_INPUT>; store TRACKER_SHOW_RESULT. {ok:true} -> RAW_INPUT is a direct bead ID of any prefix (EPIC_ID_MODE=true); {ok:false} -> treat it as a slug pattern (EPIC_ID_MODE=false).
- If PLAN_ONLY=true: skip the wave-runner check below and Preflight steps 3-7, skip the Execute, Quality Gate and Completion phases, run only the Plan Mode phase and exit.
- Verify the wave-runner agent is registered in this session (skip when PLAN_ONLY=true). The Execute phase dispatches Task(subagent_type=beads-build-wave), so beads-build-wave (listed as ensemble-development:beads-build-wave) must be among the subagent types the Task tool currently accepts. An agent file on disk, or an entry in AGENT_ALIAS_MAP, does not prove the plugin registered it. If it is not available: print "ERROR: agent beads-build-wave is not registered in this session, so the wave loop cannot dispatch. The installed ensemble-development plugin is out of date or was loaded before this agent shipped. Run /ensemble:reinstall-plugins, start a new Claude Code session, and re-run." and HALT before any bead is read or changed.

#### Step 1.3: Git-Town and Working Directory Verification

Verify git-town is installed and the working directory is clean; resolve branching strategy and PR backend via resolve-sdlc

- Resolve VALIDATE_GIT_TOWN_SH (RELATIVE_PATH packages/git/skills/git-town/scripts/validate-git-town.sh) and TRD_CLI (RELATIVE_PATH packages/development/lib/trd-cli.js) with the tool-path-resolution skill (skills/tool-path-resolution/SKILL.md). If a path does not resolve print "ERROR: could not locate <tool>" and HALT.
- Run: bash "$VALIDATE_GIT_TOWN_SH"; capture its exit code as GIT_TOWN_EXIT_CODE (0-4). Exit codes 3 (version mismatch) and 4 (not a git repo) are unaffected by this feature — HALT on those exactly as before. Exit codes 0 (ok), 1 (not installed), and 2 (not configured) no longer HALT here — they are passed to resolve-sdlc below.
- INTERACTIVE was already detected in Preflight step 2; reuse it here (no re-detection).
- Run: node "$TOOLCHAIN_CLI" run workflow.remote-url --arg remote=origin and set REMOTE_URL=data.url; if the call is not ok or REMOTE_URL is empty (no origin configured), set REMOTE_URL to the literal string 'none' — resolve-sdlc requires a non-empty --remote-url, and any non-URL string is treated as 'no unsupported host detected'.
- Run: node "$TRD_CLI" resolve-sdlc --git-town-exit-code "$GIT_TOWN_EXIT_CODE" --remote-url "$REMOTE_URL"; parse the single JSON object from stdout as RESOLVE_SDLC_RESULT.
- If RESOLVE_SDLC_RESULT has an 'error' key (trd-cli.js's shared failure contract — a thrown Error caught by main(), printed as {"error":"<msg>"} with exit 1; NOT {ok:false,error:...}): print the error and HALT. This should not normally happen since GIT_TOWN_EXIT_CODE and REMOTE_URL are always well-formed here, but never swallow it.
- If RESOLVE_SDLC_RESULT.branchingStrategy.action == 'halt': print RESOLVE_SDLC_RESULT.branchingStrategy.message and HALT.
- If RESOLVE_SDLC_RESULT.prBackend.needsResolution == true: If INTERACTIVE=true, call AskUserQuestion with id='pr_backend', question='This repository''s remote is not supported by git-town''s PR automation. How should pull requests be created?', options=[{label:'ado',description:'Use the azure-devops MCP tool to create the PR (falls back to printing manual Azure DevOps portal steps if the MCP tool is not connected)',preview:'ENSEMBLE_PR_BACKEND=ado'},{label:'manual',description:'Always print manual PR-creation steps instead of automating PR creation',preview:'ENSEMBLE_PR_BACKEND=manual'},{label:'proceed with gh anyway (not recommended)',description:'Use the gh CLI even though the remote host is not GitHub — will likely fail',preview:'ENSEMBLE_PR_BACKEND=gh'},{label:'abort',description:'Stop without resolving a PR backend',preview:'Abort'}], multi=false, recommended=0. Parse the answer: 'ado' -> PR_BACKEND=ado; 'manual' -> PR_BACKEND=manual; 'proceed with gh anyway (not recommended)' -> PR_BACKEND=gh; 'abort' -> print 'Aborted — no git side effects.' and HALT. If INTERACTIVE=false, or INTERACTIVE detection is itself uncertain (always default to this branch when in doubt — never risk a hung prompt): print 'PR backend could not be auto-resolved for this repository''s remote. Set one of the following to proceed non-interactively:', then each of 'ENSEMBLE_PR_BACKEND=ado', 'ENSEMBLE_PR_BACKEND=manual', 'ENSEMBLE_PR_BACKEND=gh' on its own line, then the persistence hint '...set this in your shell profile/CI config to skip this prompt on future invocations.', and HALT.
- If RESOLVE_SDLC_RESULT.prBackend.needsResolution == false: set PR_BACKEND=RESOLVE_SDLC_RESULT.prBackend.backend (no prompt, no HALT).
- Set BRANCHING_STRATEGY=RESOLVE_SDLC_RESULT.branchingStrategy.strategy. Both BRANCHING_STRATEGY and PR_BACKEND are re-resolved fresh on every invocation, including resumed epics, and are read by later Preflight/Execute/Quality-Gate/Completion steps in this file — never cached across sessions.
- If RESOLVE_SDLC_RESULT.consolidatedMessage is non-null: print it. If it is null (the pure-default case — git-town configured and remote is GitHub): print nothing new at all, matching today's exact output for existing git-town+GitHub users.
- This command never creates or switches branches (the caller or user owns that), so it issues no branching-tool command under any BRANCHING_STRATEGY.
- Run: node "$TOOLCHAIN_CLI" run workflow.status and capture its changed-path list (data.files) minus beads-only .beads/ paths and untracked (`??`) docs/PRD/, docs/TRD/ entries as WORKTREE_STATUS. Do NOT decide on it here: the clean-tree gate runs in Epic Discovery (Preflight step 4), because a dirty tree is only a fault on a fresh run, not a resume. .beads/ is tracker-owned state (see docs/guides/beads-tracked-export.md).

#### Step 1.4: Epic Discovery

Locate the root epic bead using the provided ID or slug pattern, detect cross-session resume

- If EPIC_ID_MODE=true: Preflight step 2's TRACKER_SHOW_RESULT already confirmed the epic exists (ok:true); store ROOT_EPIC_ID=RAW_INPUT; derive EPIC_SLUG from TRACKER_SHOW_RESULT.data.title
- If EPIC_ID_MODE=false: run node "$TOOLCHAIN_CLI" run tracker.list. tracker.list note (referenced below): issue list = `data` parsed as JSON, array or its `.issues`; the adapter returns every bead unfiltered, so filtering is always client-side. Filter to status=="open"; scan .title for RAW_INPUT substring (case-insensitive); collect matches
- If zero matches found: print "ERROR: No open epic found matching slug pattern '<RAW_INPUT>'." and HALT
- If multiple matches found: print "ERROR: Multiple epics match '<RAW_INPUT>':" followed by each matching title; HALT
- If exactly one match: store ROOT_EPIC_ID from .id field; derive EPIC_SLUG (lowercase, replace non-alphanumeric with hyphens, strip leading/trailing hyphens)
- Check for existing in-progress tasks: run node "$TOOLCHAIN_CLI" run tracker.list; take its issue list (same parsing as above); filter to status=="in_progress" AND EPIC_SLUG prefix; count IN_PROGRESS_COUNT
- If IN_PROGRESS_COUNT > 0: print "Resume detected: <IN_PROGRESS_COUNT> tasks already in_progress. Resuming from current state." and print bead IDs with their titles
- Count work already done under this epic: run node "$TOOLCHAIN_CLI" run tracker.list; take its issue list (tracker.list note); filter to status=="closed" AND EPIC_SLUG prefix; count CLOSED_COUNT. Set STARTED_COUNT = IN_PROGRESS_COUNT + CLOSED_COUNT (a resume may have CLOSED_COUNT>0 with IN_PROGRESS_COUNT==0).
- Clean-tree gate (moved here from Preflight step 3). If STARTED_COUNT == 0 — nothing under this epic has been started or finished, so this is a fresh run — and WORKTREE_STATUS is non-empty: print "ERROR: working directory is dirty. Commit, stash or revert before starting a new build." followed by WORKTREE_STATUS, and HALT. A fresh run gets exactly the behaviour it had before. The gate sits before the LABEL backfill below (the first write in Preflight), so it still precedes every side effect.
- If STARTED_COUNT > 0 and WORKTREE_STATUS is non-empty: print "NOTE: resuming with a dirty working directory. These paths are carried into the resumed build and nothing here commits, stashes or reverts them:" followed by WORKTREE_STATUS, then continue. A resumed build is re-entering work that was already modifying the tree, so a dirty tree is the expected state rather than a fault. Never stash, commit, checkout or clean these paths to satisfy a gate.
- Resolve LABEL: if LABEL is unset, run node "$TOOLCHAIN_CLI" run tracker.show --arg id=<ROOT_EPIC_ID> and, if its .data.labels has exactly one entry, set LABEL to it. Otherwise leave LABEL unset: scoping then falls back to the EPIC_SLUG title match, as before.
- If LABEL is set and the root epic title starts with [trd:<slug>] (a TRD-generated epic): backfill with node "$TRD_CLI" beads-label --label "<LABEL>" --match "[trd:<slug>" (TRD_CLI is resolved in Preflight step 3). If it fails, print the error and HALT. This labels beads scaffolded before labels existed and is a no-op otherwise.
- If LABEL is set: run node "$TOOLCHAIN_CLI" run tracker.list; LABEL_IDS = .id of entries (tracker.list note) whose .labels contains LABEL. Empty LABEL_IDS -> print "ERROR: no bead carries label <LABEL>; the scheduler would otherwise schedule the whole repo." and HALT.
- Resolve STAGE_SCOPE (what to stage from a beads-only .beads/issues.jsonl; see docs/guides/beads-tracked-export.md): if the root epic title starts with [trd:<slug>], STAGE_SCOPE=--match "[trd:<slug>"; otherwise, if LABEL is set, STAGE_SCOPE=--label <LABEL>; otherwise leave it unset and skip the beads-stage step wherever it appears below.

#### Step 1.5: TRD Augmentation Setup

Validate TRD file and build traceability map when TRD_MODE is enabled

- If TRD_MODE=false: set TASK_TRACEABILITY={} (empty); skip remaining steps in this phase step; print "TRD augmentations: disabled (no --trd flag)"
- If TRD_MODE=true: verify TRD_PATH file exists on disk; if not found print "ERROR: TRD file not found at <TRD_PATH>" and HALT
- Read TRD file; parse YAML frontmatter block (between --- delimiters) for design_readiness_score field
- If score >= 4.0 (PASS): print "Design Readiness: PASS (<score>)" and continue
- If score >= 3.0 AND < 4.0 (CONCERNS): print "WARNING: TRD has Design Readiness score of <score> (CONCERNS). Consider running /ensemble:refine-trd before implementation."
- If score < 3.0 (FAIL): print "ERROR: TRD has Design Readiness score of <score> (FAIL). Run /ensemble:refine-trd to improve the TRD before implementation." and HALT
- If no design_readiness_score found: print "NOTE: No Design Readiness score found (pre-v3.0.0 TRD). Consider running /ensemble:refine-trd." and continue
- Build TASK_TRACEABILITY map: scan TRD for [satisfies REQ-NNN], [satisfies INFRA], [satisfies ARCH], [verifies TRD-NNN], "Validates PRD ACs:" fields, "Implementation AC:" blocks, "Proof of requirement:" fields per task; store in map keyed by task.id
- Classify task type: if task.id ends in -TEST suffix, mark is_test_task=true; extract verifies_task_id and satisfies_req_id; store in TASK_TRACEABILITY[task.id]
- Print "TRD augmentations: enabled (traceability, checkbox sync, requirement report)"
- Bead references: the wave track payload carries `context_contract` (claim -> `bead-context` read -> dispatch -> commit gate); an unresolvable bead is never implemented.

#### Step 1.6: TRD Staleness Gate

When TRD_MODE=true and first invocation, check TRD freshness before execution begins.
Skip when TRD_MODE=false or when resuming an existing epic.
Algorithm defined in packages/development/skills/staleness-gate/SKILL.md.

- If TRD_MODE=false: skip this step entirely. Print "Staleness check: skipped (no --trd flag)" and continue to step 7.
- If TRD_MODE=true AND ROOT_EPIC_ID was found in Preflight step 4 (Epic Discovery) — IS_RESUME=true: skip this step. Print "Staleness check: skipped (resume detected)" and continue to step 7.
- If TRD_MODE=true AND no ROOT_EPIC_ID found in step 4 (first invocation): execute the TRD Staleness Gate per packages/development/skills/staleness-gate/SKILL.md using TRD_PATH from Preflight step 1 and IS_RESUME=false.
- On HALT from skill: do not proceed. Implementation stops.
- On RETURN from skill: continue to step 7 (Strategy Detection).

#### Step 1.7: Strategy Detection

Determine implementation strategy from arguments, TRD content, or auto-detection

- Priority: --strategy arg -> TRD explicit (if TRD_MODE) -> auto-detect from bead titles/descriptions -> default (tdd)
- Auto-detect: legacy/brownfield/untested -> characterization; bug fix/regression -> bug-fix; refactor/tech debt -> refactor; prototype/spike/POC -> test-after; default -> tdd
- Store STRATEGY; print "Strategy: <STRATEGY>"
