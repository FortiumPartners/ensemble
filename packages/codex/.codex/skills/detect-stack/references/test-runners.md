# detect-stack: Test runners

Detail for the `detect-stack` test runners section; the summary and when to read this file are in [SKILL.md](../SKILL.md).

```bash
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=test
DEBUG=true node .codex/skills/detect-stack/detect-stack.js . --axis=test    # diagnostics on stderr
```

Test-axis entries add these fields to the common ones:

```json
{
  "name": "jest",
  "display_name": "Jest",
  "language": "JavaScript/TypeScript",
  "confidence": 0.95,
  "signals": { "configFile": true, "packageDependency": true, "testDirectory": true, "testFiles": true },
  "signal_count": 4,
  "version": "29.7.0",
  "config_files": ["jest.config.js"],
  "test_directory": "tests",
  "test_pattern": "**/*.test.js"
}
```

## Supported runners

| Runner | Config files | Dependency indicators (file) | Test directories | Test files |
|--------|--------------|------------------------------|------------------|------------|
| Jest (JavaScript/TypeScript) | `jest.config.js`, `.ts`, `.mjs`, `.cjs`, `.json` | `jest`, `@types/jest`, `ts-jest`, `babel-jest` (`package.json`) | `tests`, `test`, `__tests__`, `src/__tests__` | `*.test.*`, `*.spec.*` (js, ts, jsx, tsx), `__tests__/**` |
| pytest (Python) | `pytest.ini`, `pyproject.toml`, `setup.cfg`, `tox.ini` | `pytest`, `pytest-cov`, `pytest-mock`, `pytest-asyncio` (`requirements.txt`, `requirements-dev.txt`, `pyproject.toml`, `setup.py`) | `tests`, `test` | `test_*.py`, `*_test.py`, `tests/**/*.py` |
| RSpec (Ruby) | `.rspec`, `spec/spec_helper.rb`, `spec/rails_helper.rb` | `rspec`, `rspec-core`, `rspec-rails`, `rspec-mocks` (`Gemfile`, `Gemfile.lock`) | `spec` | `*_spec.rb`, `spec/**/*.rb` |
| xUnit (C#/.NET) | `xunit.runner.json` | `xunit`, `xunit.runner.visualstudio`, `Microsoft.NET.Test.Sdk`, `xunit.core` (`*.csproj`, `*.sln`) | `Tests`, `Test`, `tests`, `test` | `*Tests.cs`, `*Test.cs`, `Tests/**/*.cs` |
| ExUnit (Elixir) | `test/test_helper.exs`, `mix.exs` | `ex_unit`, `{:ex_unit`, `ExUnit` (`mix.exs`, `mix.lock`) | `test` | `test/**/*_test.exs`, `**/*_test.exs` |

## Confidence

Per runner, summed and capped at 1.0:

| Signal | Weight | Counted |
|--------|--------|---------|
| Config file present | +0.4 | first config file found only |
| Package dependency found | +0.3 | `version` is extracted when the file format allows it, otherwise `"unknown"` |
| Test directory exists | +0.2 | first directory found only |
| Test files found | +0.1 | any file matching a test pattern; `test_pattern` is the runner's first pattern |

There is no minimum threshold on this axis: every runner with confidence above 0 is reported, best first, so `results` can hold several entries (for example Jest and pytest in a monorepo). A bare `test/` directory alone gives pytest, xUnit and ExUnit 0.2 each. Pick `primary`, or compare `confidence`.

## Using the result

1. Run the test axis for the project path.
2. Read `primary` (and `results[0].version`).
3. Load the matching skill (`skills/<primary>/SKILL.md`: `jest`, `pytest`, `rspec`, `xunit` or `exunit`).
4. Generate or execute tests with that skill's patterns.

When nothing is detected, `results` is empty and `message` reads `No test framework detected. Please specify framework manually.`
