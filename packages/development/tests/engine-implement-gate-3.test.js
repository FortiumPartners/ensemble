'use strict';

const fs = require('fs');
const path = require('path');

const MESSAGES = require('../lib/engine/messages');
const { PHASE_1, gateRepo, run, finishPhase1, git, callLog } = require('./helpers/engine-gate-fixture');

jest.setTimeout(240000);

describe('the gate refuses rather than make a commit nobody reviewed', () => {
  test('a foreign staged path stops the close', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });
    fs.writeFileSync(path.join(fx.root, 'README.md'), 'edited by hand\n');
    git(fx, ['add', 'README.md']);

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('STAGED_FOREIGN_PATHS');
    expect(envelope.error.message).toContain('README.md');
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
  });

  test('a closure reason below the repository\'s own floor stops the close', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });
    fs.writeFileSync(
      path.join(fx.root, '.ensemble', 'engine.yaml'),
      'closure_reason_min_length: 400\n'
    );

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('CLOSURE_REASON_TOO_SHORT');
    expect(envelope.error.message).toContain('400');
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
  });
});

describe('the gate reads and closes through the tracker it was given', () => {
  test('a kata-shaped tracker reports the phase complete only because the listing asked for closed work', () => {
    const fx = gateRepo({ adapter: 'kata' });
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.GATES.map(gate => gate.phase)).toEqual([1]);
    // A kata workspace lists open work only. Without the category's own `filter=all` the four
    // closed task beads would be invisible and the phase could never look complete.
    expect(callLog(fx)).toContain('list --all');
    expect(fx.tracker.closureOf(fx.ids[PHASE_1]).reason.length).toBeGreaterThanOrEqual(40);
  });

  test('a tracker without close-with-reason closes through tracker.close and says so', () => {
    const fx = gateRepo({ declare: { closeWithReason: false } });
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.GATES[0].closed).toBe(true);
    expect(envelope.data.WARNINGS).toContain(
      MESSAGES.closeWithReasonFallback(fx.ids[PHASE_1])
    );
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('closed');
    expect(fx.tracker.closureOf(fx.ids[PHASE_1])).toBeNull();
    expect(fx.tracker.mutations().some(argv => argv[0] === 'close')).toBe(true);
  });

  test('a project with no test runner is UNAVAILABLE, not a pass', () => {
    const fx = gateRepo({ declare: { testRunner: false } });
    finishPhase1(fx);

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(5);
    expect(envelope.status).toBe('UNAVAILABLE');
    expect(envelope.error.code).toBe('TEST_RUNNER_UNAVAILABLE');
    expect(fx.tracker.commentsOn(fx.ids[PHASE_1])).toEqual([]);
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
  });

  test('the toolchain\'s own preflight refusal is returned unchanged', () => {
    const fx = gateRepo({ preflight: false });
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PREFLIGHT_REQUIRED');
    expect(envelope.error.message).toContain('preflight');
    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
  });
});
