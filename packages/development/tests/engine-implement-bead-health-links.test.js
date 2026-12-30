'use strict';

/**
 * `implement bead-health` (the live edges: trackers whose list omits the links).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  MESSAGES,
  PHASE_1,
  PHASE_2,
  TASK,
  healthRepo,
  run,
  idsByPrefix,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('the live edges are diffed against the plan', () => {
  test('a tracker whose list omits the links is read bead by bead instead', () => {
    const fx = healthRepo({ listDependencies: false });
    const ids = idsByPrefix(fx);
    fx.tracker.dropEdge(ids.get(PHASE_2), ids.get(TASK('TRD-004')));

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.EDGES.checked).toBe(true);
    expect(envelope.data.EDGES.source).toBe('show');
    expect(envelope.data.EDGES.missing).toEqual([
      { blocked: PHASE_2, blocker: TASK('TRD-004'), type: 'task-blocks-story' },
    ]);
  });

  test('a tracker whose list carries the links of some beads only is read bead by bead too', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    // The list answers for the links of some rows only: the row of PHASE_1 carries none, so a
    // reader that trusts the list would report the edge PHASE_1 really has as missing.
    fx.tracker.stripListDependenciesFor([ids.get(PHASE_1)]);

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.EDGES.checked).toBe(true);
    expect(envelope.data.EDGES.source).toBe('show');
    expect(envelope.data.EDGES.missing).toEqual([]);
  });

  test('a tracker whose show answers for some beads only says so instead of reporting drift', () => {
    const fx = healthRepo({ listDependencies: false });
    const ids = idsByPrefix(fx);
    // The show answer carries the links of most beads but not of PHASE_2: a reader that trusted
    // the answers it got would report PHASE_2's own edges as missing.
    fx.tracker.stripShowDependenciesFor([ids.get(PHASE_2)]);

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.EDGES.checked).toBe(false);
    expect(envelope.data.EDGES.source).toBeNull();
    expect(envelope.data.EDGES.missing).toEqual([]);
    expect(envelope.data.EDGES.extra).toEqual([]);
    expect(envelope.data.EDGES.live).toBe(0);
    expect(typeof envelope.data.EDGES.reason).toBe('string');
    expect(envelope.data.WARNINGS).toContain(MESSAGES.edgesUnreadable(envelope.data.EDGES.reason));
  });

  test('a live edge of a bead sharing a prefix is not credited to the selected bead', () => {
    // Two beads carry the TRD-001 task prefix; the scaffold reuses the first, so the second is a
    // second bead with the same prefix.
    const fx = healthRepo({
      issues: [
        { id: 'dup-1', title: `${TASK('TRD-001')} first`, type: 'task' },
        { id: 'dup-2', title: `${TASK('TRD-001')} second`, type: 'task' },
      ],
    });
    const ids = idsByPrefix(fx);
    // The planned edge leaves PHASE_1 for the selected TRD-001 bead; only the bead sharing its
    // prefix carries it now.
    fx.tracker.dropEdge(ids.get(PHASE_1), ids.get(TASK('TRD-001')));
    fx.tracker.seedEdge(ids.get(PHASE_1), 'dup-2');

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.EDGES.checked).toBe(true);
    expect(envelope.data.EDGES.missing).toEqual([
      { blocked: PHASE_1, blocker: TASK('TRD-001'), type: 'task-blocks-story' },
    ]);
  });
});
