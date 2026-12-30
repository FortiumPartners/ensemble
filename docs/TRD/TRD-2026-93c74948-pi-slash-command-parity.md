---
document_id: TRD-2026-93c74948
label: trd-pi-command-parity
prd_reference: docs/PRD/PRD-2026-93c74948-pi-slash-command-parity.md
version: 1.0.1
status: Draft
date: 2026-12-21
design_readiness_score: 4.0
kind: trd
Source-Issue: #617
Constitution compliance: passed
ensemble_implement_trd_beads:
  branch_name: feature/trd-2026-93c74948-pi-slash-command-parity
  use_proposed: true
  stacked_prs: false
---

# TRD-2026-93c74948: Pi Slash-Command Parity and a Skill-Free Command List

## Architecture Decision

### Findings that shape the design (verified in this repo and the installed Pi docs)

1. Pi names a prompt template after its file (`basename` minus `.md`); there is no frontmatter name override. The Pi generator already writes one prompt per Ensemble command as `prompts/ensemble-<cmd>.md`, and the self-contained `assessment` package ships `prompts/ensemble-assess.md`. A colon in a file name would not survive a Windows checkout or tarball extraction, so the Pi spelling of Claude's `/ensemble:<cmd>` is `/ensemble-<cmd>`. This is the one documented naming exception the PRD (REQ-001) allows for.
2. Pi registers every loaded skill as `/skill:<name>` whenever the user setting `enableSkillCommands` is true (the default). A package cannot hide one skill: `disable-model-invocation` only hides it from model selection, and `user-invocable: false` is ignored by Pi and OMP (already recorded in `command-skill-transformer.ts`).
3. Pi extensions can stack an autocomplete provider (`ctx.ui.addAutocompleteProvider`) and wrap the built-in one, so the extension can drop `skill:*` entries from the listing while a typed `/skill:<name>` still works. The filter can ship inside `ensemble-pi` itself through the `pi.extensions` manifest key (as `packages/pi-extension` does for its own extension), so it loads exactly when the skills it hides are installed and sits next to the manifest it reads.
4. What is actually missing today is therefore (a) any check that parity holds, including across self-contained packages, and (b) the list filter. Parity itself holds for all 40 current commands once the self-contained package is counted.

### Alternatives

- **A. Turn off `enableSkillCommands` in docs only.** Cheapest, but it is a per-user global setting that also removes `/skill:` commands for non-Ensemble skills, and nothing enforces it. Rejected.
- **B. Rename Pi prompts to `ensemble:<cmd>`.** Matches Claude exactly but breaks on Windows file systems and strands current users. Rejected.
- **C. (chosen) Keep `ensemble-<cmd>` as the Pi spelling, add a parity model that is tested against the sources, and hide skill entries with an autocomplete filter driven by a generated skill manifest.** Smallest change that makes both properties true and keeps them true.

Option C is also the foreman default.

## System Architecture

| Component | Responsibility | Source or generated |
|---|---|---|
| `packages/pi/src/command-parity.ts` | Pure functions: `claudeCommandSet()` reads `packages/*/commands/*.yaml` (skipping mirror packages and `metadata.visibility: hidden`), `piPromptSet()` reads `prompts/*.md` of `packages/pi` plus every self-contained package, `piNameOf(cmd)` maps `ensemble:<cmd>` to `ensemble-<cmd>` | hand-written source |
| `packages/pi/src/skill-manifest.ts` + generator step | Writes `packages/pi/skill-commands.json`: every skill the package ships and the command that fronts it, or `null` | hand-written source; the JSON is generated |
| `packages/pi/src/extension/skill-command-filter.ts` (built to `dist/extension/`, registered in `packages/pi/package.json` under `pi.extensions`) | Pure `filterSkillItems(items, hidden)` plus a default-exported `activate(pi)` that stacks an autocomplete provider dropping hidden `skill:` entries; reads `skill-commands.json` from its own package directory | hand-written source |
| Tests | `packages/pi/tests/command-parity.test.ts`, `skill-command-list.test.ts`; `packages/pi/tests/skill-command-filter.test.ts` | hand-written |

Data flow: sources (`commands/*.yaml`, skills) -> `npm run generate:pi` -> `prompts/`, `skills/`, `skill-commands.json` -> parity and manifest tests read the same sources independently -> at runtime the extension reads `skill-commands.json` (the file beside it in the same package, so no cross-package resolution) and filters the autocomplete list.

