#!/usr/bin/env node
'use strict';

/**
 * What is left of the combined release spend cap after the first (current-version) eval loop.
 *
 * The cap bounds EVERYTHING the release gate spends: the current loop and the historical bootstrap loop, both arms of
 * both, judges included. The harness's own suite total (`totalCostUsd` of each `evals/results/*.json`, the sum of every
 * run it charged) is that figure. The spend REPORT (`release-spend-report.js`) counts the with-skill arm only, so
 * budgeting the bootstrap from it would hand loop 2 money loop 1 had already spent on its baseline arm.
 *
 * Usage: release-spend-remaining.js --results-dir DIR --cap USD --report FILE [--model M] [--runtime R]
 * Prints the remaining USD with two decimals. Refuses (exit 2, reason on stderr, nothing on stdout) when the evidence is
 * malformed, non-finite, negative, incomplete, from another invocation or does not match the report, or when nothing is left.
 */

const fs = require('fs');
const path = require('path');

const EPS = 1e-9;

function fail(message) {
  throw new Error(message);
}

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(`${name} must be a non-negative finite number`);
  return value;
}

/**
 * @param {string} resultsDir the directory the first loop wrote its harness result files to
 * @param {{cap: number, report: object, reportPath?: string, model?: string, runtime?: string}} expected
 *   `reportPath` is where the current report was written. The workflow's default puts it INSIDE the results directory
 *   (evals/results/release-spend.json), so it must not be read as a harness result file: it has no cap and is not spend.
 * @returns {{spent: number, remaining: number, files: number}}
 */
function remaining(resultsDir, { cap, report, reportPath, model, runtime }) {
  if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) fail('the cap must be a positive finite number');
  const reportFile = reportPath ? path.resolve(reportPath) : null;
  let names;
  try { names = fs.readdirSync(resultsDir).filter((entry) => entry.endsWith('.json') && path.resolve(resultsDir, entry) !== reportFile).sort(); } catch { fail(`cannot read the first loop's results directory ${resultsDir}`); }
  if (!names.length) fail(`no first-loop result files in ${resultsDir}: refusing to guess what was spent`);
  const reportRecords = Number.isInteger(report && report.recordCount) ? report.recordCount : fail('the current report has no recordCount');
  const reportCost = finite(report.totalCostUsd, 'the current report totalCostUsd');

  let spent = 0;
  let withSkillRecords = 0;
  let reusedCost = 0;
  for (const name of names) {
    let file;
    try { file = JSON.parse(fs.readFileSync(path.join(resultsDir, name), 'utf8')); } catch { fail(`${name} is not valid JSON`); }
    if (!file || typeof file !== 'object' || Array.isArray(file)) fail(`${name} is not a result object`);
    spent += finite(file.totalCostUsd, `${name} totalCostUsd`);
    // The loop was run with this cap: a file from another invocation (another cap, a replay, another model) is not this loop's spend.
    if (typeof file.maxUsd !== 'number' || Math.abs(file.maxUsd - cap) > EPS) fail(`${name} was written under cap ${JSON.stringify(file.maxUsd)}, not ${cap}: stale or foreign evidence`);
    if (file.replay !== null && file.replay !== undefined) fail(`${name} is a replay, not the release loop`);
    if (model !== undefined && file.requestedModel !== model) fail(`${name} is for model ${JSON.stringify(file.requestedModel)}, not ${model}`);
    if (runtime !== undefined && file.runtime !== runtime) fail(`${name} is for runtime ${JSON.stringify(file.runtime)}, not ${runtime}`);
    if (!Array.isArray(file.records) || !file.records.length) fail(`${name} has no records: incomplete evidence`);
    if (file.incomplete !== 0) fail(`${name} has ${JSON.stringify(file.incomplete)} incomplete run(s): the spend is not fully measured`);
    const withSkill = file.records.filter((record) => record && record.arm === 'with-skill');
    withSkillRecords += withSkill.length;
    // A run reused from the cache is charged $0 to the suite but the report counts what it originally measured.
    for (const record of withSkill) if (record.cached && typeof record.reusedCostUsd === 'number') reusedCost += record.reusedCostUsd;
  }
  // The report was built from the same files: the with-skill records must be the ones it counted, and the suite total
  // (every arm and judge) plus what cached runs carried over can only be at least the with-skill cost the report summed.
  if (withSkillRecords !== reportRecords) fail(`the results hold ${withSkillRecords} with-skill record(s) but the current report counts ${reportRecords}: not the same loop`);
  if (spent + reusedCost + EPS < reportCost) fail(`the suite total ${spent} plus ${reusedCost} reused from the cache is below the current report's with-skill cost ${reportCost}: not the same loop`);
  if (spent > cap + EPS) fail(`the first loop spent ${spent.toFixed(2)} USD, over the ${cap} USD cap`);

  const left = cap - spent;
  if (left.toFixed(2) === '0.00' || left <= 0) fail(`combined release spend cap exhausted: ${spent.toFixed(2)} of ${cap} USD spent by the first loop`);
  return { files: names.length, remaining: left, spent };
}

function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!['--results-dir', '--cap', '--report', '--model', '--runtime'].includes(key)) throw new Error(`unknown option ${key}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${key} needs a value`);
    options[key.slice(2)] = value;
  }
  if (!options['results-dir'] || !options.cap || !options.report) throw new Error('usage: release-spend-remaining.js --results-dir DIR --cap USD --report FILE [--model M] [--runtime R]');
  const cap = Number(options.cap);
  let report;
  try { report = JSON.parse(fs.readFileSync(options.report, 'utf8')); } catch { throw new Error(`cannot read the current report ${options.report}`); }
  const result = remaining(options['results-dir'], { cap, report, reportPath: options.report, model: options.model, runtime: options.runtime });
  console.log(result.remaining.toFixed(2));
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 2; }
}

module.exports = { main, remaining };
