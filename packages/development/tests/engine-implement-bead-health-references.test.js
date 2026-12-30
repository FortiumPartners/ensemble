'use strict';

/**
 * `implement bead-health` (references and labels are counted over this TRD's beads only).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  MESSAGES,
  SLUG,
  EPIC,
  TASK,
  healthRepo,
  run,
  idsByPrefix,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('references and labels are counted over this TRD\'s beads only', () => {
  test('two open beads without a References block are counted and warned about', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    fx.tracker.setDescription(ids.get(TASK('TRD-001')), 'no references here\n');
    fx.tracker.setDescription(ids.get(TASK('TRD-002')), 'none here either\n');

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    expect(envelope.status).toBe('OK');
    expect(envelope.data.REFERENCES.missingCount).toBe(2);
    expect(envelope.data.REFERENCES.openScoped).toBe(12);
    expect(envelope.data.WARNINGS).toContain(MESSAGES.referencesWarning(2));
  });

  test('a bead-context failure is refused with every missing entry', () => {
    const fx = healthRepo();
    const ids = idsByPrefix(fx);
    fx.tracker.setDescription(
      ids.get(EPIC),
      '## References\nTRD: docs/TRD/missing.md\nRead-first: read the TRD.\n'
    );

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('BEAD_CONTEXT_FAILED');
    expect(envelope.error.message).toContain(
      'TRD file docs/TRD/missing.md cannot be read: ENOENT'
    );
    expect(envelope.error.details.missing).toContain(
      'TRD file docs/TRD/missing.md cannot be read: ENOENT'
    );
  });

  test('every scaffolded bead lacking the TRD label is counted, and a foreign TRD is not', () => {
    const fx = healthRepo({
      issues: [{ id: 'other-1', title: '[trd:widget-engine-v2] Implement TRD: other', type: 'epic' }],
    });

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(0);
    // The default create path carries no labels, so every one of this TRD's 12 beads lacks it,
    // and the lookalike slug of another TRD is not one of them.
    expect(envelope.data.LABELS).toEqual({ expected: SLUG, missingCount: 12 });
    expect(envelope.data.BEADS.found).toBe(12);
    expect(envelope.data.REFERENCES.openScoped).toBe(12);
    expect(envelope.data.REFERENCES.missingCount).toBe(0);
    expect(envelope.data.WARNINGS).toContain(MESSAGES.labelsWarning(12, SLUG));
  });

  test('an empty tracker is refused as not scaffolded', () => {
    const fx = healthRepo({ scaffold: false });

    const { envelope, exitCode } = run(fx);

    expect(exitCode).toBe(1);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('NOT_SCAFFOLDED');
    expect(envelope.error.message).toBe(MESSAGES.notScaffolded(SLUG));
  });
});
