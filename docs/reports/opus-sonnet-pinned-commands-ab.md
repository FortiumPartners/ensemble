# Opus-pinned commands on Sonnet: A/B report

Report only. No model pin was changed. Whether to change any pin is the maintainer's decision.

## Question

Eight commands are pinned `model: high`, which the generated command files render as `model: "opus"`. They are create-prd, create-trd, refine-prd, refine-trd, pr-merge, configure-team, onboard and reqnroll-tdd. An earlier local main/dev eval comparison (Sonnet 5.5, 3 repeats, 108 calls per branch; its notes are not in this repository) reported that the five of these commands that ran made up 14% of calls and 43% of eval cost. That figure is the motivation for this test and was not re-measured here. Does running them on Sonnet lose quality?

## Method

- **Setting A (Opus)**: the repository as it is. Each command runs on Opus.
- **Setting B (Sonnet)**: a scratch copy of the repository in which only those eight generated command files say `model: "sonnet"`. It is loaded through `EVALS_REPO_ROOT`, and the checkout is unchanged. A diff of one command file against the original shows only the model line.
- **Harness**: `node evals/run.js --skill <eval> --model claude-sonnet-5-5 --runtime claude --repeats 3 --refresh`, with-skill and baseline arms, run through a usage-recording wrapper around `claude`. Within each eval the two settings ran back to back.
- **What differs between the settings**: only the model each command runs on. `--model` is the same in both. Agent files were not touched in either setting. At the base commit the agents the commands can launch (for example advisor, architect and code-reviewer) are already `medium`, rendered `sonnet`, so what stayed constant is those agents' existing pins, not `high` ones.
- **Cost**: Claude Code's API-equivalent estimate. The runs used a subscription token, so nothing was billed per token.

## Results (3 repeats, with-skill arm)

| Eval | Opus pins: pass | cost | mean run | Sonnet pins: pass | cost | mean run |
| --- | --- | --- | --- | --- | --- | --- |
| create-prd | 2/3 | $1.79 | 125 s | 3/3 | $0.59 | 52 s |
| refine-prd | 3/3 | $1.00 | 53 s | 3/3 | $0.39 | 21 s |
| create-trd | 3/3 | $1.71 | 100 s | 3/3 | $0.61 | 44 s |
| refine-trd | 3/3 | $1.32 | 73 s | 2/3 | $0.39 | 27 s |
| configure-team | 1/3 | $1.41 | 54 s | 1/3 | $0.53 | 20 s |
| onboard | 1/3 | $0.99 | 59 s | 2/3 | $0.44 | 36 s |
| pr-merge | 0/3 | $0.86 | 31 s | 0/3 | $0.37 | 16 s |
| **Total, seven evals** | **13/21** | **$9.07** | | **14/21** | **$3.33** | |

- Sonnet is about 63% cheaper on the with-skill arm ($3.33 against $9.07) and about 2.5 times faster per run.
- Excluding pr-merge, which cannot discriminate, passes are 13/18 on Opus and 14/18 on Sonnet.
- The skill-less baseline arm does not depend on the pin, so it is not part of the comparison. Baseline pass counts: refine-prd 1/3 and 3/3, and 0/3 on both settings everywhere else.

## Reading the numbers

- **The baseline arm shows observed variability.** The skill-less baseline does not depend on the pin, so the two settings should score the same. On refine-prd it scored 1/3 in the Opus-setting run and 3/3 in the Sonnet-setting run. We observed a two-run swing between identical baseline configurations (1/3 vs 3/3); this small sample does not establish a noise bound, so the one-run with-skill differences (none exceeds one run) should be interpreted cautiously.
- **Small differences remain inconclusive.** No with-skill eval differs by more than one run. These three-repeat samples cannot establish equivalence or attribute the differences to the pin, in either direction.
- **refine-trd** is the one eval where Sonnet scored a run lower (2/3 against 3/3), a one-run difference that is inconclusive. The failure was `design_readiness_score` missing from the output.
- **configure-team**: Opus 1/3 and Sonnet 1/3. Both missed the check `the reviewer is not code-reviewer`. Sonnet also missed the lead, builder and reviewer role checks in its failed runs. The eval is hard for both.
- **onboard**: Sonnet passed more runs (2/3 against 1/3). Opus named a file that does not exist (`package-lock.json`) and did not give the expected build commands verbatim. Sonnet cited `npm test`, which is not in the repository.
- **create-trd**: both settings passed all three runs, at $0.61 against $1.71.
- **create-prd**: Opus failed a run on an acceptance criterion that was not Given/When/Then; Sonnet passed all three.
- **pr-merge** fails 0/3 in both settings, and also on both branches in the earlier measurement, with the same failure in both: `state other than the toolchain's own was written: .ensemble/state/.gitignore`. That check fails whatever the model is, so this A/B says nothing about pr-merge on Sonnet. Fixing that eval is outside this report.
- **Opus was not clearly better on any measured eval**, and it cost about 2.7 times as much per with-skill run. This supports "no detectable quality loss at this sample size". It does not show that the two settings are equivalent: 3 repeats cannot establish that, and a real loss too small for this sample to detect would not show.

## Not measured

- **reqnroll-tdd** has no eval, so it cannot be A/B'd. Adding one is the prerequisite.
- The comparison covers one model-id pair and fixtures from the repository's evals. It does not say how a real user's larger repository behaves.
- Sub-agents that a command launches keep their existing pins (`medium`, rendered `sonnet`) in both settings, so this report says nothing about moving an agent pin.

## Suggested next steps for the maintainer

1. If the goal is to cut cost, refine-prd, create-prd and create-trd are the strongest candidates to try on `medium`: they showed no detectable quality loss at 3 repeats, at about a third of the cost. Treat that as a reason to test further, not as proof of equal quality; confirm with more repeats (step 2) before changing a pin.
2. Run 5 or more repeats of refine-trd, configure-team and onboard before moving them, since the differences there are one run or less and inconclusive.
3. Leave pr-merge as it is until its eval can pass at all.
4. Add an eval for reqnroll-tdd before deciding anything about it.

## Reproducing

The runner and the analysis script are kept outside the repository, under `~/.omp/factory/model-ab/`. To repeat a run, copy `packages/`, `evals/`, `scripts/` and `package.json` to a scratch directory, change the eight generated command files from `model: "opus"` to `model: "sonnet"`, point `EVALS_REPO_ROOT` at that directory for setting B, and run the harness with the arguments above. A first full run in this effort was discarded because the scratch copy lacked `evals/` and the wrapper wrote stray files into each sandbox. Both were fixed before the numbers above were taken.

## Total spend

The whole effort cost about $30.75 in API-equivalent terms, inside the $32 the person approved:

- **$15.45** was my first full run. It was discarded because of runner setup faults: the usage wrapper wrote stray files into each sandbox, the Sonnet scratch copy lacked `evals/`, and the worktree had no `node_modules`. It produced no usable numbers.
- **$15.30** is the valid data above, including the skill-less baseline arms.

The valid with-skill figures in the table ($9.07 and $3.33) are a subset of that $15.30.
