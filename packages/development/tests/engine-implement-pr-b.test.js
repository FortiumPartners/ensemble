'use strict';

/**
 * TRD-018-TEST (TRD-2026-d571763f): who the PR is directed by, the plan preconditions and the request itself.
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
  PHASE_2_BRANCH,
  SINGLE_BRANCH,
  STACKED,
  callLog,
  externalCalls,
  git,
  phase1,
  prRepo,
  remoteBranches,
  runPr,
  runWithProse,
} = require('./helpers/engine-pr-repo');

jest.setTimeout(240000);

describe('Directed by names the authenticated user', () => {
  const gh = { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' };

  test('the line carries the login the host is authenticated as, not the agent', () => {
    const fx = prRepo();
    fs.writeFileSync(fx.ghLoginFile, 'Some-Person\n');
    const { envelope } = runWithProse(fx, phase1, gh);

    expect(envelope.data.BODY).toMatch(/^Directed by: @Some-Person$/m);
    expect(envelope.data.BODY).not.toMatch(/claude|agent/i);
  });

  test('no flag is needed, and one is not a way to name someone else', () => {
    const fx = prRepo();
    const flagged = runPr(fx, [...phase1, '--directed-by', 'impostor'], gh);

    expect(flagged.exitCode).not.toBe(0);
    expect(flagged.envelope.error.code).toBe('UNKNOWN_FLAG');
    expect(JSON.stringify(flagged.envelope)).not.toContain('Directed by: @impostor');
    expect(runPr(fx, phase1, gh).envelope.status).toBe('NEEDS_AGENT');
  });

  test.each([
    ['not logged in', fx => fs.rmSync(fx.ghLoginFile)],
    ['an answer that is not a login', fx => fs.writeFileSync(fx.ghLoginFile, 'not a login!\n')],
    ['an empty answer', fx => fs.writeFileSync(fx.ghLoginFile, '\n')],
  ])('%s is UNAVAILABLE before any test run, push or create', (_name, break_) => {
    const fx = prRepo();
    break_(fx);
    const before = callLog(fx).length;
    const { envelope, exitCode } = runPr(fx, phase1, gh);

    expect(exitCode).not.toBe(0);
    expect(envelope.status).toBe('UNAVAILABLE');
    expect(envelope.error.code).toBe('DIRECTED_BY_UNAVAILABLE');
    expect(envelope.error.message).toContain('gh auth login');
    expect(callLog(fx).length).toBe(before);
    expect(externalCalls(fx)).toEqual([]);
    expect(remoteBranches(fx)).toEqual(['main']);
  });

  test('a non-gh backend gets the same authenticated login, and the same stop without one', () => {
    const fx = prRepo();
    const manual = { ...STACKED, ENSEMBLE_PR_BACKEND: 'manual' };
    expect(runWithProse(fx, phase1, manual).envelope.data.BODY).toMatch(/^Directed by: @octocat$/m);

    fs.rmSync(fx.ghLoginFile);
    const ado = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'ado' });
    expect(ado.envelope.error.code).toBe('DIRECTED_BY_UNAVAILABLE');
  });
});

describe('the verb enforces the plan preconditions itself, before any test run, push or hand-off', () => {
  test('a stacked phase PR without the recorded gate of that phase is REFUSED naming GATE_<N>_RECORDED', () => {
    const fx = prRepo();
    // Phase 2's tasks are open and its gate was never run: whatever a plan said, no PR is due.
    git(fx, ['switch', '--quiet', '-c', PHASE_2_BRANCH]);
    const { envelope, exitCode } = runPr(fx, ['--phase', '2'], { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PRECONDITION_UNMET');
    expect(envelope.error.details.precondition).toBe('GATE_2_RECORDED');
    expect(externalCalls(fx)).toEqual([]);
    expect(fx.tracker.calls().some(argv => argv.join(' ').includes('test-runner'))).toBe(false);
    expect(remoteBranches(fx)).toEqual(['main']);
  });

  test('the completion PR with the epic still open is REFUSED naming EPIC_CLOSED, not left to fail at the base', () => {
    const fx = prRepo({ branch: SINGLE_BRANCH });
    const { envelope, exitCode } = runPr(fx, ['--completion'], {
      ENSEMBLE_BRANCHING_STRATEGY: 'plain-git',
      ENSEMBLE_PR_BACKEND: 'gh',
    });

    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('PRECONDITION_UNMET');
    expect(envelope.error.details.precondition).toBe('EPIC_CLOSED');
    expect(externalCalls(fx)).toEqual([]);
    expect(remoteBranches(fx)).toEqual(['main']);
  });
});

describe('the request itself', () => {
  test('naming neither or both of --phase and --completion is REFUSED', () => {
    const fx = prRepo();
    for (const argv of [[], ['--phase', '1', '--completion']]) {
      const { envelope } = runPr(fx, argv, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
      expect(envelope.error.code).toBe('PR_TARGET_REQUIRED');
    }
  });

  test('a branch other than the planned one is REFUSED and the engine does not switch', () => {
    const fx = prRepo();
    git(fx, ['switch', '--quiet', '-c', 'somewhere-else']);
    const { envelope } = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.error.code).toBe('BRANCH_MISMATCH');
    expect(git(fx, ['branch', '--show-current'])).toBe('somewhere-else');
  });
});
