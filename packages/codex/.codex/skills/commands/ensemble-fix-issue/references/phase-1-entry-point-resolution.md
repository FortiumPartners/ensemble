### Phase 1: Entry Point Resolution

#### Step 1.1: Start New Run or Resume Active Run

`description` or `issue` given: call ISSUE_RUN_INDEX_CLI create with issueDescription (`description`, else the issue body read from the project's issue host). One active run per project: on RUN_ALREADY_ACTIVE print the existing runId, tell the user to resume with no arguments (or --status, or --abandon first), and stop. Otherwise the run starts at stage analysis_planning; proceed to Analysis & Planning.

None of description/issue/--status/--abandon given: call ISSUE_RUN_INDEX_CLI find-active and resume from the recorded checkpoint, never from conversation history. Exactly one branch applies, tested in this order:
- No active run: print "No issue run found for this project. Start one with --issue <number> or a free-text description." and stop.
- stageOutcome.kind is "failure" (paused by failure): print the parked stage and failure detail. When FOREMAN, re-execute that stage at once, changing the approach the detail points at and settling any scope question per the fix plan; never abandon; a detail starting "no PR URL" resumes at Remote Review Disposition, never earlier. Otherwise ask "Retry <stage>? [yes/no]"; only an explicit yes re-executes it; no or no answer leaves stage, stageOutcome and revision unchanged.
- stage is "validation_delivery", stageOutcome.kind is "approval_wait" and its detail starts with "REVIEW_": a pending or blocked remote review. Call ISSUE_RUN_INDEX_CLI load and jump straight to Remote Review Disposition; never re-run Test Validation, Local Review and Batch Fix, or PR Creation (a second PR must never open for the same branch). It reads the PR URL from the run's recorded `pr:` beadRef; with none, its No PR URL rules apply, never a restart.
- anything else (success, pending, or a never-run fresh run): no gate; loadRun and resume at the recorded `stage`'s first step.

#### Step 1.2: --status -- Read-Only Run Report

Only when --status is set. Call ISSUE_RUN_INDEX_CLI find-active; with no run print "No issue runs found for this project." and stop. Otherwise print the run identifier, stage, stageOutcome.kind (with detail when pending or failure), every artifacts[] and beadRefs[] entry, and "completed" or "abandoned". No stage executes; no mutate call is made.

#### Step 1.3: --abandon -- Explicit Confirmation Required

Only when --abandon is set. Call ISSUE_RUN_INDEX_CLI find-active; with no active run print "No active issue run exists to abandon." and stop. Otherwise ask via AskUserQuestion "Abandon issue run <runId> at stage <stage>? [yes/no]"; no or no answer changes nothing. On an explicit yes call ISSUE_RUN_INDEX_CLI abandon with runId and reason (reason defaults to "User abandoned run"); it sets status "abandoned" and releases active.lock. History is never deleted.
