---
name: adapter-dotnet
description: Opt-in .NET `test-runner` and `package-runner` toolchain adapter. Loaded by the toolchain resolver, not invoked directly by name. Selected by `git config ensemble.dotnet.solution` or `.ensemble/toolchain.yaml`.
---

# .NET Adapter

A `test-runner` and `package-runner` toolchain adapter (`adapter: dotnet`) for .NET repositories.
A skill directory, not a command: the toolchain resolver loads `adapter.yaml` and runs its
capabilities through `packages/development/lib/toolchain/runner.js#runCapability`.

Backing tool: its own `run-test.js` (Node), which runs `dotnet test` and turns the TRX report into
`{success, passed, failed, skipped, total, duration, failures[]}`. It supports
Microsoft.Testing.Platform (`global.json` `"test": {"runner": "Microsoft.Testing.Platform"}`:
`--project`/`--solution`, `--report-trx`) and VSTest (positional target, `--logger trx`).

## Selecting it

It is never selected by default. Either:

- `git config ensemble.dotnet.solution src/App.slnx`, which selects it by detection in every
  worktree of the repository and names the solution for whole-suite runs; or
- `test-runner: dotnet` and `package-runner: dotnet` in `.ensemble/toolchain.yaml`. Without the
  git config key, a whole-suite run then tests the project or solution in the repository root.

Optional: `git config ensemble.dotnet.suite-filter 'TestCategory!=Integration'` filters
whole-suite runs.

## Vocabulary

- `test-runner.run`: run tests at `file`. `.` runs the whole suite. A `.csproj`, `.sln`, `.slnx`
  or directory runs that target. Space-separated `*.cs` files run the classes named after the
  files, through their owning projects, or through the solution when they span several projects.
- `package-runner.run-script`: `script=test` runs the whole suite. Any other script fails.
- Binaries: `node`, `dotnet`
- Env: Windows profile and SDK variables (`SYSTEMROOT`, `USERPROFILE`, `LOCALAPPDATA`, `TEMP`,
  `DOTNET_ROOT`, `NUGET_PACKAGES` and others; see `adapter.yaml`)

## Known limits

- `package-runner.install` is not implemented (optional in the contract).
- `framework`, `config` and `coverage` inputs are ignored.
- A test file must be named after its test class: the filter is `FullyQualifiedName~<file name>`.
