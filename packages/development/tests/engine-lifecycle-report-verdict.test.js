'use strict';

/**
 * TRD-006-TEST (TRD-2026-e58625f1): the completion verdict does not depend on report generation.
 *
 * The same pair is closed through the real `main()` with generation real, disabled and failing; the fields that
 * carry the verdict are compared apart from the lifecycle fields. Each mode needs its own repository (a close
 * cannot be repeated), built the same way.
 */

const { closeWithGeneration, readyCloseRepo, withScratchHome } = require('./helpers/lifecycle-e2e');

jest.setTimeout(240000);

const FAILING_SUITE = { exitCode: 1, output: 'FAIL tests/widget-store.test.js\n' };

/** Close a fresh repository in `mode`; `incomplete` leaves one failing suite and closes with the override. */
function run(mode, { incomplete = false } = {}) {
  return withScratchHome(() => {
    const fx = readyCloseRepo();
    if (incomplete) fx.tracker.setSuite(FAILING_SUITE);
    const out = closeWithGeneration(fx, mode, incomplete ? { envNonInteractive: true, args: ['--override-incomplete'] } : {});
    return { ...out, headCommitted: out.result.envelope && out.result.envelope.data && { ...out.result.envelope.data.COMMIT, sha: '<sha>' } };
  });
}

describe('a pair that completes', () => {
  let real;
  let off;
  beforeAll(() => { real = run('real'); off = run('off'); });

  test('both closes succeed with the COMPLETE verdict', () => {
    for (const r of [real, off]) {
      expect(r.result.exitCode).toBe(0);
      expect(r.verdict).toMatchObject({ VERDICT: 'COMPLETE', OVERRIDDEN: false, REVIEW: 'complete', MODE: 'single-pr' });
      expect(r.verdict.GAPS).toEqual(expect.arrayContaining(['Total gaps: 0']));
    }
  });

  test('the verdict fields and the verdict message are equal with generation real and off', () => {
    expect(off.verdict).toEqual(real.verdict);
    expect(off.verdictMessage).toBe(real.verdictMessage);
    expect(off.headCommitted).toEqual(real.headCommitted);
  });

  test('only the lifecycle fields differ: real writes a report, off writes none and says why', () => {
    expect(real.exists).toBe(true);
    expect(real.lifecycle.LIFECYCLE_REPORT_PATH).toMatch(/lifecycle-report\.md$/);
    expect(off.exists).toBe(false);
    expect(off.lifecycle.LIFECYCLE_REPORT_PATH).toBeUndefined();
    expect(off.lifecycle.MESSAGE_LIFECYCLE.join('\n')).toContain('generation disabled');
    expect(off.result.envelope.data.WARNINGS.join('\n')).toContain('generation disabled');
  });
});

describe('a pair with a gap closed with --override-incomplete', () => {
  let real;
  let off;
  beforeAll(() => { real = run('real', { incomplete: true }); off = run('off', { incomplete: true }); });

  test('both closes carry the INCOMPLETE verdict, overridden, with one listed gap', () => {
    for (const r of [real, off]) {
      expect(r.result.exitCode).toBe(0);
      expect(r.verdict).toMatchObject({ VERDICT: 'INCOMPLETE', OVERRIDDEN: true });
      expect(r.verdict.GAPS).toEqual(expect.arrayContaining(['Total gaps: 1']));
    }
  });

  test('the verdict and the listed gaps are equal with generation real and off', () => {
    expect(off.verdict).toEqual(real.verdict);
    expect(off.verdictMessage).toBe(real.verdictMessage);
    expect(off.verdict.GAPS.length).toBeGreaterThan(0);
  });
});

describe('generation that throws', () => {
  let off;
  let thrown;
  beforeAll(() => { off = run('off'); thrown = run('throws'); });

  test('the close still returns, with the same verdict fields as generation off', () => {
    expect(thrown.result.exitCode).toBe(0);
    expect(thrown.result.envelope.status).toBe('OK');
    expect(thrown.verdict).toEqual(off.verdict);
    expect(thrown.verdictMessage).toBe(off.verdictMessage);
    expect(thrown.headCommitted).toEqual(off.headCommitted);
  });

  test('the failure line is printed and no report is written', () => {
    expect(thrown.lifecycle.MESSAGE_LIFECYCLE.join('\n')).toMatch(/LIFECYCLE REPORT FAILED: .*generation exploded/);
    expect(thrown.result.envelope.data.WARNINGS.join('\n')).toMatch(/LIFECYCLE REPORT FAILED/);
    expect(thrown.lifecycle.LIFECYCLE_REPORT_PATH).toBeUndefined();
    expect(thrown.exists).toBe(false);
  });

  test('an unknown mode is rejected', () => {
    expect(() => closeWithGeneration({}, 'sideways')).toThrow(/unknown mode/);
  });
});

describe('the mocks do not leak', () => {
  test('after an off run, a real run still generates the report', () => {
    run('off');
    const real = run('real');
    expect(real.exists).toBe(true);
    expect(real.lifecycle.LIFECYCLE_REPORT_PATH).toBeDefined();
  });
});
