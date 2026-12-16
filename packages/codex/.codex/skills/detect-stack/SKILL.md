---
name: detect-stack
description: Detect a project's framework, test runner, infrastructure tooling and cloud provider with weighted multi-signal confidence scoring, so the matching technology skills (react, jest, helm, aws, ...) can be loaded. Use at task start, before writing framework, test, infrastructure or cloud code.
---

# detect-stack

Detect a project's technology stack in one call: its **framework**, **test runner**, **infrastructure tooling** and **cloud provider**. Every answer carries a confidence score and the signals behind it, and names the skill to load next.

## Quick Reference

**When to use**: at task start, before loading framework, test, infrastructure or cloud skills, or whenever you need to know which technology a project uses.

| Axis | Question it answers | Detector names |
|------|---------------------|----------------|
| `framework` | Which application framework? | `nestjs`, `react`, `phoenix`, `rails`, `dotnet`, `blazor` |
| `test` | Which test runner(s)? | `jest`, `pytest`, `rspec`, `xunit`, `exunit` |
| `tooling` | Which infrastructure tooling? | `helm`, `kubernetes`, `kustomize`, `argocd`, `flyio` |
| `cloud` | Which cloud provider? | `aws`, `gcp`, `azure` |

Detector names are skill names: load `skills/<name>/SKILL.md` for the detected name. Exceptions: `kustomize` is covered by the `kubernetes` skill, and `argocd`, `gcp` and `azure` have no dedicated skill (use cloud-agnostic guidance).

## Usage

### CLI

```bash
node .codex/skills/detect-stack/detect-stack.js [project-path] --axis=<axis> [options]
```

`project-path` defaults to the current directory. `--axis` is one of `framework`, `test`, `tooling`, `cloud` or `all` (the default).

| Option | Applies to | Meaning |
|--------|------------|---------|
| `--axis=<axis>` | all | Axis to run (`--axis <axis>` also works) |
| `--framework=<name>` | framework | Manual override, skips detection (`nestjs`, `react`, `phoenix`, `rails`, `dotnet`, `blazor`) |
| `--provider=<name>` | cloud | Manual override (`aws`, `gcp`, `azure`) |
| `--tools=<a,b>` | tooling | Only evaluate these tools |
| `--min-confidence=<n>` | tooling, cloud | Detection threshold, `0 < n <= 1` (default 0.7) |
| `-h`, `--help` | all | Print usage |

Exit codes: `0` something detected, `1` nothing detected (JSON is still printed), `2` usage or runtime error (message on stderr, nothing on stdout). Errors are: unknown axes, options, override names and tool names, a bad `--min-confidence` value, a project path that is not a directory, and an unreadable or invalid patterns file. The API rejects with the same messages.

```bash
node .codex/skills/detect-stack/detect-stack.js --axis=framework .          # framework of the current directory
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=test
node .codex/skills/detect-stack/detect-stack.js --axis=tooling --tools=helm,kubernetes .
node .codex/skills/detect-stack/detect-stack.js --axis=cloud --provider=aws .
node .codex/skills/detect-stack/detect-stack.js .                           # every axis at once
```

### JavaScript API

```javascript
const { detect } = require('./.codex/skills/detect-stack/detect-stack');

const framework = await detect('framework', '/path/to/project');
console.log(framework.primary);      // "react"
console.log(framework.confidence);   // 2.36
console.log(framework.results);      // detected candidates, best first

const tooling = await detect('tooling', '/path/to/project', { tools: ['helm'], minimumConfidence: 0.8 });
const everything = await detect('all', '/path/to/project');
```

Options mirror the CLI flags: `framework`, `skipDetection` (framework), `provider` (cloud), `tools` and `useCache` (tooling), `minimumConfidence` (tooling, cloud).

## Output envelope

Every axis prints the same JSON shape:

```jsonc
{
  "axis": "tooling",
  "detected": true,
  "primary": "helm",
  "confidence": 0.89,
  "threshold": 0.7,
  "results": [
    {
      "name": "helm",
      "display_name": "Helm",
      "confidence": 0.89,
      "signals": { "chart_yaml": true, "values_yaml": true, "templates_dir": true, "cli": false, "config": false },
      "signal_count": 3,
      "description": "Kubernetes package manager",   // tooling-specific, see below
      "high_confidence": false                        // tooling-specific, see below
    }
  ],
  "all_results": [
    // the same entry shape for helm, kubernetes, kustomize, argocd and flyio, best first
  ]
}
```

