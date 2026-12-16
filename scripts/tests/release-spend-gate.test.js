'use strict';

const assert = require('node:assert/strict');
const { compare, assertIdentity } = require('../release-spend-gate');
const report = (totalCostUsd, inputTokens = 100, outputTokens = 200) => ({ schemaVersion: 2, provenance: { sourceCommit: 'abc', releaseVersion: 'v1', packagesTree: 'pkg', evalsTree: 'eval', evalConfig: 'cfg' }, coverage: { evalIds: ['eval-1'] }, recordCount: 1, totalCostUsd, judgeCostUsd: 0, modelUsage: { sonnet: { costUSD: totalCostUsd, inputTokens, outputTokens, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } } });

test('aggregates model costs and stays below the justified noise threshold', () => {
  const result = compare(report(10, 100), report(10.5, 120));
  assert.equal(result.increaseUsd, 0.5);
  assert.equal(result.approvalRequired, false);
  assert.equal(result.after.byModel.sonnet.inputTokens, 120);
});

test('requires approval when the increase exceeds both noise floors', () => {
  const result = compare(report(10), report(12), { noiseUsd: 1, noisePercent: 0.05 });
  assert.equal(result.thresholdUsd, 1);
  assert.equal(result.approvalRequired, true);
});

test('negative movement never requires approval', () => {
  assert.equal(compare(report(12), report(10)).approvalRequired, false);
});

test('token-only growth requires approval', () => {
  assert.equal(compare(report(10, 100), report(10, 300000)).approvalRequired, true);
});

test('cache-token growth requires approval', () => {
  const before = report(10);
  const after = { ...report(10), modelUsage: { sonnet: { ...report(10).modelUsage.sonnet, cacheReadInputTokens: 250000 } } };
  assert.equal(compare(before, after).approvalRequired, true);
});

test('per-model cost growth cannot be hidden by another model decrease', () => {
  const before = report(10);
  before.modelUsage.opus = { costUSD: 5, inputTokens: 100, outputTokens: 200, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };
  before.totalCostUsd = 15; // reports must reconcile: sonnet 10 + opus 5
  const after = report(13);
  after.modelUsage.sonnet.costUSD = 5;
  after.modelUsage.opus = { costUSD: 8, inputTokens: 100, outputTokens: 200, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };
  assert.equal(compare(before, after).approvalRequired, true);
});

test('coverage and eval tree mismatches fail closed', () => {
  const baseline = report(10);
  const current = { ...report(9), coverage: { evalIds: ['eval-2'] }, provenance: { ...report(9).provenance, evalsTree: 'changed' } };
  assert.throws(() => compare(baseline, current), /evalsTree|coverage/);
});

test('record count mismatches fail closed even when spend decreases', () => {
  const baseline = report(10);
  const current = { ...report(9), recordCount: 2, coverage: { evalIds: ['eval-1', 'eval-2'] } };
  assert.throws(() => compare(baseline, current), /recordCount|coverage/);
});

test('evidence identity mismatches fail closed', () => {
  const candidate = report(10);
  assert.throws(() => assertIdentity(candidate, { packagesTree: 'shipped-tree' }), /packagesTree/);
  assert.throws(() => assertIdentity(candidate, { sourceCommit: 'shipped-commit' }), /sourceCommit/);
  assert.throws(() => assertIdentity(candidate, { packagesTree: 'previous-tree' }, 'baseline'), /baseline/);
});
