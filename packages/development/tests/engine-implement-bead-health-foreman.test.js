'use strict';

/**
 * `implement bead-health` (`--foreman` tags the beads: the tagging itself).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  expectMatchesOutputSchema,
  MESSAGES,
  FOREMAN_LABEL,
  TASK,
  healthSpec,
  healthRepo,
  run,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('--foreman tags the beads a build dispatches', () => {
  /** A bead the build dispatches: a task, its test or a synthesised test, never epic or story. */
  const dispatched = issue => /^\[trd:[^\]]*:task:/.test(String(issue.title));

  test('every task-level bead carries foreman-exec, no epic or story does, and the tracker is synced', () => {
    const fx = healthRepo();
    const taskCount = fx.tracker.issues().filter(dispatched).length;
    const syncedBefore = fx.tracker.calls().filter(argv => argv[0] === 'sync').length;

    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(taskCount).toBe(9);
    expect(envelope.data.FOREMAN).toEqual({
      alreadyTagged: 0,
      labelled: taskCount,
      listed: taskCount,
      tagged: taskCount,
    });
    for (const issue of fx.tracker.issues()) {
      expect((issue.labels || []).includes(FOREMAN_LABEL)).toBe(dispatched(issue));
    }
    expect(fx.tracker.calls().filter(argv => argv[0] === 'sync').length).toBe(syncedBefore + 1);
    expectMatchesOutputSchema(healthSpec(), envelope);
  });

  test('a second run tags nothing again', () => {
    const fx = healthRepo();
    const taskCount = fx.tracker.issues().filter(dispatched).length;

    expect(run(fx, ['--foreman']).exitCode).toBe(0);
    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(0);
    expect(envelope.data.FOREMAN).toEqual({
      alreadyTagged: taskCount,
      labelled: 0,
      listed: taskCount,
      tagged: taskCount,
    });
  });

  test('a tracker that loses a label is refused with both counts', () => {
    const fx = healthRepo();
    const lost = fx.tracker.issues().find(issue => issue.title.startsWith(TASK('TRD-002')));
    fx.tracker.dropLabelFor([lost.id]);

    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('FOREMAN_TAGGING_INCOMPLETE');
    expect(envelope.error.message).toBe(MESSAGES.foremanTaggingIncomplete(9, 8));
    expect(envelope.error.message.startsWith(MESSAGES.FOREMAN_TAGGING_INCOMPLETE)).toBe(true);
    expect(envelope.error.details).toEqual({ listed: 8, tagged: 9 });
  });

});