Error handling: if `skill-commands.json` cannot be resolved the filter does nothing and the extension stays silent (failing open keeps the command list usable). If Pi or OMP lacks `addAutocompleteProvider`, the filter is skipped, feature-detected, never thrown.

Constitution fit: the parity and filter rules are enforcement and verification, which Rule 8 allows in code; names, texts and docs stay in prompts and skills. Rule 6: the filter is tested through the extension's real `activate` entry point, not around it. Rule 7: each new test is proven to fail by breaking what it guards (TRD-003, TRD-007). No new dependency; no auth, PII, payments, upload or third-party integration, so no threat model.

## Reused Capabilities

None. No foundational TRD provides a Pi command-list capability.

## Master Task List

### PR 1: Command parity is a tested contract

**Shippable State:** A maintainer who adds a Claude command without a Pi counterpart, or removes one, sees `npm test` fail and name the command; today's 40 commands pass.

- [ ] **TRD-001** Build the parity model `command-parity.ts` (3h) [satisfies REQ-001] [satisfies REQ-003]
  - Validates PRD ACs: AC-001-1, AC-001-2, AC-003-1, AC-003-2
  - Implementation AC:
    - [ ] Given the repo sources, when `claudeCommandSet()` runs, then it returns every non-hidden command and none from mirror packages.
    - [ ] Given a self-contained package, when `piPromptSet()` runs, then its prompts are included.
- [ ] **TRD-001-TEST** Test the parity model (2h) [verifies TRD-001] [satisfies REQ-001] [depends: TRD-001]
  - Validates PRD ACs: AC-001-1, AC-001-2, AC-003-1, AC-003-2
  - Test AC:
    - [ ] Scenario: every Claude command has a Pi prompt -- Given the sources, When both sets are built, Then each `ensemble:<cmd>` has `ensemble-<cmd>`
    - [ ] Scenario: assess is covered -- Given the assessment package, When the Pi set is built, Then `ensemble-assess` is present
    - [ ] Scenario: hidden command is excluded from the Pi list -- Given a command with `visibility: hidden`, When the Pi list is read, Then it is not under `prompts/*.md`
    - [ ] Scenario: hidden command is not reported missing -- Given a hidden command, When parity is checked, Then no counterpart is required
- [ ] **TRD-002** Check each Pi prompt forwards its arguments to the same workflow (3h) [satisfies REQ-002] [depends: TRD-001]
  - Validates PRD ACs: AC-002-1, AC-002-2
  - Implementation AC:
    - [ ] Given a Pi prompt, when read, then it contains `$ARGUMENTS` and names the same skill as the Claude command's skill.
    - [ ] Given a dispatcher command, when read, then its subcommand keywords equal those of the YAML source.
- [ ] **TRD-002-TEST** Test argument and dispatcher equivalence (2h) [verifies TRD-002] [satisfies REQ-002] [depends: TRD-002]
  - Validates PRD ACs: AC-002-1, AC-002-2
  - Test AC:
    - [ ] Scenario: arguments reach the workflow -- Given `ensemble-fix-issue`, When its prompt is read, Then `$ARGUMENTS` is passed to the `ensemble-fix-issue` skill
    - [ ] Scenario: dispatcher keywords match -- Given `ensemble-feature`, When its keywords are compared with the source, Then they are equal
- [ ] **TRD-003** Wire the parity test into the suite and prove it can fail (2h) [satisfies REQ-008] [depends: TRD-001, TRD-002]
  - Validates PRD ACs: AC-008-1, AC-008-2
  - Implementation AC:
    - [ ] Given a deleted Pi prompt, when `npx jest` runs, then the parity test fails naming the command.
    - [ ] Given a new Claude command YAML and a regeneration, when the suite runs, then it passes with no test edit.
- [ ] **TRD-003-TEST** Mutation proof of the parity test (1h) [verifies TRD-003] [satisfies REQ-008] [depends: TRD-003]
  - Validates PRD ACs: AC-008-1, AC-008-2
  - Test AC:
    - [ ] Scenario: removal is caught -- Given a temp copy missing one prompt, When the parity check runs, Then it reports that command
    - [ ] Scenario: addition needs no edit -- Given a temp copy with a new command YAML and its generated prompt, When the check runs, Then it passes
