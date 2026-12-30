#!/usr/bin/env node
'use strict';

const fs = require('fs');

function readJson(file) {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${file} must contain a JSON object`);
  return value;
}

function number(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number`);
  return value;
}

function totals(report) {
  if (!report || report.schemaVersion !== 2 || !report.provenance || typeof report.provenance.sourceCommit !== 'string' || !report.provenance.sourceCommit || report.provenance.sourceCommit === 'unknown' || typeof report.provenance.releaseVersion !== 'string' || !report.provenance.releaseVersion || report.provenance.releaseVersion === 'unknown' || typeof report.provenance.evalConfig !== 'string' || !report.provenance.evalConfig || report.provenance.evalConfig === 'unknown' || typeof report.provenance.packagesTree !== 'string' || !report.provenance.packagesTree || report.provenance.packagesTree === 'unknown' || typeof report.provenance.evalsTree !== 'string' || !report.provenance.evalsTree || report.provenance.evalsTree === 'unknown' || !report.coverage || !Array.isArray(report.coverage.evalIds) || !report.coverage.evalIds.length || !Number.isInteger(report.recordCount) || report.recordCount <= 0) {
    throw new Error('report must be schemaVersion 2 with provenance and a positive recordCount');
  }
  const byModel = {};
  if (report.modelUsage && typeof report.modelUsage === 'object') {
    for (const [model, usage] of Object.entries(report.modelUsage)) {
      const cost = number(usage.costUSD ?? usage.costUsd ?? usage.cost ?? 0, `${model} cost`);
      const inputTokens = number(usage.inputTokens, `${model} inputTokens`);
      const outputTokens = number(usage.outputTokens, `${model} outputTokens`);
      if (inputTokens + outputTokens <= 0) throw new Error(`${model} has no measured token usage`);
      byModel[model] = {
        costUsd: cost,
        inputTokens,
        outputTokens,
        cacheCreationInputTokens: number(usage.cacheCreationInputTokens ?? usage.cache_creation_input_tokens ?? 0, `${model} cacheCreationInputTokens`),
        cacheReadInputTokens: number(usage.cacheReadInputTokens ?? usage.cache_read_input_tokens ?? 0, `${model} cacheReadInputTokens`),
      };
    }
  }
  const totalCostUsd = report.totalCostUsd !== undefined
    ? number(report.totalCostUsd, 'totalCostUsd')
    : Object.values(byModel).reduce((sum, usage) => sum + usage.costUsd, 0);
  if (!Object.keys(byModel).length || totalCostUsd <= 0) throw new Error('report has no positive measured model spend');
  const modelCost = Object.values(byModel).reduce((sum, usage) => sum + usage.costUsd, 0);
  const judgeCostUsd = number(report.judgeCostUsd ?? 0, 'judgeCostUsd');
  if (Math.abs(modelCost + judgeCostUsd - totalCostUsd) > 0.000001) throw new Error('totalCostUsd does not reconcile with modelUsage and judge costs');
  // The per-eval breakdown is information only: a corrupt one is dropped and named in perEvalError, never thrown,
  // so it cannot stop the gate before approval_required and increase_usd are written.
  let perEval = null;
  let perEvalError = null;
  try {
    perEval = perEvalOf(report);
  } catch (error) {
    perEvalError = error.message;
  }
  return { totalCostUsd, byModel, provenance: report.provenance, perEval, perEvalError };
}

// Reports from before the breakdown existed have none, and that is not an error. A malformed one throws here and
// totals() turns that into perEvalError.
function perEvalOf(report) {
  if (report.perEval === undefined) return null;
  if (!report.perEval || typeof report.perEval !== 'object' || Array.isArray(report.perEval)) throw new Error('perEval must be an object keyed by eval id');
  const byEval = {};
  for (const [evalId, entry] of Object.entries(report.perEval)) {
    if (!entry || typeof entry !== 'object') throw new Error(`perEval ${evalId} must be an object`);
    const byModel = {};
    for (const [model, usage] of Object.entries(entry.modelUsage || {})) {
      if (!usage || typeof usage !== 'object') throw new Error(`perEval ${evalId} ${model} must be an object`);
      byModel[model] = number(usage.costUSD ?? usage.costUsd ?? 0, `perEval ${evalId} ${model} cost`);
    }
    byEval[evalId] = { costUsd: number(entry.costUsd, `perEval ${evalId} costUsd`), runs: number(entry.runs ?? 0, `perEval ${evalId} runs`), byModel };
  }
  return byEval;
}

