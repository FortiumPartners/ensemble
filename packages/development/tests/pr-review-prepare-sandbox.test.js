'use strict';

/** Baseline sandbox, reuse keying, schema, changedPaths, probe symlinks and guidance failures (findings 2 to 7). Split from pr-review-prepare.test.js so jest runs the parts in parallel (issue #650); fixtures: helpers/pr-review-prepare.js. */

const { tmpState, fs, os, path, execFileSync, spawnSync, prepareReview, removePrepared, defaultDeps, SCHEMA_VERSION, BASELINE_ENV_ALLOWLIST, SECRET_NAME_RE, MIN_SECRET_LENGTH, roots, git, write, POLICY_BASE, makeFixture, opts, stateEntries, FIRST_ROUND, withHeadTest, headTestSource, observed, readFacts, baseWithSymlink } = require('./helpers/pr-review-prepare');

describe('the baseline run is sandboxed like a local-ci step (finding 2)', () => {
  const CANARIES = { PREPARE_CANARY_API_TOKEN: 'canary-token-value-0123456789', PREPARE_CANARY_PLAIN: 'canary-plain-value', AWS_SECRET_ACCESS_KEY: 'canary-aws-secret-0123' };

  function withEnv(vars, fn) {
    const saved = {};
    for (const [k, v] of Object.entries(vars)) { saved[k] = process.env[k]; process.env[k] = v; }
    try {
      return fn();
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  }

  it('sees only the allowlisted environment, CI and a scratch HOME that is gone afterwards', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('what the baseline sees', () => {",
      '  const home = process.env.HOME;',
      '  let homeWritable = false;',
      "  try { fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\\n'); homeWritable = true; } catch (e) { /* read-only home */ }",
      '  observe({ home, homeExists: fs.existsSync(home), homeWritable, env: process.env });',
      '});',
    ]));
    const r = withEnv(CANARIES, () => prepareReview(opts(fx, FIRST_ROUND)));
    expect(r).toMatchObject({ ok: true, baseline: { ran: true, exitCode: 0 } });
    const seen = observed(fx);
    for (const name of Object.keys(CANARIES)) expect(seen.env[name]).toBeUndefined();
    // NODE_TEST_* are set by `node --test` itself for the file it runs; everything else must come from the allowlist
    // or be one of the variables the baseline sets on purpose.
    const allowed = new Set([...BASELINE_ENV_ALLOWLIST, 'HOME', 'CI', 'PATH', 'GIT_CEILING_DIRECTORIES', '__CF_USER_TEXT_ENCODING']);
    expect(Object.keys(seen.env).filter((name) => !allowed.has(name) && !name.startsWith('NODE_TEST_'))).toEqual([]);
    expect(seen.env.CI).toBe('true');
    expect(seen.env.NODE_PATH).toBeUndefined(); // no node_modules to point it at
    expect(seen.home).not.toBe(os.homedir());
    expect(seen.home).not.toBe(process.env.HOME);
    expect(seen).toMatchObject({ homeExists: true, homeWritable: true });
    expect(fs.existsSync(seen.home)).toBe(false); // a throwaway: nothing the run wrote into it outlives the run
  }, 30000);

  it('runs against a private copy of node_modules: writes through the working directory or NODE_PATH never reach the real tree', () => {
    const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    roots.push(nm);
    write(nm, 'fakedep/index.js', "module.exports = 'fakedep-ok';\n");
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('use and abuse node_modules', () => {",
      "  const out = { value: require('fakedep'), resolved: require.resolve('fakedep'), nodePath: process.env.NODE_PATH };",
      "  fs.writeFileSync(path.join(process.cwd(), 'node_modules', 'fakedep', 'index.js'), \"module.exports = 'poisoned-via-cwd';\\n\");",
      "  fs.writeFileSync(path.join(process.cwd(), 'node_modules', 'planted-via-cwd.txt'), 'x');",
      "  fs.writeFileSync(path.join(process.env.NODE_PATH, 'planted-via-node-path.txt'), 'x');",
      '  observe(out);',
      '});',
    ]));
    const r = prepareReview(opts(fx, { nodeModules: nm, ...FIRST_ROUND }));
    expect(r).toMatchObject({ ok: true, baseline: { ran: true, exitCode: 0 } });
    const seen = observed(fx);
    expect(seen.value).toBe('fakedep-ok'); // the copy serves the head's requires
    const realNm = fs.realpathSync(nm);
    expect(seen.resolved.startsWith(realNm + path.sep)).toBe(false);
    expect(seen.nodePath.startsWith(realNm)).toBe(false);
    expect(fs.readFileSync(path.join(nm, 'fakedep/index.js'), 'utf8')).toBe("module.exports = 'fakedep-ok';\n");
    expect(fs.readdirSync(nm)).toEqual(['fakedep']);
    expect(readFacts(r).nodeModules).toBe(realNm); // the probe still resolves third-party requires from the real one
  }, 30000);

  it('runs the default jest command from the private copy and records the command with the real path', () => {
    const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    roots.push(nm);
    const fx = makeFixture();
    const marker = path.join(fx.root, 'fake-jest-ran.json');
    write(nm, 'jest/bin/jest.js', `require('fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ argv: process.argv.slice(1), cwd: process.cwd() }));\n`);
    const r = prepareReview(opts(fx, { nodeModules: nm, testCommand: undefined, ...FIRST_ROUND }));
    expect(r).toMatchObject({ ok: true, baseline: { ran: true, exitCode: 0 } });
    const realJest = path.join(fs.realpathSync(nm), 'jest', 'bin', 'jest.js');
    const seen = JSON.parse(fs.readFileSync(marker, 'utf8'));
    expect(seen.argv[0]).not.toBe(realJest);
    expect(seen.argv[0].endsWith(path.join('node_modules', 'jest', 'bin', 'jest.js'))).toBe(true);
    expect(seen.argv.slice(1)).toEqual(['--ci', '--runTestsByPath', 'tests/thing.test.js']);
    expect(JSON.parse(fs.readFileSync(r.artifacts['baseline.json'].path, 'utf8')).command).toEqual([process.execPath, realJest, '--ci', '--runTestsByPath']);
  }, 30000);

  it('leaves an absolute symlink out of the private node_modules, so nothing can be written through it', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-linked-'));
    const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    roots.push(outside, nm);
    write(nm, 'fakedep/index.js', "module.exports = 'fakedep-ok';\n");
    fs.symlinkSync(outside, path.join(nm, 'linked-abs')); // an `npm link`: an absolute target
    fs.symlinkSync('fakedep', path.join(nm, 'linked-rel')); // a relative link inside the tree keeps working, inside the copy
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('write through node_modules links', () => {",
      "  const modules = path.join(process.cwd(), 'node_modules');",
      "  const out = { abs: fs.existsSync(path.join(modules, 'linked-abs')), rel: require('linked-rel') };",
      "  try { fs.writeFileSync(path.join(modules, 'linked-abs', 'planted.txt'), 'x'); out.write = 'written'; } catch (e) { out.write = e.code; }",
      "  try { fs.writeFileSync(path.join(modules, 'linked-rel', 'planted-via-rel.txt'), 'x'); out.relWrite = 'written'; } catch (e) { out.relWrite = e.code; }",
      '  observe(out);',
      '});',
    ]));
    const r = prepareReview(opts(fx, { nodeModules: nm, ...FIRST_ROUND }));
    expect(r).toMatchObject({ ok: true, baseline: { ran: true, exitCode: 0 } });
    expect(observed(fx)).toEqual({ abs: false, rel: 'fakedep-ok', write: 'ENOENT', relWrite: 'written' });
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(fs.existsSync(path.join(nm, 'fakedep', 'planted-via-rel.txt'))).toBe(false); // the relative link led into the copy, not the real tree
    expect(JSON.parse(fs.readFileSync(r.artifacts['baseline.json'].path, 'utf8')).skippedLinks).toEqual([`linked-abs -> ${outside}`]);
  }, 30000);

  it('a git command the baseline runs in its working directory is outside any repository, not the maintainer\'s', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('git in the working directory', () => {",
      "  const { spawnSync } = require('child_process');",
      "  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });",
      '  observe({ cwd: process.cwd(), status: r.status, out: String(r.stdout).trim(), err: String(r.stderr).trim() });',
      '});',
    ]));
    // The scratch directory is made under os.tmpdir(). A setup that keeps its temp files in the checkout puts it inside
    // the repository: without a ceiling git would find that repository from the working directory and act on it.
    const inRepoTmp = path.join(fx.root, '.tmp');
    fs.mkdirSync(inRepoTmp);
    tmpState.tmpSpy.mockReturnValue(inRepoTmp);
    let r;
    try {
      r = prepareReview(opts(fx, FIRST_ROUND));
    } finally {
      tmpState.tmpSpy.mockReturnValue(tmpState.fileTmp);
    }
    expect(r.ok).toBe(true);
    expect(observed(fx)).toMatchObject({ status: 128, out: '', err: expect.stringMatching(/not a git repository/i) });
  }, 30000);

  it('a head that carries its own node_modules is refused rather than mixed with the provided one', () => {
    const nm = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    roots.push(nm);
    write(nm, 'fakedep/index.js', 'module.exports = 1;\n');
    const fx0 = makeFixture();
    write(fx0.root, 'node_modules/committed.txt', 'in the head tree\n');
    git(fx0.root, ['add', '-f', 'node_modules/committed.txt']);
    git(fx0.root, ['commit', '-q', '-m', 'commit a node_modules']);
    const head = git(fx0.root, ['rev-parse', 'HEAD']);
    git(fx0.root, ['update-ref', 'refs/heads/pr', head]);
    const r = prepareReview(opts({ ...fx0, head }, { nodeModules: nm, ...FIRST_ROUND }));
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED', reason: 'baseline-not-run', stage: 'baseline' });
    expect(r.detail).toContain('node_modules');
    expect(stateEntries(fx0)).toEqual([]);
  }, 30000);

  it('scrubs the values of inherited credential-named variables from baseline.log, token-shaped or not', () => {
    const fx = makeFixture();
    const secret = 'plain-looking-value-that-is-no-known-token-shape';
    const real = defaultDeps();
    const deps = {
      run: (argv, o) => (argv[0] === 'tar'
        ? real.run(argv, o)
        : { status: 0, signal: null, stdout: `leaked ${secret} here`, stderr: `and ${secret} there`, timedOut: false, spawnError: null }),
    };
    const r = withEnv({ PREPARE_CANARY_API_KEY: secret }, () => prepareReview(opts(fx, FIRST_ROUND), deps));
    expect(r.ok).toBe(true);
    const log = fs.readFileSync(r.artifacts['baseline.log'].path, 'utf8');
    expect(log).not.toContain(secret);
    expect(log).toContain('leaked [REDACTED] here');
    expect(log).toContain('and [REDACTED] there');
  }, 30000);

  it('uses the same allowlist and credential-name rule as the local-ci gate runner it follows', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'local-ci-runner.js'), 'utf8');
    const list = /const ENV_ALLOWLIST = \[([^\]]*)\];/.exec(source);
    const rule = /const SECRET_NAME_RE = (\/.*\/[a-z]*);/.exec(source);
    const length = /const MIN_SECRET_LENGTH = (\d+);/.exec(source);
    // If local-ci-runner.js stops declaring them in this form, change this test and review-prepare-runtime.js together.
    expect([list, rule, length].every((m) => m !== null)).toBe(true);
    expect([...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...BASELINE_ENV_ALLOWLIST]);
    expect(String(SECRET_NAME_RE)).toBe(rule[1]);
    expect(MIN_SECRET_LENGTH).toBe(Number(length[1]));
  });
});