- [ ] **TRD-004** Confirm generation is idempotent and validated (1h) [satisfies REQ-006] [depends: TRD-001]
  - Validates PRD ACs: AC-006-1, AC-006-2, AC-006-3
  - Implementation AC:
    - [ ] Given the sources, when `npm run generate:pi` runs twice, then the second run changes nothing.
    - [ ] Given a hand edit to a generated prompt, when `npm run generate:validate` runs, then it fails.

### PR 2: Skills leave the command list

**Shippable State:** In Pi with the Ensemble extension, typing `/` lists Ensemble commands and no `/skill:*` entries from Ensemble skills; a typed `/skill:<name>` still loads the skill and the agent still finds every skill.

- [ ] **TRD-005** Generate `skill-commands.json` from the skill and command sources (3h) [satisfies REQ-004] [satisfies REQ-006] [depends: TRD-004]
  - Validates PRD ACs: AC-004-1, AC-004-3, AC-006-1
  - Implementation AC:
    - [ ] Given the generator output, when the manifest is read, then every skill directory under `skills/` of `ensemble-pi` and each self-contained package appears once with its command or `null`.
    - [ ] Given two generator runs, when the manifest is compared, then it is byte-identical.
- [ ] **TRD-005-TEST** Test the manifest (2h) [verifies TRD-005] [satisfies REQ-004] [depends: TRD-005]
  - Validates PRD ACs: AC-004-1, AC-004-3, AC-006-1
  - Test AC:
    - [ ] Scenario: every shipped skill is listed -- Given the shipped skills, When the manifest is read, Then none is missing
    - [ ] Scenario: a fronted skill names its command once -- Given `ensemble-fix-issue`, When the manifest is read, Then its command is `ensemble-fix-issue`
    - [ ] Scenario: output is stable -- Given two runs, When compared, Then equal
- [ ] **TRD-006** Add the autocomplete filter under `packages/pi/src/extension/`, register it in `pi.extensions` and `files` of `packages/pi/package.json`, and export `activate` (4h) [satisfies REQ-004] [depends: TRD-005]
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3
  - Implementation AC:
    - [ ] Given a list with `skill:jest` and `ensemble-fix-issue`, when the filter runs, then only `ensemble-fix-issue` remains.
    - [ ] Given `skill-commands.json` is unresolvable, when the extension activates, then the list is unchanged and nothing is thrown.
    - [ ] Given a runtime without `addAutocompleteProvider`, when the extension activates, then the filter is skipped silently.
    - [ ] Given a typed `/skill:jest`, when submitted, then the filter does not intercept it.
- [ ] **TRD-006-TEST** Test the filter through the extension entry point (3h) [verifies TRD-006] [satisfies REQ-004] [depends: TRD-006]
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3
  - Test AC:
    - [ ] Scenario: skill entries are dropped -- Given a fake Pi that records the stacked provider, When `activate` runs and suggestions are requested, Then no hidden `skill:` item is returned
    - [ ] Scenario: skills stay reachable -- Given the same session, When the loaded skill list is read, Then every skill is still present
    - [ ] Scenario: fails open -- Given a missing manifest, When `activate` runs, Then suggestions are unchanged
- [ ] **TRD-007** Add the leak test and prove it fails (2h) [satisfies REQ-007] [depends: TRD-006]
  - Validates PRD ACs: AC-007-1, AC-007-2
  - Implementation AC:
    - [ ] Given a skill removed from the hidden set, when the suite runs, then a test fails naming the skill.
    - [ ] Given the unmodified repo, when the suite runs, then it passes.
- [ ] **TRD-007-TEST** Mutation proof of the leak test (1h) [verifies TRD-007] [satisfies REQ-007] [depends: TRD-007]
  - Validates PRD ACs: AC-007-1, AC-007-2
  - Test AC:
    - [ ] Scenario: leak caught -- Given a temp manifest entry left unfiltered, When the leak test runs, Then it fails and names the skill
    - [ ] Scenario: clean repo passes -- Given the repo, When the leak test runs, Then it passes
- [ ] **TRD-008** Audit Codex and OpenCode output for the same leak and apply the rule where it applies (3h) [satisfies REQ-005] [depends: TRD-005]
  - Validates PRD ACs: AC-005-1
  - Implementation AC:
    - [ ] Given each runtime's generated output, when its command list is read, then the finding (leak or no leak) is recorded in the PR body.
    - [ ] Given a leak, when fixed through the runtime's generator, then its test covers it.
