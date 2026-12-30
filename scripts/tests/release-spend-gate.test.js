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

test('baseline evals the current run no longer covers fail closed', () => {
  const baseline = { ...report(10), coverage: { evalIds: ['eval-1', 'eval-2'] } };
  const current = { ...report(9), coverage: { evalIds: ['eval-1'] } };
  assert.throws(() => compare(baseline, current), /dropped baseline evals: eval-2/);
});

test('evals added since the baseline need approval even when spend decreases', () => {
  const baseline = report(10);
  const current = { ...report(9), coverage: { evalIds: ['eval-1', 'eval-3', 'eval-2'] } };
  const result = compare(baseline, current);
  assert.deepEqual(result.addedEvalIds, ['eval-2', 'eval-3']);
  assert.equal(result.approvalRequired, true);
});

test('an unchanged eval set with lower spend still needs no approval', () => {
  const result = compare(report(10), report(9));
  assert.deepEqual(result.addedEvalIds, []);
  assert.equal(result.approvalRequired, false);
});

test('evidence identity mismatches fail closed', () => {
  const candidate = report(10);
  assert.throws(() => assertIdentity(candidate, { packagesTree: 'shipped-tree' }), /packagesTree/);
  assert.throws(() => assertIdentity(candidate, { sourceCommit: 'shipped-commit' }), /sourceCommit/);
  assert.throws(() => assertIdentity(candidate, { packagesTree: 'previous-tree' }, 'baseline'), /baseline/);
});

const { summaryMarkdown } = require('../release-spend-gate');
const withPerEval = (base, perEval) => ({ ...base, perEval: Object.fromEntries(Object.entries(perEval).map(([id, cost]) => [id, { costUsd: cost, runs: 1, modelUsage: { sonnet: { costUSD: cost } } }])) });

test('per-eval deltas list the largest growth first and do not change the approval decision', () => {
  const baseline = withPerEval(report(10), { a: 5, b: 3, c: 2 });
  const current = withPerEval(report(10.5), { a: 4, b: 5, c: 1.5 });
  const plain = compare(report(10), report(10.5));
  const result = compare(baseline, current);
  assert.deepEqual(result.perEvalDeltas.map((row) => row.evalId), ['b', 'c', 'a']);
  assert.equal(result.perEvalDeltas[0].deltaUsd, 2);
  assert.equal(result.approvalRequired, plain.approvalRequired);
  assert.equal(result.thresholdUsd, plain.thresholdUsd);
  assert.equal(result.increaseUsd, plain.increaseUsd);
});

test('a baseline without perEval still loads and the per-eval part is skipped', () => {
  const result = compare(report(10), withPerEval(report(12), { a: 12 }));
  assert.equal(result.perEvalDeltas, null);
  assert.equal(result.approvalRequired, true);
  const text = summaryMarkdown(result);
  assert.match(text, /No per-eval comparison/);
  assert.match(text, /\| a \| \$12\.00 \| 1 \| sonnet \$12\.00 \|/);
});

test('the job summary shows the change per eval', () => {
  const result = compare(withPerEval(report(10), { a: 4, b: 6 }), withPerEval(report(13), { a: 4, b: 9 }));
  const text = summaryMarkdown(result);
  assert.match(text, /\| b \| \$6\.00 \| \$9\.00 \| \+\$3\.00 \|/);
  assert.ok(text.indexOf('| b | $6.00') < text.indexOf('| a | $4.00 | $4.00'));
});

const malformed = {
  'an array': [],
  'a non-object entry': { a: 5 },
  'a null entry': { a: null },
  'a missing costUsd': { a: { runs: 1, modelUsage: {} } },
  'a negative costUsd': { a: { costUsd: -1, runs: 1, modelUsage: {} } },
  'a null model usage': { a: { costUsd: 1, runs: 1, modelUsage: { sonnet: null } } },
};

for (const [name, perEval] of Object.entries(malformed)) {
  test(`a malformed perEval (${name}) is ignored and never changes the gate decision`, () => {
    const plain = compare(report(10), report(12));
    for (const [baseline, current] of [[report(10), { ...report(12), perEval }], [{ ...report(10), perEval }, report(12)]]) {
      const result = compare(baseline, current);
      assert.equal(result.approvalRequired, plain.approvalRequired);
      assert.equal(result.increaseUsd, plain.increaseUsd);
      assert.equal(result.perEvalDeltas, null);
      assert.match(summaryMarkdown(result), /per-eval breakdown was ignored/);
    }
  });
}

test('main writes approval_required and increase_usd even when a perEval is malformed or the summary cannot be written', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-gate-'));
  try {
    const write = (name, value) => { const file = path.join(dir, name); fs.writeFileSync(file, JSON.stringify(value)); return file; };
    const baseline = write('baseline.json', { ...report(10), perEval: { a: { costUsd: 10, runs: 1, modelUsage: { sonnet: null } } } });
    const current = write('current.json', report(12));
    const outputFile = path.join(dir, 'output');
    const saved = { out: process.env.GITHUB_OUTPUT, summary: process.env.GITHUB_STEP_SUMMARY, log: console.log, err: console.error };
    process.env.GITHUB_OUTPUT = outputFile;
    process.env.GITHUB_STEP_SUMMARY = path.join(dir, 'missing-dir', 'summary');
    console.log = () => {};
    console.error = () => {};
    let code;
    try { code = require('../release-spend-gate').main(['--baseline', baseline, '--current', current]); } finally {
      console.log = saved.log; console.error = saved.err;
      if (saved.out === undefined) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = saved.out;
      if (saved.summary === undefined) delete process.env.GITHUB_STEP_SUMMARY; else process.env.GITHUB_STEP_SUMMARY = saved.summary;
    }
    assert.equal(code, 10);
    assert.equal(fs.readFileSync(outputFile, 'utf8'), 'approval_required=true\nincrease_usd=2.00\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
