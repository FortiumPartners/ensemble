### Phase 1: Preflight

#### Step 1.1: Arguments and Toolchain Preflight

- BEAD_ID = first token of $ARGUMENTS (a bare integer is fine; the tracker adapter accepts it). If absent, ask the user for it.
- Resolve TOOLCHAIN_CLI (RELATIVE_PATH packages/development/lib/toolchain-cli.js) and TRD_CLI (RELATIVE_PATH packages/development/lib/trd-cli.js) with the tool-path-resolution skill (packages/development/skills/tool-path-resolution/SKILL.md). If either does not resolve, HALT with an error naming it.
- Run: node "$TOOLCHAIN_CLI" preflight --require tracker.show --require tracker.set-status --require tracker.close --require tracker.comment --require host.change-request-create --require workflow.branch-create --require workflow.status --require workflow.commit --require workflow.push --json [add --non-interactive when --foreman is present] and parse stdout as PREFLIGHT_RESULT. ok:false -> print PREFLIGHT_RESULT.error.message and HALT. Store RUN_ID = PREFLIGHT_RESULT.runId; every later toolchain-cli call in this invocation passes --run-id "$RUN_ID". tracker.sync is optional and not preflighted (server-side trackers have no local flush); its one call site (Commit Gate and Close) skips silently on {ok:false}.
- Run: node "$TOOLCHAIN_CLI" explain --json as EXPLAIN_RESULT (ok:false -> skip silently; informational only). Print "Detected workflow: <EXPLAIN_RESULT.data.workflow.adapter> (<EXPLAIN_RESULT.data.workflow.source>); host: <EXPLAIN_RESULT.data.host.adapter> (<EXPLAIN_RESULT.data.host.source>)".
- Run: node "$TOOLCHAIN_CLI" run tracker.show --run-id "$RUN_ID" --arg id=<BEAD_ID> --json. Non-ok -> print "ERROR: Bead <BEAD_ID> not found." and HALT. data.status == closed -> print "Bead <BEAD_ID> is already closed." and HALT. Store BEAD_TITLE, BEAD_DESCRIPTION, BEAD_TYPE and the bead labels from data.

- Plan gate: node "$TRD_CLI" bead-context --bead <BEAD_ID> [--trd <path>]; ok:false -> print `missing`, HALT before any claim.

#### Step 1.2: Branch and Working Tree

- Run: node "$TOOLCHAIN_CLI" run workflow.status --run-id "$RUN_ID" --json [add --non-interactive when --foreman is present]; data.files lists the changed paths. Ignore every path under .beads/ (beads-only). Any remaining path -> print the paths and HALT (commit, stash or revert first).
- CURRENT_BRANCH = the current branch name (detached HEAD -> HALT). DEFAULT_BRANCH = the remote's default branch (origin HEAD) without the origin/ prefix, else main.
- If CURRENT_BRANCH == DEFAULT_BRANCH: BRANCH_NAME = bead/<BEAD_ID>-<kebab-case BEAD_TITLE, non-alphanumerics to hyphens>. If it already exists, switch to it. Otherwise run: node "$TOOLCHAIN_CLI" run workflow.branch-create --run-id "$RUN_ID" --arg name=<BRANCH_NAME> --arg baseBranch=<DEFAULT_BRANCH> --json [add --non-interactive when --foreman is present] (resolves to the configured workflow adapter, plain-git or git-town, internally; ok:false -> print the error and HALT). Otherwise stay on CURRENT_BRANCH.
