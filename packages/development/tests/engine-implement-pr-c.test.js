'use strict';

/**
 * TRD-018-TEST (TRD-2026-d571763f): the backend decides how the PR is opened (git-town, plain git, ado with the tool).
 * Phase and completion pull requests, `ensemble implement pr`. Every scenario drives the real entry point
 * `main(argv, ctx)` against a real git repository whose `origin` is a real bare repository, with real adapters
 * over stub binaries; whether something was pushed is read off `git ls-remote`, and whether a pull request was
 * created or proposed off the stubs' call log, never off the verb's own report. The prose hand-off is driven
 * end to end: the verb answers `NEEDS_AGENT`, the test writes the result file, `implement accept` records it,
 * and the verb is run again.
 *
 * The scenarios are split over engine-implement-pr{,-b,-c,-d,-e}.test.js so jest runs them in parallel; the
 * fixture and helpers are shared through helpers/engine-pr-repo.js.
 */


const {
  PHASE_1_BRANCH,
  STACKED,
  expectAppendDeferred,
  externalCalls,
  phase1,
  prRepo,
  remoteBranches,
  runWithProse,
} = require('./helpers/engine-pr-repo');

jest.setTimeout(240000);

describe('the backend decides how the pull request is opened', () => {
  test('gh with git-town proposes, with no body, and never pushes', () => {
    const fx = prRepo({ gitTown: true });
    const { envelope } = runWithProse(fx, phase1, { ENSEMBLE_USE_STACKED_PRS: 'true', ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.data.BRANCHING_STRATEGY).toBe('git-town');
    expect(envelope.data.PR_URL).toBe('https://example.invalid/pull/11');
    expect(externalCalls(fx)).toEqual([['workflow', 'propose', PHASE_1_BRANCH, 'main', 'feat(widget-engine): Phase 1 — Core']]);
  });

  test('gh with plain git pushes the branch, then creates the change request with the graded body', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(remoteBranches(fx)).toContain(PHASE_1_BRANCH);
    const calls = externalCalls(fx);
    expect(calls.map(call => call[1])).toEqual(['push', 'create']);
    expect(calls[1].slice(2, 4)).toEqual(['main', PHASE_1_BRANCH]);
    expect(calls[1][5]).toBe(envelope.data.BODY);
    expect(envelope.data.PR_URL).toBe('https://example.invalid/pull/7');
    expect(envelope.data.PHASE_PR_MAP).toEqual({ 1: 'https://example.invalid/pull/7' });
  });

  test('ado with the Azure DevOps tool connected pushes and hands the create call to that tool', () => {
    const fx = prRepo();
    const tool = 'mcp__azure-devops__repo_create_pull_request';
    const { envelope } = runWithProse(fx, [...phase1, '--ado-tool', tool], { ...STACKED, ENSEMBLE_PR_BACKEND: 'ado' });

    expect(externalCalls(fx).map(call => call[1])).toEqual(['push']);
    expect(envelope.data.ADO_HANDOFF).toEqual({
      arguments: {
        description: envelope.data.BODY,
        sourceRefName: `refs/heads/${PHASE_1_BRANCH}`,
        targetRefName: 'refs/heads/main',
        title: 'feat(widget-engine): Phase 1 — Core',
      },
      call: 'repo_create_pull_request',
      tool,
    });
    expect(envelope.data.PR_CREATED).toBe(false);
    expect(envelope.data.PR_URL).toBeNull();
    expectAppendDeferred(fx, envelope);
  });
});
