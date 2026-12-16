# detect-stack: Framework

Detail for the `detect-stack` framework section; the summary and when to read this file are in [SKILL.md](../SKILL.md).

```bash
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=framework
```

## Detection signals

| Signal | Weight | What is checked |
|--------|--------|-----------------|
| Package manager | 10 | `package.json` dependencies (dev dependencies count), `Gemfile` gems, `mix.exs` dependencies, `*.csproj` PackageReferences and SDKs |
| Files | 7 to 9 | Framework config and layout files. Required files count double, optional files once. Wildcards such as `*.csproj` are supported |
| Imports | 7 to 8 | Regex patterns over source files (up to 20 files; `node_modules`, `dist`, `build`, `vendor` ignored) |
| Boost factors | x1.2 to x1.6 | Strong indicators multiply the confidence |

Some package signals need more than one match: NestJS and Phoenix require 2 (`minMatches`), the others 1.

What each framework looks for:

```text
NestJS    @nestjs/core, @nestjs/common in package.json; nest-cli.json exists;
          @Module and @Controller decorators in .ts files
React     react, react-dom in package.json; .jsx or .tsx files exist;
          useState or useEffect, createRoot in code
Phoenix   {:phoenix, in mix.exs; config/config.exs exists;
          Phoenix.Endpoint, Phoenix.Router in .ex files
Rails     gem 'rails' in Gemfile; config/application.rb exists;
          Rails.application, ActiveRecord::Base in code
.NET      Microsoft.AspNetCore in .csproj; Program.cs exists;
          [ApiController] in .cs files, using Microsoft.AspNetCore
Blazor    Microsoft.AspNetCore.Components in .csproj; .razor files exist;
          @page directive in .razor files, ComponentBase in code
```

Boost factors (multiplied together when present): NestJS `nest-cli.json` x1.5, `@Module(` x1.3, `@Controller(` x1.2; React JSX/TSX files x1.4, `useState`/`useEffect` x1.3, `createRoot` x1.2; Phoenix `Phoenix.Endpoint` x1.5, `Phoenix.Router` x1.3, `Phoenix.LiveView` x1.4; Rails `config/application.rb` x1.5, `config/routes.rb` x1.3, `ActiveRecord::Base` x1.2; .NET `Program.cs` x1.4, `[ApiController]` x1.3, `Microsoft.EntityFrameworkCore` x1.2; Blazor `.razor` files x1.6, `@page` x1.4, `ComponentBase` x1.3.

## Confidence

```text
confidence = sum(matches x weight) / (3 x sum of the framework's signal weights) x boost factors
```

A framework is reported when its confidence reaches the threshold of **0.8**, and at most 3 candidates are returned (the primary plus two alternates). Confidence is not capped at 1.0: matches beyond the assumed 3 per signal and boost factors can push it above 1.

| Confidence | Interpretation |
|------------|----------------|
| 0.9 and above | Very high |
| 0.8 to 0.9 | High |
| 0.6 to 0.8 | Medium (below the threshold, so not reported; visible in `all_results`) |
| below 0.6 | Low |

## Overrides and edge cases

- `--framework=<name>` skips detection and returns that framework with confidence 1.0 and `manual_override: true`. An unknown name is an error that lists the valid ones.
- Nothing detected: `primary: null`, `confidence: 0`, `results: []`.
- Monorepos: several frameworks can pass the threshold. The first is `primary`; the rest are in `results` after it.

```json
{ "axis": "framework", "detected": true, "primary": "react", "confidence": 2.36, "threshold": 0.8,
  "results": [ { "name": "react" }, { "name": "nestjs" } ] }
```

## Performance

Imports are sampled from at most 20 files and each boost check searches at most 10. Common build and dependency directories are ignored. Detection of a typical project takes well under a second.

## Loading the matching skill

```javascript
const { detect } = require('./.codex/skills/detect-stack/detect-stack');

async function frameworkSkillPath(projectRoot) {
  const result = await detect('framework', projectRoot);
  if (!result.detected) {
    return null; // ask the user, or pass --framework
  }
  if (result.confidence < 0.9) {
    console.warn(`Medium confidence for ${result.primary}; alternates: ${result.results.slice(1).map(r => r.name)}`);
  }
  return `skills/${result.primary}/SKILL.md`;
}
```
