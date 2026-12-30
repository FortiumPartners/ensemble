# Deterministic work behind the `ensemble` CLI: where the spend goes and what to move

Issue #658. PRD: `docs/PRD/PRD-2026-7c3d91e5-deterministic-cli-opportunities.md`. Measured 2026-12-23 on the machine that runs the dark-factory rig, against `origin/dev` at v10.4.0.

**Read this first.** The measurements are real but narrow, and two of the issue's premises did not survive them:

1. **Skill prompts did not grow since v9.0.0.** Every flow the issue names is flat to within 1% from v9.0.0 to today (table 2). The growth the issue describes is not in the size of the skills; it is in how many model turns a run takes, and each turn re-reads the whole context (section 1).
2. **Most of the repository's skills already call the CLI.** The deterministic prose that is left in `packages/*/skills` is small. The larger pool of recipe prose is in the dark-factory role files, which live outside this repository (section 3).

So the saving this first change delivers is small and measured honestly (section 5). The ranked list in section 4 says where the larger ones are.

## 1. Where the spend goes

Source: Claude Code session transcripts under `~/.claude/projects/` for the factory seats, summed by `docs/research/deterministic-cli-opportunities.spend.py` (message usage de-duplicated by message id; tool calls counted from `tool_use` blocks). Period: the sessions that exist on this machine on 2026-12-23. The worker and reviewer seats each have one live session in the data (older ones were not kept), so those rows are a lower bound; `ensemble-factory` has 21 sessions.

| Seat (project dir) | Sessions | Cache-read tokens | Cache-write tokens | Output tokens | Tool calls |
|---|---|---|---|---|---|
| ensemble-factory | 21 | 323.2 M | 42.3 M | 0.76 M | 1771 |
| review-worker-1 | 1 | 48.1 M | 0.5 M | 0.13 M | 281 |
| worker-fix-1 | 1 | 42.7 M | 0.5 M | 0.14 M | 392 |
| worker-fix-2 | 1 | 14.2 M | 0.2 M | 0.04 M | 133 |
| review-worker-2 | 1 | 12.2 M | 0.3 M | 0.03 M | 109 |
| worker-feature-1 | 1 | 9.0 M | 0.2 M | 0.03 M | 80 |
| worker-feature-2 | 1 | 3.3 M | 0.1 M | 0.01 M | 57 |

What the numbers say:

- **Cache reads dominate by two orders of magnitude over output.** Input is the re-reading of the whole conversation on every model turn. The cost of a run is therefore roughly *turns × context size*. Removing one model turn removes one full context read, whatever the turn did.
- **Shell calls are 75% of the tool calls in `ensemble-factory`** (1328 of 1771), and 365 of 392 in `worker-fix-1`. The heads of those commands (`gh issue`, `gh pr`, `gh api`, `rig queue`, `git`, `jq`, `python3 -`, `sed -n`) are recipes, not edits.
- **Subagent dispatch is the second sink.** `review-worker-1` made 82 `Agent` calls against 181 `Bash` calls; `ensemble-factory` made 275. Those are judgment (review lanes) and stay.
- The flows that ran most in `ensemble-factory`, by `Skill` calls: `ensemble-feature` 22, `ensemble-fix-issue` 8, `ensemble-implement-trd-tasks` 6, `pr-review-cycle` 5, `ensemble-create-prd` 3.

**Not measured, and why:**

- Per-skill and per-subagent token cost. Transcripts attribute usage to a message, not to the skill that caused it; splitting needs span marks the engine does not write for these flows. No figure is given.
- The lifecycle time and cost report and `packages/telemetry` (`ensemble-stats`): the report exists for two completed PRD/TRD pairs only, and the telemetry package holds hooks and no stored data on this machine.
- Seats on other machines, and any session older than the ones in the data.
- Wall-clock time per step: the transcripts carry timestamps, but tool latency is dominated by waiting (CI, reviews) that no verb changes. Not ranked.

## 2. How prompt size grew