- [ ] **TRD-008-TEST** Test the Codex and OpenCode command lists (1h) [verifies TRD-008] [satisfies REQ-005] [depends: TRD-008]
  - Validates PRD ACs: AC-005-1
  - Test AC:
    - [ ] Scenario: no skill leaks in Codex or OpenCode -- Given each runtime's generated command list, When it is read, Then no skill without a slash command appears

### PR 3: Documentation and release

**Shippable State:** The Pi README states how commands are named, which are hidden and how skills are reached; versions agree so the change can ship.

- [ ] **TRD-009** Update the Pi README and CHANGELOG (1h) [satisfies REQ-009] [satisfies REQ-010] [depends: TRD-006]
  - Validates PRD ACs: AC-009-1, AC-010-1
  - Implementation AC:
    - [ ] Given the README, when read, then it documents the `ensemble-<cmd>` spelling as the Pi form of `/ensemble:<cmd>`, the hidden commands, and that skills stay reachable by name.
    - [ ] Given the CHANGELOG, when read, then it states that no command names changed.
- [ ] **TRD-010** Bump the `ensemble-pi` version in `package.json`, `.claude-plugin/plugin.json` and its marketplace entry (1h) [satisfies REQ-011] [depends: TRD-009]
  - Validates PRD ACs: AC-011-1
  - Implementation AC:
    - [ ] Given the changed `pi` package, when `npm run validate` runs, then version sync passes.

## Sprint Planning (informational)

PR 1 first (no runtime effect), then PR 2, then PR 3. Critical path: TRD-001 -> TRD-004 -> TRD-005 -> TRD-006 -> TRD-009 -> TRD-010.

## Acceptance Criteria Traceability

| REQ-NNN | Description | Implementation Tasks | Test Tasks |
|---|---|---|---|
| REQ-001 | Every Claude command is offered in Pi | TRD-001, TRD-009 | TRD-001-TEST |
| REQ-002 | Same arguments and workflow | TRD-002 | TRD-002-TEST |
| REQ-003 | Hidden commands stay hidden | TRD-001 | TRD-001-TEST |
| REQ-004 | Skills absent from the command list | TRD-005, TRD-006 | TRD-005-TEST, TRD-006-TEST |
| REQ-005 | Other runtimes follow the same rule | TRD-008 | TRD-008-TEST |
| REQ-006 | Output comes from the generation step | TRD-004, TRD-005 | TRD-005-TEST |
| REQ-007 | Leak test | TRD-007 | TRD-007-TEST |
| REQ-008 | Parity test | TRD-003 | TRD-003-TEST |
| REQ-009 | Existing users not stranded | TRD-009 | TRD-009 (changelog review) |
| REQ-010 | Documentation matches behaviour | TRD-009 | TRD-009 (README review) |
| REQ-011 | Versioning | TRD-010 | TRD-010 (`npm run validate`) |

## Quality Requirements

- Security: no secrets; input from `skill-commands.json` is parsed as JSON and validated against the expected shape before use (Rule 2).
- Performance: the filter runs on each autocomplete request over about 150 entries and must not read from disk per keystroke; the manifest is read once at activation.
- Testing: unit >= 60%, integration >= 50% per the constitution; new tests must be shown to fail (Rule 7).
- Compatibility: `engines.pi` of `ensemble-pi` stays `>=1.0.0`; the filter is feature-detected for Pi and OMP builds without `addAutocompleteProvider`.

## Decision carried from the PRD

Whether Pi can register a colon-named prompt on every supported platform is settled here: it cannot be relied on (file names with a colon do not survive a Windows checkout), so `ensemble-<cmd>` is the documented Pi spelling. Revisit if Pi adds a frontmatter name field.

## Design Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Architecture completeness | 4 | Components and failure paths defined |
| Task coverage | 4 | Every REQ has implementation and verification |
| Dependency clarity | 4 | Acyclic, three shippable PRs |
| Estimate confidence | 4 | The extension now ships beside its manifest, which removes the cross-package resolution risk |
| **Overall** | **4.0** | PASS after refinement |

## Version History

- 1.0.1 (2026-12-21): refine pass (foreman). Moved the filter into `packages/pi` so it loads with the skills it hides and reads its manifest from its own directory; added the missing TRD-008-TEST; settled the colon-name question as a decision; narrowed the version bump to the `ensemble-pi` package. Readiness 3.75 -> 4.0. Tasks 16 -> 17.
- 1.0.0 (2026-12-21): created from PRD-2026-93c74948 v1.0.1.
