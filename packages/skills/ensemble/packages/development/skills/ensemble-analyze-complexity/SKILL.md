---
name: ensemble-analyze-complexity
description: "Score work complexity and choose an adaptive Ensemble planning route"
disable-model-invocation: true
model: "sonnet"
metadata:
  version: "1.1.0"
  category: planning
---

Analyze a user or Foreman work item before planning starts. Normalize input,
redact likely secrets in audit text, and compute deterministic complexity
scores for scope size, dependencies, and risk factors from READABLE signals
only: the description text, the paths it names resolved against the git
repository (existence, size, package span, import fan-in), and bead metadata
when --bead is given. Team size is not readable and is never scored; it and
every other unavailable input is reported under Missing Inputs. Map the final
score to Simple/Medium/Complex planning depth, apply explicit overrides, and
disclose the selected route before invoking or instructing downstream
Ensemble commands.

## Constraints

- This command is opt-in; existing direct commands keep their current behavior.
- Do not infer a missing Foreman subject from repository files, git history, or prior PRDs.
- Print score, selected route, confidence, and rationale before downstream route side effects.
- Only route override values simple, medium, and complex are accepted.
- Preserve original subject/description for downstream command handoff; redact only rationale/audit output.
- When FOREMAN_ARTIFACT_PATH is set, write the human report exactly there and write a sidecar named with the same basename plus .classification.json.
- Foreman mode: `--foreman` or non-empty env FOREMAN_TASK_TITLE; same grants as the flag; CI/ENSEMBLE_NON_INTERACTIVE never imply it; `--foreman` below means it.

## Capabilities

**Required:** tracker.show

## Arguments

- **`description`** (string, optional): Work description to classify before planning begins
- **`bead`** (string, optional): Classify a bead (read via `node "$TOOLCHAIN_CLI" run tracker.show --arg id=<bead-id> --json`) instead of free text; its type and dependency counts become cited signals, and its priority and labels are cited but not scored
- **`route`** (string, optional): Override selected route; valid values are simple, medium, complex
- **`no-adaptive-planning`** (boolean, optional, default: `false`): Skip adaptive classification for this invocation
- **`foreman`** (boolean, optional, default: `false`): Use FOREMAN_TASK_TITLE and FOREMAN_TASK_DESCRIPTION as the subject/description and write Foreman artifacts when configured

## Workflow

### Phase 1: Input Normalization

#### Step 1.1: Resolve subject and description

If --bead <id> is present: resolve TOOLCHAIN_CLI (RELATIVE_PATH packages/development/lib/toolchain-cli.js) per the tool-path-resolution skill (packages/development/skills/tool-path-resolution/SKILL.md). Run: node "$TOOLCHAIN_CLI" preflight --require tracker.show [add --non-interactive when --foreman is present] --json; on a non-ok result print the error and HALT before complexity-analyzer.js reads the bead. This command has no side-effecting write and so never calls confirm-status/confirm-record.
Resolve COMPLEXITY_ANALYZER per the tool-path-resolution skill (packages/development/skills/tool-path-resolution/SKILL.md) for packages/development/lib/complexity-analyzer.js. If none of the 4 tiers resolve OR 'which node' fails: print 'ERROR: Node.js and the complexity analyzer (lib/complexity-analyzer.js) are required for deterministic complexity scoring. Ensure Node.js is installed and the Ensemble plugin bundle is present (`ensemble-development` under Claude Code, `@sunstone-partners/ensemble-pi` under Pi/OMP, `ensemble-codex` under Codex).' and exit 1.
Run node "$COMPLEXITY_ANALYZER" analyze with the provided arguments (add --foreman in Foreman mode). For --bead <id>, complexity-analyzer.js itself reads the bead via the tracker.show capability (packages/development/lib/toolchain/runner.js), never invoking a tracker binary directly from this command's prose.
If --foreman is present, read FOREMAN_TASK_TITLE as the subject and FOREMAN_TASK_DESCRIPTION as the description.
If no subject or description exists, print the missing-subject error and stop before creating any downstream artifact.

#### Step 1.2: Resolve adaptive planning controls

Apply --no-adaptive-planning first. If absent, read Ensemble config files for adaptive_planning.enabled.
When disabled, print that adaptive planning was skipped and leave existing direct command behavior unchanged.

### Phase 2: Complexity Scoring

#### Step 2.1: Redact audit text

Redact likely secrets such as API keys, tokens, passwords, and bearer tokens before rationale or report output.
Preserve the original subject and description for downstream route payloads.

#### Step 2.2: Score required dimensions

Compute numeric and qualitative scores for scope size, dependencies, and risk factors.
Resolve named paths against the repository; cite each repository or bead fact in the rationale.
Never guess an input that is not readable: list it under Missing Inputs instead.

#### Step 2.3: Map score to route

Use inclusive score bands: 1-3 Simple, 4-6 Medium, 7-10 Complex.
Simple points to /ensemble:fix-issue, Medium points to PRD/TRD planning then stops, and Complex includes PRD/TRD refinement gates then stops before implementation.

#### Step 2.4: Confidence and fallback handling

Mark confidence low when fewer than two dimensions have scoreable evidence.
If AI output is malformed, use deterministic heuristic fallback only when enough structural detail exists; otherwise halt with no side effects.
In low-confidence Foreman mode, select a safer higher-depth plausible route and record missing details.

### Phase 3: Route Selection and Disclosure

#### Step 3.1: Apply route override

Accept only --route simple, --route medium, or --route complex.
Preserve the recommended route and record the selected override source.
Reject any other override value with valid choices listed and no route side effects.

#### Step 3.2: Print pre-planning disclosure

Print score, route, confidence, override status, dimension detail, rationale, and missing inputs before downstream dispatch text.
When the analyzer reports needsConfirmation (interactive, low confidence, not recognisably small), print its confirmationReason and request clarification or explicit confirmation before route execution.

#### Step 3.3: Emit Foreman artifacts

When --foreman and FOREMAN_ARTIFACT_PATH are set, write the human-readable phase report to exactly FOREMAN_ARTIFACT_PATH and a JSON sidecar named <basename>.classification.json next to it.

### Phase 4: Downstream Route Contract

#### Step 4.1: Simple route

Invoke or instruct /ensemble:fix-issue with the original non-redacted work description.

#### Step 4.2: Medium route

Invoke or instruct /ensemble:create-prd followed by /ensemble:create-trd, then stop before implementation until explicit approval.

#### Step 4.3: Complex route

Invoke or instruct /ensemble:create-prd, /ensemble:refine-prd, /ensemble:create-trd, and /ensemble:refine-trd, then stop before implementation until explicit approval.

## Expected Output

**Format:** Complexity disclosure and optional Foreman artifacts

**Structure:**

- **Score disclosure**: Score, selected route, recommended route, confidence, override state, and rationale
- **Route plan**: Downstream Ensemble command sequence and approval stop state
- **Foreman classification sidecar**: Machine-readable JSON written adjacent to FOREMAN_ARTIFACT_PATH in Foreman mode

## Expected Input

```yaml
format: Work description or Foreman task metadata
sections:
  - name: Work item
    required: true
    description: Free-text subject/description from command args or Foreman metadata
```
