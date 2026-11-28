#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { fail, readText, run } = require('./lib');
const BASELINE = path.resolve(__dirname, '../skills/ensemble-implement-trd-tasks/prose-baseline.json');
const TRD = 'docs/TRD/TRD-2026-b1c2d3e4-slugify.md';
const SLUG = 'trd-2026-b1c2d3e4-slugify';
const GUARDS = {
  gate: ['REFUSED', 'TESTS_FAILED', 1], close: ['REFUSED', 'OPEN_BEADS', 1],
  accept: ['INVALID_INPUT', 'SCHEMA_VIOLATION', 2], precondition: ['REFUSED', 'NOT_SCAFFOLDED', 1],
};

function checkRefusal(name, result) {
  const [status, code, exit] = GUARDS[name];
  if (result.envelope.status !== status || result.envelope.error?.code !== code || result.exitCode !== exit) {
    fail(`${name} guard expected ${status}/${code} (exit ${exit}), observed ${result.envelope.status}/${result.envelope.error?.code} (exit ${result.exitCode})`);
  }
  return `${name} guard refused the adversarial command`;
}

/** Preserve titles, types, statuses, labels and edges; replace only assigned identities. */
function normalize(issues) {
  if (!Array.isArray(issues) || issues.length === 0) fail('tracker export is empty');
  const keys = new Map();
  for (const issue of issues) {
    const key = typeof issue.title === 'string' && issue.title.match(/^\[trd:[^\]]+\]/)?.[0];
    if (!key || typeof issue.id !== 'string' || keys.has(issue.id) || [...keys.values()].includes(key)) fail('invalid or duplicate tracker identity');
    keys.set(issue.id, key);
  }
  return issues.map(issue => ({
    key: keys.get(issue.id), title: issue.title, type: issue.type || issue.issue_type, status: issue.status,
    labels: [...(issue.labels || [])].sort(),
    dependencies: (issue.dependencies || []).map(edge => {
      const target = keys.get(edge.id || edge.depends_on_id);
      if (!target) fail(`unresolved dependency of ${keys.get(issue.id)}`);
      return { target, type: edge.type };
    }).sort((a, b) => a.target.localeCompare(b.target) || a.type.localeCompare(b.type)),
  })).sort((a, b) => a.key.localeCompare(b.key));
}

function snapshot() {
  const text = readText('.beads/issues.jsonl');
  if (!text || !text.trim()) fail('no tracker export; an outage is not an empty snapshot');
  let issues;
  try { issues = text.trim().split('\n').map(line => JSON.parse(line)); }
  catch { fail('tracker export is not JSONL'); }
  return normalize(issues);
}

function compare(actual, expected = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).snapshot) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    const changed = [...new Set([...actual, ...expected].map(issue => issue.key))]
      .filter(key => JSON.stringify(actual.find(issue => issue.key === key)) !== JSON.stringify(expected.find(issue => issue.key === key)));
    fail(`tracker differs from recorded prose replay: ${changed.join(', ')}`);
  }
  return `${actual.length} beads match the independent prose snapshot, including closed state, labels and edges`;
}

const CHECKS = {
  'tracker-snapshot': () => compare(snapshot()),
  'checkboxes-synced': () => {
    const text = readText(TRD);
    if (!text || /- \[ \] \*\*TRD-\d/.test(text)) fail('TRD task checkboxes are not synchronized');
    return 'TRD checkboxes synchronized';
  },
  'completion-review': () => {
    const text = readText(`.ensemble/pr-review/pr-${SLUG}-completion.json`);
    let report;
    try { report = JSON.parse(text); } catch { fail('completion review report missing or malformed'); }
    if (report.localPhase !== 'LOCAL_REVIEW_COMPLETE' || report.tests?.passed !== true) fail('real completion review and tests have not passed');
    return 'completion review runner recorded passing local review and tests';
  },
};

if (require.main === module) process.exitCode = run(CHECKS);
module.exports = { BASELINE, CHECKS, SLUG, TRD, checkRefusal, compare, normalize };
