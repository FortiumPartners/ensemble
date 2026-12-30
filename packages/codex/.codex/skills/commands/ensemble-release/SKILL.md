---
name: ensemble-release
description: "Automated release workflow orchestration with quality gates, smoke test integration,\nand deployment coordination. Supports standard, hotfix, and rollback release types.\n"
disable-model-invocation: true
metadata:
  version: "1.0.0"
  category: deployment
---

Orchestrates the complete release workflow from quality gates through deployment and verification, directly coordinating specialized agents (code-reviewer, test-runner, playwright-tester, deployment-orchestrator) for safe, reliable releases with comprehensive smoke test coverage and automated rollback.

## Workflow

Work through the phases in numbered order. Each phase's full instructions are in its own file under `references/` beside this SKILL.md: open it with your file-reading tool (not a shell command) when you reach that phase and follow it exactly.

| Phase | Instructions | Steps |
|---|---|---|
| Phase 1: Release Initialization | `references/phase-1-release-initialization.md` | Version Validation; Release Type Validation; Release Branch Creation; Changelog Generation |
| Phase 2: Quality Gates | `references/phase-2-quality-gates.md` | Security Scan; Definition of Done Validation; Unit Test Execution; Integration Test Execution; Pre-Release Smoke Tests; E2E Test Execution |
| Phase 3: Staging Deployment | `references/phase-3-staging-deployment.md` | Deploy to Staging; Post-Staging Smoke Tests |
| Phase 4: Production Deployment | `references/phase-4-production-deployment.md` | Deploy to Production (Canary); Post-Production Smoke Tests |
| Phase 5: Release Completion | `references/phase-5-release-completion.md` | Create Pull Request; Create GitHub Release; Generate Release Report; Append Audit Log; Update Tickets; Close Fixed Issues |
| Phase 6: Rollback (On Failure) | `references/phase-6-rollback.md` | Trigger Rollback; Revert Traffic; Post-Rollback Smoke Tests; Health Validation; Create Git Revert; Update Tickets |

## Expected Output

**Format:** Release workflow results: quality gate results (security scan, DoD, unit, integration, smoke and E2E tests), deployment results (staging, canary production, smoke tests), release artifacts (PR URL, GitHub release URL, report, audit log) and, if triggered, rollback results

## Arguments

```yaml
required:
  - name: '--version'
    type: string
    format: X.Y.Z
    description: Semantic version for the release (e.g., 2.1.0)
    validation:
      - Matches semantic versioning format (X.Y.Z)
      - No conflicts with existing tags/branches
    example: '--version 2.1.0'
optional:
  - name: '--type'
    type: enum
    values:
      - standard
      - hotfix
      - rollback
    default: standard
    description: Release type (standard, hotfix, rollback)
    example: '--type hotfix'
  - name: '--from'
    type: string
    description: Base branch for release (overrides default); alias --base
    default: main (standard), production (hotfix)
    example: '--from develop'
  - name: '--to'
    type: string
    description: Target branch for release (overrides default); alias --target
    default: release/vX.Y.Z (standard), hotfix/vX.Y.Z (hotfix)
    example: '--to release/v2.1.0'
  - name: '--rollback'
    type: boolean
    description: Trigger manual rollback (equivalent to --type rollback)
    example: '--rollback'
  - name: '--draft'
    type: boolean
    description: Create GitHub release as draft
    example: '--draft'
  - name: '--dry-run'
    type: boolean
    description: Simulate release workflow without mutations (future enhancement)
    example: '--dry-run'
```

## Usage Examples

- **name**: Standard Release
  - **command**: /release --version 2.1.0
  - **description**: Execute standard release workflow with full quality gates and staging deployment
- **name**: Hotfix Release
  - **command**: /release --version 2.1.1 --type hotfix
  - **description**: Execute fast-track hotfix workflow with canary deployment (skips staging)
- **name**: Manual Rollback
  - **command**: /release --version 2.1.0 --rollback
  - **description**: Manually trigger rollback to previous version

## Timing Budget

- **standardRelease**: quality gates 20 minutes excluding smoke run, staging 5, production 5; total 30 minutes excluding smoke runs (each up to 15 minutes)
- **hotfixRelease**: fast-track gates 10 minutes, canary 10; total 20 minutes
- **rollback**: traffic reversion 2 minutes, smoke verification up to 15, health monitoring 5; total 10 minutes

## Quality Gates

```yaml
required:
  - name: Security Scan
    target: Zero critical/high severity issues
    timeout: 10 minutes
  - name: DoD Validation
    target: All 8 categories pass
    timeout: 10 minutes
  - name: Unit Tests
    target: ≥80% coverage, 0 failures
    timeout: 15 minutes
  - name: Integration Tests
    target: ≥70% coverage, 0 failures
    timeout: 15 minutes
  - name: Smoke Tests
    target: 'Runner verdict is passed: every required category executed and passed (a NOT CONFIGURED required category blocks the release)'
    timeout: 15 minutes
  - name: E2E Tests
    target: All critical journeys pass
    timeout: 10 minutes
deployment:
  - name: Staging Deployment
    target: ≤5 minutes excluding smoke run (2min deploy)
    timeout: 15 minutes
  - name: Production Deployment
    target: ≤5 minutes excluding smoke runs (canary progression)
    timeout: 15 minutes
  - name: Rollback
    target: ≤7 minutes excluding smoke run (2min revert + 5min health)
    timeout: 15 minutes
```

## Success Criteria

- All quality gates pass
- Staging deployment successful with smoke tests passing
- Production deployment successful with canary progression
- Post-production smoke tests passing
- Error rate <1% for 5 minutes post-deployment
- Release artifacts created (PR, GitHub release, report, audit log)
- Tickets updated with release information

## Failure Criteria

- Any quality gate, staging deployment or staging smoke test fails
- Any automatic rollback trigger below fires, or a rollback is triggered

## Rollback Triggers

- **automatic**:
  - Production smoke test failure (any category)
  - Error rate >5% for 2 minutes
  - Health check failure (3 consecutive checks)
- **manual**:
  - On-call engineer initiated rollback (--rollback flag)
  - Critical production issue detected