// Per-eval change against the baseline, largest growth first. Null when either report has no breakdown, because a
// partial comparison would blame an eval for the whole spend the other side never recorded. Never feeds approvalRequired.
function perEvalDeltas(before, after) {
  if (!before || !after) return null;
  const rows = [];
  for (const evalId of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = before[evalId] ? before[evalId].costUsd : 0;
    const now = after[evalId] ? after[evalId].costUsd : 0;
    rows.push({ evalId, beforeUsd: was, afterUsd: now, deltaUsd: now - was });
  }
  return rows.sort((a, b) => b.deltaUsd - a.deltaUsd || a.evalId.localeCompare(b.evalId));
}

function summaryMarkdown(result) {
  const usd = (n) => `$${n.toFixed(2)}`;
  const signed = (n) => `${n < 0 ? '-' : '+'}${usd(Math.abs(n))}`;
  const { before, after, perEvalDeltas: deltas } = result;
  const lines = ['## Release spend per eval', ''];
  if (after.perEval) {
    lines.push('| Eval | Cost | Runs | By model |', '| --- | ---: | ---: | --- |');
    for (const [evalId, entry] of Object.entries(after.perEval).sort((a, b) => b[1].costUsd - a[1].costUsd || a[0].localeCompare(b[0]))) {
      lines.push(`| ${evalId} | ${usd(entry.costUsd)} | ${entry.runs} | ${Object.entries(entry.byModel).map(([m, c]) => `${m} ${usd(c)}`).join(', ')} |`);
    }
  } else if (after.perEvalError) {
    lines.push(`The current report's per-eval breakdown was ignored: ${after.perEvalError}.`);
  } else {
    lines.push('The current report has no per-eval breakdown.');
  }
  if (before.perEvalError) lines.push('', `The baseline's per-eval breakdown was ignored: ${before.perEvalError}.`);
  lines.push('', `### Change against ${before.provenance.releaseVersion}`, '');
  if (!deltas) {
    lines.push('No per-eval comparison: a report has no per-eval breakdown.');
  } else {
    lines.push('| Eval | Before | After | Change |', '| --- | ---: | ---: | ---: |');
    for (const row of deltas) lines.push(`| ${row.evalId} | ${usd(row.beforeUsd)} | ${usd(row.afterUsd)} | ${signed(row.deltaUsd)} |`);
  }
  return `${lines.join('\n')}\n`;
}

