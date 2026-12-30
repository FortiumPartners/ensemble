'use strict';

/**
 * `implement bead-health` (`--foreman`: refusals and the side-effect gate).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  FOREMAN_LABEL,
  TASK,
  healthRepo,
  run,
  idsByPrefix,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('--foreman tags the beads a build dispatches', () => {
  test('a tracker whose label call fails names the bead it stopped at', () => {
    const fx = healthRepo();
    fx.tracker.failLabel();

    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('FOREMAN_TAGGING_FAILED');
    expect(envelope.error.details.titlePrefix).toBe(TASK('TRD-001'));
    expect(envelope.error.message).toContain(
      `could not tag bead '${TASK('TRD-001')}' with foreman-exec`
    );
    expect(envelope.error.message).toContain('Nothing further was tagged.');
    expect(fx.tracker.issues().some(issue => (issue.labels || []).includes(FOREMAN_LABEL))).toBe(
      false
    );
  });

  test('a refused work-graph step stops the run before any tagging', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    fx.tracker.seedEdge(ids.get(TASK('TRD-001')), ids.get(TASK('TRD-002')));

    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('WORK_GRAPH_FINDINGS');
    expect(fx.tracker.calls().some(argv => argv[0] === 'label')).toBe(false);
  });

  test('an unavailable work-graph backend does not stop the tagging', () => {
    const fx = healthRepo({ workGraph: 'unavailable' });

    const { envelope, exitCode } = run(fx, ['--foreman']);

    expect(exitCode).toBe(0);
    expect(envelope.data.WORK_GRAPH.status).toBe('unavailable');
    expect(envelope.data.FOREMAN.tagged).toBe(9);
  });

  test('without a run id the side-effect gate refuses before any bead is tagged', () => {
    const fx = healthRepo();
    const hashBefore = fx.tracker.hash();

    const { envelope, exitCode } = run(fx, ['--foreman'], ['--non-interactive']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PREFLIGHT_REQUIRED');
    expect(fx.tracker.hash()).toBe(hashBefore);
  });
});
