'use strict';

/**
 * Shared fixture for the review-run delta CLI tests (kata xb4j and after): the real review-run CLI, a real git origin and clone with a
 * 19-file Medium PR, and an executable `gh` stub. Required by each review-run-delta-*.test.js file; those are split only so jest runs
 * them in parallel (issue #650). Each file builds its own fixture in its own directory, so none shares git state with another.
 * Fixtures live under ~/.omp/pr-review-speedup/xb4j/fixtures (never /tmp) and are removed afterwards.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', 'lib', 'review-run-cli.js');
const FIXTURES = path.join(os.homedir(), '.omp', 'pr-review-speedup', 'xb4j', 'fixtures');
const BODY = '## Testing\nran the relevant tests\n\n## Risk\nlow\n\n## How to revert\nrevert the commit\n';
const POLICY = '# Review\n\n```ensemble-review-policy\n{"sensitivePaths":["secure/**"],"highPaths":["wide/**"]}\n```\n';
/** The changed lines of the 19 paths of the Medium PR (the shape of the one real run): three slices, a whole-range reader and the lane. */
const LINES = [1, 127, 1, 159, 1, 145, 12, 8, 76, 125, 355, 38, 1, 8, 76, 159, 1, 145, 12];
const medPath = (index) => `med/a${String(index + 1).padStart(2, '0')}.js`;
const ALL_PATHS = LINES.map((_, index) => medPath(index));
const body = (count) => `${Array.from({ length: count }, (_, line) => `// line ${line + 1}`).join('\n')}\n`;

const GH_STUB = `#!/usr/bin/env node
const fs = require('fs');
const cp = require('child_process');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_GH_LOG, JSON.stringify(args) + '\\n');
const state = JSON.parse(fs.readFileSync(process.env.STUB_GH_STATE, 'utf8'));
const out = (value) => { process.stdout.write(JSON.stringify(value)); process.exit(0); };
const fail = (stderr, stdout) => { process.stderr.write(stderr); if (stdout) process.stdout.write(stdout); process.exit(1); };
const joined = args.join(' ');
if (args[0] === 'pr' && args[1] === 'view') {
  const pr = { headRefOid: state.head, baseRefName: 'main', state: state.prState || 'OPEN', body: state.body, author: { login: 'alice' }, isCrossRepository: state.isCrossRepository === undefined ? false : state.isCrossRepository };
  if (state.isCrossRepository === 'omit') delete pr.isCrossRepository;
  out(pr);
}
if (args[0] !== 'api') fail('unexpected gh call: ' + joined);
if (args[1] === 'user') out({ login: 'maintainer' });
if (/\\/pulls\\/\\d+\\/reviews/.test(joined)) out([state.reviews || []]);
if (/\\/git\\/commits\\/[0-9a-f]{40}$/.test(joined)) {
  const sha = args[args.length - 1].split('/').pop();
  out({ tree: { sha: cp.execFileSync('git', ['rev-parse', sha + '^{tree}'], { encoding: 'utf8' }).trim() } });
}
if (/\\/branches\\/main\\/protection/.test(joined)) fail('gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Branch not protected' }));
if (/\\/commits\\/[0-9a-f]{40}\\/statuses/.test(joined)) out([[]]);
if (/\\/issues\\/\\d+\\/comments/.test(joined)) {
  if (args.includes('-X')) out({ id: 99, html_url: 'https://example.invalid/c/99' });
  out([[]]);
}
fail('unexpected gh call: ' + joined);
`;

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' }).trim();
const write = (cwd, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
  fs.writeFileSync(path.join(cwd, rel), text);
};

const fx = {};

