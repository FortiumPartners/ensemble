'use strict';

/**
 * Mutation checks for the lifecycle report runtime coverage (#637, TRD-010, REQ-010).
 *
 * The coverage suite is run against COPIES of the generator in a temp directory, with one deliberate
 * break per copy; every break must make the suite fail. Bundle breaks are applied to a copy of a
 * runtime bundle and must make the bundle check fail. The real source files are never written;
 * `realHashes()` lets a caller prove it.
 *
 * Mutations name the exact text they replace. `applyMutation` returns how many files changed, so a
 * mutation whose target text has moved is detected (0) rather than silently passing.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkBundle, REQUIRED_TOOLING } = require('./lifecycle-bundle-check');

const PKG = path.join(__dirname, '..', '..');
const ROOT = path.join(PKG, '..', '..');

/** Files the mutations may touch (relative to packages/development). */
const GENERATOR_FILES = [
  'lib/lifecycle-report.js',
  'lib/lifecycle-usage-sources.js',
  'lib/lifecycle-session-locations.js',
  'lib/lifecycle-report-cli.js',
  'config/lifecycle-report.json',
];

/** The coverage suite the generator mutations must trip (generator behaviour, not skill text). */
const COVERAGE_SUITE = [
  'lifecycle-report-runtime-coverage',
  'lifecycle-report-generate-sources',
  'lifecycle-usage-sources-registry',
  'lifecycle-usage-registry',
  'lifecycle-usage-extension',
  'lifecycle-session-locations',
  'lifecycle-session-worktrees',
  'lifecycle-session-config-dir',
  'lifecycle-session-configdir',
].map(n => `tests/${n}.test.js`);

/** Generator breaks: each must make COVERAGE_SUITE fail. Keyed by a short description. */
const GENERATOR_MUTATIONS = {
  // AC-010-1: a usage source is no longer named as "not read".
  'removes the "not read" naming': {
    ac: 'AC-010-1',
    file: 'lib/lifecycle-report.js',
    from: "x.status === 'read' ? 'read' : 'not read'",
    to: "'read'",
    all: true,
  },
  // AC-010-2: the generator counts records from a directory that is not this project's.
  "counts another project's directory": {
    ac: 'AC-010-2',
    file: 'lib/lifecycle-session-locations.js',
    from: "{ dir: path.join(projectsDir, encodeProjectDir(root)), reason: 'project root' }",
    to: "{ dir: projectsDir, reason: 'project root' }",
  },
  // The configuration-directory setting is ignored.
  'ignores the configuration directory setting': {
    ac: 'REQ-010',
    file: 'lib/lifecycle-session-locations.js',
    from: 'const cfg = parseConfigDir(o.env || process.env);',
    to: 'const cfg = { ok: true, dir: null };',
  },
};

/** Bundle breaks: remove a named tool from a copy of a bundle; the bundle check must fail. */
const BUNDLE_MUTATIONS = {
  // AC-010-3: a Codex output copy with the lifecycle CLI removed.
  'Codex bundle without the lifecycle CLI': {
    ac: 'AC-010-3',
    bundle: 'codex',
    remove: 'lib/lifecycle-report-cli.js',
  },
  'Codex bundle without the session locations module': {
    ac: 'AC-010-3',
    bundle: 'codex',
    remove: 'lib/lifecycle-session-locations.js',
  },
  'Codex bundle without the config file': {
    ac: 'AC-010-3',
    bundle: 'codex',
    remove: 'config/lifecycle-report.json',
  },
};

const BUNDLES = {
  codex: {
    out: path.join(ROOT, 'packages', 'codex', '.codex'),
    vendorDir: path.join('skills', 'vendor'),
  },
};

const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Hashes of every real file the harness could touch; compare before and after to prove none changed. */
function realHashes() {
  return Object.fromEntries([...GENERATOR_FILES, ...COVERAGE_SUITE].map(f => [f, sha(path.join(PKG, f))]));
}

/**
 * A temp copy of the generator, its tests and fixtures. Nothing in it is shared with the real tree.
 * @returns {{dir: string, cleanup: () => void}}
 */
function makeCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-cov-mutation-'));
  fs.cpSync(path.join(PKG, 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.cpSync(path.join(PKG, 'config'), path.join(dir, 'config'), { recursive: true });
  for (const f of COVERAGE_SUITE) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(PKG, f), path.join(dir, f));
  }
  const fixtures = path.join(PKG, 'tests', 'fixtures', 'lifecycle-usage');
  if (fs.existsSync(fixtures)) fs.cpSync(fixtures, path.join(dir, 'tests', 'fixtures', 'lifecycle-usage'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"lcr-coverage-mutation-copy"}\n');
  // Third-party modules (js-yaml) resolve from the real install without being copied.
  fs.symlinkSync(path.dirname(path.dirname(require.resolve('js-yaml/package.json'))), path.join(dir, 'node_modules'), 'dir');
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** Apply a generator mutation to the copy; returns how many files changed (0 means the target text moved). */
function applyMutation(dir, m) {
  let changed = 0;
  for (const f of [].concat(m.file)) {
    const p = path.join(dir, f);
    const src = fs.readFileSync(p, 'utf8');
    if (!src.includes(m.from)) continue;
    fs.writeFileSync(p, m.all ? src.split(m.from).join(m.to) : src.replace(m.from, m.to));
    changed += 1;
  }
  return changed;
}

/** Run the coverage suite inside a copy. Returns {status, output}. */
function runSuite(dir) {
  const jestBin = require.resolve('jest/bin/jest');
  const r = spawnSync(process.execPath, [jestBin, '--rootDir', dir, '--ci', '--testTimeout', '60000', ...COVERAGE_SUITE], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1' },
    timeout: 150000, killSignal: 'SIGKILL', // a hung child must not outlive the caller
  });
  if (r.status === null) throw new Error(`coverage suite run did not finish (${r.signal || 'no exit status'})`);
  return { status: r.status, output: `${r.stdout}\n${r.stderr}` };
}

/**
 * Copy a runtime bundle, remove one named tool from its vendor tree and run the bundle check on the
 * copy. `removed` is false when the tool was not in the copy, so a stale mutation is detectable.
 * @returns {{removed: boolean, check: object, cleanup: () => void}}
 */
function mutateBundle(mutation) {
  const bundle = BUNDLES[mutation.bundle];
  if (!bundle) throw new Error(`unknown bundle '${mutation.bundle}'`);
  if (!REQUIRED_TOOLING.includes(mutation.remove)) throw new Error(`'${mutation.remove}' is not lifecycle tooling`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-cov-bundle-'));
  fs.cpSync(bundle.out, dir, { recursive: true });
  const target = path.join(dir, bundle.vendorDir, mutation.remove);
  const removed = fs.existsSync(target);
  if (removed) fs.rmSync(target);
  return { removed, check: checkBundle(mutation.bundle, dir), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

module.exports = {
  GENERATOR_FILES, COVERAGE_SUITE, GENERATOR_MUTATIONS, BUNDLE_MUTATIONS, BUNDLES,
  makeCopy, applyMutation, runSuite, realHashes, mutateBundle,
};