function compare(baseline, current, { noiseUsd = 1, noisePercent = 0.05, noiseTokens = 200000 } = {}) {
  number(noiseUsd, 'noiseUsd');
  number(noisePercent, 'noisePercent');
  const before = totals(baseline);
  const after = totals(current);
  if (before.provenance.evalConfig !== after.provenance.evalConfig) throw new Error('baseline and current evalConfig differ');
  if (before.provenance.evalsTree !== after.provenance.evalsTree) throw new Error('baseline and current evalsTree differ');
  if (before.recordCount !== after.recordCount) throw new Error('baseline and current recordCount differ');
  const beforeEvalIds = new Set(baseline.coverage.evalIds);
  const afterEvalIds = new Set(current.coverage.evalIds);
  // Evals the baseline measured must still be measured: losing coverage would hide spend, so it fails closed.
  const droppedEvalIds = [...beforeEvalIds].filter((id) => !afterEvalIds.has(id)).sort();
  if (droppedEvalIds.length) throw new Error(`current eval coverage dropped baseline evals: ${droppedEvalIds.join(', ')}`);
  // Evals added since the baseline release (their skill did not exist then) have no baseline to compare against,
  // and the report holds only per-model totals, so their spend cannot be separated. A human approves instead.
  const addedEvalIds = [...afterEvalIds].filter((id) => !beforeEvalIds.has(id)).sort();
  const increaseUsd = after.totalCostUsd - before.totalCostUsd;
  const thresholdUsd = Math.max(noiseUsd, before.totalCostUsd * noisePercent);
  const tokenGrowth = [];
  for (const model of new Set([...Object.keys(before.byModel), ...Object.keys(after.byModel)])) {
    const oldUsage = before.byModel[model] || {};
    const newUsage = after.byModel[model] || {};
    const costDelta = (newUsage.costUsd || 0) - (oldUsage.costUsd || 0);
    const costThreshold = Math.max(noiseUsd, (oldUsage.costUsd || 0) * noisePercent);
    if (costDelta > costThreshold) tokenGrowth.push({ model, field: 'costUsd', delta: costDelta, threshold: costThreshold });
    for (const field of ['inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens']) {
      const delta = (newUsage[field] || 0) - (oldUsage[field] || 0);
      const threshold = Math.max(noiseTokens, (oldUsage[field] || 0) * noisePercent);
      if (delta > threshold) tokenGrowth.push({ model, field, delta, threshold });
    }
  }
  const approvalRequired = increaseUsd > thresholdUsd || tokenGrowth.length > 0 || addedEvalIds.length > 0;
  return { before, after, increaseUsd, thresholdUsd, tokenGrowth, addedEvalIds, approvalRequired, perEvalDeltas: perEvalDeltas(before.perEval, after.perEval) };
}

function parse(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!['--baseline', '--current', '--noise-usd', '--noise-percent', '--expected-packages-tree', '--expected-source-commit', '--expected-baseline-packages-tree', '--expected-baseline-source-commit'].includes(key)) throw new Error(`unknown option ${key}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${key} needs a value`);
    const identity = key.includes('packages-tree') || key.includes('source-commit');
    options[key.slice(2).replaceAll('-', '')] = identity ? value : (key === '--baseline' || key === '--current' ? value : Number(value));
  }
  if (!options.baseline || !options.current) throw new Error('--baseline and --current are required');
  return options;
}

function assertIdentity(report, { packagesTree, sourceCommit } = {}, label = 'current') {
  if (packagesTree && report.provenance?.packagesTree !== packagesTree) throw new Error(`${label} packagesTree does not match expected shipped identity`);
  if (sourceCommit && report.provenance?.sourceCommit !== sourceCommit) throw new Error(`${label} sourceCommit does not match expected shipped identity`);
}

function main(argv = process.argv.slice(2)) {
  try {
    const options = parse(argv);
    const baseline = readJson(options.baseline);
    const current = readJson(options.current);
    assertIdentity(current, { packagesTree: options.expectedpackagestree, sourceCommit: options.expectedsourcecommit }, 'current');
    assertIdentity(baseline, { packagesTree: options.expectedbaselinepackagestree, sourceCommit: options.expectedbaselinesourcecommit }, 'baseline');
    const result = compare(baseline, current, { noiseUsd: options.noiseusd ?? 1, noisePercent: options.noisepercent ?? 0.05 });
    const output = { ...result, approvalRequired: result.approvalRequired ? 'true' : 'false' };
    console.log(JSON.stringify(output, null, 2));
    // The decision outputs come first; the per-eval summary is information only and must never drop them.
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `approval_required=${output.approvalRequired}\nincrease_usd=${result.increaseUsd.toFixed(2)}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      try {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(result));
      } catch (error) {
        console.error(`per-eval summary not written: ${error.message}`);
      }
    }
    return result.approvalRequired ? 10 : 0;
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = { summaryMarkdown, compare, totals, parse, assertIdentity, main };
