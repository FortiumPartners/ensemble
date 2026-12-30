'use strict';

/**
 * TRD-010-TEST: the mutation harness itself. The harness (the mutations, the temp copy and the suite
 * runner) is TRD-010's deliverable in tests/helpers/lifecycle-report-mutations.js; these scenarios run it.
 */

const { MUTATIONS, realHashes, makeCopy, applyMutation, runSuite, cleanup } = require('./helpers/lifecycle-report-mutations');

jest.setTimeout(180000);

afterAll(cleanup);

describe('TRD-010-TEST: the mutation harness', () => {
  test('unmutated: the real generator passes the suite', () => {
    const r = runSuite(makeCopy());
    expect(r.output).toMatch(/Tests:\s+(\d+ skipped, )?\d+ passed/);
    expect(r.status).toBe(0);
  });

  test.each(Object.keys(MUTATIONS))('mutant that %s fails the suite', name => {
    const before = realHashes();
    const dir = makeCopy();
    expect(applyMutation(dir, MUTATIONS[name])).toBeGreaterThan(0); // the break really landed
    const r = runSuite(dir);
    expect(r.status).not.toBe(0);
    expect(r.output).toMatch(/Tests:[^\n]*\d+ failed/);
    expect(realHashes()).toEqual(before); // the real source was never modified
  });

  test('a mutation whose target text is absent changes nothing and is detectable', () => {
    const dir = makeCopy();
    expect(applyMutation(dir, { file: 'lib/lifecycle-report.js', from: 'no such text anywhere', to: 'x' })).toBe(0);
  });
});
