'use strict';

const MESSAGES = require('../lib/engine/messages');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./helpers/engine-run');
const { TRD_PATH, SLUG, PHASE_1, PHASE_2, TASK, gateSpec, gateRepo, run, confirm, finishPhase1, git, callLog } = require('./helpers/engine-gate-fixture');

jest.setTimeout(240000);

describe('stacked mode defers the close to the PR', () => {
  test('the story stays open, nothing is committed, and the next step is stated', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });
    const before = git(fx, ['rev-parse', 'HEAD']);

    const { envelope, exitCode } = runMain(
      ['--run-id', 'r1', '--non-interactive', 'implement', 'gate', TRD_PATH],
      makeCtx({ cwd: fx.root, env: { ...fx.env, ENSEMBLE_USE_STACKED_PRS: 'true' } })
    );
    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expectMatchesOutputSchema(gateSpec(), envelope);
    expect(envelope.data.MODE).toBe('stacked');
    expect(envelope.data.GATES[0]).toMatchObject({ closed: false, gatePassed: true });
    expect(envelope.data.GATES[0].commit).toBeNull();
    expect(envelope.data.NEXT).toContain(fx.ids[PHASE_1]);
    expect(envelope.data.NEXT).toContain('pre-PR test run');

    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
    expect(fx.tracker.mutations().some(argv => argv[0].startsWith('close'))).toBe(false);
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(before);
  });
});

describe('the gate only runs where it is still needed', () => {
  test('a second run of the same phase adds no comment, no close and no commit', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });
    expect(run(fx).exitCode).toBe(0);

    const stateAfterFirst = fx.tracker.hash();
    const headAfterFirst = git(fx, ['rev-parse', 'HEAD']);

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.GATES).toEqual([]);
    expect(envelope.data.NEXT).toBe(MESSAGES.NO_GATE_CANDIDATE);
    expect(envelope.data.PHASES_SKIPPED).toContainEqual({ phase: 1, reason: 'closed' });
    expect(fx.tracker.hash()).toBe(stateAfterFirst);
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(headAfterFirst);
  });

  test('a phase with an open task bead is skipped as incomplete and its tests never run', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    // Phase 2 has one task left open, so only phase 1 is a candidate.
    for (const taskId of ['TRD-003', 'TRD-003-TEST', 'TRD-004']) {
      fx.tracker.setStatus(fx.ids[TASK(taskId)], 'closed');
    }
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.GATES.map(gate => gate.phase)).toEqual([1]);
    expect(envelope.data.PHASES_SKIPPED).toContainEqual({ phase: 2, reason: 'incomplete' });
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_2]).status).toBe('open');
    // One test run only: phase 2 was never gated.
    expect(callLog(fx).filter(line => line.startsWith('test-run '))).toHaveLength(1);
  });
});

describe('a failing gate pauses for an interactive operator', () => {
  test('the three documented options are offered, after the result was recorded', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    confirm(fx, 'tracker.comment');

    const { envelope, exitCode } = run(fx, [], ['--run-id', 'r1']);
    expect(exitCode).toBe(4);
    expect(envelope.status).toBe('NEEDS_CHOICE');
    expectMatchesOutputSchema(gateSpec(), envelope);
    expect(envelope.data.CHOICE.id).toBe('gate_failure');
    expect(envelope.data.CHOICE.flag).toBe('--on-failure');
    expect(envelope.data.CHOICE.options.map(option => option.value)).toEqual([
      'fix',
      'skip',
      'abort',
    ]);
    expect(fx.tracker.commentsOn(fx.ids[PHASE_1]).map(c => c.text)).toEqual([
      MESSAGES.qualityGateComment(false, 1, 2, 'tdd'),
    ]);
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
  });

  test('abort stops, fix refuses, skip closes with the skipped texts, and non-interactive ignores the flag', () => {
    const aborted = gateRepo();
    finishPhase1(aborted);
    aborted.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    confirm(aborted, 'tracker.comment');
    const abortRun = run(aborted, ['--on-failure', 'abort'], ['--run-id', 'r1']);
    expect(abortRun.exitCode).toBe(1);
    expect(abortRun.envelope.error.code).toBe('GATE_ABORTED');
    expect(abortRun.envelope.error.message).toBe(MESSAGES.gateAborted(1));
    expect(aborted.tracker.issues().find(i => i.id === aborted.ids[PHASE_1]).status).toBe('open');

    const fixed = gateRepo();
    finishPhase1(fixed);
    fixed.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    confirm(fixed, 'tracker.comment');
    const fixRun = run(fixed, ['--on-failure', 'fix'], ['--run-id', 'r1']);
    expect(fixRun.exitCode).toBe(1);
    expect(fixRun.envelope.error.code).toBe('TESTS_FAILED');
    expect(fixed.tracker.issues().find(i => i.id === fixed.ids[PHASE_1]).status).toBe('open');

    const skipped = gateRepo();
    finishPhase1(skipped);
    skipped.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    confirm(skipped, 'tracker.comment');
    confirm(skipped, 'workflow.commit');
    const skipRun = run(skipped, ['--on-failure', 'skip'], ['--run-id', 'r1']);
    expect(skipRun.exitCode).toBe(0);
    expect(skipRun.envelope.data.GATES[0]).toMatchObject({
      closed: true,
      gatePassed: false,
      skipped: true,
      success: false,
    });
    expect(skipped.tracker.closureOf(skipped.ids[PHASE_1]).reason).toBe(
      MESSAGES.closureReasonSkipped(1, { failed: 1, slug: SLUG, total: 2 })
    );
    expect(git(skipped, ['log', '-1', '--format=%s'])).toBe(
      MESSAGES.checkpointCommitSkipped(`${SLUG} phase`, 1, 1, 2)
    );

    // The same flag in a non-interactive run is not consent: the gate still refuses.
    const unattended = gateRepo();
    finishPhase1(unattended);
    unattended.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    const unattendedRun = run(unattended, ['--on-failure', 'skip']);
    expect(unattendedRun.exitCode).toBe(1);
    expect(unattendedRun.envelope.error.code).toBe('TESTS_FAILED');
    expect(
      unattended.tracker.issues().find(i => i.id === unattended.ids[PHASE_1]).status
    ).toBe('open');
  });

  test('a failing phase gated twice records the FAIL result once', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });

    expect(run(fx).exitCode).toBe(1);
    expect(run(fx).exitCode).toBe(1);

    expect(fx.tracker.commentsOn(fx.ids[PHASE_1])).toHaveLength(1);
    const comments = callLog(fx).filter(line => line.startsWith(`comment ${fx.ids[PHASE_1]} `));
    expect(comments).toHaveLength(1);
  });
});
