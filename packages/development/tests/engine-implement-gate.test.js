'use strict';

const fs = require('fs');
const path = require('path');

const MESSAGES = require('../lib/engine/messages');
const { expectMatchesOutputSchema } = require('./helpers/engine-run');
const { REFERENCE, TRD_PATH, SLUG, BEADS_EXPORT, PHASE_1, PHASE_1_FILES, gateSpec, gateRepo, run, finishPhase1, git, callLog } = require('./helpers/engine-gate-fixture');

jest.setTimeout(240000);

describe('a complete phase passes its gate and closes in single-PR mode', () => {
  test('the story closes with the HEAD sha, after the result was recorded, and the checkpoint carries only the beads', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 2, success: true, total: 2 });
    const before = git(fx, ['rev-parse', 'HEAD']);

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expectMatchesOutputSchema(gateSpec(), envelope);

    expect(envelope.data.MODE).toBe('single-pr');
    expect(envelope.data.STRATEGY).toBe('tdd');
    expect(envelope.data.GATES).toHaveLength(1);
    const gate = envelope.data.GATES[0];
    expect(gate.phase).toBe(1);
    expect(gate.story).toBe(fx.ids[PHASE_1]);
    expect(gate).toMatchObject({
      closed: true,
      comment: 'recorded',
      failed: 0,
      gatePassed: true,
      passed: 2,
      skipped: false,
      success: true,
      total: 2,
    });

    // The tracker's own record, not the verb's report.
    const story = fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]);
    expect(story.status).toBe('closed');
    const closure = fx.tracker.closureOf(fx.ids[PHASE_1]);
    expect(closure.commit).toBe(before);
    expect(closure.reason.length).toBeGreaterThanOrEqual(40);
    expect(closure.reason).toBe(
      MESSAGES.closureReasonPassed(1, { passed: 2, slug: SLUG, strategy: 'tdd', total: 2 })
    );

    // The result is evidence, so it must be on the story before anything is closed.
    const log = callLog(fx);
    const commentAt = log.findIndex(line => line.startsWith(`comment ${fx.ids[PHASE_1]} `));
    const closeAt = log.findIndex(line => line.startsWith(`close-with-reason ${fx.ids[PHASE_1]} `));
    expect(commentAt).toBeGreaterThanOrEqual(0);
    expect(closeAt).toBeGreaterThan(commentAt);
    expect(fx.tracker.commentsOn(fx.ids[PHASE_1]).map(c => c.text)).toEqual([
      MESSAGES.qualityGateComment(true, 2, 2, 'tdd'),
    ]);

    // The phase's own test files were the ones handed to the runner.
    expect(log).toContain(`test-run ${PHASE_1_FILES}`);

    // Real git: a new checkpoint commit carrying the beads export and nothing else.
    expect(git(fx, ['rev-parse', 'HEAD'])).not.toBe(before);
    expect(git(fx, ['log', '-1', '--format=%s'])).toBe(
      MESSAGES.checkpointCommit(`${SLUG} phase`, 1, 2, 2)
    );
    expect(git(fx, ['show', '--name-only', '--format=', 'HEAD']).split('\n')).toEqual([
      BEADS_EXPORT,
    ]);
    expect(git(fx, ['status', '--porcelain', '--', TRD_PATH])).toBe('');
  });

  test('the comment and commit texts are the reference file\'s own, not a paraphrase', () => {
    const reference = fs.readFileSync(REFERENCE, 'utf8');
    expect(reference).toContain(
      'Quality gate result: <PASS|FAIL> | passed: <passed>/<total> | strategy: <strategy>'
    );
    expect(reference).toContain('checkpoint (tests pass; passed <passed>/<total>)');
    expect(MESSAGES.qualityGateComment(false, 1, 3, 'tdd')).toBe(
      'Quality gate result: FAIL | passed: 1/3 | strategy: tdd'
    );
    expect(MESSAGES.checkpointCommit('widget-engine phase', 2, 7, 7)).toBe(
      'chore(widget-engine phase 2): checkpoint (tests pass; passed 7/7)'
    );
  });
});

describe('a failing gate refuses under a blocking strategy', () => {
  test('the refusal names the failing tests, nothing is closed, and the FAIL result is still recorded', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({
      failed: 1,
      failures: [{ file: 'tests/widget-store.test.js', line: 12, test: 'stores a widget' }],
      passed: 1,
      success: false,
      total: 2,
    });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('TESTS_FAILED');
    expect(envelope.error.message).toContain('tests/widget-store.test.js:12 stores a widget');
    expect(envelope.error.message).toContain(MESSAGES.ON_FAILURE_HINT.trim());

    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
    expect(fx.tracker.mutations().some(argv => argv[0].startsWith('close'))).toBe(false);
    expect(fx.tracker.commentsOn(fx.ids[PHASE_1]).map(c => c.text)).toEqual([
      MESSAGES.qualityGateComment(false, 1, 2, 'tdd'),
    ]);
  });

  // A runner that matched no test file (a Target File that does not exist, a pattern that
  // selects nothing) exits 0 with total 0. That is not evidence the phase works, so it must not
  // close the phase: the audit of missed criteria found a gate that passed on zero tests.
  test('a run of zero tests is a failed gate, not a pass, and the refusal says so', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 0, passed: 0, success: true, total: 0 });

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('TESTS_FAILED');
    expect(envelope.error.message).toMatch(/no tests ran/i);

    expect(fx.tracker.issues().find(issue => issue.id === fx.ids[PHASE_1]).status).toBe('open');
    expect(fx.tracker.mutations().some(argv => argv[0].startsWith('close'))).toBe(false);
    expect(fx.tracker.commentsOn(fx.ids[PHASE_1]).map(c => c.text)).toEqual([
      MESSAGES.qualityGateComment(false, 0, 0, 'tdd'),
    ]);
  });

  test('the same failure under characterization is informational: the story closes and the comment still says FAIL', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });

    const { envelope, exitCode } = run(fx, ['--strategy', 'characterization']);
    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expectMatchesOutputSchema(gateSpec(), envelope);
    expect(envelope.data.GATES[0]).toMatchObject({
      closed: true,
      gatePassed: true,
      strategy: 'characterization',
      success: false,
    });

    expect(fx.tracker.commentsOn(fx.ids[PHASE_1]).map(c => c.text)).toEqual([
      MESSAGES.qualityGateComment(false, 1, 2, 'characterization'),
    ]);
    expect(fx.tracker.closureOf(fx.ids[PHASE_1]).reason).toBe(
      MESSAGES.closureReasonInformational(1, {
        failed: 1,
        slug: SLUG,
        strategy: 'characterization',
        total: 2,
      })
    );
    expect(git(fx, ['log', '-1', '--format=%s'])).toBe(
      MESSAGES.checkpointCommitInformational(`${SLUG} phase`, 1, 1, 2)
    );
  });

  test('a repository that calls tdd informational in its own policy does not refuse', () => {
    const fx = gateRepo();
    finishPhase1(fx);
    fx.tracker.setTestResult({ failed: 1, passed: 1, success: false, total: 2 });
    fs.writeFileSync(
      path.join(fx.root, '.ensemble', 'engine.yaml'),
      'strategy_gate:\n  tdd: informational\n'
    );

    const { envelope, exitCode } = run(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.GATES[0]).toMatchObject({
      closed: true,
      gatePassed: true,
      strategy: 'tdd',
      success: false,
    });
  });
});