describe('reuse is keyed by every input and never replaces another preparation (finding 3)', () => {
  it('a different range decision for the same base and head is not served from the old directory', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx, FIRST_ROUND));
    expect(first.range).toMatchObject({ mode: 'full', reason: 'first-round', unvouched: [] });
    // the same base and head, now with a reviewed head nobody vouched the history of: also a full range, other reason
    const second = prepareReview(opts(fx, { remediationShas: [] }));
    expect(second.reused).toBe(false);
    expect(second.range).toMatchObject({ mode: 'full', reason: 'unvouched-history' });
    expect(second.range.unvouched.length).toBeGreaterThan(0);
    expect(second.dir).not.toBe(first.dir);
    expect(JSON.parse(fs.readFileSync(second.manifestPath, 'utf8')).range.reason).toBe('unvouched-history');
    const again = prepareReview(opts(fx, FIRST_ROUND));
    expect(again).toMatchObject({ reused: true, dir: first.dir });
    expect(again.range.reason).toBe('first-round');
  }, 30000);

  it('a different nodeModules is a different preparation and facts record the one used', () => {
    const one = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    const two = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-nm-'));
    roots.push(one, two);
    const fx = makeFixture();
    const first = prepareReview(opts(fx, { nodeModules: one }));
    const second = prepareReview(opts(fx, { nodeModules: two }));
    expect(second.reused).toBe(false);
    expect(second.dir).not.toBe(first.dir);
    expect(readFacts(first).nodeModules).toBe(fs.realpathSync(one));
    expect(readFacts(second).nodeModules).toBe(fs.realpathSync(two));
    expect(prepareReview(opts(fx, { nodeModules: one }))).toMatchObject({ reused: true, dir: first.dir });
  }, 30000);

  it('a different baselineTimeoutMs is a different preparation', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    const second = prepareReview(opts(fx, { baselineTimeoutMs: 123456 }));
    expect(second.reused).toBe(false);
    expect(second.dir).not.toBe(first.dir);
    expect(prepareReview(opts(fx))).toMatchObject({ reused: true, dir: first.dir });
  }, 30000);

  it('a preparation with other inputs never removes or rewrites a directory another reader holds', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    const heldFile = path.join(first.dir, 'reader-holds-this.txt');
    fs.writeFileSync(heldFile, 'held');
    const hashesBefore = { ...first.hashes };
    const second = prepareReview(opts(fx, { testFiles: ['tests/thing.test.js'], baselineTimeoutMs: 99999 }));
    expect(second.ok).toBe(true);
    expect(second.dir).not.toBe(first.dir);
    expect(fs.readFileSync(heldFile, 'utf8')).toBe('held');
    expect(first.dir.startsWith(path.dirname(second.dir) + path.sep)).toBe(true); // both live under the head's directory
    const again = prepareReview(opts(fx));
    expect(again).toMatchObject({ reused: true, dir: first.dir });
    expect(again.hashes).toEqual(hashesBefore);
  }, 30000);

  it("another preparation's directory under this one's name is rebuilt, not reused", () => {
    const fx = makeFixture();
    const a = prepareReview(opts(fx, { ...FIRST_ROUND, baselineTimeoutMs: 60000 }));
    const b = prepareReview(opts(fx, { ...FIRST_ROUND, baselineTimeoutMs: 120000 }));
    expect(a.dir).not.toBe(b.dir);
    // everything else about the two is identical (the timeout is in no artifact): only the manifest's fingerprint differs
    removePrepared(b.dir);
    fs.cpSync(a.dir, b.dir, { recursive: true });
    const again = prepareReview(opts(fx, { ...FIRST_ROUND, baselineTimeoutMs: 120000 }));
    expect(again.reused).toBe(false);
    expect(JSON.parse(fs.readFileSync(again.manifestPath, 'utf8')).fingerprint).toBe(b.fingerprint);
  }, 30000);
});

