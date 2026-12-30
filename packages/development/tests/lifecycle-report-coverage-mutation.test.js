'use strict';

/**
 * TRD-010-TEST (#637, REQ-010): the runtime coverage suite is run against copies of the generator,
 * once unmutated (must pass) and once per deliberate break (must fail). Bundle breaks remove a
 * named tool from a copy of a runtime bundle and the bundle check must fail. The real files are
 * never written; a hash check proves it.
 */

const fs = require('fs');
const {
  GENERATOR_MUTATIONS, BUNDLE_MUTATIONS, makeCopy, applyMutation, runSuite, realHashes, mutateBundle,
} = require('./helpers/lifecycle-coverage-mutations');
const { checkBundle } = require('./helpers/lifecycle-bundle-check');

jest.setTimeout(180000);

const cleanups = [];
afterAll(() => cleanups.forEach(c => c()));

describe('TRD-010-TEST: the coverage mutation harness', () => {
  test('unmutated: the real code passes the coverage suite', () => {
    const copy = makeCopy();
    cleanups.push(copy.cleanup);
    const r = runSuite(copy.dir);
    expect(r.output).toMatch(/Tests:\s+(\d+ skipped, )?\d+ passed/);
    expect(r.status).toBe(0);
  });

  test.each(Object.keys(GENERATOR_MUTATIONS))('generator mutant that %s fails the suite', name => {
    const before = realHashes();
    const copy = makeCopy();
    cleanups.push(copy.cleanup);
    expect(applyMutation(copy.dir, GENERATOR_MUTATIONS[name])).toBeGreaterThan(0); // the break landed
    const r = runSuite(copy.dir);
    expect(r.status).not.toBe(0);
    expect(r.output).toMatch(/Tests:[^\n]*\d+ failed/);
    expect(realHashes()).toEqual(before); // the real source was never modified
  });

  test('the unmutated Codex bundle passes the bundle check', () => {
    const { BUNDLES } = require('./helpers/lifecycle-coverage-mutations');
    expect(checkBundle('codex', BUNDLES.codex.out).ok).toBe(true);
  });

  test.each(Object.keys(BUNDLE_MUTATIONS))('bundle mutant: %s fails the bundle check', name => {
    const { BUNDLES } = require('./helpers/lifecycle-coverage-mutations');
    const hashBefore = fs.readdirSync(BUNDLES.codex.out).join(',');
    const m = mutateBundle(BUNDLE_MUTATIONS[name]);
    cleanups.push(m.cleanup);
    expect(m.removed).toBe(true); // the tool really was in the copy
    expect(m.check.ok).toBe(false);
    expect(m.check.missing).toContain(BUNDLE_MUTATIONS[name].remove);
    expect(fs.readdirSync(BUNDLES.codex.out).join(',')).toBe(hashBefore);
    expect(fs.existsSync(require('path').join(BUNDLES.codex.out, BUNDLES.codex.vendorDir, BUNDLE_MUTATIONS[name].remove))).toBe(true); // real bundle intact
  });

  test('a mutation whose target text is absent changes nothing and is detectable', () => {
    const copy = makeCopy();
    cleanups.push(copy.cleanup);
    expect(applyMutation(copy.dir, { file: 'lib/lifecycle-report.js', from: 'no such text anywhere', to: 'x' })).toBe(0);
  });
});
