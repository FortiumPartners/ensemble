'use strict';

/**
 * TRD-010-TEST (TRD-2026-e58625f1): every new lifecycle-report check can fail (PRD AC-007-1..5).
 *
 * Each new suite is run against a scratch copy of the package: once unmutated (must pass) and once per
 * mutation of the production file it guards (its named suite must then fail). Scratch is a fresh directory
 * under ~/.omp/lifecycle-e2e-mutation-scratch (never /tmp; override: LIFECYCLE_MUTATION_SCRATCH), removed
 * afterwards; the real sources are hashed before and after to prove none was written.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  ALL_MUTATIONS,
  NEW_MUTATIONS,
  SUITES,
  applyMutation,
  buildScratchCopy,
  hashRealSources,
  mutateCopy,
  runCloseSuite,
} = require('./helpers/close-report-mutation');

jest.setTimeout(900000);

const DEV_ROOT = path.join(__dirname, '..');
const NEW_SUITES = ['e2e', 'verdict', 'partial', 'bound'];

// Scenario name -> mutation. Each mutation names the suite that must fail.
const SCENARIOS = [
  ['writer removed', 'remove-generate-call-e2e', 'e2e'],
  ['figure altered', 'alter-figure', 'e2e'],
  ['generation slowed', 'slow-generation', 'bound'],
  ['partial label hidden', 'drop-partial-label', 'partial'],
  ['verdict coupled to generation', 'verdict-from-generation', 'verdict'],
];

describe('the new lifecycle-report checks can fail (AC-007-1..5)', () => {
  const base = process.env.LIFECYCLE_MUTATION_SCRATCH || path.join(os.homedir(), '.omp', 'lifecycle-e2e-mutation-scratch');
  let work;
  let before;

  beforeAll(() => {
    fs.mkdirSync(base, { recursive: true });
    work = fs.mkdtempSync(path.join(base, 'mutation-'));
    before = hashRealSources();
  });

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  const freshCopy = label => buildScratchCopy(path.join(work, label));

  test.each(NEW_SUITES)('unmutated scratch copy: the %s suite passes', suite => {
    const result = runCloseSuite(freshCopy(`unmutated-${suite}`), suite);
    expect(result.output).toMatch(/Tests:/);
    expect(result.passed).toBe(true);
    expect(result.numPassed).toBeGreaterThan(0);
  });

  test.each(SCENARIOS)('%s (%s): the %s suite fails on the copy', (scenario, name, suite) => {
    expect(ALL_MUTATIONS[name].suite).toBe(suite);
    const copy = freshCopy(name);
    const { before: real, after } = mutateCopy(copy, name);
    expect(after).not.toBe(real);
    const result = runCloseSuite(copy, suite);
    expect(result.passed).toBe(false);
    expect(result.numFailed).toBeGreaterThan(0);
  });

  test.each(Object.keys(NEW_MUTATIONS))('%s differs from the real file in one contiguous hunk', name => {
    const real = fs.readFileSync(path.join(DEV_ROOT, ALL_MUTATIONS[name].file), 'utf8');
    const mutated = applyMutation(real, name);
    const a = real.split('\n');
    const b = mutated.split('\n');
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    expect(a.length - head - tail).toBeLessThanOrEqual(8);
    expect(mutated).not.toBe(real);
  });

  test('the existing close mutations still target implement-close.js, the new ones their own file and suite', () => {
    for (const name of ['remove-generate-call', 'drop-failure-line', 'drop-override']) {
      expect(ALL_MUTATIONS[name]).toMatchObject({ file: path.join('lib', 'engine', 'verbs', 'implement-close.js'), suite: 'close' });
    }
    for (const [, name, suite] of SCENARIOS) {
      expect(ALL_MUTATIONS[name].suite).toBe(suite);
      expect(SUITES[suite]).toMatch(/^tests[\\/].*\.test\.js$/);
      expect(fs.existsSync(path.join(DEV_ROOT, ALL_MUTATIONS[name].file))).toBe(true);
    }
  });

  test('a pattern that is missing or occurs twice throws instead of passing silently', () => {
    for (const name of Object.keys(NEW_MUTATIONS)) {
      expect(() => applyMutation('nothing here', name)).toThrow(/exactly 1 match/);
      const real = fs.readFileSync(path.join(DEV_ROOT, ALL_MUTATIONS[name].file), 'utf8');
      expect(() => applyMutation(`${real}\n${real}`, name)).toThrow(/found 2/);
    }
  });

  test('an unknown suite is refused', () => {
    expect(() => runCloseSuite({ devDir: work }, 'nope')).toThrow(/unknown suite/);
  });

  test('real files untouched: hashes equal those taken before (checked last)', () => {
    expect(hashRealSources()).toEqual(before);
    expect(fs.readFileSync(path.join(DEV_ROOT, 'lib', 'lifecycle-usage-sources.js'), 'utf8')).not.toContain('Atomics.wait');
  });
});
