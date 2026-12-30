'use strict';

/**
 * TRD-018-TEST (TRD-2026-d571763f): stacked append, an open PR, and the completion PR.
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
  PHASE_2_BRANCH,
  SINGLE_BRANCH,
  SLUG,
  STACKED,
  TASK,
  backendCalls,
  externalCalls,
  git,
  phase1,
  prRepo,
  recordGate,
  runPr,
  runWithProse,
} = require('./helpers/engine-pr-repo');

jest.setTimeout(240000);

describe('stacked append', () => {
  test('git-town returns its native append instruction and calls no capability for it', () => {
    const fx = prRepo({ gitTown: true });
    const { envelope } = runWithProse(fx, phase1, { ENSEMBLE_USE_STACKED_PRS: 'true', ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.data.APPEND).toEqual({
      branch: PHASE_2_BRANCH,
      command: `git town append '${PHASE_2_BRANCH}'`,
      performed: false,
    });
    expect(backendCalls(fx).some(call => call[1] === 'branch-create')).toBe(false);
  });

  test('plain git creates the next branch off the current HEAD after the PR exists', () => {
    const fx = prRepo();
    const tip = git(fx, ['rev-parse', 'HEAD']);
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.data.APPEND.performed).toBe(true);
    expect(git(fx, ['branch', '--show-current'])).toBe(PHASE_2_BRANCH);
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(tip);
    const order = backendCalls(fx).map(call => call[1]);
    expect(order.indexOf('create')).toBeGreaterThan(-1);
    expect(order.indexOf('branch-create')).toBeGreaterThan(order.indexOf('create'));
  });
});

describe('a created PR is open, never landed', () => {
  test('the URL is returned and nothing in the output says merged or landed', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.data.PR_URL).toBe('https://example.invalid/pull/7');
    expect(JSON.stringify(envelope)).not.toMatch(/\b(merged|landed)\b/i);
    expect(envelope.data.NEXT).toContain('open for review');
  });
});

describe('the completion PR', () => {
  test('single-PR mode opens it from the TRD branch against the default branch', () => {
    const fx = prRepo({ branch: SINGLE_BRANCH });
    for (const taskId of ['TRD-003', 'TRD-003-TEST', 'TRD-004', 'TRD-004-TEST']) fx.tracker.setStatus(fx.ids[TASK(taskId)], 'closed');
    recordGate(fx, 2);
    // The completion PR follows the closure of the epic.
    fx.tracker.setStatus(fx.ids[`[trd:${SLUG}]`], 'closed');
    const env = { ENSEMBLE_BRANCHING_STRATEGY: 'plain-git', ENSEMBLE_PR_BACKEND: 'gh' };
    const { envelope } = runWithProse(fx, ['--completion'], env);

    expect(envelope.status).toBe('OK');
    expect(envelope.data.TARGET).toBe('completion');
    expect(envelope.data.BASE).toBe('main');
    expect(envelope.data.BODY).toMatch(new RegExp(`^Implements TRD ${SLUG}\\. Strategy: \\S+\\. 2 phases, \\d+ tasks`));
    expect(externalCalls(fx).map(call => call[1])).toEqual(['push', 'create']);
  });

  test('a phase PR is not due in single-PR mode', () => {
    const fx = prRepo({ branch: SINGLE_BRANCH });
    const { envelope } = runPr(fx, phase1, { ENSEMBLE_BRANCHING_STRATEGY: 'plain-git', ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PR_NOT_DUE');
    expect(externalCalls(fx)).toEqual([]);
  });

  test('stacked mode has no completion PR', () => {
    const fx = prRepo();
    const { envelope } = runPr(fx, ['--completion'], { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
    expect(envelope.error.code).toBe('PR_NOT_DUE');
  });
});
