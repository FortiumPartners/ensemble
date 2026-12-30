'use strict';

/**
 * `implement bead-health` (the live edges: planned, missing and unresolved).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  expectMatchesOutputSchema,
  MESSAGES,
  TRD_PATH,
  SLUG,
  EPIC,
  PHASE_1,
  PHASE_2,
  TASK,
  healthSpec,
  healthRepo,
  run,
  scaffoldCalls,
  idsByPrefix,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('the live edges are diffed against the plan', () => {
  test('a dropped planned edge is missing and an unplanned one is extra', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    const plan = scaffoldCalls(fx);
    // One planned edge removed behind the engine's back, and the legacy inter-phase gate a
    // pre-planner scaffold used to wire seeded in its place.
    fx.tracker.dropEdge(ids.get(PHASE_1), ids.get(TASK('TRD-001')));
    fx.tracker.seedEdge(ids.get(TASK('TRD-003')), ids.get(TASK('TRD-002-TEST')));

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expectMatchesOutputSchema(healthSpec(), envelope);
    expect(envelope.data.EDGES.checked).toBe(true);
    expect(envelope.data.EDGES.source).toBe('list');
    expect(envelope.data.EDGES.planned).toBe(plan.deps.length);
    expect(envelope.data.EDGES.missing).toEqual([
      { blocked: PHASE_1, blocker: TASK('TRD-001'), type: 'task-blocks-story' },
    ]);
    expect(envelope.data.EDGES.extra).toEqual([
      { blocked: TASK('TRD-003'), blocker: TASK('TRD-002-TEST') },
    ]);
    expect(envelope.data.EDGES.unresolved).toEqual([]);
    expect(envelope.data.BEADS).toEqual({ found: 12, planned: 12 });
    expect(envelope.data.MODE).toBe('health');
    expect(envelope.data.TRD_SLUG).toBe(SLUG);
    expect(envelope.data.TRD_FILE_PATH).toBe(TRD_PATH);
  });

  test('a planned edge whose endpoint bead is gone is unresolved, not missing', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    // The epic is the one bead no other bead depends on, so removing it leaves no dangling
    // link behind -- only two planned edges with nowhere to land.
    fx.tracker.removeIssue(ids.get(EPIC));

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.EDGES.missing).toEqual([]);
    expect(envelope.data.EDGES.unresolved).toEqual([
      { blocked: EPIC, blocker: PHASE_1, type: 'story-blocks-epic' },
      { blocked: EPIC, blocker: PHASE_2, type: 'story-blocks-epic' },
    ]);
    expect(envelope.data.BEADS).toEqual({ found: 11, planned: 12 });
    expect(envelope.data.ROOT_EPIC_ID).toBeNull();
    expect(envelope.data.REFERENCES.beadContext).toEqual({ checked: false, missing: [], ok: null });
  });

  test('a tracker that reports no dependency data says so instead of reporting every edge missing', () => {
    const fx = healthRepo({ exposeDependencies: false, listDependencies: false });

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

});
