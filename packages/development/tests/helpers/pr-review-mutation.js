'use strict';

/**
 * Shared harness of the guard mutation tests (issue #650: split from pr-review-cycle-mutation.test.js so jest runs the parts in
 * parallel; each part file requires this module, which registers the afterAll cleanup of the temp trees that file created).
 *
 * TRD-017: Guard mutation harness (gating checks can actually fail).
 *
 * Satisfies REQ-022 / PRD AC-022-1, AC-022-2 and constitution Rule 7: a gating
 * check is only trustworthy if it can be PROVEN to fail when the guarantee it
 * protects is violated. Each guard below names ONE existing contract test (a
 * title fragment that must select exactly that test) and ONE mutation of the
 * source it protects. For each guard this harness:
 *
 *   1. Copies only the real source file(s) and the matching EXISTING contract
 *      test file into a fresh temp tree under os.tmpdir() (never a tracked
 *      file in place) that mirrors packages/development's own relative
 *      layout, and symlinks node_modules into it so `require()`/`js-yaml`
 *      resolve.
 *   2. Runs that real contract test, scoped by --testNamePattern to the named
 *      test, against the pristine copy -- the control -- with `jest --json`,
 *      and asserts from the report that the named test ran exactly once and
 *      PASSED, that nothing else failed, and that no suite failed to run.
 *   3. Applies a string-transform mutation to the COPY of the source file that
 *      defeats exactly that guarantee, and asserts the mutated text differs
 *      from the original (never trust the transform ran silently) and is still
 *      well-formed: a YAML file parses, a JS file compiles. A mutant that is
 *      merely broken proves nothing -- every test reads a broken file as a
 *      failure, so it would "catch" the mutation with the assertion deleted.
 *   4. Re-runs the SAME scoped test against the mutant and asserts from the
 *      report, not from the exit code alone, that the NAMED test FAILED by one
 *      of its own assertions; that no other test failed or carries an error (a
 *      failing hook marks every test under it, skipped ones included); that no
 *      suite failed to run; and that jest neither timed out nor crashed (it
 *      must exit 1, "tests failed").
 *   5. Re-reads the real, tracked source file and asserts it is byte-for-byte
 *      unchanged -- the mutation never touched anything outside the temp tree.
 *
 * Mutations anchor on literal text of the file they mutate. Rewording that text
 * makes the harness throw an error that names the guard, the file and the
 * anchor: deliberate, because a silent pass would be the dangerous outcome. The
 * fix is to point the anchor at the new wording, keeping the mutation aimed at
 * the same guarantee.
 *
 * The verdict is itself tested ("Harness self-checks"): synthetic jest reports
 * prove it rejects a vacuous control, a mutant the named test does not catch,
 * collateral failures, suite-level failures and timeouts, and real runs prove a
 * behaviour-neutral mutant and a YAML-breaking mutant are both rejected.
 *
 * Never invokes any generator (generate/generate:pi/generate:codex). Each
 * guard gets its own temp directory and never shares or mutates a fixture
 * with another guard, so the whole suite is parallel-safe and deterministic.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFile } = require('child_process');
const yaml = require('js-yaml');

const DEV_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const JEST_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'jest');

// A guard runs two nested jest processes (control, then mutant). Each is killed after RUN_TIMEOUT_MS and reported as a
// timeout, which is never a proof. The outer limit covers both runs plus tree setup with headroom for a loaded CPU:
// the full suite runs test files in parallel workers.
const RUN_TIMEOUT_MS = 50000;
jest.setTimeout(120000);

const TEMP_PREFIX = 'pr-review-cycle-mutation-';
const tempDirs = new Set();
const runningChildren = new Set();

/**
 * Remove one temp tree. Its node_modules entry is a symlink to the REAL node_modules, so that link is unlinked first:
 * no recursive removal can ever reach through it.
 */
function removeTempDir(dir) {
  const root = path.resolve(dir, '..', '..');
  fs.rmSync(path.join(dir, 'node_modules'), { force: true });
  fs.rmSync(path.join(root, 'scripts'), { force: true });
  fs.rmSync(path.join(root, 'packages', 'agent-core'), { force: true });
  fs.rmSync(root, { recursive: true, force: true });
  tempDirs.delete(dir);
}

