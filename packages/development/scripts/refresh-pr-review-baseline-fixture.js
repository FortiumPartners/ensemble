'use strict';

// Explicit maintenance command; the default test suite never calls GitHub.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { computeMetrics, checkAgainstBaseline } = require('../lib/pr-review-metrics');

const root = path.resolve(__dirname, '../../..');
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'docs/guides/review-baseline-2026-10-27.json'), 'utf8'));
const destination = path.join(__dirname, '../tests/fixtures/pr-review-baseline-2026-10-27.json');
const gh = (args) => JSON.parse(execFileSync('gh', args, {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000,
}));

const cutoff = Date.parse(baseline.cohort.latest_created_at);
const numbers = gh(['pr', 'list', '--repo', baseline.repository, '--state', 'merged', '--limit', '1000', '--json', 'number,createdAt'])
  .filter((entry) => Date.parse(entry.createdAt) <= cutoff)
  .map((entry) => entry.number)
  .sort((a, b) => a - b);

// Keep the real fields consumed by computeMetrics; omit unrelated API metadata.
const prs = numbers.map((number) => {
  const pr = gh(['pr', 'view', String(number), '--repo', baseline.repository, '--json', 'number,title,author,createdAt,mergedAt,reviews,comments,commits']);
  return {
    number: pr.number, title: pr.title, author: { login: pr.author?.login ?? null },
    createdAt: pr.createdAt, mergedAt: pr.mergedAt,
    reviews: pr.reviews.map((r) => ({ author: { login: r.author?.login ?? null }, state: r.state, submittedAt: r.submittedAt, body: r.body })),
    comments: pr.comments.map((c) => ({ author: { login: c.author?.login ?? null }, createdAt: c.createdAt, body: c.body })),
    commits: pr.commits.map((c) => ({ committedDate: c.committedDate })),
  };
});
const computed = computeMetrics({ prs, revertCommitsOnDefaultBranch: baseline.metrics.reverts.revert_commits_on_default_branch });
const check = checkAgainstBaseline({ baseline, metrics: computed.metrics, cohort: computed.cohort });
if (!computed.ok || !check.reproduces) {
  throw new Error(`Live cohort no longer reproduces the committed baseline; fixture unchanged: ${JSON.stringify(check)}`);
}
fs.writeFileSync(destination, `${JSON.stringify({ repository: baseline.repository, cutoff: baseline.cohort.latest_created_at, prs }, null, 2)}\n`);
console.log(`Recorded ${prs.length} PRs in ${path.relative(root, destination)}`);
