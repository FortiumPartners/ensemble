'use strict';

/**
 * Shared fixtures of the per-head preparation tests (issue #650: split from pr-review-prepare.test.js so jest runs the parts in
 * parallel). Requiring this module registers the private temp directory and the no-leaked-scratch check for the requiring file.
 */

/**
 * Per-head preparation tests (kata b1rv). Every test drives a REAL git repository built in a temp
 * directory and the real `git`/`tar`; only the baseline test command is pointed at `node --test` so no jest
 * install is needed. Each test names the guard it covers: removing that guard must make it fail.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { prepareReview, removePrepared, parseNumstatZ, parseLsTreeZ, verifySnapshot, defaultDeps, PROBE_SOURCE, SCHEMA_VERSION } = require('../../lib/pr-review-prepare');
const { BASELINE_ENV_ALLOWLIST, SECRET_NAME_RE, MIN_SECRET_LENGTH } = require('../../lib/review-prepare-runtime');
const { main: cliMain } = require('../../lib/pr-review-prepare-cli');

const CLI = path.join(__dirname, '..', '..', 'lib', 'pr-review-prepare-cli.js');
const roots = [];
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const NODE_TEST = [process.execPath, '--test'];

function git(cwd, args, env = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', ...env } }).trim();
}

function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

const POLICY_BASE = '# Review\n\n```ensemble-review-policy\n{"sensitivePaths":["lib/**"]}\n```\n';
const POLICY_RELAXED = '# Review\n\n```ensemble-review-policy\n{"sensitivePaths":["nothing/**"]}\n```\n';

/**
 * base -> reviewed (R) -> head (H): R changes lib/thing.js; H is a remediation commit that changes it again and adds
 * awkward names, a binary file, a rename and a relaxed REVIEW.md. `refs/heads/pr` points at H.
 */
function makeFixture({ extra = {}, headReview = POLICY_RELAXED } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-fixture-'));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  write(root, 'REVIEW.md', POLICY_BASE);
  write(root, 'lib/thing.js', "module.exports = () => 'v0';\n");
  write(root, 'lib/old-name.js', 'module.exports = 1;\n');
  write(root, 'tests/thing.test.js', "const test = require('node:test');\nconst assert = require('node:assert');\ntest('thing', () => { assert.strictEqual(require('../lib/thing.js')(), 'v0'); });\n");
  for (const [rel, content] of Object.entries(extra)) write(root, rel, content);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);

  write(root, 'lib/thing.js', "module.exports = () => 'v1';\n");
  git(root, ['commit', '-q', '-am', 'reviewed']);
  const reviewed = git(root, ['rev-parse', 'HEAD']);

  write(root, 'lib/thing.js', "module.exports = () => 'v2';\n");
  write(root, 'a b.txt', 'space\n');
  write(root, 'line\nbreak.txt', 'newline\n');
  write(root, 'tab\there.txt', 'tab\n');
  write(root, '\u00fcn\u00ef/caf\u00e9.txt', 'unicode\n');
  fs.writeFileSync(path.join(root, 'blob.bin'), Buffer.from([0, 1, 2, 0, 255]));
  git(root, ['mv', 'lib/old-name.js', 'lib/new-name.js']);
  write(root, 'REVIEW.md', headReview);
  write(root, 'tests/thing.test.js', "const test = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('fs');\ntest('thing', () => { fs.writeFileSync('written-by-test.txt', 'x'); assert.strictEqual(require('../lib/thing.js')(), 'v2'); });\n");
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'remediation']);
  const head = git(root, ['rev-parse', 'HEAD']);
  git(root, ['update-ref', 'refs/heads/pr', head]);
  return { root, base, reviewed, head };
}

function opts(fx, overrides = {}) {
  return {
    repoRoot: fx.root,
    runId: 'run-1',
    baseSha: fx.base,
    headSha: fx.head,
    headRef: 'refs/heads/pr',
    lastReviewedSha: fx.reviewed,
    remediationShas: [fx.head],
    testCommand: NODE_TEST,
    nodeModules: path.join(fx.root, 'no-node-modules'),
    ...overrides,
  };
}

/** Real deps with every call recorded; `after(kind, args)` may act once a call returned (e.g. move a ref). */
function recordingDeps(after) {
  const real = defaultDeps();
  const calls = { git: [], run: [] };
  return {
    calls,
    git(args, o) { const r = real.git(args, o); calls.git.push(args); if (after) after('git', args, o); return r; },
    run(argv, o) { const r = real.run(argv, o); calls.run.push(argv); if (after) after('run', argv, o); return r; },
  };
}

/** Everything the step left behind: published heads of the run, plus any staging directory anywhere in the state root. */
function stateEntries(fx, runId = 'run-1') {
  const root = path.join(fx.root, '.ensemble', 'pr-review', 'prepare');
  const dir = path.join(root, runId);
  const staging = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => n.startsWith('.staging-')) : [];
  return [...(fs.existsSync(dir) ? fs.readdirSync(dir) : []), ...staging];
}

let fileTmp;
let tmpSpy;

/**
 * Every temp directory these tests (and the steps they run in this process) make lands in one private directory: a
 * scratch directory a step leaks is attributable to a test here, and nothing another process keeps in the OS temp
 * directory is touched. `os.tmpdir()` is spied rather than TMPDIR set: jest hands the tests a copy of process.env,
 * while `os.tmpdir()` reads the real one.
 */