/** origin + clone; `main` holds the policy; `head1` is the 19-file Medium PR; branches for each follow-up head are made by the tests. */
function buildFixture() {
  fs.mkdirSync(FIXTURES, { recursive: true });
  const root = fs.mkdtempSync(path.join(FIXTURES, 'e2e-'));
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), GH_STUB, { mode: 0o755 });
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'init', '-b', 'main', work);
  git(work, 'remote', 'add', 'origin', origin);
  write(work, 'README.md', '# fixture\n');
  write(work, 'REVIEW.md', POLICY);
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'base');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'pr');
  LINES.forEach((count, index) => write(work, medPath(index), body(count)));
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'a wide Medium PR');
  fs.appendFileSync(path.join(work, '.git', 'info', 'exclude'), '.ensemble/\n');
  return { root, origin, work, bin, head1: git(work, 'rev-parse', 'HEAD'), baseSha: git(work, 'rev-parse', 'main'), stateFile: path.join(root, 'gh-state.json'), logFile: path.join(root, 'gh.log') };
}

beforeAll(() => {
  Object.assign(fx, buildFixture());
});

afterAll(() => {
  spawnSync('chmod', ['-R', 'u+w', fx.root]);
  fs.rmSync(fx.root, { recursive: true, force: true });
});

const setGh = (over = {}) => fs.writeFileSync(fx.stateFile, JSON.stringify({ head: fx.head1, body: BODY, reviews: [], ...over }));
beforeEach(() => {
  setGh();
  fs.writeFileSync(fx.logFile, '');
});

const cliEnv = () => ({ ...process.env, PATH: `${fx.bin}${path.delimiter}${process.env.PATH}`, STUB_GH_STATE: fx.stateFile, STUB_GH_LOG: fx.logFile, GIT_CONFIG_GLOBAL: '/dev/null' });

/** Runs the real CLI process: `{code, out}` with stdout parsed as the one JSON object. */
function cli(command, payload) {
  const r = spawnSync(process.execPath, [CLI, command], { input: JSON.stringify(payload), env: cliEnv(), encoding: 'utf8', cwd: fx.root, timeout: 180000 });
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch (error) {
    out = { unparsable: r.stdout, stderr: r.stderr, error: r.error && r.error.message };
  }
  return { code: r.status, out };
}
const prep = (runId, extra = {}) => cli('prepare', { repo: 'o/r', pr: 7, repoRoot: fx.work, runId, agentAuthored: false, ...extra });
const coll = (runId, extra = {}) => cli('collect', { repoRoot: fx.work, runId, ...extra });
const statePath = () => path.join(fx.work, '.ensemble', 'pr-review', 'pr-7.json');
const readStateFile = () => JSON.parse(fs.readFileSync(statePath(), 'utf8'));
const runFile = (runId) => JSON.parse(fs.readFileSync(path.join(fx.work, '.ensemble', 'pr-review', 'run', runId, 'run.json'), 'utf8'));

