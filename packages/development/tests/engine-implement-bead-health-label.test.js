'use strict';

/**
 * `implement bead-health` (`--label` backfills the TRD label).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  expectMatchesOutputSchema,
  SLUG,
  healthSpec,
  healthRepo,
  run,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('--label backfills the TRD label through beads-label', () => {
  test('every scoped bead is labelled, and a second run labels nothing more', () => {
    const fx = healthRepo();

    const first = run(fx, ['--label']);

    expect(first.exitCode).toBe(0);
    expect(first.envelope.status).toBe('OK');
    expect(first.envelope.data.LABEL).toEqual({
      already: 0,
      label: SLUG,
      labeled: 12,
      matched: 12,
      skipped: false,
    });
    expect(fx.tracker.issues().filter(issue => (issue.labels || []).includes(SLUG))).toHaveLength(
      12
    );
    expectMatchesOutputSchema(healthSpec(), first.envelope);

    const second = run(fx, ['--label']);

    expect(second.exitCode).toBe(0);
    expect(second.envelope.data.LABEL).toEqual({
      already: 12,
      label: SLUG,
      labeled: 0,
      matched: 12,
      skipped: false,
    });
    // The health report is read before the label is written, so the second run is the one that
    // sees the first run's work.
    expect(second.envelope.data.LABELS.missingCount).toBe(0);
  });

  test('a tracker that cannot label is warned about, not refused', () => {
    const fx = healthRepo({ declare: { label: false } });

    const { envelope, exitCode } = run(fx, ['--label']);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data.LABEL.skipped).toBe(true);
    expect(envelope.data.LABEL.labeled).toBe(0);
    expect(
      envelope.data.WARNINGS.filter(warning => warning.startsWith('beads-label unavailable ('))
    ).toHaveLength(1);
    expect(fx.tracker.issues().some(issue => (issue.labels || []).includes(SLUG))).toBe(false);
  });

  test('a tracker whose label call fails is refused', () => {
    const fx = healthRepo();
    fx.tracker.failLabel();

    const { envelope, exitCode } = run(fx, ['--label']);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('LABEL_FAILED');
    expect(envelope.error.message.startsWith('ERROR: could not label the beads of this TRD: ')).toBe(
      true
    );
    expect(fx.tracker.issues().some(issue => (issue.labels || []).includes(SLUG))).toBe(false);
  });
});
