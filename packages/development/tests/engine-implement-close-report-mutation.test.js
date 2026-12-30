'use strict';

/**
 * TRD-006-TEST (TRD-2026-618a7d9b): the close suite can fail (PRD AC-006-3).
 *
 * Runs the engine close suite against scratch copies: once unmutated (must pass) and once per
 * mutation of implement-close.js (each must make at least one test fail). Scratch is a fresh
 * fs.mkdtempSync directory under ~/.omp/close-mutation-scratch (never /tmp; override: CLOSE_MUTATION_SCRATCH) removed afterwards; the real sources are hashed before and
 * after to prove they were not written.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  MUTATIONS,
  applyMutation,
  buildScratchCopy,
  hashRealSources,
  mutateCopy,
  runCloseSuite,
} = require('./helpers/close-report-mutation');

jest.setTimeout(900000);

const CLOSE_REL = path.join('lib', 'engine', 'verbs', 'implement-close.js');
const REAL_CLOSE = path.join(__dirname, '..', CLOSE_REL);

describe('close suite can fail (AC-006-3)', () => {
  // Scratch lives under ~/.omp, never the OS tmpdir (AGENTS.md); the test's own mkdtemp directory is removed in afterAll.
  const base = process.env.CLOSE_MUTATION_SCRATCH || path.join(os.homedir(), '.omp', 'close-mutation-scratch');
  let work;
  let before;

  beforeAll(() => {
    fs.mkdirSync(base, { recursive: true });
    work = fs.mkdtempSync(path.join(base, 'close-mutation-'));
    before = hashRealSources();
  });

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  function freshCopy(label) {
    return buildScratchCopy(path.join(work, label));
  }

  test('unmutated scratch copy: the engine close suite passes', () => {
    const result = runCloseSuite(freshCopy('unmutated'));
    expect(result.output).toMatch(/Tests:/);
    expect(result.passed).toBe(true);
    expect(result.numPassed).toBeGreaterThan(0);
  });

  test.each([
    ['remove-generate-call', 'call removed'],
    ['drop-failure-line', 'failure line removed'],
    ['drop-override', 'override dropped'],
  ])('%s (%s): at least one close test fails', (name) => {
    const copy = freshCopy(name);
    const { before: real, after } = mutateCopy(copy, name);
    expect(after).not.toBe(real);
    const result = runCloseSuite(copy);
    expect(result.passed).toBe(false);
    expect(result.numFailed).toBeGreaterThan(0);
  });

  test.each(Object.keys(MUTATIONS))('%s differs from the real file in exactly one place', (name) => {
    const real = fs.readFileSync(REAL_CLOSE, 'utf8');
    const mutated = applyMutation(real, name);
    const a = real.split('\n');
    const b = mutated.split('\n');
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    // everything outside [head, len - tail) is identical, so one contiguous hunk
    expect(a.slice(0, head)).toEqual(b.slice(0, head));
    expect(a.length - head - tail).toBeLessThanOrEqual(8);
    expect(mutated).not.toBe(real);
  });

  test('an unknown or non-matching mutation throws instead of passing silently', () => {
    expect(() => applyMutation('nothing here', 'drop-override')).toThrow(/exactly 1 match/);
    expect(() => applyMutation('x', 'bogus')).toThrow(/unknown mutation/);
  });

  test('refuses a scratch directory inside the repo tree', () => {
    expect(() => buildScratchCopy(path.join(__dirname, 'scratch-nope'))).toThrow(/repo tree/);
  });

  test('real files untouched: hashes equal those taken before (checked last)', () => {
    expect(hashRealSources()).toEqual(before);
    expect(fs.readFileSync(REAL_CLOSE, 'utf8')).toContain('generateForClose(');
  });
});
