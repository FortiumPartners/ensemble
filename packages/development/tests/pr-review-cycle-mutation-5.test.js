'use strict';

/** Harness self-checks. Split from pr-review-cycle-mutation.test.js so jest runs the parts in parallel (issue #650); the harness is helpers/pr-review-mutation.js. */

const { controlProblems, mutantProblems, assertWellFormed, anchorsFor, proveGuard, STATUS_FILES, FIX_ISSUE_FILES } = require('./helpers/pr-review-mutation');

describe('Harness self-checks: the verdict rejects every way a guard could pass without proving anything', () => {
  const NAMED = 'Suite the named test';
  const titleRe = /the named test/i;
  const assertion = (fullName, status, { byAssertion = true, withError = false } = {}) => ({
    fullName,
    status,
    failureMessages: status === 'failed' || withError ? ['Error: something failed'] : [],
    failureDetails: status === 'failed' ? [byAssertion ? { matcherResult: { pass: false } } : { name: 'TypeError' }] : [],
  });
  const run = (assertions, extra = {}) => ({
    exitCode: assertions.some((item) => item.status === 'failed') ? 1 : 0,
    signal: null,
    timedOut: false,
    spawnError: null,
    output: '',
    report: { numRuntimeErrorTestSuites: 0, testResults: [{ name: '/tmp/a.test.js', assertionResults: assertions }] },
    ...extra,
  });
  const other = assertion('Suite another test', 'pending');
  const problemsText = (problems) => problems.join('\n');

  describe('control', () => {
    test('a named test that ran once and passed, with everything else skipped, is a clean control', () => {
      expect(controlProblems(run([assertion(NAMED, 'passed'), other]), titleRe)).toEqual([]);
    });

    test('a title that matches no test passes jest but is a vacuous control', () => {
      expect(problemsText(controlProblems(run([other]), titleRe))).toMatch(/matched 0 tests in the pristine copy/);
    });

    test('a title that matches two tests no longer names one test', () => {
      const problems = controlProblems(run([assertion(NAMED, 'passed'), assertion(`${NAMED} again`, 'passed')]), titleRe);
      expect(problemsText(problems)).toMatch(/matched 2 tests in the pristine copy/);
    });

    test('a named test that fails on the pristine copy is rejected', () => {
      expect(problemsText(controlProblems(run([assertion(NAMED, 'failed')]), titleRe))).toMatch(/did not pass on the pristine copy/);
    });

    test('a named test that is skipped on the pristine copy is rejected', () => {
      expect(problemsText(controlProblems(run([assertion(NAMED, 'pending')]), titleRe))).toMatch(/did not pass on the pristine copy \(pending\)/);
    });
  });

  describe('mutant', () => {
    test('exactly the named test failing by its own assertion is a caught mutant', () => {
      expect(mutantProblems(run([assertion(NAMED, 'failed'), other]), titleRe)).toEqual([]);
    });

    test('a mutant the named test does not catch is rejected', () => {
      const problems = mutantProblems(run([assertion(NAMED, 'passed'), other]), titleRe);
      expect(problemsText(problems)).toMatch(/did not fail against the mutant \(passed\)/);
    });

    test('a named test that crashes instead of asserting is rejected', () => {
      const problems = mutantProblems(run([assertion(NAMED, 'failed', { byAssertion: false }), other]), titleRe);
      expect(problemsText(problems)).toMatch(/not by one of its own assertions/);
    });

    test('a failure outside the named test is rejected even when the named test failed too', () => {
      const problems = mutantProblems(run([assertion(NAMED, 'failed'), assertion('Suite unrelated', 'failed')]), titleRe);
      expect(problemsText(problems)).toMatch(/1 unrelated test\(s\) failed or carry an error/);
    });

    test('an error attached to a skipped test (a failing hook) counts as collateral, not as the proof', () => {
      const hookVictim = assertion('Suite metadata test', 'pending', { withError: true });
      const problems = mutantProblems(run([assertion(NAMED, 'failed'), hookVictim]), titleRe);
      expect(problemsText(problems)).toMatch(/unrelated test\(s\) failed or carry an error/);
    });

    test('a suite that failed to run is rejected', () => {
      const broken = {
        exitCode: 1,
        signal: null,
        timedOut: false,
        spawnError: null,
        output: '',
        report: {
          numRuntimeErrorTestSuites: 1,
          testResults: [{ name: '/tmp/a.test.js', assertionResults: [], message: 'Test suite failed to run\n\n  SyntaxError: Unexpected token' }],
        },
      };
      const text = problemsText(mutantProblems(broken, titleRe));
      expect(text).toMatch(/1 test suite\(s\) failed to run at all/);
      expect(text).toMatch(/reported no tests -- it failed to run: Test suite failed to run/);
    });

    test('a timeout is rejected, never read as a failure', () => {
      const timedOut = run([assertion(NAMED, 'failed')], { timedOut: true, signal: 'SIGTERM', exitCode: null });
      expect(problemsText(mutantProblems(timedOut, titleRe))).toMatch(/a timeout proves nothing/);
    });

    test('a crash with no report is rejected', () => {
      const crashed = { exitCode: 1, signal: null, timedOut: false, spawnError: null, report: null, output: 'node: out of memory' };
      expect(problemsText(mutantProblems(crashed, titleRe))).toMatch(/wrote no readable --json report.*out of memory/);
    });

    test('an exit code other than 1 is not "tests failed"', () => {
      const problems = mutantProblems(run([assertion(NAMED, 'failed')], { exitCode: 2 }), titleRe);
      expect(problemsText(problems)).toMatch(/jest exited 2; a caught mutant exits 1/);
    });
  });

  describe('anchors and mutants', () => {
    test('an anchor that is not found names the guard, the file and the anchor text', () => {
      const a = anchorsFor('Guard X', 'lib/some-file.js');
      let error;
      try {
        a.replace('const value = 1;', 'const value = 2;', 'x');
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeDefined();
      expect(error.message).toContain('Guard X: anchor not found in lib/some-file.js: "const value = 2;"');
      expect(error.message).toContain('point the anchor at the new wording');
    });

    test('an ambiguous anchor is rejected rather than mutating the wrong occurrence', () => {
      const a = anchorsFor('Guard X', 'lib/some-file.js');
      expect(() => a.replace('a; a;', 'a;', 'b;')).toThrow(/Guard X: anchor is ambiguous \(it occurs more than once\) in lib\/some-file\.js: "a;"/);
    });

    test('a step or line anchor that is missing names the guard, the file and the anchor text too', () => {
      const a = anchorsFor('Guard X', 'commands/some.yaml');
      const yamlLines = ['steps:', '  - order: 1', '    title: Alpha', '  - order: 2', '    title: Beta'];

      expect(a.stepStart(yamlLines, 'Beta')).toBe(3);
      expect(a.stepEnd(yamlLines, 1)).toBe(3);
      expect(() => a.stepStart(yamlLines, 'Gamma')).toThrow('Guard X: anchor not found in commands/some.yaml: "title: Gamma"');
      expect(() => a.stepEnd(yamlLines, 3)).toThrow(/Guard X: anchor not found in commands\/some\.yaml: .*after the step at line 4/);
      expect(() => a.findLine(yamlLines, /title:/, { label: 'a title line' })).toThrow(
        'Guard X: anchor is ambiguous (it matches more than one line) in commands/some.yaml: "a title line"'
      );
    });

    test('replacement text is inserted literally', () => {
      const a = anchorsFor('Guard X', 'lib/some-file.js');
      expect(a.replace('before TARGET after', 'TARGET', "$& $' $1")).toBe("before $& $' $1 after");
    });

    test('swap exchanges two anchors whatever their order', () => {
      const a = anchorsFor('Guard X', 'x.yaml');
      expect(a.swap('one TWO three FOUR five', 'TWO', 'FOUR')).toBe('one FOUR three TWO five');
      expect(a.swap('one TWO three FOUR five', 'FOUR', 'TWO')).toBe('one FOUR three TWO five');
    });

    test('a mutant that does not parse or compile is rejected, one that does is accepted', () => {
      expect(() => assertWellFormed('Guard X', 'commands/x.yaml', 'a:\n  - b\n c: [')).toThrow(/Guard X: the mutated commands\/x\.yaml does not parse/);
      expect(() => assertWellFormed('Guard X', 'lib/x.js', 'const = ;')).toThrow(/does not compile/);
      expect(() => assertWellFormed('Guard X', 'commands/x.yaml', 'a:\n  - b\n')).not.toThrow();
      expect(() => assertWellFormed('Guard X', 'lib/x.js', "'use strict';\nmodule.exports = {};\n")).not.toThrow();
      expect(() => assertWellFormed('Guard X', 'skills/x/SKILL.md', '# any text is a valid document')).not.toThrow();
    });
  });

  describe('real runs', () => {
    test('a mutant that breaks the YAML is rejected before it can count as caught (the previous Guard 5 mutation did exactly this)', async () => {
      await expect(
        proveGuard({
          id: 'Decoy A',
          files: FIX_ISSUE_FILES,
          targetRel: 'commands/fix-issue.yaml',
          testFileRel: 'tests/fix-issue-command.test.js',
          testTitle: 'the Foreman artifact is written before the pending/blocked halt in Remote Review Disposition',
          mutate: (text) => `metadata: [broken\n${text}`,
        })
      ).rejects.toThrow(/Decoy A: the mutated commands\/fix-issue\.yaml does not parse/);
    });

    test('a mutant that changes the file but defeats nothing is rejected: the named test still passes against it', async () => {
      await expect(
        proveGuard({
          id: 'Decoy B',
          files: STATUS_FILES,
          targetRel: 'lib/pr-review-status.js',
          testFileRel: 'tests/pr-review-status.test.js',
          testTitle: 'round limit never completes',
          mutate: (text) => `${text}\n// decoy: changes the bytes, defeats nothing\n`,
        })
      ).rejects.toThrow(/Decoy B: the mutant of lib\/pr-review-status\.js is not caught by the named test alone[\s\S]*did not fail against the mutant \(passed\)/);
    });

    test('a title that matches no test is rejected: the control would otherwise pass vacuously', async () => {
      await expect(
        proveGuard({
          id: 'Decoy C',
          files: STATUS_FILES,
          targetRel: 'lib/pr-review-status.js',
          testFileRel: 'tests/pr-review-status.test.js',
          testTitle: 'a test title that does not exist anywhere',
          mutate: (text) => `${text}\n// unreachable: the control already failed\n`,
        })
      ).rejects.toThrow(/Decoy C: the control run on the pristine copy of lib\/pr-review-status\.js is not clean[\s\S]*matched 0 tests/);
    });
  });
});