beforeAll(() => {
  fileTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-tests-'));
  tmpSpy = jest.spyOn(os, 'tmpdir').mockReturnValue(fileTmp);
});

afterAll(() => {
  if (tmpSpy) tmpSpy.mockRestore();
  for (const r of roots.splice(0)) removePrepared(r);
  if (fileTmp) removePrepared(fileTmp);
});

/** The baseline's scratch directories live in the OS temp directory: no step may leave one behind, however it ended. */
afterEach(() => {
  const leaked = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ensemble-prepare-'));
  for (const n of leaked) removePrepared(path.join(os.tmpdir(), n));
  expect(leaked).toEqual([]);
});


const stateRootOf = (fx) => path.join(fx.root, '.ensemble', 'pr-review', 'prepare');
const FIRST_ROUND = { lastReviewedSha: undefined, remediationShas: undefined };
const RANGE_DIFF_FLAGS = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--unified=3', '--src-prefix=a/', '--dst-prefix=b/'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NOT_ROOT = !!process.getuid && process.getuid() !== 0; // root ignores permission bits
const PLANTED = ['facts.json', 'range.diff', 'delta.diff', 'probe.js', 'baseline.json', 'baseline.log', 'manifest.json', 'PLANTED.txt'];

/** One more commit on the fixture whose tests/thing.test.js is `source` (or `source(fx)`); `refs/heads/pr` follows it. */
function withHeadTest(fx, source) {
  write(fx.root, 'tests/thing.test.js', typeof source === 'function' ? source(fx) : source);
  git(fx.root, ['add', '-A']);
  git(fx.root, ['commit', '-q', '-m', 'head test']);
  const head = git(fx.root, ['rev-parse', 'HEAD']);
  git(fx.root, ['update-ref', 'refs/heads/pr', head]);
  return { ...fx, head };
}

/**
 * Source of a head test (what the baseline run executes): `lines` run after a prelude that gives it the fixture, the
 * state root, the staging directories (the ones holding snapshot/), `observe(value)` (writes <fixture>/observed.json,
 * the channel back to the test) and `unseal(dir)` (undoes the read-only seal a determined head can undo).
 */
function headTestSource(fx, lines) {
  return [
    "const test = require('node:test');",
    "const fs = require('fs');",
    "const path = require('path');",
    `const FIXTURE = ${JSON.stringify(fx.root)};`,
    `const STATE_ROOT = ${JSON.stringify(stateRootOf(fx))};`,
    `const PLANTED = ${JSON.stringify(PLANTED)};`,
    `const OBSERVED = ${JSON.stringify(path.join(fx.root, 'observed.json'))};`,
    "const stagingDirs = () => fs.readdirSync(STATE_ROOT).filter((n) => n.startsWith('.staging-')).map((n) => path.join(STATE_ROOT, n)).filter((d) => fs.existsSync(path.join(d, 'snapshot')));",
    'const observe = (value) => fs.writeFileSync(OBSERVED, JSON.stringify(value));',
    "function unseal(dir) { fs.chmodSync(dir, 0o755); for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const abs = path.join(dir, e.name); if (e.isDirectory()) unseal(abs); else if (!e.isSymbolicLink()) fs.chmodSync(abs, 0o644); } }",
    ...lines,
    '',
  ].join('\n');
}

const observed = (fx) => JSON.parse(fs.readFileSync(path.join(fx.root, 'observed.json'), 'utf8'));
const readFacts = (r) => JSON.parse(fs.readFileSync(r.artifacts['facts.json'].path, 'utf8'));

/** Real git state: a base whose `rel` is a symlink to `target` (a regular file), and a head one commit later. */
function baseWithSymlink(fx, rel, target, content) {
  git(fx.root, ['checkout', '-q', '-b', `linked-${rel.replace(/\W/g, '_')}`, fx.base]);
  write(fx.root, target, content);
  fs.mkdirSync(path.dirname(path.join(fx.root, rel)), { recursive: true });
  fs.rmSync(path.join(fx.root, rel), { force: true });
  fs.symlinkSync(path.relative(path.dirname(rel), target), path.join(fx.root, rel));
  git(fx.root, ['add', '-A']);
  git(fx.root, ['commit', '-q', '-m', `${rel} as a symlink`]);
  const baseSha = git(fx.root, ['rev-parse', 'HEAD']);
  write(fx.root, 'lib/x.js', 'module.exports = 1;\n');
  git(fx.root, ['add', '-A']);
  git(fx.root, ['commit', '-q', '-m', 'change']);
  return { baseSha, headSha: git(fx.root, ['rev-parse', 'HEAD']) };
}

const tmpState = { get fileTmp() { return fileTmp; }, get tmpSpy() { return tmpSpy; } };

module.exports = { tmpState, fs, os, path, crypto, execFileSync, spawnSync, prepareReview, removePrepared, parseNumstatZ, parseLsTreeZ, verifySnapshot, defaultDeps, PROBE_SOURCE, SCHEMA_VERSION, BASELINE_ENV_ALLOWLIST, SECRET_NAME_RE, MIN_SECRET_LENGTH, cliMain, CLI, roots, sha256, NODE_TEST, git, write, POLICY_BASE, POLICY_RELAXED, makeFixture, opts, recordingDeps, stateEntries, stateRootOf, FIRST_ROUND, RANGE_DIFF_FLAGS, sleep, NOT_ROOT, PLANTED, withHeadTest, headTestSource, observed, readFacts, baseWithSymlink };
