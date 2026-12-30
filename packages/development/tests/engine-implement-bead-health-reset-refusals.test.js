'use strict';

/**
 * `implement bead-health` (reset-task: tracker failures, the side-effect gate and what counts as a bead).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  MESSAGES,
  TASK,
  healthRepo,
  run,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('reset-task reopens exactly one bead', () => {
  test('a tracker that cannot set a status says so instead of claiming the reset', () => {
    const fx = healthRepo({ declare: { setStatus: false } });

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002']);

    expect(exitCode).toBe(5);
    expect(envelope.status).toBe('UNAVAILABLE');
    expect(envelope.error.code).toBe('RESET_TASK_UNAVAILABLE');
  });

  test('without a run id the side-effect gate refuses before the status is written', () => {
    const fx = healthRepo();
    const hashBefore = fx.tracker.hash();

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002'], ['--non-interactive']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PREFLIGHT_REQUIRED');
    expect(fx.tracker.hash()).toBe(hashBefore);
  });

  test('reset-task cannot be combined with a labelling flag, and nothing runs', () => {
    const fx = healthRepo();
    const callsBefore = fx.tracker.calls().length;

    const withLabel = run(fx, ['--reset-task', 'TRD-002', '--label']);
    const withForeman = run(fx, ['--reset-task', 'TRD-002', '--foreman']);

    expect(withLabel.exitCode).toBe(1);
    expect(withLabel.envelope.error.code).toBe('RESET_TASK_EXCLUSIVE');
    expect(withLabel.envelope.error.message).toBe(MESSAGES.exclusive('--reset-task', '--label'));
    expect(withForeman.exitCode).toBe(1);
    expect(withForeman.envelope.error.code).toBe('RESET_TASK_EXCLUSIVE');
    expect(withForeman.envelope.error.message).toBe(
      MESSAGES.exclusive('--reset-task', '--foreman')
    );
    expect(fx.tracker.calls()).toHaveLength(callsBefore);
  });

  test('a bead that mentions the task marker in its prose matches the rule and refuses the run', () => {
    const fx = healthRepo({
      issues: [{ id: 'prose-1', title: `Fix the notes of ${TASK('TRD-002')} today`, type: 'task' }],
    });
    const bead = fx.tracker.issues().find(issue => issue.title.startsWith(TASK('TRD-002')));
    fx.tracker.setStatus(bead.id, 'closed');
    fx.tracker.setStatus('prose-1', 'closed');
    const hashBefore = fx.tracker.hash();

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002']);

    // The rule the TRD and the plan pin is that the title CONTAINS the marker, so a title that
    // mentions it in prose matches as well. Two matches are refused as ambiguous rather than
    // one of the two being guessed at, and no bead is reopened.
    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('RESET_TASK_AMBIGUOUS');
    expect(envelope.error.details.ids.slice().sort()).toEqual([bead.id, 'prose-1'].sort());
    expect(fx.tracker.hash()).toBe(hashBefore);
    expect(fx.tracker.issues().find(issue => issue.id === 'prose-1').status).toBe('closed');
    expect(fx.tracker.issues().find(issue => issue.id === bead.id).status).toBe('closed');
  });

  test('a tracker whose list carries a row that is not an issue is not read as one', () => {
    const fx = healthRepo();
    const bead = fx.tracker.issues().find(issue => issue.title.startsWith(TASK('TRD-002')));
    fx.tracker.setStatus(bead.id, 'closed');
    // The list answers with a row that is not an issue at all: a reader that took its title
    // would fail on it instead of resetting the one bead that carries the task id.
    fx.tracker.nullRowInList();

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002']);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data.RESET_TASK.beadId).toBe(bead.id);
    expect(fx.tracker.issues().find(issue => issue.id === bead.id).status).toBe('open');
  });
});
