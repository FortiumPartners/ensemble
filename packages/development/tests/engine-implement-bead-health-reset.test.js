'use strict';

/**
 * `implement bead-health` (reset-task reopens exactly one bead: the happy path and refused task ids).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  expectMatchesOutputSchema,
  MESSAGES,
  TRD_PATH,
  SLUG,
  TASK,
  healthSpec,
  healthRepo,
  run,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('reset-task reopens exactly one bead', () => {
  test('the one bead carrying the task id is set back to open', () => {
    const fx = healthRepo();
    const bead = fx.tracker.issues().find(issue => issue.title.startsWith(TASK('TRD-002')));
    fx.tracker.setStatus(bead.id, 'closed');

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002']);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data).toEqual({
      MODE: 'reset-task',
      RESET_TASK: {
        beadId: bead.id,
        previousStatus: 'closed',
        status: 'open',
        taskId: 'TRD-002',
      },
      TRD_FILE_PATH: TRD_PATH,
      TRD_SLUG: SLUG,
      WARNINGS: [],
    });
    expect(fx.tracker.issues().find(issue => issue.id === bead.id).status).toBe('open');
    expectMatchesOutputSchema(healthSpec(), envelope);
  });

  test('a task id no bead carries is refused in the skill\'s own words', () => {
    const fx = healthRepo();
    const hashBefore = fx.tracker.hash();

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-999']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('RESET_TASK_NOT_FOUND');
    expect(envelope.error.message).toBe(MESSAGES.resetTaskNotFound('TRD-999', SLUG));
    expect(fx.tracker.hash()).toBe(hashBefore);
  });

  test('a task id two beads carry is refused as ambiguous', () => {
    // Two beads already carry this task id, so the scaffold reuses the first and leaves the
    // second in place: the tracker now answers for TRD-002 twice.
    const fx = healthRepo({
      issues: [
        { id: 'dup-1', title: `${TASK('TRD-002')} Read widget storage` },
        { id: 'dup-2', title: `${TASK('TRD-002')} Read widget storage (copy)` },
      ],
    });
    const hashBefore = fx.tracker.hash();

    const { envelope, exitCode } = run(fx, ['--reset-task', 'TRD-002']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('RESET_TASK_AMBIGUOUS');
    expect(envelope.error.message).toBe(MESSAGES.RESET_TASK_AMBIGUOUS);
    expect(envelope.error.details.ids).toEqual(['dup-1', 'dup-2']);
    expect(fx.tracker.hash()).toBe(hashBefore);
  });

});