afterAll(() => {
  // A test jest gave up on can still have a nested jest running: stop it, then remove every tree this file created.
  runningChildren.forEach((child) => child.kill('SIGKILL'));
  [...tempDirs].forEach(removeTempDir);
});

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const firstLine = (text) => (String(text || '').split('\n').find((line) => line.trim() !== '') || '').trim().slice(0, 240);

/**
 * Mirror the given packages/development-relative entries (files or whole
 * directories) into a fresh temp tree, then symlink node_modules into it so
 * `require('js-yaml')` and friends resolve exactly as they do for the real
 * package. The tree is registered for cleanup before anything is copied, so a
 * failure part-way through never leaks it.
 */
function buildTempTree(relEntries) {
  // Nested as <root>/packages/development so a contract test's `../../../scripts/lib/...` and `../../agent-core/...`
  // requires resolve exactly as in the real repo; those repo siblings (scripts, agent-core, product) are symlinked in, never copied or mutated.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  const dir = path.join(root, 'packages', 'development');
  fs.mkdirSync(dir, { recursive: true });
  tempDirs.add(dir);
  for (const rel of relEntries) {
    const src = path.join(DEV_ROOT, rel);
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.statSync(src).isDirectory()) {
      fs.cpSync(src, dest, { recursive: true });
    } else {
      fs.copyFileSync(src, dest);
    }
  }
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  fs.symlinkSync(path.join(REPO_ROOT, 'scripts'), path.join(root, 'scripts'), 'dir');
  fs.symlinkSync(path.join(REPO_ROOT, 'packages', 'agent-core'), path.join(root, 'packages', 'agent-core'), 'dir');
  // tests/helpers/skill-workflow.js reads a skill through packages/product/tests/helpers/skill-prompt.js.
  fs.symlinkSync(path.join(REPO_ROOT, 'packages', 'product'), path.join(root, 'packages', 'product'), 'dir');
  return dir;
}

let runCounter = 0;

/**
 * Run one real contract test file against rootDir, scoped to the test titled `testTitle`, with `jest --json`, and
 * report what happened: how the process ended and the parsed report (null when jest never wrote one).
 */
function runContractTest(rootDir, testFileRel, testTitle) {
  runCounter += 1;
  const reportPath = path.join(rootDir, `jest-report-${runCounter}.json`);
  const args = [
    JEST_BIN,
    '--rootDir', rootDir,
    '--silent',
    '--ci',
    '--runInBand',
    '--testTimeout', '30000',
    // Private cache inside the temp tree: removeTempDir already deletes it, so the throwaway rootDir cannot leave
    // haste-map/transform entries behind in the shared jest cache under os.tmpdir() (~5 MB per harness run).
    '--cacheDirectory', path.join(rootDir, '.jest-cache'),
    '--json',
    '--outputFile', reportPath,
    '--testNamePattern', escapeRegExp(testTitle),
    testFileRel,
  ];
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      args,
      { cwd: DEV_ROOT, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        runningChildren.delete(child);
        let report;
        try {
          report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        } catch {
          report = null;
        }
        resolve({
          exitCode: error ? (typeof error.code === 'number' ? error.code : null) : 0,
          signal: error ? error.signal || null : null,
          timedOut: Boolean(error && error.killed),
          spawnError: error && typeof error.code === 'string' ? error.code : null,
          report,
          output: `${stdout || ''}${stderr || ''}`,
        });
      }
    );
    runningChildren.add(child);
  });
}

// ---------------------------------------------------------------------------
// The verdict: what a nested run must look like for the proof to hold. Pure
// functions over { exitCode, signal, timedOut, spawnError, report, output },
// each returning the list of reasons the proof does NOT hold (empty = holds).
// ---------------------------------------------------------------------------

const assertionsOf = (report) => (report.testResults || []).flatMap((suite) => suite.assertionResults || []);

/** A test carries an error when it failed, or when an error was attached to it without failing it (a failing hook does that to every test under it). */
const carriesError = (assertion) => assertion.status === 'failed' || (assertion.failureMessages || []).length > 0;

/** Failed by an expect() the test itself runs -- not by a thrown error or a failing hook. */
const failedByAssertion = (assertion) => (assertion.failureDetails || []).some((detail) => detail && detail.matcherResult);

