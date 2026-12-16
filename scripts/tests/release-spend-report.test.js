'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build } = require('../release-spend-report');

test('aggregates harness cost and tokens by model', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-report-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({ records: [{ arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 10, outputTokens: 20, outcome: 'pass' }, { arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 5, outputTokens: 15, outcome: 'pass' }] }));
    const built = build(dir);
    assert.equal(built.provenance.packagesTree, 'unknown');
    assert.equal(built.recordCount, 2);
    assert.equal(built.coverage.evalIds[0], 'eval-1');
    assert.equal(built.modelUsage.sonnet.outputTokens, 35);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rejects an empty results directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-empty-'));
  try { assert.throws(() => build(dir), /empty spend report/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a run reused from the cache keeps the cost and tokens its original run measured', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-cached-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({ records: [
      { arm: 'with-skill', evalId: 'eval-1', model: 'opus', costUsd: 0, cached: true, reusedCostUsd: 2.5, inputTokens: 10, outputTokens: 20, outcome: 'pass' },
      { arm: 'with-skill', evalId: 'eval-2', model: 'opus', costUsd: 1, inputTokens: 1, outputTokens: 2, outcome: 'pass' },
    ] }));
    const built = build(dir);
    assert.equal(built.totalCostUsd, 3.5);
    assert.equal(built.modelUsage.opus.costUSD, 3.5);
    assert.equal(built.modelUsage.opus.outputTokens, 22);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
