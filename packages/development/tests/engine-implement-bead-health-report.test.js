'use strict';

/**
 * `implement bead-health` (the work-graph step gates the report).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  MESSAGES,
  TASK,
  healthRepo,
  run,
  idsByPrefix,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('the work-graph step gates the report', () => {
  test('a dependency cycle is refused with the findings', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    // TRD-002 already depends on TRD-001; this closes the loop.
    fx.tracker.seedEdge(ids.get(TASK('TRD-001')), ids.get(TASK('TRD-002')));

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('WORK_GRAPH_FINDINGS');
    expect(envelope.error.details.findings.length).toBeGreaterThan(0);
    expect(envelope.error.details.findings.some(finding => finding.type === 'cycle')).toBe(true);
    expect(envelope.error.message).toBe(
      MESSAGES.workGraphFindings(envelope.error.details.findings.length)
    );
  });

  test('an unavailable work-graph backend is warned about and skipped', () => {
    const fx = healthRepo({ workGraph: 'unavailable' });

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data.WORK_GRAPH.status).toBe('unavailable');
    expect(envelope.data.WORK_GRAPH.skipped).toEqual(['work-graph.plan', 'work-graph.graph-health']);
    expect(envelope.data.WORK_GRAPH.findings).toEqual([]);
    expect(
      envelope.data.WARNINGS.filter(warning => warning.startsWith('work-graph.'))
    ).toHaveLength(2);
  });

  test('a healthy graph is reported clean and dependency aware', () => {
    const fx = healthRepo();

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.data.WORK_GRAPH.status).toBe('clean');
    expect(envelope.data.WORK_GRAPH.findings).toEqual([]);
    expect(envelope.data.WORK_GRAPH.skipped).toEqual([]);
    expect(envelope.data.WORK_GRAPH.dependencyAware).toBe(true);
    expect(envelope.data.WORK_GRAPH.orderingSource).toBe('tracker-links');
  });
});