/** What is wrong with the run itself, before any test is judged: a timeout, a crash, no report, a suite that never ran. */
function runProblems(run) {
  const problems = [];
  if (run.timedOut) problems.push(`jest was killed after the ${RUN_TIMEOUT_MS}ms limit -- a timeout proves nothing`);
  if (run.spawnError) problems.push(`jest could not be started (${run.spawnError})`);
  if (run.signal && !run.timedOut) problems.push(`jest was killed by ${run.signal}`);
  if (!run.report) {
    problems.push(`jest wrote no readable --json report (exit ${run.exitCode}), so it crashed before reporting: ${firstLine(run.output)}`);
    return problems;
  }
  if (run.report.numRuntimeErrorTestSuites > 0) {
    problems.push(`${run.report.numRuntimeErrorTestSuites} test suite(s) failed to run at all`);
  }
  (run.report.testResults || []).forEach((suite) => {
    if ((suite.assertionResults || []).length === 0) {
      problems.push(`suite ${path.basename(suite.name || '?')} reported no tests -- it failed to run: ${firstLine(suite.message)}`);
    }
  });
  return problems;
}

/** The control: on the pristine copy the named test must exist exactly once and pass, with nothing else wrong. */
function controlProblems(run, titleRe) {
  const problems = runProblems(run);
  if (!run.report) return problems;
  const all = assertionsOf(run.report);
  const named = all.filter((assertion) => titleRe.test(assertion.fullName));
  if (run.exitCode !== 0) problems.push(`the pristine copy did not pass: jest exited ${run.exitCode}`);
  if (named.length !== 1) {
    problems.push(
      `the title matched ${named.length} tests in the pristine copy, expected exactly 1 -- a title that matches nothing ` +
        'passes the control vacuously, and one that matches several no longer names one test'
    );
  }
  named
    .filter((assertion) => assertion.status !== 'passed')
    .forEach((assertion) => problems.push(`the named test did not pass on the pristine copy (${assertion.status}): ${assertion.fullName}`));
  all
    .filter((assertion) => !titleRe.test(assertion.fullName) && carriesError(assertion))
    .forEach((assertion) => problems.push(`an unrelated test fails on the pristine copy: ${assertion.fullName}`));
  return problems;
}

/** The mutant: the named test -- and only the named test -- must fail, by its own assertion, in a run that neither crashed nor timed out. */
function mutantProblems(run, titleRe) {
  const problems = runProblems(run);
  if (!run.report) return problems;
  const all = assertionsOf(run.report);
  const named = all.filter((assertion) => titleRe.test(assertion.fullName));
  if (run.exitCode !== 1) {
    problems.push(`jest exited ${run.exitCode}; a caught mutant exits 1 (tests failed), and any other code is a crash or a pass`);
  }
  if (named.length !== 1) problems.push(`the title matched ${named.length} tests against the mutant, expected exactly 1`);
  named.forEach((assertion) => {
    if (assertion.status !== 'failed') {
      problems.push(`the named test did not fail against the mutant (${assertion.status}), so the mutation is not caught by it: ${assertion.fullName}`);
    } else if (!failedByAssertion(assertion)) {
      problems.push(
        `the named test failed, but not by one of its own assertions (${firstLine((assertion.failureMessages || [])[0])}): ${assertion.fullName}`
      );
    }
  });
  const collateral = all.filter((assertion) => !titleRe.test(assertion.fullName) && carriesError(assertion));
  if (collateral.length > 0) {
    problems.push(
      `${collateral.length} unrelated test(s) failed or carry an error, so the mutant broke more than the named test ` +
        `(first: ${collateral[0].fullName}: ${firstLine((collateral[0].failureMessages || [])[0])})`
    );
  }
  return problems;
}

/** Throw one error listing every reason the proof does not hold. */
function assertNoProblems(what, problems) {
  if (problems.length > 0) throw new Error(`${what}:\n  - ${problems.join('\n  - ')}`);
}

/** The mutated text must still be a valid file of its kind, or "every test fails" would pass for the wrong reason. */
function assertWellFormed(id, targetRel, text) {
  const ext = path.extname(targetRel);
  try {
    if (ext === '.yaml' || ext === '.yml') {
      yaml.load(text);
    } else if (ext === '.js') {
      new vm.Script(text, { filename: targetRel });
    }
  } catch (error) {
    throw new Error(
      `${id}: the mutated ${targetRel} does not ${ext === '.js' ? 'compile' : 'parse'} (${firstLine(error.message)}) -- ` +
        'a broken mutant is not a proof, because every test reads a broken file as a failure',
      { cause: error }
    );
  }
}

// ---------------------------------------------------------------------------
// Anchors: the helpers a mutation uses to find the text it changes. Every miss
// throws an error naming the guard, the file and the anchor.
// ---------------------------------------------------------------------------


