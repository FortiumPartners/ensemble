### Phase 4: Validation & Delivery

TOOLCHAIN_CLI and RUN_ID come from Branch Creation's preflight (a resume runs it first).

#### Step 4.1: Test Validation

Detect the framework and test command, run the suite, and parse pass/fail. On failure analyze, fix, and run once more (at most 2 attempts). Still failing: report the failures, call ISSUE_RUN_INDEX_CLI mutate with setStageOutcome kind failure, detail <failure summary>, to park the run at the CURRENT stage (validation_delivery; `stage` is not advanced, so a later bare invocation asks "Retry <stage>?"), HALT without creating a PR, and give recovery instructions. With --skip-tests warn and skip execution. When tests pass (or --skip-tests) proceed to Local Review and Batch Fix.

#### Step 4.2: Local Review and Batch Fix

Independent local review of the complete diff, triage, and one batched fix pass -- before any commit, push, or PR creation. Invoke the shared pr-review-cycle skill, located at
packages/development/skills/pr-review-cycle/SKILL.md (via tool-path-resolution),
in pre-publication (local) mode; it composes pr-review-remediation for the fixes.

Scope: `node "$ENSEMBLE_CLI" review snapshot` (ENSEMBLE_CLI per tool-path-resolution) returns DEFAULT_BRANCH, BASE_SHA, SNAPSHOT_HEAD (working-tree snapshot with untracked files, never pushed; HEAD when unchanged) and REVIEWED_TREE_SHA. A non-OK status halts.

Invoke the skill with MODE='local', BASE_SHA, HEAD_SHA=<SNAPSHOT_HEAD>, REVIEWED_TREE_SHA=<the tree SHA of SNAPSHOT_HEAD>, PR_ID=<repo-slug>-<branch-name>, TEST_COMMAND=<command Test Validation detected>, SKIP_TESTS=<true under --skip-tests>, FOREMAN=<true in Foreman mode>. The batch fix changes the working tree, so run `ensemble review snapshot` again after it and BEFORE the re-review (never plain HEAD). Tell the skill the post-fix SNAPSHOT_HEAD ends the re-review range and is headSha and reviewedHeadSha, its tree is REVIEWED_TREE_SHA (recorded as reviewedTreeSha), and a review bound to the pre-fix snapshot or tree is stale and cannot complete. --skip-tests never skips this step: the skill records tests.skipped=true and never reports REVIEW_COMPLETE (REVIEW_PENDING, "tests skipped"), yet LOCAL_REVIEW_COMPLETE can still be reached.

Fail-closed gate on the skill's {status, localPhase, reasons, ledger, reportPath, headSha}; LOCAL_PHASE is null when no usable localPhase came back. Only LOCAL_PHASE == 'LOCAL_REVIEW_COMPLETE' (exact match) proceeds: call ISSUE_RUN_INDEX_CLI mutate with setPrApprovedAt now -- the only place prApprovedAt is set -- then go to PR Creation. EVERY other outcome (LOCAL_REVIEW_PENDING, LOCAL_REVIEW_BLOCKED, null, unrecognised) leaves prApprovedAt null and calls mutate with setStageOutcome kind failure, detail `local review not complete (${LOCAL_PHASE ?? 'no localPhase returned'}): ${(reasons ?? []).join('; ')}`. Then, under --foreman with FOREMAN_ARTIFACT_PATH set and non-empty, write { status, headSha, ledger } to that exact path (no prompt or wait) BEFORE halting: status is the skill's status when REVIEW_PENDING or REVIEW_BLOCKED, else REVIEW_BLOCKED; headSha is the returned one or the last SNAPSHOT_HEAD; ledger is the returned one or null. Finally HALT with nothing committed, pushed, or published, reporting the ledger, reportPath and next action.

#### Step 4.3: PR Creation

Precondition: prApprovedAt (ISSUE_RUN_INDEX_CLI load) must be non-null.
Stage explicit paths only. First workflow write: confirm-status workflow.commit (if unconfirmed, AskUserQuestion "Allow commit/push this session? [yes/no]" (auto-confirmed under --foreman), then confirm-record workflow.commit). Run node "$TOOLCHAIN_CLI" run workflow.commit --arg message="fix: {description} (Fixes #{issue-number})", then node "$TOOLCHAIN_CLI" run workflow.push --arg branch="{branch-name}".
REQ-002 body PR_BODY: Problem/Solution/Changes/Testing/Risk/How to revert/Checklist, `Fixes #{issue-number}` and a `Directed by: @<login of whoever asked for this fix, never the agent>` line; template: the pr-review-cycle skill's `reference/fix-issue-pr-body.md`.
Body gate (REQ-002): hand PR_BODY to the pr-review-cycle skill (packages/development/skills/pr-review-cycle/SKILL.md (via tool-path-resolution)) with AGENT_AUTHORED=true and the BASE_SHA / HEAD_SHA / PR_ID Local Review and Batch Fix used; fill every section it reports missing, never create the PR on a body it reports not ready or, with --issue, one lacking the exact line `Fixes #{issue-number}`, never call the review CLI or its lib modules. Title "Fix #{number}: {description}" or "Fix: {description}". Same gate for host.change-request-create. Run node "$TOOLCHAIN_CLI" run host.change-request-create --arg baseBranch=<DEFAULT_BRANCH> --arg headBranch="{branch-name}" --arg title="<title>" --arg description="<body>"; URL = data.url. --draft-pr has no capability input (note in body). No URL -> say so; Remote Review Disposition owns that block.