const writeResult = (agent, object) => {
  fs.mkdirSync(path.dirname(agent.outPath), { recursive: true });
  const temp = `${agent.outPath}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(object));
  fs.renameSync(temp, agent.outPath);
};
const finding = (location, mode) => ({ locationOrLink: location, severity: 'important', failureMode: mode, disposition: 'fix', evidence: `${location} says so` });

/** Stand-in agents: every reviewer lists the paths of its slice, the reader and the lane list every path they were given. */
function answerReview(manifest, { findings = {}, skip = [], lanePaths = ALL_PATHS } = {}) {
  for (const agent of manifest.agents) {
    if (skip.includes(agent.name)) continue;
    writeResult(agent, { findings: findings[agent.name] || [], pathsReviewed: agent.paths || lanePaths });
  }
}
/** Every agent votes `verdict` on every candidate it holds, or `verdict(agent, candidateId)` when that is a function. */
const answerVotes = (manifest, verdict = 'real') => {
  for (const agent of manifest.agents) writeResult(agent, { votes: agent.candidateIds.map((id) => ({ candidateId: id, verdict: typeof verdict === 'function' ? verdict(agent, id) : verdict, evidence: 'read it' })) });
};
/**
 * Votes that leave each candidate the silent verifier holds one real vote short of a strict majority of the `expected` verifiers, and
 * confirm the rest. Kata dx53 settles a candidate on that majority although a verifier did not return, so all-real votes would settle
 * what the silent verifier held; these keep it unverified (a split never settles).
 */
const shortOfMajority = (agents, silent, expected) => (agent, id) => {
  if (!silent.candidateIds.includes(id)) return 'real';
  const voters = agents.filter((other) => other.name !== silent.name && other.candidateIds.includes(id));
  return voters.findIndex((other) => other.name === agent.name) < Math.ceil(expected / 2) - 1 ? 'real' : 'not-real';
};

/** Round one on `fx.head1`: two settled findings (med/a02.js:5 and med/a03.js:1), both confirmed by every verifier. */
function firstRound(runId) {
  setGh({ head: fx.head1 });
  fs.rmSync(statePath(), { force: true });
  const p = prep(runId);
  expect(p.code).toBe(0);
  expect(p.out).toMatchObject({ status: 'DISPATCH', mode: { mode: 'light' } });
  answerReview(p.out, {
    findings: {
      'reviewer-s1-a': [finding('med/a02.js:5', 'the loop on line 5 reads one past the end of the list')],
      'reviewer-s2-a': [finding('med/a03.js:1', 'the first line returns before the guard on line 2 can run')],
    },
  });
  const v = coll(runId);
  expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify' });
  answerVotes(v.out);
  const done = coll(runId);
  expect(done.out).toMatchObject({ ok: true, status: 'DONE', reviewStatus: { reviewedHeadSha: fx.head1 } });
  return { prepare: p.out, verify: v.out, done: done.out };
}

/** A fix push: a new commit on top of `parent` that edits `edits` ({path: text}); returns its sha and makes it the PR's head. */
function push(parent, edits, name) {
  git(fx.work, 'checkout', '-q', '-B', name, parent);
  for (const [file, text] of Object.entries(edits)) write(fx.work, file, text);
  git(fx.work, 'add', '.');
  git(fx.work, 'commit', '-q', '-m', `fix push ${name}`);
  const sha = git(fx.work, 'rev-parse', 'HEAD');
  setGh({ head: sha });
  return sha;
}
const edited = (index, change) => `${body(LINES[index]).replace('// line 5\n', `// line 5 ${change}\n`)}`;

const F1 = ['med/a02.js:5', 'the loop on line 5 reads one past the end of the list'];
const F2 = ['med/a03.js:1', 'the first line returns before the guard on line 2 can run'];
/** Round one, a fix push that edits one line of med/a02.js, and the re-review's prepare, with the prefix naming the runs. */
function secondPrepare(prefix, { extra = {}, edits = { 'med/a02.js': edited(1, 'FIXED') }, parent } = {}) {
  firstRound(`${prefix}1`);
  const head2 = push(parent || fx.head1, edits, `${prefix}-fix`);
  return { head2, p: prep(`${prefix}2`, { lastReviewedSha: fx.head1, remediationShas: [head2], ...extra }) };
}

/** A prepare answer that read the whole range: the reasons it says so, the 8 agents of a full read, no delta plan. */
function expectFullRead(answer, reasons) {
  expect(answer.code).toBe(0);
  expect(answer.out).toMatchObject({ status: 'DISPATCH' });
  expect(answer.out.reReview).toMatchObject({ scope: 'full', appliedRange: 'full-range', reasons: expect.arrayContaining(reasons) });
  expect(answer.out.reReview.delta).toBeUndefined();
  expect(answer.out.agents).toHaveLength(8);
  expect(answer.out.sizing.work.files).toBe(19);
}

module.exports = { fs, os, path, spawnSync, execFileSync, CLI, BODY, POLICY, LINES, medPath, ALL_PATHS, body, git, write, fx, setGh, cliEnv, cli, prep, coll, statePath, readStateFile, runFile, writeResult, finding, answerReview, answerVotes, shortOfMajority, firstRound, push, edited, F1, F2, secondPrepare, expectFullRead };