Method: words (`wc -w`, the budget ratchet's metric in `scripts/lib/prompt-budget.js`) of SKILL.md plus `references/*.md` at each tag, from `docs/research/deterministic-cli-opportunities.growth.sh`. Before v9.0.0 these flows were command YAML, so the early rows are the YAML word count and are not comparable with the skill rows.

| Ref | implement-trd-tasks | fix-issue | feature | new-feature | pr-review-cycle | pr-merge | completion-verification | create-prd | create-trd |
|---|---|---|---|---|---|---|---|---|---|
| v9.0.0 | 0 (not a skill yet) | 2709 | 1001 | 3193 | 2641 | 2429 | 1852 | 6105 | 4330 |
| v10.0.0 | 3440 | 2708 | 1001 | 3192 | 2641 | 2429 | 1857 | 6105 | 4330 |
| v10.2.0 | 1679 | 2703 | 1001 | 3191 | 2626 | 2430 | 1855 | 6083 | 4330 |
| v10.3.0 | 1679 | 2705 | 999 | 3191 | 2626 | 2428 | 1855 | 6083 | 4330 |
| origin/dev | 1679 | 2705 | 999 | 3191 | 2626 | 2428 | 1856 | 6083 | 4329 |

Command YAML before v9.0.0 (same metric): fix-issue 1396 (v6.0.0) to 5629 (v7.0.0) to 2765 (v8.0.0); create-prd 2115 to 6059; create-trd 2189 to 8609 to 4251; pr-merge 2825 (v7.0.0). The one real growth was between v6.9 and v7.0.0 (2 to 4 times), then it was cut back.

- `ensemble-implement-trd-tasks` is the only flow that **shrank** a lot (3440 to 1679, v10.0.0 to v10.2.0) because its decisions moved into the engine's `implement` verbs. That is the pattern this issue asks for, and it worked.
- `pr-review-cycle` references measured here include only the files under the skill's own `references/`; its ancillary files (`reference/*.md`) are counted when the budget ratchet counts them.
- **Dark-factory roles: growth not measured.** The role files live under `~/.openrig/rigs/dark-factory/agents/*/guidance/role.md`, outside any git history this analysis can read. Today: dispatcher 3928 words, reviewer 2933, review-worker 2557, releaser 1894, worker 1187, code-reviewer 869; 13368 in total. A role is loaded in full on every seat start and again after every compaction.

Conclusion: the ratchet did its job on the skills. The size lever left is not "make skills smaller" but "make runs take fewer turns".

## 3. What is deterministic, and what the CLI already covers

Classification used: **D** the code can do it exactly; **M** code does it and the model only confirms an edge case; **J** judgment, stays with the model.

What the CLI covers today (`packages/development/lib/engine/verbs`): `implement` accept, args, bead-health, branch, close, delegate, env, gate, next, plan, pr, resume, review-criteria, scaffold, team, verify; `review run`; plus the mounted `trd` and `tool` groups and `run-index`, `issue-run-index`, `lifecycle-report`, `pr-review-*`, `local-ci` CLIs. `ensemble-implement-trd-tasks` is thin because of it.

Where prose still spells recipes out (file, step, class):

| Where | Step | Class | Words |
|---|---|---|---|
| `ensemble-fix-issue` phase 4, Step 4.2 | resolve default branch and merge base; build the snapshot commit through a temporary index with a fixed identity and date | D | 64 (moved: section 5) |
| `ensemble-fix-issue` phase 4, Step 4.4 | validate a PR URL against a pattern, recover it from `host.change-request-view`/`-list`, record `pr:` | D/M | about 350 |
| `ensemble-fix-issue` phase 4, Steps 4.2 and 4.4 | write `{status, headSha, ledger}` to `FOREMAN_ARTIFACT_PATH` when set | D | about 120, repeated twice |
| `ensemble-fix-issue` phase 4, Step 4.1 | detect framework and test command, parse pass/fail | M | about 60 |
| worker role, "Before you build" (outside the repo) | `darkship` label actor, collaborator permission, edits after the label, open state, existing qualifying PR | D | about 230, plus 3 `gh` calls per row |
| worker role, "Prove the PR" (outside the repo) | base is `dev`, body has `Fixes #N`, a Feature has a PR | D | about 120 |
| rig `LEARNED.md` gate bullets, reviewer and releaser roles | group `statusCheckRollup` by name and require all SUCCESS, ignoring the non-required check; read `mergeStateStatus` once checks finish; read spend numbers out of a job log | D | about 300 across the bullets |
| every flow | `rig queue claim/update`, project-board status | D | repeated in every role |
| review verdicts, finding triage, design, code | | J | stays |

## 4. Ranked candidate verbs

Ranking is by (turns saved per run) × (runs), then by risk. "Runs" is from section 1's skill counts and from the worker queue (one approval check per claimed row). Token savings are not stated as numbers because section 1 cannot attribute tokens to a step; the saving is stated as model turns avoided, each of which avoids one context read.

| # | Verb | Replaces | Turns saved per run | How often | Risk (wrong in a way the model would have caught?) | Effort |
|---|---|---|---|---|---|---|
| 1 | `review snapshot` (**built**) | fix-issue Step 4.2 scope paragraph | about 5 git calls, twice per run (before and after the batch fix) | every Bug and every feature that uses the fix workflow | Low: the commit and its fixed identity are exact; one stated difference (section 5) | done |
| 2 | `issue approval --issue N` | worker role approval gate | 3 `gh` calls and the reasoning over them, per row | every claimed row (dozens a day across four workers) | Medium: it encodes a security decision (who may approve). It must fail closed and print the actor, permission and edit list so a person can audit it. Not built here: it decides who may trigger unattended builds, and the role that calls it is outside this repository | M |
| 3 | `pr proof --pr N --issue N` | worker role "Prove the PR" and the fix-issue body gate's closing-reference check | 2 to 3 calls | once per PR | Low | S |
| 4 | `pr checks --pr N` | the rollup grouping rules in `LEARNED.md` and the reviewer and releaser roles | 1 to 3 calls and a re-derivation of the rule per merge decision | every PR the reviewer or releaser looks at, several times | Medium: the rule has exceptions (the non-required check, absent-not-pending) that must be pinned by tests from the real rollups that taught them | M |
| 5 | `pr resolve-url` | fix-issue Step 4.4 URL validation and recovery | 2 to 4 calls on the unhappy path only | every fix run (happy path: no call) | Low | S |
| 6 | `foreman artifact write` | the artifact writes repeated in fix-issue 4.2 and 4.4 and other skills | 1 call per write | each Foreman run, twice | Low | S |
| 7 | `release spend` | reading spend numbers out of the compare job log by `sed`/`grep` | 3 to 5 calls per release gate | every release PR | Medium: the log format is not an interface | M |
| 8 | `queue close` wrapper for the closing note and board status | the closing recipe in every role | 1 to 2 calls per row | every row | Low, but it couples the CLI to `rig` | S |

**Share of spend that is not judgment.** Estimate: 40 to 60% of the model turns in the seats measured, **low confidence**. Method: shell calls are 75% of tool calls in `ensemble-factory` (1328 of 1771); not all of those are recipes (reading a file with `sed -n` or running the test suite is judgment-adjacent), so the lower half of the range discounts them. This is a share of turns, not of tokens: tokens per turn differ, and section 1 explains why they cannot be split by step. It is not a measurement of what fraction of cost the verbs would remove.

## 5. What this change builds and the saving, measured

Built: `ensemble review snapshot` (`packages/development/lib/engine/verbs/review-snapshot.js`, group `review`, 7 tests in `engine-review-snapshot.test.js`).

- JSON `data`: `DEFAULT_BRANCH`, `BASE_SHA`, `HEAD_SHA`, `SNAPSHOT_HEAD`, `REVIEWED_TREE_SHA`, `SYNTHETIC`. Exit code `0` for a snapshot, `1` (REFUSED, `NO_MERGE_BASE`) when there is no merge base with the default branch, `5` (UNAVAILABLE, `GIT_UNAVAILABLE`) when git itself fails, so "refused" and "failed" differ.
- Idempotent: the same tree and parent give the same SHA (fixed author, committer and date, fixed message) and a repeated run adds no new object. It writes git objects only: the real index, working tree, branches and stash are untouched (tested), and the temporary index lives inside `.git` and is removed.
- Same decisions as the prose, with one named difference: the prose ran `workflow.merge-base` through the toolchain adapter; the verb runs `git merge-base HEAD <default>` itself and, if the local branch does not exist, `origin/<default>`. The plain-git adapter runs the same `git merge-base <refA> <refB>`, so the answer is unchanged; the fallback to `origin/` is new and only turns a missing local default branch from a halt into a success.
- The prose got shorter and calls the verb in both places that built a snapshot (before the review and after the batch fix).

Before and after, words the model loads (the budget ratchet's metric):

| Flow | Before | After | Change |
|---|---|---|---|
| `ensemble-fix-issue` phase 4 reference | 1244 | 1184 | -60 (-4.8%) |
| `ensemble-fix-issue` as the ratchet counts it (SKILL.md plus 4 references) | 2704 | 2643 | -61 (-2.3%) |

The word saving is small, and it is the real number. The larger part of the saving is turns: each fix run no longer spends about ten model turns on `git` calls to build the snapshot (five, twice). Tokens before and after are **not measured**: no run of the fix workflow has been replayed with and without the verb, and section 1 shows the per-step split is not available from the data. A claim of tokens saved would be an estimate, so none is made.

The ratchet baseline for `ensemble-fix-issue` was lowered to 2643 so the saving cannot be given back.

## 6. Handing over the rest

Each of candidates 2 to 8 in the table is written so it can become its own issue: the "Replaces" column names the prose, the "Risk" column names what a test must pin. Suggested order, by turns saved times frequency and then by risk: 3, 5, 6 (small, low risk), then 2 and 4 (large saving, security-relevant, need their own TRDs), then 7 and 8. No issue has been filed; the owner decides what to queue.

Two things the owner should decide first, because they change the ranking:

1. **Where the dark-factory roles live.** The largest pool of recipe prose (candidates 2, 3, 4, 7, 8) is in role files outside this repository, so a verb here only saves turns once the role calls it. Moving the role text into this repository (or a package) would let the same change cut the prose and add the verb, and let the roles join the word-budget ratchet.
2. **Attribution data.** Writing a span mark when a skill starts and ends (the lifecycle report's span ledger already does this for one flow) would let a later analysis give tokens per skill instead of turns per seat.