#### Step 4.4: Remote Review Disposition

After the PR exists, evaluate the head-bound CodeRabbit review and decide whether the run may report success.

PR_URL is the URL PR Creation extracted, or on resume the last `pr:` beadRefs[] entry with the prefix stripped; only a value matching ^https?://\S+/pull/[0-9]+$ counts, anything else is "no PR URL". Never proceed with an undefined URL, write `pr:undefined`, or re-run PR Creation.

No PR URL under --foreman: recover it. Find the branch's PR in any state (node $TOOLCHAIN_CLI run host.change-request-view --arg id=<branch>; ok:false means none), else retry host.change-request-create once with the same body (rebuilt after a resume); either URL continues as With a PR URL. Both fail: REVIEW_STATUS is REVIEW_BLOCKED; write the Foreman artifact below, mutate with setStageOutcome kind failure, detail "no PR URL recorded: create retried", and HALT (Phase 1 retries it).

Interactive, no PR URL: skip the skill; REVIEW_STATUS is REVIEW_BLOCKED with next action "no PR URL recorded -- find it (node $TOOLCHAIN_CLI run host.change-request-view --arg id=<branch>, else node $TOOLCHAIN_CLI run host.change-request-list, headBranch=<branch>) or create it via host.change-request-create, record its URL as a pr:<url> beadRef, then re-invoke with no arguments (or --abandon)"; take the non-complete path below (detail "REVIEW_BLOCKED: no PR URL recorded").

With a PR URL: first record it once, whatever the outcome, so a later resume finds the PR: ISSUE_RUN_INDEX_CLI mutate with appendBeadRef `pr:${prUrl}` (skipped when already recorded). Under --foreman the step ends here: no review is run or awaited, REVIEW_STATUS is REVIEW_PENDING, never REVIEW_COMPLETE; write the Foreman artifact below, then go to Record Stage Checkpoint. Otherwise invoke the shared pr-review-cycle skill, located at
packages/development/skills/pr-review-cycle/SKILL.md (via tool-path-resolution),
with MODE='remote', PR_ID=<the SAME repo-slug>-<branch-name> key Local Review used (never a PR number, so recorded local-phase facts carry forward), PR_URL, HEAD_SHA=<HEAD SHA>, HEAD_TREE_SHA=<HEAD tree SHA>, BOT_LOGINS=<configured review-bot usernames>. Pass no reviewed head or tree; the skill recovers them from the local report. PR Creation's real commit is not the snapshot Local Review bound to, so the review is fresh only when HEAD_SHA equals the recorded reviewedHeadSha or HEAD_TREE_SHA equals the recorded reviewedTreeSha; a different tree is stale (REVIEW_PENDING), never complete. Parse {status, localPhase, remotePhase, reasons, ledger, nextAction, reportPath, headSha} into REVIEW_STATUS, REVIEW_NEXT_ACTION, REVIEW_REPORT_PATH.

Foreman artifact, for EVERY status and BEFORE any halt: under --foreman with FOREMAN_ARTIFACT_PATH set and non-empty, write { status: REVIEW_STATUS, headSha, ledger } to that exact path (no prompt or indefinite wait); headSha is the HEAD SHA, ledger null.

Only exactly REVIEW_COMPLETE proceeds to Record Stage Checkpoint (which alone marks the run done; do not touch stageOutcome here); the --foreman hand-off above is the one exception. EVERY other skill outcome (REVIEW_PENDING, REVIEW_BLOCKED, null, empty, lowercase, unrecognised, unparseable) is a block, never a pass: never call ISSUE_RUN_INDEX_CLI complete or call the PR merged or landed. HALT_STATUS is REVIEW_STATUS when exactly REVIEW_PENDING or REVIEW_BLOCKED, else REVIEW_BLOCKED. Call ISSUE_RUN_INDEX_CLI mutate with setStageOutcome kind approval_wait, detail `${HALT_STATUS}: ${REVIEW_NEXT_ACTION ?? 'review returned no recognised status'}` -- `stage` stays "validation_delivery" and the detail starts with "REVIEW_" so a later bare invocation resumes here, not at "done" -- print the resumable report (status, next action, REVIEW_REPORT_PATH) and HALT.

#### Step 4.5: Record Stage Checkpoint

Only reached when Remote Review Disposition's status is REVIEW_COMPLETE or, under --foreman, a PR URL is recorded; a pending or blocked outcome otherwise halts there. Call ISSUE_RUN_INDEX_CLI complete to mark the run completed and release active.lock. On a not-ok result halt and report it.