function anchorsFor(id, targetRel) {
  const fail = (anchor, problem) =>
    new Error(
      `${id}: anchor ${problem} in ${targetRel}: ${typeof anchor === 'string' ? JSON.stringify(anchor) : String(anchor)} -- ` +
        'the text this guard mutates was reworded or moved; point the anchor at the new wording so the mutation still defeats the same guarantee'
    );

  /** Offset of the one occurrence of `anchor` in `text`. */
  const find = (text, anchor) => {
    const at = text.indexOf(anchor);
    if (at < 0) throw fail(anchor, 'not found');
    if (text.indexOf(anchor, at + anchor.length) >= 0) throw fail(anchor, 'is ambiguous (it occurs more than once)');
    return at;
  };

  /** `text` with the one occurrence of `anchor` replaced. Spliced, not String#replace, so `$&` and friends stay literal. */
  const replace = (text, anchor, replacement) => {
    const at = find(text, anchor);
    return text.slice(0, at) + replacement + text.slice(at + anchor.length);
  };

  /** `text` with the two anchors exchanged in place. */
  const swap = (text, first, second) => {
    const atFirst = find(text, first);
    const atSecond = find(text, second);
    const [lo, loText, hi, hiText] = atFirst < atSecond ? [atFirst, first, atSecond, second] : [atSecond, second, atFirst, first];
    return text.slice(0, lo) + hiText + text.slice(lo + loText.length, hi) + loText + text.slice(hi + hiText.length);
  };

  /** Index of the one line in [from, to) that matches `re`; `label` is the anchor text reported when there is not exactly one. */
  const findLine = (lines, re, { from = 0, to = lines.length, label = re } = {}) => {
    const matches = [];
    for (let index = from; index < to; index += 1) {
      if (re.test(lines[index])) matches.push(index);
    }
    if (matches.length === 0) throw fail(label, 'not found');
    if (matches.length > 1) throw fail(label, 'is ambiguous (it matches more than one line)');
    return matches[0];
  };

  /** Index of the `- order: N` line that opens the step titled `title`. */
  const stepStart = (lines, title) => {
    const at = findLine(lines, new RegExp(`^\\s*title: ${escapeRegExp(title)}\\s*$`), { label: `title: ${title}` });
    if (at === 0 || !/^\s*- order: \d+\s*$/.test(lines[at - 1])) {
      throw fail(`the "- order: N" line directly above "title: ${title}"`, 'not found');
    }
    return at - 1;
  };

  /** Index of the `- order: N` line that opens the step after the one starting at `start` (same indentation). */
  const stepEnd = (lines, start) => {
    const indent = lines[start].match(/^\s*/)[0];
    const at = lines.findIndex((line, index) => index > start && new RegExp(`^${indent}- order: \\d+\\s*$`).test(line));
    if (at < 0) throw fail(`a "- order: N" line after the step at line ${start + 1}`, 'not found');
    return at;
  };

  /** Index of the `#### Step N.M: <title>` heading that opens the step titled `title` of a skill reference file. */
  const mdStepStart = (lines, title) =>
    findLine(lines, new RegExp(`^#### Step \\d+\\.\\d+: ${escapeRegExp(title)}\\s*$`), { label: `#### Step N.M: ${title}` });

  /** Index of the next `#### Step` or `### Phase` heading after the one at `start`, else the end of the file. */
  const mdStepEnd = (lines, start) => {
    const at = lines.findIndex((line, index) => index > start && /^#{3,4} (?:Step|Phase) /.test(line));
    return at < 0 ? lines.length : at;
  };

  return { fail, find, replace, swap, findLine, stepStart, stepEnd, mdStepStart, mdStepEnd };
}

// ---------------------------------------------------------------------------
// The proof for one guard.
// ---------------------------------------------------------------------------

/**
 * Build a guard's temp tree once, run the named contract test against the
 * pristine copy (must PASS), mutate the copy of `targetRel` in place, assert
 * the mutated text differs from the original and is well-formed, re-run the
 * same scoped test (the named test must now FAIL, alone), and assert the real
 * tracked source file was never touched. The temp tree is removed even when a
 * step throws or times out. Returns the evidence for the proof.
 */
async function proveGuard({ id, files, targetRel, mutate, testFileRel, testTitle }) {
  const titleRe = new RegExp(escapeRegExp(testTitle), 'i');
  const dir = buildTempTree(files);
  try {
    const originalAbsPath = path.join(DEV_ROOT, targetRel);
    const originalText = fs.readFileSync(originalAbsPath, 'utf8');

    const control = await runContractTest(dir, testFileRel, testTitle);
    assertNoProblems(`${id}: the control run on the pristine copy of ${targetRel} is not clean`, controlProblems(control, titleRe));

    const mutatedText = mutate(originalText, anchorsFor(id, targetRel));
    if (sha256(mutatedText) === sha256(originalText)) {
      throw new Error(`${id}: the mutation did not change ${targetRel} -- a mutant identical to the original proves nothing`);
    }
    assertWellFormed(id, targetRel, mutatedText);
    fs.writeFileSync(path.join(dir, targetRel), mutatedText, 'utf8');

    const mutant = await runContractTest(dir, testFileRel, testTitle);
    assertNoProblems(`${id}: the mutant of ${targetRel} is not caught by the named test alone`, mutantProblems(mutant, titleRe));

    expect(fs.readFileSync(originalAbsPath, 'utf8')).toEqual(originalText);

    const named = assertionsOf(mutant.report).find((assertion) => titleRe.test(assertion.fullName));
    return {
      id,
      target: targetRel,
      sha256: { original: sha256(originalText), mutant: sha256(mutatedText) },
      wellFormedAs: { '.yaml': 'YAML', '.yml': 'YAML', '.js': 'JS' }[path.extname(targetRel)] || 'text',
      namedTest: named.fullName,
      namedFailure: firstLine(named.failureMessages[0]),
      controlExit: control.exitCode,
      mutantExit: mutant.exitCode,
      mutantFailedTests: mutant.report.numFailedTests,
    };
  } finally {
    removeTempDir(dir);
  }
}

/** Register one guard as a test. */
function proveGuardMutationIsCaught(guard) {
  test(guard.label, async () => {
    await proveGuard(guard);
  });
}

// ---------------------------------------------------------------------------
// Guard 1 -- head-binding in lib/pr-review-remote.js: a review of an older
// head must not count toward completion.
// ---------------------------------------------------------------------------

const STATUS_FILES = [
  'lib/pr-review-status.js',
  'lib/pr-review-scope.js',
  'lib/pr-review-policy.js',
  'lib/pr-review-sizing.js', // required by pr-review-policy.js since kata sfpb
  'lib/pr-review-ci-tests.js',
  'lib/pr-review-coverage.js', // required by pr-review-status.js since kata k48x: grades the coverage record
  'lib/pr-review-ledger.js', // required by pr-review-coverage.js: the one provenance rule a decision must meet
  'lib/pr-review-state.js', // required by pr-review-ledger.js
  'lib/pr-review-remote.js',
  'tests/pr-review-status.test.js',
];
const FIX_ISSUE_FILES = [
  'commands/fix-issue.yaml',
  'skills/ensemble-fix-issue',
  'skills/pr-review-cycle',
  'skills/tool-path-resolution',
  'lib/issue-run-index-cli.js',
  'lib/run-index-cli-core.js',
  'lib/run-index',
  'tests/fix-issue-command.test.js',
];
const FIX_ISSUE_PHASE_4 = 'skills/ensemble-fix-issue/references/phase-4-validation-and-delivery.md';
const ENGINE_GUARD_FILES = ['lib', 'toolchain', 'tests/helpers', 'tests/fixtures'];
const FIX_ISSUE_PHASE_1 = 'skills/ensemble-fix-issue/references/phase-1-entry-point-resolution.md';
const FIX_ISSUE_PHASE_3 = 'skills/ensemble-fix-issue/references/phase-3-execution.md';

module.exports = { crypto, fs, os, path, vm, yaml, DEV_ROOT, REPO_ROOT, JEST_BIN, RUN_TIMEOUT_MS, TEMP_PREFIX, tempDirs, runningChildren, removeTempDir, escapeRegExp, sha256, firstLine, buildTempTree, runCounter, runContractTest, assertionsOf, carriesError, failedByAssertion, runProblems, controlProblems, mutantProblems, assertNoProblems, assertWellFormed, anchorsFor, proveGuard, proveGuardMutationIsCaught, STATUS_FILES, FIX_ISSUE_FILES, FIX_ISSUE_PHASE_4, ENGINE_GUARD_FILES, FIX_ISSUE_PHASE_1, FIX_ISSUE_PHASE_3 };
