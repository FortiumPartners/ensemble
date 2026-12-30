'use strict';

/**
 * Issue #665: CI test tiers. A PR runs the fast tier; the full suite runs where a release is decided.
 * Pins: the tier definition covers every test exactly once, the path rule fails safe, and no release path can
 * reach a tag on a tiered run.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const tiers = require('../lib/test-tiers');

const ROOT = path.join(__dirname, '..', '..');
const wf = (name) => yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8'));
const stepsOf = (doc, job) => doc.jobs[job].steps;

describe('tier definition', () => {
  test('the repository passes its own check: every test file is in exactly one tier, no stale entries', () => {
    expect(tiers.checkTiers(ROOT)).toEqual([]);
  });

  test('a listed file that no longer exists is reported', () => {
    const problems = tiers.checkTiers(ROOT, { integration: ['packages/development/tests/nope.test.js'] });
    expect(problems.join('\n')).toMatch(/nope\.test\.js.*does not exist/);
  });

  test('a duplicate entry is reported', () => {
    const f = tiers.loadTiers(ROOT).integration[0];
    expect(tiers.checkTiers(ROOT, { integration: [f, f] }).join('\n')).toMatch(/listed more than once/);
  });

  test('a path outside the repository tests is reported', () => {
    expect(tiers.checkTiers(ROOT, { integration: ['../x.test.js'] }).join('\n')).toMatch(/not a repository test file/);
  });

  test('a list that is missing or not an array is a problem, not an empty fast tier', () => {
    expect(tiers.checkTiers(ROOT, { integration: [], malformed: true }).join('\n')).toMatch(/missing or not an array/);
  });

  test('every problem of one entry is reported, not only the first', () => {
    const [a] = tiers.loadTiers(ROOT).integration;
    const text = tiers.checkTiers(ROOT, { integration: [a, 'packages/core/tests/zz-missing.test.js', 'packages/core/tests/aa-missing.test.js'] }).join('\n');
    expect(text).toMatch(/aa-missing.test.js: out of order/);
    expect(text).toMatch(/aa-missing.test.js: does not exist/);
    expect(text).toMatch(/aa-missing.test.js: outside packages\/development/);
  });

  test('an unsorted list is a problem', () => {
    const [a, b] = tiers.loadTiers(ROOT).integration;
    expect(tiers.checkTiers(ROOT, { integration: [b, a] }).join('\n')).toMatch(/out of order/);
  });

  test('tierOf puts a listed file in integration and everything else in fast', () => {
    const f = tiers.loadTiers(ROOT).integration[0];
    expect(tiers.tierOf(f, ROOT)).toBe('integration');
    expect(tiers.tierOf('packages/core/tests/new.test.js', ROOT)).toBe('fast');
  });
});

describe('which tier a CI run uses (fails safe)', () => {
  const pr = (files) => tiers.selectTier({ event: 'pull_request', changedFiles: files }, ROOT);

  test('a PR whose every file is on the inert list (assets, LICENSE, dotfiles) runs the fast tier', () => {
    expect(pr(['docs/img/a.png', 'LICENSE', '.editorconfig', 'packages/core/assets/logo.svg']).tier).toBe('fast');
  });

  test('one file off the inert list is enough for the full suite', () => {
    const r = pr(['docs/img/a.png', 'packages/core/lib/x.js']);
    expect(r.tier).toBe('full');
    expect(r.reason).toContain('packages/core/lib/x.js');
  });

  test.each([
    'docs/x.md',
    'README.md',
    'packages/development/config/lifecycle-report.json',
    'packages/development/scripts/x.js',
    'packages/development/.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json',
    'packages/core/tests/x.test.js',
    'packages/pi/prompts/fix-issue.md',
    'packages/codex/.codex/skills/commands/fix-issue/SKILL.md',
    'packages/skills/ensemble/packages/development/lib/x.js',
  ])('a PR touching %s runs the full suite (not on the inert list)', (file) => {
    expect(pr([file]).tier).toBe('full');
  });

  // This only catches a literal path or basename in the test source; a glob or a directory listing that reads an inert
  // file is not seen, so check by hand before adding a path to INERT_PATHS.
  test('no inert pattern matches a file an integration test names', () => {
    const tracked = tiers.listAllFiles(ROOT);
    const inert = tracked.filter((f) => tiers.INERT_PATHS.some((re) => re.test(f)));
    const sources = tiers.loadTiers(ROOT).integration.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'));
    for (const f of inert) {
      for (const src of sources) {
        expect(src.includes(f)).toBe(false);
        expect(src.includes(path.basename(f))).toBe(false);
      }
    }
  });

  test.each([
    'packages/development/lib/engine/verbs/x.js',
    '.github/workflows/test.yml',
    'scripts/release-spend-gate.js',
    'scripts/test-tiers.json',
    'package.json',
    'package-lock.json',
    'jest.config.js',
    'packages/development/jest.config.js',
    'packages/development/lib/pr-review-cli.js',
    'packages/development/toolchain/adapters/x.js',
    'evals/tests/ensemble-engine-workdir.test.js',
    'evals/checks/x.js',
    'packages/development/skills/ensemble-fix-issue/SKILL.md',
    'packages/development/agents/x.yaml',
    'packages/development/hooks/hooks.json',
    'packages/core/skills/y/SKILL.md',
    'packages/development/skills/ensemble-implement-trd-tasks/SKILL.md',
    'packages/full/skills/ensemble-implement-trd-tasks/references/x.md',
    'packages/development/commands/implement-trd-tasks.yaml',
    'packages/development/commands/ensemble/implement-trd-tasks.md',
    'packages/development/package.json',
  ])('a PR touching %s runs the full suite', (file) => {
    const r = pr(['LICENSE', file]);
    expect(r.tier).toBe('full');
    expect(r.reason).toContain(file);
  });

  test('a PR that changes an integration test runs the full suite', () => {
    const f = tiers.loadTiers(ROOT).integration[0];
    expect(pr([f]).tier).toBe('full');
  });

  test.each([
    ['unknown change list', undefined],
    ['null change list', null],
    ['empty change list', []],
  ])('%s runs the full suite', (_n, files) => {
    expect(pr(files).tier).toBe('full');
  });

  test.each(['push', 'workflow_dispatch', 'workflow_call', 'schedule', '', undefined])('event %p runs the full suite', (event) => {
    expect(tiers.selectTier({ event, changedFiles: ['docs/x.md'] }, ROOT).tier).toBe('full');
  });
});

describe('resolveTier: tiering is opt-in and everything undecidable is full', () => {
  const docsOnly = () => ['docs/img/a.png'];
  const on = { ENSEMBLE_CI_TIERING: '1', GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'dev' };

  test('without the opt-in the answer is full, whatever the event', () => {
    expect(tiers.resolveTier({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'dev' }, ROOT, docsOnly).tier).toBe('full');
    expect(tiers.resolveTier({}, ROOT).tier).toBe('full');
  });

  test('opted in on a pull request whose diff is only inert files is fast', () => {
    expect(tiers.resolveTier(on, ROOT, docsOnly).tier).toBe('fast');
  });

  test('opted in but a push, an unknown diff or a throwing diff is full', () => {
    expect(tiers.resolveTier({ ...on, GITHUB_EVENT_NAME: 'push' }, ROOT, docsOnly).tier).toBe('full');
    expect(tiers.resolveTier(on, ROOT, () => null).tier).toBe('full');
    expect(tiers.resolveTier(on, ROOT, () => { throw new Error('boom'); }).tier).toBe('full');
  });

  test('ENSEMBLE_TEST_TIER=fast is the explicit local request; any other value is full', () => {
    expect(tiers.resolveTier({ ENSEMBLE_TEST_TIER: 'fast' }, ROOT).tier).toBe('fast');
    expect(tiers.resolveTier({ ENSEMBLE_TEST_TIER: 'full' }, ROOT).tier).toBe('full');
    expect(tiers.resolveTier({ ENSEMBLE_TEST_TIER: 'bogus' }, ROOT).tier).toBe('full');
  });
});

describe('release safety', () => {
  function configFor(file, env) {
    const keys = ['ENSEMBLE_TEST_TIER', 'ENSEMBLE_CI_TIERING', 'GITHUB_EVENT_NAME', 'GITHUB_BASE_REF'];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, env);
    jest.resetModules();
    try { return require(path.join(ROOT, file)); } finally {
      for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
      jest.resetModules();
    }
  }
  const devIgnored = (env) => configFor('packages/development/jest.config.js', env).testPathIgnorePatterns || [];
  const rootConfig = (env) => configFor('jest.config.js', env);

  test('with no tier set jest ignores nothing: the default is the full suite', () => {
    expect(devIgnored({})).toEqual([]);
    expect(devIgnored({ ENSEMBLE_TEST_TIER: 'full' })).toEqual([]);
    expect(devIgnored({ ENSEMBLE_TEST_TIER: 'bogus' })).toEqual([]);
    expect(rootConfig({}).testPathIgnorePatterns).toBeUndefined();
    expect(rootConfig({}).passWithNoTests).toBeUndefined();
  });

  test('a push with tiering on is full even though the diff is docs only', () => {
    expect(devIgnored({ ENSEMBLE_CI_TIERING: '1', GITHUB_EVENT_NAME: 'push', GITHUB_BASE_REF: 'dev' })).toEqual([]);
  });

  test('the fast tier ignores exactly the integration files of the package, keeping node_modules ignored', () => {
    const ignored = devIgnored({ ENSEMBLE_TEST_TIER: 'fast' });
    const own = tiers.loadTiers(ROOT).integration.filter((f) => f.startsWith('packages/development/'));
    expect(own.length).toBeGreaterThan(0);
    expect(ignored[0]).toBe('/node_modules/');
    expect(ignored).toHaveLength(own.length + 1);
    // Each pattern is anchored and matches its own file and no other integration file.
    const all = tiers.loadTiers(ROOT).integration;
    own.forEach((f, i) => {
      const re = new RegExp(ignored[i + 1].replace('<rootDir>/', 'packages/development/'));
      expect(all.filter((g) => re.test(g))).toEqual([f]);
    });
  });

  test('the fast tier leaves the full-only entry evals out of the root config, and they exist', () => {
    const cfg = rootConfig({ ENSEMBLE_TEST_TIER: 'fast' });
    expect(cfg.passWithNoTests).toBe(true);
    expect(cfg.testPathIgnorePatterns).toHaveLength(tiers.FULL_ONLY_EVALS.length + 1);
    for (const f of tiers.FULL_ONLY_EVALS) expect(fs.existsSync(path.join(ROOT, f))).toBe(true);
  });

  test('release-gate and release never opt in, and both run `npm test`', () => {
    for (const [file, job] of [['release-gate.yml', 'release-gate'], ['release.yml', 'release']]) {
      const doc = wf(file);
      expect(JSON.stringify(doc)).not.toMatch(/ENSEMBLE_TEST_TIER|ENSEMBLE_CI_TIERING|ci-test-tier/);
      expect(stepsOf(doc, job).some((s) => s.run === 'npm test')).toBe(true);
    }
  });

  test('release.yml runs the full suite before it creates the release', () => {
    const steps = stepsOf(wf('release.yml'), 'release');
    const test = steps.findIndex((s) => s.run === 'npm test');
    const create = steps.findIndex((s) => /Create GitHub Release/.test(s.name || ''));
    expect(test).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(test);
  });

  test('test.yml opts in at the test job only, and keeps its required job names', () => {
    const doc = wf('test.yml');
    expect(Object.keys(doc.jobs)).toEqual(['test', 'test-no-kata']);
    expect(doc.jobs.test.env).toEqual({ ENSEMBLE_CI_TIERING: '1' });
    expect(doc.jobs['test-no-kata'].env).toBeUndefined();
    expect(doc.env).toBeUndefined();
    expect(doc.on.push.branches).toEqual(expect.arrayContaining(['main', 'dev']));
    expect(doc.on.pull_request).toBeDefined();
  });

  test('the test job keeps its step commands and has no conditional step, so the local CI gate still accepts it', () => {
    const steps = stepsOf(wf('test.yml'), 'test');
    expect(steps.find((s) => s.name === 'Run tests').run).toBe('npm test');
    for (const s of steps) {
      if (s.name === 'Upload coverage') continue;
      expect(s.if).toBeUndefined();
    }
  });
});

describe('changedFilesFromGit against a real git repository', () => {
  let dir;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const env = { GITHUB_BASE_REF: 'dev', GITHUB_EVENT_NAME: 'pull_request', ENSEMBLE_CI_TIERING: '1' };
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'test-tiers-git-')));
    git('init', '--quiet', '-b', 'dev');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    write('README.md', 'readme\n');
    write('packages/core/lib/foo.js', lines);
    git('add', '-A');
    git('commit', '--quiet', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/dev', 'HEAD'); // what actions/checkout leaves for the base branch
    git('switch', '--quiet', '-c', 'pr');
  });

  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  test('lists an added file, a modified file, and both sides of a rename', () => {
    write('packages/core/lib/added.js', 'added\n');
    write('README.md', 'readme changed\n');
    fs.mkdirSync(path.join(dir, 'packages/core/assets'), { recursive: true });
    git('mv', 'packages/core/lib/foo.js', 'packages/core/assets/foo.svg');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'pr');
    expect(tiers.changedFilesFromGit(env, dir).sort()).toEqual(
      ['README.md', 'packages/core/assets/foo.svg', 'packages/core/lib/added.js', 'packages/core/lib/foo.js']
    );
  });

  test('renaming a code file to an inert name is not a fast-tier change', () => {
    fs.mkdirSync(path.join(dir, 'packages/core/assets'), { recursive: true });
    git('mv', 'packages/core/lib/foo.js', 'packages/core/assets/foo.svg');
    git('commit', '--quiet', '-m', 'rename only');
    // Git sees a pure rename here (the content is identical), the case rename detection hides.
    expect(git('diff', '--name-only', 'origin/dev...HEAD').trim().split('\n')).toEqual(['packages/core/assets/foo.svg']);
    const result = tiers.resolveTier(env, ROOT, () => tiers.changedFilesFromGit(env, dir));
    expect(result.tier).toBe('full');
    expect(result.reason).toContain('packages/core/lib/foo.js');
  });

  test('no base ref and an unknown base are undecidable, so null', () => {
    expect(tiers.changedFilesFromGit({}, dir)).toBeNull();
    expect(tiers.changedFilesFromGit({ GITHUB_BASE_REF: 'nope' }, dir)).toBeNull();
  });
});
