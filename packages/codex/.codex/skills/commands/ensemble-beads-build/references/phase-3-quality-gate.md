### Phase 3: Quality Gate

#### Step 3.1: Phase Completion Detection

Detect when all tasks in a phase are closed

- After each task completion: determine CURRENT_PHASE_N = the lowest-numbered phase/story with open tasks. Task beads carry NO phase prefix in their title — phase membership comes from the dependency children of the phase story bead (the task beads it blocks). Reconstruct the per-phase task id set from each STORY_BEAD_ID dependency children if not already tracked.
- Phase N is complete when every task bead that is a dependency child of STORY_BEAD_IDs[N] has status==closed. Do NOT filter by a phase:<N> title prefix — task beads have no such segment.
- If all tasks for phase N are closed: BEFORE triggering PR/reporting follow-up, run PR-boundary documentation maintenance using packages/development/lib/doc-maintenance.js. Fire once per PR boundary (or once at root-epic close for legacy TRDs with no PR headings). The hook may only touch README.md, AGENTS.md, and docs/UserGuide.md; if ENSEMBLE_SKIP_DOC_HOOK=1 or documentation-specialist is missing, log the corresponding INFO line and continue.

#### Step 3.2: Test Execution

Delegate test suite execution to test-runner for the modified phase files

- Marks (non-null `lifecycle_marks`): `--phase Test --event start --ref '<STORY_BEAD_ID>'` before the first test-runner delegation here, `--event end` when the gate is final; ref and failure rules per SKILL.md "Lifecycle marks".
- When a phase completes (Quality Gate step 1 triggers): delegate to @test-runner with: run full test suite (unit + integration) for files modified in this phase; report pass/fail, unit coverage %, integration coverage %, failures with file:line
- gate_passed = tests_pass AND unit_cov >= target AND int_cov >= target
- Exception: strategy=characterization or flexible -> gate_passed = true (informational only)

#### Step 3.3: Gate Result Recording

Record quality gate outcome as a tracker comment and close story on pass

- Run: node "$TOOLCHAIN_CLI" run tracker.comment --arg id=<STORY_BEAD_ID> --arg text="Quality gate result: <PASS|FAIL> | unit: <X%> | integration: <Y%> | strategy: <strategy>"
- Run: node "$TOOLCHAIN_CLI" run tracker.sync
- If gate_passed: node "$TOOLCHAIN_CLI" run tracker.close-with-reason --arg id=<STORY_BEAD_ID> --arg reason="<>=40-char reason>" --arg commit=<HEAD_SHA> (HEAD_SHA = `sha` of `workflow.merge-base --arg refA=HEAD --arg refB=HEAD`) (NOT_ALLOWED: use tracker.close --arg id=<ID>; also if workflow.merge-base fails); node "$TOOLCHAIN_CLI" run tracker.sync; node "$TRD_CLI" beads-stage <STAGE_SCOPE> (stages only this epic's beads from a tracked export; skip when STAGE_SCOPE is unset; never stage the whole beads-only .beads/ and never commit a blanket auto-stage); then commit via node "$TOOLCHAIN_CLI" run workflow.commit --arg message="chore(phase <N>): checkpoint (tests pass; unit <X%>, int <Y%>)"
- If NOT gate_passed AND blocking strategy (tdd/refactor/bug-fix): print gate failure details; PAUSE for user: fix/skip/abort
