#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number`);
  return value;
}

function integer(value, name) {
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  return value;
}

function addUsage(modelUsage, model, usage, fallbackCost) {
  const cost = finite(usage.costUSD ?? usage.costUsd ?? fallbackCost, `${model} costUsd`);
  const entry = modelUsage[model] || { costUSD: 0, inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, runs: 0 };
  entry.costUSD += cost;
  entry.inputTokens += integer(usage.inputTokens ?? 0, `${model} inputTokens`);
  entry.outputTokens += integer(usage.outputTokens ?? 0, `${model} outputTokens`);
  entry.cacheCreationInputTokens += integer(usage.cacheCreationInputTokens ?? usage.cache_creation_input_tokens ?? 0, `${model} cacheCreationInputTokens`);
  entry.cacheReadInputTokens += integer(usage.cacheReadInputTokens ?? usage.cache_read_input_tokens ?? 0, `${model} cacheReadInputTokens`);
  entry.runs += 1;
  modelUsage[model] = entry;
}

function build(resultsDir, metadata = {}) {
  const files = fs.readdirSync(resultsDir).filter((entry) => entry.endsWith('.json')).sort();
  if (!files.length) throw new Error('no result files found; refusing to publish an empty spend report');
  const modelUsage = {};
  let totalCostUsd = 0;
  let judgeCostUsd = 0;
  let recordCount = 0;
  const evalIds = new Set();
  // The same runs again, keyed by eval id, so a reviewer can see which eval spent what on which model.
  const perEval = {};
  for (const name of files) {
    const report = JSON.parse(fs.readFileSync(path.join(resultsDir, name), 'utf8'));
    if (!report || !Array.isArray(report.records) || !report.records.length) throw new Error(`${name} has no eval records; refusing an incomplete spend report`);
    // An eval the harness never started (its cost cap ran out first) is 'incomplete' with no with-skill records, so it
    // would silently drop out of coverage. An eval that ran but is 'incomplete' for another reason keeps its counted
    // records and is left to the record checks below.
    const recorded = new Set(report.records.filter((r) => r && r.arm === 'with-skill').map((r) => r.evalId));
    const neverRan = Array.isArray(report.results) ? report.results.filter((r) => r && r.outcome === 'incomplete' && !recorded.has(r.id)).map((r) => r.id) : [];
    if (neverRan.length) throw new Error(`${name} has evals that never ran (the ${report.maxUsd ?? 'unknown'} USD cost cap was reached before they started, or a provider or setup error stopped them): ${[...new Set(neverRan)].sort().join(', ')}; refusing a truncated spend report. Check the log, raise the cap if it was the cap, and run again.`);
    for (const run of report.records) {
      if (run.arm !== 'with-skill') continue;
      if (typeof run.evalId !== 'string' || !run.evalId) throw new Error(`${name} contains a record without evalId`);
      evalIds.add(run.evalId);
      if (!run || typeof run.model !== 'string' || !run.model || run.costUsd === null || run.costUsd === undefined) throw new Error(`${name} contains a record without model or measured cost`);
      if (run.outcome === 'incomplete' || run.outcome === 'timed_out') throw new Error(`${name} contains an incomplete eval record`);
      // A run reused from the cache is charged $0 to the suite but keeps what the original run measured.
      const cost = finite(run.cached && typeof run.reusedCostUsd === 'number' ? run.reusedCostUsd : run.costUsd, `${name} costUsd`);
      const usageModels = run.modelUsage && typeof run.modelUsage === 'object' ? Object.entries(run.modelUsage) : [[run.model, { costUSD: cost, inputTokens: run.inputTokens, outputTokens: run.outputTokens, cacheCreationInputTokens: run.cacheCreationInputTokens, cacheReadInputTokens: run.cacheReadInputTokens }]];
      const evalEntry = perEval[run.evalId] || (perEval[run.evalId] = { costUsd: 0, runs: 0, modelUsage: {} });
      for (const [model, usage] of usageModels) {
        addUsage(modelUsage, model, usage, usageModels.length === 1 ? cost : 0);
        addUsage(evalEntry.modelUsage, model, usage, usageModels.length === 1 ? cost : 0);
      }
      evalEntry.costUsd += cost;
      evalEntry.runs += 1;
      judgeCostUsd += finite(run.judgeCostUsd || 0, `${name} judgeCostUsd`);
      totalCostUsd += cost;
      recordCount += 1;
    }
  }
  if (recordCount === 0 || totalCostUsd <= 0) throw new Error('spend report has no positive measured spend; refusing to treat it as a release baseline');
  return {
    schemaVersion: 2,
    provenance: { releaseVersion: metadata.releaseVersion || 'unknown', sourceCommit: metadata.sourceCommit || 'unknown', packagesTree: metadata.packagesTree || 'unknown', evalsTree: metadata.evalsTree || 'unknown', evalConfig: metadata.evalConfig || 'unknown' },
    recordCount,
    totalCostUsd,
    judgeCostUsd,
    coverage: { evalIds: [...evalIds].sort(), evalSetHash: crypto.createHash('sha256').update([...evalIds].sort().join('\n')).digest('hex') },
    modelUsage,
    perEval: Object.fromEntries(Object.keys(perEval).sort().map((id) => [id, perEval[id]])),
  };
}

function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!['--results-dir', '--output', '--release-version', '--source-commit', '--packages-tree', '--evals-tree', '--eval-config'].includes(key)) throw new Error(`unknown option ${key}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${key} needs a value`);
    options[key.slice(2).replaceAll('-', '')] = value;
  }
  if (!options.resultsdir || !options.output) throw new Error('usage: release-spend-report.js --results-dir DIR --output FILE');
  const report = build(options.resultsdir, { releaseVersion: options.releaseversion, sourceCommit: options.sourcecommit, packagesTree: options.packagestree, evalsTree: options.evalstree, evalConfig: options.evalconfig });
  fs.writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 2; }
}

module.exports = { build, main };
