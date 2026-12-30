'use strict';

/**
 * TRD-018-TEST (TRD-2026-d571763f): the backend decides how the PR is opened (ado without the tool, manual).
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

const fs = require('fs');

const {
  PHASE_1_BRANCH,
  PHASE_2_BRANCH,
  STACKED,
  TASK,
  backendCalls,
  expectAppendDeferred,
  externalCalls,
  git,
  phase1,
  prRepo,
  recordGate,
  remoteBranches,
  runPr,
  runWithProse,
} = require('./helpers/engine-pr-repo');

jest.setTimeout(240000);

describe('the backend decides how the pull request is opened', () => {
  test('ado without the tool uses the change-request capability', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'ado' });

    expect(externalCalls(fx).map(call => call[1])).toEqual(['push', 'create']);
    expect(envelope.data.PR_CREATED).toBe(true);
    expect(envelope.data.ADO_HANDOFF).toBeNull();
  });

  test('ado without the tool, when the change request fails, prints manual instructions and does not refuse', () => {
    const fx = prRepo();
    fs.writeFileSync(fx.hostFailFlag, '');
    const { envelope, exitCode } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'ado' });

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data.PR_CREATED).toBe(false);
    expect(envelope.data.NOTE).toContain('create this pull request manually');
    expect(envelope.data.COMMANDS[0]).toMatch(/^gh pr create /);
    expectAppendDeferred(fx, envelope);

    // The retry is not refused for having moved off the planned branch.
    fs.rmSync(fx.hostFailFlag);
    const retry = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'ado' });
    expect(retry.envelope.status).toBe('OK');
    expect(retry.envelope.data.PR_CREATED).toBe(true);
  });

  test('manual returns the exact commands at every gate where a PR is due, and does nothing', () => {
    const fx = prRepo();
    const stacked = { ...STACKED, ENSEMBLE_PR_BACKEND: 'manual' };
    const { envelope } = runWithProse(fx, phase1, stacked);

    expect(backendCalls(fx).filter(call => call[1] !== 'merge-base')).toEqual([]);
    expect(remoteBranches(fx)).toEqual(['main']);
    expect(envelope.data.PR_CREATED).toBe(false);
    expectAppendDeferred(fx, envelope);
    expect(envelope.data.COMMANDS[0]).toBe(`git push -u origin '${PHASE_1_BRANCH}'`);
    expect(envelope.data.COMMANDS[1]).toContain(`gh pr create --base 'main' --head '${PHASE_1_BRANCH}'`);
    expect(envelope.data.COMMANDS[1]).toContain(`--title 'feat(widget-engine): Phase 1 — Core'`);

    // The later gate where a PR is due gets its own commands, against the phase-1 branch as base.
    git(fx, ['switch', '--quiet', '-c', PHASE_2_BRANCH]);
    for (const taskId of ['TRD-003', 'TRD-003-TEST', 'TRD-004', 'TRD-004-TEST']) fx.tracker.setStatus(fx.ids[TASK(taskId)], 'closed');
    recordGate(fx, 2);
    const second = runWithProse(fx, ['--phase', '2'], stacked);
    expect(second.envelope.data.COMMANDS[1]).toContain(`--base '${PHASE_1_BRANCH}'`);
    expect(backendCalls(fx).filter(call => call[1] !== 'merge-base')).toEqual([]);
  });
});
