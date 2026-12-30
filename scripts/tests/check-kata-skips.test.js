'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluate, guardedTestFiles } = require('../check-kata-skips');

const ledger = (o) => JSON.stringify(o);
const results = (assertions) => ({ testResults: [{ assertionResults: assertions }] });
const a = (status, suite = 'S') => ({ status, title: 't', fullName: `${suite} t`, ancestorTitles: [suite] });

describe('check-kata-skips evaluate (TRD-030 AC-016-2, AC-016-3)', () => {
  test('passes with a nonzero skip count and the reason "tool absent"', () => {
    const r = evaluate([ledger({ suite: 'S', ran: false, reason: 'tool absent', checks: ['t'] })], results([a('pending')]));
    expect(r.ok).toBe(true);
    expect(r.skipped).toHaveLength(1);
  });
  test('fails when the skip count is zero', () => {
    expect(evaluate([], results([a('passed', 'other')])).ok).toBe(false);
  });
  test('fails when a kata-guarded test passed', () => {
    const r = evaluate([ledger({ suite: 'S', ran: false, reason: 'tool absent', checks: ['t'] })], results([a('passed')]));
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/reported passed/);
  });
  test('fails when a guarded suite ran or used another reason', () => {
    expect(evaluate([ledger({ suite: 'S', ran: true, checks: [] })], results([a('pending')])).ok).toBe(false);
    expect(evaluate([ledger({ suite: 'S', ran: false, reason: 'nope', checks: [] })], results([a('pending')])).ok).toBe(false);
  });
});

describe('check-kata-skips guardedTestFiles (#651: run only the kata-dependent tests)', () => {
  test('selects only test files that call guardKata, never the child-runner audits', () => {
    const root = path.join(os.homedir(), '.omp');
    fs.mkdirSync(root, { recursive: true });
    const dir = fs.mkdtempSync(path.join(root, 'kata-skips-'));
    try {
      fs.writeFileSync(path.join(dir, 'a.test.js'), "guardKata('A', () => {});");
      fs.writeFileSync(path.join(dir, 'b.test.js'), "test('plain', () => {});");
      fs.writeFileSync(path.join(dir, 'c.js'), "guardKata('C', () => {});");
      fs.writeFileSync(path.join(dir, 'kata-skip-audit.test.js'), "guardKata('X', () => {});");
      const files = guardedTestFiles(dir).map((f) => path.basename(f));
      expect(files).toEqual(['a.test.js']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  test('the default set is a strict subset of the development tests and is not empty', () => {
    const files = guardedTestFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.length).toBeLessThan(fs.readdirSync(path.join(__dirname, '..', '..', 'packages', 'development', 'tests')).filter((f) => f.endsWith('.test.js')).length);
  });
});
