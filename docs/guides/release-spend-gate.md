# Release spend gate

`scripts/release-spend-gate.js` compares two JSON reports without contacting a model provider. Reports are schema version 2 and must include provenance (`releaseVersion`, source commit, and eval configuration), a positive `recordCount`, `totalCostUsd`, and a `modelUsage` map whose entries contain measured cost plus input, output, cache-creation, and cache-read tokens. The report builder rejects empty, incomplete, zero-cost, or token-less eval records.

The default noise floor is the greater of `$1.00` and 5% of the previous release total. An increase above that floor emits `approval_required=true`; the release workflow routes that result to the `release-spend-approval` GitHub environment. A decrease or an increase within the floor does not require approval.

The reusable `.github/workflows/release-spend.yml` is required by both `release.yml` (tag releases) and `release-gate.yml` (the dev-to-main release PR). The paid loop runs only in the release-PR workflow, once per PR push when its cache misses, over the fixed 18-eval set named in `EVAL_CONFIG`, with a default `$30` cap (`max_usd`). When the previous release's baseline has to be re-measured (the first gated release, or any release that changed `evals/`), a second historical loop runs in the same job and the cap is `$40` (`bootstrap_max_usd`). A precheck runs before any paid call: a dry run must resolve exactly the 18 named evals, and the required spend (one loop, or two when a bootstrap is needed, at the per-loop cost recorded next to the list) must fit the cap that applies, or the job refuses to start. The per-loop cost is the main-branch measurement ($17.91, rounded to 18), not a live estimate, so update it together with the eval list. The tag workflow downloads that completed report instead of running a second paid eval. It runs before the release job, so an increase holds at the `release-spend-approval` environment. The workflow has no standalone paid dispatch. Set `run_paid_eval` only from the approved dev-to-main release PR call. The loop uses `CLAUDE_CODE_OAUTH_TOKEN` from GitHub Actions secrets; the token is passed to the process but never written to a report or repository file. `EVALS_CLAUDE_BIN` may point to a wrapper that records usage JSONL, as in the local measurement workflow.

The fixed set is `act-local-ci`, `detect-stack`, `ensemble-analyze-complexity`, `ensemble-beads-build`, `ensemble-beads-build-wave`, `ensemble-create-prd`, `ensemble-create-trd`, `ensemble-fix-issue`, `ensemble-implement-bead`, `ensemble-implement-trd-tasks`, `ensemble-new-feature`, `ensemble-pr-merge`, `ensemble-refine-prd`, `ensemble-refine-trd`, `jira`, `pr-review-cycle`, `reqnroll`, and `tool-path-resolution`.

The release workflow publishes the current aggregate as a `release-spend.json` GitHub Release asset. Later release-PR/tag runs resolve the highest reachable prior `v*` tag and reuse that exact asset; a prior tag without the asset fails closed rather than becoming a spend decrease. If no prior published tag exists, the workflow records the measurement without comparison. The tag path never performs a second paid evaluation.

The gate compares cost and each model's token usage. The default noise floor is `$1.00` or 5% for cost, and 200,000 tokens or 5% for each token kind. These defaults remain configurable in the comparator and are intentionally conservative until a larger measurement history exists.

Repository configuration required before enabling the release workflows: add the `CLAUDE_CODE_OAUTH_TOKEN` Actions secret, and create the `release-spend-approval` environment with one or more required reviewers. The environment is only reached when the comparator reports an above-threshold increase.

Offline checks:

```sh
npx jest scripts/tests/release-spend-gate.test.js --runInBand
node scripts/release-spend-gate.js --baseline evals/baselines/release-spend.json --current evals/results/release-spend.json
```
