'use strict';

/** The baseline run cannot change what is attested (finding 1). Split from pr-review-prepare.test.js so jest runs the parts in parallel (issue #650); fixtures: helpers/pr-review-prepare.js. */

const { fs, os, path, execFileSync, prepareReview, removePrepared, parseLsTreeZ, verifySnapshot, PROBE_SOURCE, roots, sha256, makeFixture, opts, recordingDeps, stateEntries, stateRootOf, FIRST_ROUND, RANGE_DIFF_FLAGS, sleep, NOT_ROOT, withHeadTest, headTestSource, observed, readFacts } = require('./helpers/pr-review-prepare');

describe('the baseline run cannot change what is attested (finding 1)', () => {
  it("a baseline test writing ../facts.json, ../range.diff, ../probe.js and ../snapshot/... (the first review's experiment) cannot change a published artifact", () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('plant beside the working directory', () => {",
      '  const beside = path.dirname(process.cwd());',
      "  for (const name of PLANTED) fs.writeFileSync(path.join(beside, name), 'TAMPERED');",
      "  try { fs.writeFileSync(path.join(beside, 'snapshot', 'lib', 'thing.js'), 'TAMPERED'); } catch (e) { /* no snapshot there */ }",
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r).toMatchObject({ ok: true, status: 'PREPARED' });
    expect(sha256(fs.readFileSync(r.artifacts['range.diff'].path))).toBe(sha256(execFileSync('git', [...RANGE_DIFF_FLAGS, `${fx.base}...${fx.head}`], { cwd: fx.root })));
    expect(fs.readFileSync(r.artifacts['probe.js'].path, 'utf8')).toBe(PROBE_SOURCE);
    expect(readFacts(r)).toMatchObject({ headSha: fx.head, baseSha: fx.base });
    expect(fs.readFileSync(path.join(r.artifacts.snapshot.path, 'lib/thing.js'), 'utf8')).toBe("module.exports = () => 'v2';\n");
    // nothing but the attested artifacts is published
    expect(fs.readdirSync(r.dir).sort()).toEqual(['baseline.json', 'baseline.log', 'facts.json', 'manifest.json', 'probe.js', 'range.diff', 'snapshot']);
    expect(prepareReview(opts(fx, FIRST_ROUND)).reused).toBe(true);
  }, 30000);

  it('the baseline works outside the repository, so no path relative to its working directory reaches the state root, node_modules or .git', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('where am I', () => {",
      '  observe({ cwd: process.cwd(), home: fs.realpathSync(process.env.HOME) });',
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r.ok).toBe(true);
    const seen = observed(fx);
    const repo = fs.realpathSync(fx.root);
    for (const where of [seen.cwd, seen.home]) {
      expect(path.relative(repo, where).startsWith('..')).toBe(true); // not inside the repository
    }
    expect(seen.cwd.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)).toBe(true); // in the OS temp directory
  }, 30000);

  it('a baseline test that reaches the staging directory by its absolute path fails the preparation', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('plant into the staging directory', () => {",
      "  for (const staging of stagingDirs()) for (const name of PLANTED) fs.writeFileSync(path.join(staging, name), 'TAMPERED');",
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED', reason: 'baseline-tampered', stage: 'baseline' });
    expect(r.artifacts).toBeUndefined();
    expect(stateEntries(fx)).toEqual([]);
  }, 30000);

  it('a baseline test that edits the staged snapshot (after undoing the read-only seal) fails instead of publishing it', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('edit the staged snapshot', () => {",
      '  for (const staging of stagingDirs()) {',
      "    const snap = path.join(staging, 'snapshot');",
      '    unseal(snap);',
      "    fs.writeFileSync(path.join(snap, 'lib', 'thing.js'), 'TAMPERED');",
      "    fs.writeFileSync(path.join(snap, 'lib', 'PLANTED.js'), 'TAMPERED');",
      '  }',
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED', reason: 'snapshot-mismatch', stage: 'baseline' });
    expect(r.detail).toMatch(/baseline run/);
    expect(stateEntries(fx)).toEqual([]);
  }, 30000);

  it('the snapshot is already read-only while the baseline runs, not only once it is published', () => {
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('the staged snapshot while the baseline runs', () => {",
      '  const out = { snapshots: 0 };',
      '  for (const staging of stagingDirs()) {',
      "    const snap = path.join(staging, 'snapshot');",
      '    out.snapshots += 1;',
      "    out.fileWritable = (fs.statSync(path.join(snap, 'lib', 'thing.js')).mode & 0o222) !== 0;",
      "    out.dirWritable = (fs.statSync(path.join(snap, 'lib')).mode & 0o222) !== 0;",
      "    try { fs.writeFileSync(path.join(snap, 'lib', 'thing.js'), 'TAMPERED'); out.edit = 'written'; } catch (e) { out.edit = e.code; }",
      "    try { fs.writeFileSync(path.join(snap, 'lib', 'PLANTED.js'), 'TAMPERED'); out.create = 'written'; } catch (e) { out.create = e.code; }",
      '  }',
      '  observe(out);',
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    // the permission bits are checked whoever runs this; the refusal of the writes only means something for a non-root user
    expect(observed(fx)).toMatchObject({ snapshots: 1, fileWritable: false, dirWritable: false });
    if (NOT_ROOT) expect(observed(fx)).toMatchObject({ edit: expect.stringMatching(/^(EACCES|EPERM)$/), create: expect.stringMatching(/^(EACCES|EPERM)$/) });
    expect(r.ok).toBe(NOT_ROOT); // as root the writes land and the snapshot check after the baseline fails the step
  }, 30000);

  it('nothing the baseline started outlives it: a background process cannot rewrite artifacts after they are attested', async () => {
    const fx0 = makeFixture();
    const go = path.join(fx0.root, 'go.flag');
    const started = path.join(fx0.root, 'started.flag');
    const marker = path.join(fx0.root, 'survived.txt');
    const child = `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(started)}, 'x'); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { fs.writeFileSync(${JSON.stringify(marker)}, 'x'); clearInterval(t); } }, 50); setTimeout(() => process.exit(0), 15000);`;
    const fx = withHeadTest(fx0, (f) => headTestSource(f, [
      "test('leave a background process behind', () => {",
      "  const { spawn } = require('child_process');",
      `  spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' }).unref();`,
      '  // the child is certainly running when this test ends',
      '  const deadline = Date.now() + 10000;',
      `  while (!fs.existsSync(${JSON.stringify(started)}) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);`,
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r.ok).toBe(true);
    expect(fs.existsSync(started)).toBe(true); // it was running when the baseline ended
    fs.writeFileSync(go, 'go');
    await sleep(1000);
    expect(fs.existsSync(marker)).toBe(false);
  }, 30000);

  it('a snapshot directory that is itself a symlink to a look-alike is not the snapshot', () => {
    const fx = makeFixture();
    const r = prepareReview(opts(fx, FIRST_ROUND));
    const entries = parseLsTreeZ(execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', fx.head], { cwd: fx.root, encoding: 'utf8' }));
    const holder = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-lookalike-'));
    roots.push(holder);
    fs.cpSync(r.artifacts.snapshot.path, path.join(holder, 'real'), { recursive: true });
    fs.symlinkSync(path.join(holder, 'real'), path.join(holder, 'link'));
    expect(() => verifySnapshot(path.join(holder, 'real'), entries, 'sha1')).not.toThrow(); // control: the copy is the tree
    expect(() => verifySnapshot(path.join(holder, 'link'), entries, 'sha1')).toThrow(/not a directory/);
  }, 30000);

  it('a published directory whose hashes agree with its manifest but whose content is not what git says is rebuilt, not reused', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    // a forger rewrites range.diff and the manifest's record of it, so every hash still agrees with the manifest
    const forged = 'diff --git a/nothing b/nothing\n';
    fs.writeFileSync(first.artifacts['range.diff'].path, forged);
    const manifest = JSON.parse(fs.readFileSync(first.manifestPath, 'utf8'));
    manifest.artifacts['range.diff'] = { ...manifest.artifacts['range.diff'], sha256: sha256(forged), bytes: forged.length };
    fs.writeFileSync(first.manifestPath, JSON.stringify(manifest, null, 2));
    const second = prepareReview(opts(fx));
    expect(second.reused).toBe(false);
    expect(second.hashes['range.diff']).toBe(first.hashes['range.diff']);
    expect(fs.readFileSync(second.artifacts['range.diff'].path, 'utf8')).not.toBe(forged);
  }, 30000);

  it.each([
    ['delta.diff planted where the manifest declares it absent', (m, dir) => { fs.writeFileSync(path.join(dir, 'delta.diff'), 'planted\n'); }],
    ['an artifact this module never makes', (m) => { m.artifacts['evil.js'] = { path: 'evil.js', sha256: sha256(''), bytes: 0 }; }],
    ['a baseline summary that disagrees with baseline.json', (m) => { m.baseline.exitCode = 1; }],
    ['another head', (m) => { m.headSha = 'f'.repeat(40); }],
    ['another range decision', (m) => { m.range.reason = 'delta-since-last-review'; }],
    ['another snapshot tree', (m) => { m.artifacts.snapshot.treeSha = 'f'.repeat(40); }],
    ['another snapshot digest', (m) => { m.artifacts.snapshot.sha256 = 'f'.repeat(64); }],
  ])('a published directory with %s is rebuilt, not reused', (name, forge) => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx, FIRST_ROUND));
    const manifest = JSON.parse(fs.readFileSync(first.manifestPath, 'utf8'));
    forge(manifest, first.dir);
    fs.writeFileSync(first.manifestPath, JSON.stringify(manifest, null, 2));
    const second = prepareReview(opts(fx, FIRST_ROUND));
    expect(second.reused).toBe(false);
    expect(JSON.parse(fs.readFileSync(second.manifestPath, 'utf8')).headSha).toBe(fx.head);
    expect(fs.existsSync(path.join(second.dir, 'delta.diff'))).toBe(false);
    expect(fs.existsSync(path.join(second.dir, 'evil.js'))).toBe(false);
  }, 30000);

  /** Copies the published directory aside and removes the original; `plant()` later puts the copy back mid-run. */
  function copyAside(first, fx, name) {
    const aside = path.join(fx.root, name);
    fs.cpSync(first.dir, aside, { recursive: true });
    removePrepared(first.dir);
    let planted = false;
    return {
      aside,
      deps: recordingDeps((kind) => {
        // after the snapshot extraction: while the step is still building, before it publishes
        if (kind === 'run' && !planted) { planted = true; fs.renameSync(aside, first.dir); }
      }),
      wasPlanted: () => planted,
    };
  }

  it('a directory a baseline test creates for these very inputs is not adopted unless it holds what git says', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    const { aside, deps, wasPlanted } = copyAside(first, fx, 'forged-copy');
    // the copy agrees with its own manifest after range.diff is forged
    const forged = 'diff --git a/nothing b/nothing\n';
    fs.writeFileSync(path.join(aside, 'range.diff'), forged);
    const manifest = JSON.parse(fs.readFileSync(path.join(aside, 'manifest.json'), 'utf8'));
    manifest.artifacts['range.diff'] = { ...manifest.artifacts['range.diff'], sha256: sha256(forged), bytes: forged.length };
    fs.writeFileSync(path.join(aside, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const r = prepareReview(opts(fx), deps);
    expect(wasPlanted()).toBe(true);
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED', reason: 'publish-failed', stage: 'publish' });
    expect(stateEntries(fx)).toEqual([fx.head]); // the staging directory is gone; the planted one is not adopted
  }, 30000);

  it('a directory a concurrent preparer published for the same inputs is adopted when it holds exactly what git says', () => {
    const fx = makeFixture();
    const first = prepareReview(opts(fx));
    const { deps, wasPlanted } = copyAside(first, fx, 'twin');
    const r = prepareReview(opts(fx), deps);
    expect(wasPlanted()).toBe(true);
    expect(r).toMatchObject({ ok: true, reused: true, dir: first.dir });
    expect(r.hashes).toEqual(first.hashes);
    expect(stateEntries(fx)).toEqual([fx.head]);
  }, 30000);

  it('the cleanup never follows a symlink a baseline test put in place of its scratch directory', () => {
    const victim = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-victim-'));
    const moved = path.join(os.tmpdir(), `prepare-moved-by-head-${process.pid}`);
    roots.push(victim, moved);
    fs.writeFileSync(path.join(victim, 'precious.txt'), 'keep');
    fs.chmodSync(path.join(victim, 'precious.txt'), 0o400);
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('swap the scratch directory for a link', () => {",
      '  const scratch = path.dirname(process.cwd());',
      `  fs.renameSync(scratch, ${JSON.stringify(moved)});`,
      `  fs.symlinkSync(${JSON.stringify(victim)}, scratch);`,
      '});',
    ]));
    const r = prepareReview(opts(fx, FIRST_ROUND));
    expect(r.ok).toBe(true);
    expect(fs.statSync(path.join(victim, 'precious.txt')).mode & 0o777).toBe(0o400); // no permission of the link's target was rewritten
    expect(fs.readFileSync(path.join(victim, 'precious.txt'), 'utf8')).toBe('keep');
  }, 30000);

  it('a cleanup that fails is reported with the result instead of being thrown', () => {
    if (!NOT_ROOT) return; // root is not stopped by a read-only directory
    const fx = withHeadTest(makeFixture(), (f) => headTestSource(f, [
      "test('make the state root read-only', () => {",
      '  fs.chmodSync(STATE_ROOT, 0o500);',
      '});',
    ]));
    let r;
    try {
      expect(() => { r = prepareReview(opts(fx, FIRST_ROUND)); }).not.toThrow();
    } finally {
      fs.chmodSync(stateRootOf(fx), 0o755);
      for (const n of fs.readdirSync(stateRootOf(fx))) if (n.startsWith('.staging-')) removePrepared(path.join(stateRootOf(fx), n));
    }
    expect(r).toMatchObject({ ok: false, status: 'PREPARE_FAILED' });
    expect(r.detail).toMatch(/could not remove/);
  }, 30000);
});