| Field | Meaning |
|-------|---------|
| `axis` | The axis that produced the result |
| `detected` | `true` when `results` is not empty |
| `primary` | `results[0].name`, or `null` when nothing was detected |
| `confidence` | Confidence of `primary`, `0` when nothing was detected |
| `threshold` | Minimum confidence to appear in `results`. `null` on the `test` axis, where any signal counts |
| `results` | Candidates that meet the axis's detection rule, best first |
| `all_results` | Every candidate evaluated, best first, including those below the threshold or with no signal. Use it to see how close a miss was |

Every entry of `results` and `all_results`:

| Field | Meaning |
|-------|---------|
| `name` | Detector name (`react`, `jest`, `helm`, `aws`, ...), the same as the skill name |
| `display_name` | Human-readable name (`React`, `Jest`, `Helm`, `Amazon Web Services (AWS)`) |
| `confidence` | Score for this candidate (the formula is in the axis file under `references/`) |
| `signals` | Signal name to boolean: which evidence was found |
| `signal_count` | Number of `true` signals |

Axis-specific entry fields:

| Axis | Extra fields |
|------|--------------|
| `framework` | `details`: per fired signal `{ matches, weight, score }` |
| `test` | `language`, `version`, `config_files`, `test_directory`, `test_pattern` |
| `tooling` | `description`, `high_confidence` (a signal of weight 0.7 or more fired) |
| `cloud` | none |

Optional top-level flags: `manual_override: true` (an override flag was applied; the single result has confidence 1 and empty `signals`), `skipped: true` (framework `skipDetection`), `message` (test axis, nothing detected).

`--axis=all` prints `{ "axis": "all", "detected": <any axis detected>, "axes": { "framework": {...}, "test": {...}, "tooling": {...}, "cloud": {...} } }`, each value being a full envelope.

Parsing with `jq`:

```bash
node .codex/skills/detect-stack/detect-stack.js --axis=cloud . | jq -r '.primary'               # aws, gcp, azure or null
node .codex/skills/detect-stack/detect-stack.js --axis=tooling . | jq -r '.results[].name'      # every detected tool
node .codex/skills/detect-stack/detect-stack.js --axis=test . | jq -r '.results[0].version'     # version of the primary runner
```

## Framework

Multi-signal detection with confidence scoring for six frameworks: NestJS, React, Phoenix, Rails, .NET / ASP.NET Core and Blazor. Run it before loading a framework skill.

Full detail: `references/framework.md`. Read it to interpret a framework result, its signals and confidence formula, overrides and edge cases, or to load the matching framework skill.

## Test runners

Identify which test runner(s) a project uses by examining package manifests (`package.json`, `requirements.txt`, `Gemfile`, `*.csproj`, `mix.exs`), test configuration files, and directory structure and naming conventions. Agents such as `deep-debugger` run it before generating or executing tests, then load the matching test skill (`jest`, `pytest`, `rspec`, `xunit`, `exunit`).

Full detail: `references/test-runners.md`. Read it to interpret a test-runner result, the supported runners and confidence, or how to use the result.

## Tooling

Automatic detection of infrastructure and DevOps tooling by multi-signal analysis: **Helm** (Kubernetes package manager), **Kubernetes** (container orchestration), **Kustomize** (configuration customization), **ArgoCD** (GitOps delivery) and **Fly.io** (platform as a service).

Full detail: `references/tooling.md`. Read it to interpret a tooling result, its signals and confidence, usage examples and troubleshooting.

## Cloud providers

Auto-detect AWS, GCP or Azure usage by multi-signal analysis of Terraform, package manifests, config files, CLI scripts and Dockerfiles.

Full detail: `references/cloud-providers.md`. Read it to interpret a cloud result, its signals and confidence, usage, common issues and best practices.

## Configuration

Detection rules live in `patterns/<axis>.json` (weights, thresholds and signals per detector).

Full detail: `references/configuration.md`. Read it before adding a detector or changing patterns, weights or thresholds.

## Dependencies

- Node.js 18 or later.
- No npm dependency: file matching uses the bundled `glob.js`.
- Other plugins that use this skill (`ensemble-infrastructure`, `ensemble-quality`) need `ensemble-core` installed, because the detectors live here. See their READMEs.

## See Also

- [REFERENCE.md](./REFERENCE.md) - full CLI and API reference, per-axis internals, inherited limitations, migration from the four former detector skills
- [patterns/](./patterns) - detection patterns, weights and thresholds
- `skills/react`, `skills/jest`, `skills/helm`, `skills/aws` - examples of skills selected by detector names