describe('the schema moved past the three-dot changedPaths form (finding 4)', () => {
  it('is past version 1', () => {
    expect(SCHEMA_VERSION).toBeGreaterThan(1);
  });

  it('a directory whose manifest says the old schema is rebuilt, not reused', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    const manifest = JSON.parse(fs.readFileSync(first.manifestPath, 'utf8'));
    expect(manifest.schema).toBe(SCHEMA_VERSION);
    fs.writeFileSync(first.manifestPath, JSON.stringify({ ...manifest, schema: 1 }));
    const second = prepareReview(opts(fx));
    expect(second.reused).toBe(false);
    expect(JSON.parse(fs.readFileSync(second.manifestPath, 'utf8')).schema).toBe(SCHEMA_VERSION);
    expect(readFacts(second).schema).toBe(SCHEMA_VERSION);
  }, 30000);
});

describe('changedPaths never omits a path the PR changes (finding 5)', () => {
  it('a path the base already has the identical change for is still a changed path, sensitive when the policy says so', () => {
    const fx = makeFixture();
    // The base branch moved past the fork and ALREADY holds the same lib/thing.js change (a squash, a backport, a
    // cherry-pick): the two-argument diff of that tip against the head no longer lists the file, range.diff still does.
    git(fx.root, ['checkout', '-q', '-b', 'moved', fx.base]);
    write(fx.root, 'lib/thing.js', "module.exports = () => 'v2';\n");
    git(fx.root, ['commit', '-q', '-am', 'the same change landed on the base branch first']);
    const movedBase = git(fx.root, ['rev-parse', 'HEAD']);
    const pinned = execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', movedBase, fx.head], { cwd: fx.root, encoding: 'utf8' }).split('\0');
    expect(pinned).not.toContain('lib/thing.js'); // the premise
    const r = prepareReview(opts(fx, { baseSha: movedBase, ...FIRST_ROUND }));
    const facts = readFacts(r);
    const prOwn = execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', `${movedBase}...${fx.head}`], { cwd: fx.root, encoding: 'utf8' }).split('\0').filter((p) => p !== '');
    expect(prOwn).toContain('lib/thing.js');
    for (const p of prOwn) expect(facts.changedPaths).toContain(p); // nothing range.diff shows is missing from the list
    expect(facts.paths.sensitive).toContain('lib/thing.js');
    expect(fs.readFileSync(r.artifacts['range.diff'].path, 'utf8')).toContain('diff --git a/lib/thing.js b/lib/thing.js');
    // one count per changed path (the slicing check matches them name for name), in git's own byte order
    expect(facts.numstat.map((f) => f.path)).toEqual(facts.changedPaths);
    expect(facts.totals.files).toBe(facts.changedPaths.length);
    expect([...facts.changedPaths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))).toEqual(facts.changedPaths);
  }, 30000);
});

