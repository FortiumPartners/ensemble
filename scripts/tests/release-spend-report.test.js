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

test('refuses a report when the cost cap left evals that never ran, instead of dropping them from coverage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-truncated-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({
      maxUsd: 22.72,
      results: [{ id: 'eval-1', outcome: 'pass' }, { id: 'eval-3', outcome: 'incomplete', skipped: 'budget exhausted' }, { id: 'eval-2', outcome: 'incomplete' }],
      records: [{ arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 10, outputTokens: 20, outcome: 'pass' }],
    }));
    assert.throws(() => build(dir), /22\.72 USD cost cap.*eval-2, eval-3/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an eval that ran but is incomplete for another reason keeps its records and still builds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-ran-incomplete-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({
      results: [{ id: 'eval-1', outcome: 'incomplete', providerErrors: 1 }],
      records: [{ arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 10, outputTokens: 20, outcome: 'pass' }],
    }));
    assert.deepEqual(build(dir).coverage.evalIds, ['eval-1']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a run whose evals all ran, including failed ones, still builds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-complete-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({
      results: [{ id: 'eval-1', outcome: 'fail' }],
      records: [{ arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 10, outputTokens: 20, outcome: 'fail' }],
    }));
    assert.deepEqual(build(dir).coverage.evalIds, ['eval-1']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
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

test('breaks the spend down per eval and model, and the per-eval costs add up to the total', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-spend-per-eval-'));
  try {
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({ records: [
      { arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 1, inputTokens: 10, outputTokens: 20, outcome: 'pass' },
      { arm: 'with-skill', evalId: 'eval-1', model: 'opus', costUsd: 2.5, inputTokens: 5, outputTokens: 15, outcome: 'pass' },
      { arm: 'with-skill', evalId: 'eval-2', model: 'opus', costUsd: 4, inputTokens: 1, outputTokens: 2, outcome: 'fail' },
      { arm: 'without-skill', evalId: 'eval-2', model: 'opus', costUsd: 99, inputTokens: 1, outputTokens: 2, outcome: 'pass' },
    ] }));
    const built = build(dir);
    assert.deepEqual(Object.keys(built.perEval), ['eval-1', 'eval-2']);
    assert.equal(built.perEval['eval-1'].costUsd, 3.5);
    assert.equal(built.perEval['eval-1'].runs, 2);
    assert.equal(built.perEval['eval-1'].modelUsage.opus.costUSD, 2.5);
    assert.equal(built.perEval['eval-1'].modelUsage.sonnet.outputTokens, 20);
    assert.equal(built.perEval['eval-2'].modelUsage.opus.runs, 1);
    const sum = Object.values(built.perEval).reduce((total, entry) => total + entry.costUsd, 0);
    assert.equal(sum, built.totalCostUsd);
    // Each model's total is also the sum of that model across the evals.
    for (const [model, usage] of Object.entries(built.modelUsage)) {
      assert.equal(Object.values(built.perEval).reduce((total, entry) => total + (entry.modelUsage[model] ? entry.modelUsage[model].costUSD : 0), 0), usage.costUSD);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
