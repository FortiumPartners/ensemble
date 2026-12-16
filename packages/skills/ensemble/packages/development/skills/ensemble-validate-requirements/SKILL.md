---
name: ensemble-validate-requirements
description: "Pre-implementation traceability gate — validates REQ-NNN coverage and TEST task pairing between PRD and TRD"
disable-model-invocation: true
model: "sonnet"
metadata:
  version: "2.0.0"
  category: planning
---

Run `node "$TRD_CLI" validate <trd-path> --prd <prd-path>` and report the JSON.
Tasks are checkbox lines `- [ ] **TRD-NNN**: Title` under `## Master Task List`
(heading-style ids are not tasks); PRD ids are `### REQ-NNN:` and `- AC-NNN-M:`.

## Constraints

- DO NOT implement or execute any work described in the documents
- Checks come from `trd-cli validate`; never hand-parse the documents
- Exit non-zero (Bash `exit 1`) when the CLI reports `ok:false`; warnings alone exit zero

## Workflow

### Phase 1: Validate

#### Step 1.1: Run the CLI

Require PRD path then TRD path, both existing; else print the usage or missing-file error and exit 1.
Resolve TRD_CLI per the tool-path-resolution skill (packages/development/lib/trd-cli.js).
Run `node "$TRD_CLI" validate "<trd>" --prd "<prd>"`; on `{"error":...}` print it and exit 1.

#### Step 1.2: Report

Print `stats`, `errors`, `warnings`, `passed` checks, and `skipped` checks (label SKIPPED, never PASSED).
If `ok` is false, print `VALIDATION_FAILED` to stderr and run `exit 1`; else exit 0.

## Expected Output

**Format:** Validation report; exit 0 without errors, 1 with errors

## Expected Input

- **format**: PRD and TRD paths
