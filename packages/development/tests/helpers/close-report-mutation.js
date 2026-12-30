'use strict';

/**
 * TRD-006 (TRD-2026-618a7d9b): a can-fail guard for the close path.
 *
 * The engine close suite (`tests/engine-implement-close-report.test.js`) proves that closing a TRD
 * writes the lifecycle report. A suite that cannot fail proves nothing, so this helper builds a
 * scratch copy of the package, applies one named mutation to the COPY's `implement-close.js`, runs
 * the suite against the copy and hands back the exit code. The real tree is only ever read.
 *
 * Scratch lives under a directory the caller hands in (never inside the repo tree); the caller cleans it up.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');

const DEV_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(DEV_ROOT, '..', '..');
const CLOSE_REL = path.join('lib', 'engine', 'verbs', 'implement-close.js');
const SUITE_REL = path.join('tests', 'engine-implement-close-report.test.js');
const REPORT_REL = path.join('lib', 'lifecycle-report.js');
const USAGE_REL = path.join('lib', 'lifecycle-usage-sources.js');
// The suites a mutation can be run against (TRD-010): the close suite plus the four new checks.
const SUITES = {
  close: SUITE_REL,
  e2e: path.join('tests', 'engine-lifecycle-report-e2e.test.js'),
  verdict: path.join('tests', 'engine-lifecycle-report-verdict.test.js'),
  partial: path.join('tests', 'lifecycle-report-partial.test.js'),
  bound: path.join('tests', 'lifecycle-report-bound.test.js'),
};
// What the suites need, relative to the development package. `scripts` is copied (not linked) so the bound script
// loads the copy's `lib`, not the real one.
const COPY_DIRS = ['lib', 'config', 'scripts', path.join('tests', 'helpers'), path.join('tests', 'fixtures')];
const COPY_FILES = ['package.json', 'jest.config.js', ...Object.values(SUITES)];

const CALL_RE = /const lifecycle = generateForClose\(\n[\s\S]*?\n {2}\);\n/;
const CALL_REPLACEMENT = "const lifecycle = { ok: true, reportPath: 'docs/reports/mutated-no-report.md' };\n";
const FAILURE_LINE = 'const failed = MESSAGES.lifecycleReportFailed(lifecycle.message);';
const OVERRIDE_ARG = "? { trdPath, override: { verdict: 'INCOMPLETE', gapCount: report.gapCount } }";

// Blocks eleven seconds of wall-clock time per call, so a single call already dwells past the 10 s bound.
const DELAY = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 11000);";
const PARTIAL_REASON = 'reason: `usage source partial: ${path.basename(file)} ${over.exceeded}`,';

/**
 * Each mutation replaces exactly one place in one production file (`file`, relative to the development package)
 * and names the suite that must then fail (`suite`, a key of SUITES). MUTATIONS holds the close-suite mutations
 * (all in implement-close.js, as before); NEW_MUTATIONS the rest.
 */
const MUTATIONS = {
  'remove-generate-call': {
    file: CLOSE_REL,
    suite: 'close',
    pattern: CALL_RE,
    replacement: CALL_REPLACEMENT,
  },
  'drop-failure-line': {
    file: CLOSE_REL,
    suite: 'close',
    pattern: FAILURE_LINE,
    replacement: "const failed = 'lifecycle report problem';",
  },
  'drop-override': {
    file: CLOSE_REL,
    suite: 'close',
    pattern: OVERRIDE_ARG,
    replacement: '? { trdPath }',
  },
};

/** Mutations for the end-to-end, figure, bound, partial-label and verdict checks (TRD-010). */
const NEW_MUTATIONS = {
  // The close path never writes the report: the end-to-end suite must see no file.
  'remove-generate-call-e2e': { ...MUTATIONS['remove-generate-call'], suite: 'e2e' },
  // A reported figure is off by one record: the figure comparison must notice.
  'alter-figure': {
    file: REPORT_REL,
    suite: 'e2e',
    pattern: 'usageRecords: mine.length,',
    replacement: 'usageRecords: mine.length + 1,',
  },
  // Reading a transcript file takes 11 s: the 10 s bound check must fail.
  'slow-generation': {
    file: USAGE_REL,
    suite: 'bound',
    pattern: "const dec = new StringDecoder('utf8');",
    replacement: `${DELAY}\n  const dec = new StringDecoder('utf8');`,
  },
  // A partial source loses its reason: the partial-source suite must notice.
  'drop-partial-label': {
    file: USAGE_REL,
    suite: 'partial',
    pattern: PARTIAL_REASON,
    replacement: "reason: '',",
  },
  // A failed generation changes the close result's verdict: the verdict suite must notice.
  'verdict-from-generation': {
    file: CLOSE_REL,
    suite: 'verdict',
    pattern: '    VERDICT: report.verdict,',
    replacement: "    VERDICT: lifecycle.ok ? report.verdict : 'INCOMPLETE',",
  },
};
/** Every mutation by name: the close-suite ones (MUTATIONS) and the new ones (NEW_MUTATIONS). */
const ALL_MUTATIONS = { ...MUTATIONS, ...NEW_MUTATIONS };

function countMatches(source, pattern) {
  if (pattern instanceof RegExp) return (source.match(new RegExp(pattern.source, 'g')) || []).length;
  return source.split(pattern).length - 1;
}