describe('the probe refuses a path that leaves the snapshot through a committed symlink (finding 6)', () => {
  it('read and load follow no symlink out of the snapshot, and still follow one inside it', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-outside-'));
    roots.push(outside);
    const marker = path.join(outside, 'evil-ran.txt');
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET');
    fs.writeFileSync(path.join(outside, 'evil.js'), `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran'); module.exports = 'evil';\n`);
    const fx0 = makeFixture();
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(fx0.root, 'lib/leak.txt'));
    fs.symlinkSync(path.join(outside, 'evil.js'), path.join(fx0.root, 'lib/leak.js'));
    fs.symlinkSync(outside, path.join(fx0.root, 'lib/leakdir'));
    fs.symlinkSync(path.join(outside, 'gone.txt'), path.join(fx0.root, 'lib/dangling.txt'));
    fs.symlinkSync('thing.js', path.join(fx0.root, 'lib/alias.js'));
    git(fx0.root, ['add', '-A']);
    git(fx0.root, ['commit', '-q', '-m', 'symlinks']);
    const head = git(fx0.root, ['rev-parse', 'HEAD']);
    git(fx0.root, ['update-ref', 'refs/heads/pr', head]);
    const fx = { ...fx0, head };
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r.ok).toBe(true);
    const script = `
      const probe = require(${JSON.stringify(r.artifacts['probe.js'].path)});
      const attempts = {
        readLeak: () => probe.read('lib/leak.txt'),
        loadLeak: () => probe.load('lib/leak.js'),
        readThroughDir: () => probe.read('lib/leakdir/secret.txt'),
        readDangling: () => probe.read('lib/dangling.txt'),
        readLexical: () => probe.read('../../x'),
        readAlias: () => probe.read('lib/alias.js'),
        loadAlias: () => probe.load('lib/alias.js')(),
        readMissing: () => probe.read('lib/nope.txt'),
      };
      const out = {};
      for (const [name, attempt] of Object.entries(attempts)) {
        try { out[name] = { ok: true, value: String(attempt()) }; } catch (e) { out[name] = { ok: false, error: e.message }; }
      }
      process.stdout.write(JSON.stringify(out));
    `;
    const p = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    expect(p.stderr).toBe('');
    const out = JSON.parse(p.stdout);
    for (const name of ['readLeak', 'loadLeak', 'readThroughDir', 'readDangling', 'readLexical']) {
      expect(out[name]).toMatchObject({ ok: false, error: expect.stringMatching(/escapes the snapshot/) });
    }
    expect(JSON.stringify(out)).not.toContain('TOP-SECRET');
    expect(fs.existsSync(marker)).toBe(false); // the module outside was never executed
    expect(out.readAlias).toEqual({ ok: true, value: "module.exports = () => 'v2';\n" });
    expect(out.loadAlias).toEqual({ ok: true, value: 'v2' });
    expect(out.readMissing).toMatchObject({ ok: false, error: expect.stringMatching(/ENOENT/) }); // an absent file is still just absent
  }, 30000);
});

describe('an unreadable guidance file at the base is a named failure, not the default policy (finding 7)', () => {
  it.each([
    ['REVIEW.md', 'policy/REVIEW.md', POLICY_BASE],
    ['.github/CODEOWNERS', 'CODEOWNERS.real', 'lib/** @team/core\n'],
  ])('%s as a symlink', (rel, target, content) => {
    const fx = makeFixture();
    const { baseSha, headSha } = baseWithSymlink(fx, rel, target, content);
    const r = prepareReview(opts(fx, { baseSha, headSha, headRef: undefined, ...FIRST_ROUND }));
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED', reason: 'base-guidance-unreadable', stage: 'facts' });
    expect(r.detail).toContain(rel);
    expect(stateEntries(fx)).toEqual([]);
  }, 30000);
});