/**
 * Apply a named mutation to source text. Throws unless the target text occurs exactly once, so a
 * refactor of the close handler makes the guard fail loudly instead of passing on a no-op.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function applyMutation(source, name) {
  const mutation = ALL_MUTATIONS[name];
  if (!mutation) throw new Error(`unknown mutation: ${name}`);
  const found = countMatches(source, mutation.pattern);
  if (found !== 1) throw new Error(`mutation ${name}: expected exactly 1 match in ${mutation.file}, found ${found}`);
  return source.replace(mutation.pattern, () => mutation.replacement);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** Hash every real source the guard reads, to prove afterwards that none was written. */
function hashRealSources() {
  const files = [];
  for (const dir of COPY_DIRS) files.push(...walk(path.join(DEV_ROOT, dir)));
  for (const file of COPY_FILES) files.push(path.join(DEV_ROOT, file));
  files.push(...walk(path.join(REPO_ROOT, 'scripts', 'lib')));
  const hashes = {};
  for (const file of files.sort()) hashes[path.relative(REPO_ROOT, file)] = sha256(file);
  return hashes;
}

function refuseTmp(dir) {
  const resolved = path.resolve(dir);
  const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
  for (const candidate of [resolved, real]) {
    if (candidate === REPO_ROOT || candidate.startsWith(REPO_ROOT + path.sep)) {
      throw new Error(`scratch must not live inside the repo tree: ${candidate}`);
    }
  }
  return resolved;
}

/**
 * Copy what the close suite needs into `<scratchRoot>/packages/development` (plus `scripts/lib`,
 * which the engine requires by relative path) and link node_modules. Never writes the real tree.
 * @param {string} scratchRoot an existing, empty directory handed in by the caller
 * @returns {{scratchRoot: string, devDir: string, closeFile: string}}
 */
function buildScratchCopy(scratchRoot) {
  const root = refuseTmp(scratchRoot);
  fs.mkdirSync(root, { recursive: true });
  const devDir = path.join(root, 'packages', 'development');
  for (const dir of COPY_DIRS) {
    fs.cpSync(path.join(DEV_ROOT, dir), path.join(devDir, dir), { recursive: true });
  }
  for (const file of COPY_FILES) {
    fs.mkdirSync(path.dirname(path.join(devDir, file)), { recursive: true });
    fs.copyFileSync(path.join(DEV_ROOT, file), path.join(devDir, file));
  }
  fs.cpSync(path.join(REPO_ROOT, 'scripts', 'lib'), path.join(root, 'scripts', 'lib'), { recursive: true });
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  // The end-to-end suite asks git for "the real repository" it must leave untouched; in the copy that is the
  // scratch root itself, so it never looks at (or races with edits to) the real checkout.
  execFileSync('git', ['init', '--quiet', root], { stdio: 'ignore' });
  // The toolchain resolver discovers adapters from every package's `skills/` (installed tier).
  // Link them read-only rather than copy them: the suite never writes there.
  for (const entry of fs.readdirSync(path.join(REPO_ROOT, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'development') {
      // The rest of this package (skills, toolchain, agents, ...) is read-only input too.
      const copied = new Set(['lib', 'config', 'scripts', 'tests', 'package.json', 'jest.config.js', 'node_modules', 'coverage']);
      for (const own of fs.readdirSync(DEV_ROOT)) {
        if (!copied.has(own)) fs.symlinkSync(path.join(DEV_ROOT, own), path.join(devDir, own));
      }
    } else {
      fs.symlinkSync(path.join(REPO_ROOT, 'packages', entry.name), path.join(root, 'packages', entry.name), 'dir');
    }
  }
  return { scratchRoot: root, devDir, closeFile: path.join(devDir, CLOSE_REL) };
}

/**
 * Apply a named mutation to the copy's implement-close.js.
 * @returns {{before: string, after: string}} the real source and the mutated copy text
 */
function mutateCopy(copy, name) {
  const mutation = ALL_MUTATIONS[name];
  if (!mutation) throw new Error(`unknown mutation: ${name}`);
  const before = fs.readFileSync(path.join(DEV_ROOT, mutation.file), 'utf8');
  const after = applyMutation(before, name);
  fs.writeFileSync(path.join(copy.devDir, mutation.file), after);
  return { before, after };
}

/**
 * Run one suite inside the copy; returns the exit code and output.
 * @param {object} copy from buildScratchCopy
 * @param {string} [suite] a key of SUITES (default: the close suite)
 */
function runCloseSuite(copy, suite = 'close') {
  if (!SUITES[suite]) throw new Error(`unknown suite: ${suite}`);
  const jest = path.join(REPO_ROOT, 'node_modules', 'jest', 'bin', 'jest.js');
  const result = spawnSync(process.execPath, [jest, SUITES[suite], '--rootDir', copy.devDir, '--no-cache', '--ci'], {
    cwd: copy.devDir,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  const tests = (name) => Number((output.match(new RegExp(`Tests:.*?(\\d+) ${name}`)) || [])[1] || 0);
  return {
    status: result.status,
    passed: result.status === 0,
    numFailed: tests('failed'),
    numPassed: tests('passed'),
    output,
  };
}

module.exports = { MUTATIONS, NEW_MUTATIONS, ALL_MUTATIONS, SUITES, applyMutation, buildScratchCopy, hashRealSources, mutateCopy, runCloseSuite, runSuite: runCloseSuite };
