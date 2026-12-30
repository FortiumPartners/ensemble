'use strict';

/** Guards 14 to 19. Split from pr-review-cycle-mutation.test.js so jest runs the parts in parallel (issue #650); the harness is helpers/pr-review-mutation.js. */

const { proveGuardMutationIsCaught, STATUS_FILES, FIX_ISSUE_FILES, FIX_ISSUE_PHASE_4, FIX_ISSUE_PHASE_1, FIX_ISSUE_PHASE_3 } = require('./helpers/pr-review-mutation');

describe('Guard 14: a review-only run never completes (pr-review-status.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 14a',
    label:
      'Scenario: dropping the review-only condition from the local phase lets a review-only run complete -- "a review-only run is never complete: every other fact looks complete" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a review-only run is never complete: every other fact looks complete',
    mutate: (text, a) => a.replace(text, 'testsSettled && !reviewOnly', 'testsSettled'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 14b',
    label:
      'Scenario: ignoring an unreadable reviewOnly reads it as "not review-only" -- "a reviewOnly that is not a boolean is never read as a full run" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a reviewOnly that is not a boolean is never read as a full run',
    mutate: (text, a) => a.replace(text, "    missingFacts.push('reviewOnly');", '    void 0;'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 14c',
    label:
      'Scenario: grading every run as review-only refuses a full run its completion -- "a full run is unaffected: reviewOnly absent reads as a full run" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a full run is unaffected: reviewOnly absent reads as a full run',
    mutate: (text, a) => a.replace(text, 'const reviewOnly = input.reviewOnly === true;', 'const reviewOnly = true;'),
  });
});

describe('Guard 15: a check run counts for the head commit only (pr-review-ci-tests.js)', () => {
  const CI_FILES = ['lib/pr-review-ci-tests.js', 'lib/pr-review-remote.js', 'lib/pr-review-scope.js', 'tests/pr-review-ci-tests.test.js'];
  const unbind = (text, a) => a.replace(text, 'bound && run.commitSha !== headSha', 'false');

  proveGuardMutationIsCaught({
    id: 'Guard 15a',
    label:
      'Scenario: not binding runs to the head counts another commit\'s success as evidence -- "runs that all belong to another commit are ignored, however green" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'runs that all belong to another commit are ignored, however green: nothing is shown for the head',
    mutate: unbind,
  });

  proveGuardMutationIsCaught({
    id: 'Guard 15b',
    label:
      'Scenario: not binding runs to the head makes another commit\'s failure an objection about this one -- "a failure for another commit is not an objection about this head" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'a failure for another commit is not an objection about this head',
    mutate: unbind,
  });
});

describe('Guard 16: only a success for the head, in a complete list, is a pass (pr-review-ci-tests.js)', () => {
  const CI_FILES = ['lib/pr-review-ci-tests.js', 'lib/pr-review-remote.js', 'lib/pr-review-scope.js', 'tests/pr-review-ci-tests.test.js'];

  proveGuardMutationIsCaught({
    id: 'Guard 16a',
    label:
      'Scenario: letting a failed run pass without objecting lets a red check count as green tests -- "a run that concluded failure objects" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'a run that concluded failure objects',
    mutate: (text, a) => a.replace(text, "if (outcome === 'failed') {", 'if (false) {'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 16b',
    label:
      'Scenario: dropping the "something must have counted" rule lets an empty list pass -- "an empty list shows nothing: it is not a pass" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'an empty list shows nothing: it is not a pass',
    mutate: (text, a) => a.replace(text, 'if (reasons.length === 0 && counted.length === 0) {', 'if (false) {'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 16c',
    label:
      'Scenario: not comparing the list with the host\'s total lets a first page of many pass -- "a list of fewer than the host reported (a first page of many)" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'a list of fewer than the host reported (a first page of many) is incomplete or inconsistent: not a pass',
    mutate: (text, a) => a.replace(text, '} else if (reported !== runs.length) {', '} else if (false) {'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 16d',
    label:
      'Scenario: counting a neutral run as a success lets a list with nothing passing pass -- "a run that is only neutral shows nothing" fails against the mutant',
    files: CI_FILES,
    targetRel: 'lib/pr-review-ci-tests.js',
    testFileRel: 'tests/pr-review-ci-tests.test.js',
    testTitle: 'a run that is only neutral shows nothing: not a pass on its own',
    mutate: (text, a) => a.replace(text, "outcome === 'inert' || run.conclusion.toLowerCase() !== 'success'", "outcome === 'inert'"),
  });
});

describe('Guard 17: a CI pass is derived from the runs and never typed (pr-review-status.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 17a',
    label:
      'Scenario: trusting a typed passed over the runs lets a claimed CI pass stand with nothing behind it -- "a typed CI pass is rejected: a pass with no runs behind it" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a typed CI pass is rejected: a pass with no runs behind it',
    mutate: (text, a) =>
      a.replace(text, 'passed: reviewOnly && claimsConsistent && ci.passed,', 'passed: reviewOnly && (raw.passed === true || (claimsConsistent && ci.passed)),'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 17b',
    label:
      'Scenario: letting a typed exit code ride on a CI fact stops it being a typed pass -- "a typed CI pass is rejected: green runs with an exit code typed on top" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a typed CI pass is rejected: green runs with an exit code typed on top',
    mutate: (text, a) => a.replace(text, '(raw.exitCode === undefined || raw.exitCode === null) &&', 'true &&'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 17c',
    label:
      'Scenario: accepting CI on a run that is not review-only lets local changes pass their tests without running them -- "CI is a review-only run\'s tests and nobody else\'s: with reviewOnly absent" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: "CI is a review-only run's tests and nobody else's: with reviewOnly absent it is refused, however green",
    mutate: (text, a) => a.replace(text, 'if (!reviewOnly) missingFacts.push("tests.source', 'if (false) missingFacts.push("tests.source'),
  });
});

// Guard 18 -- the fallback: CI that does not show a pass must send the caller to a real local run, not to the report.
describe('Guard 18: CI that shows nothing asks for a local run (pr-review-status.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 18a',
    label:
      'Scenario: not asking for a test run when CI shows nothing sends an untested head to the report -- "CI that does not show a pass leaves the tests unshown and asks for a local run: a run failed" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'CI that does not show a pass leaves the tests unshown and asks for a local run: a run failed',
    mutate: (text, a) => a.replace(text, '    } else if (tests.passed !== true) {\n      next = runTests;', '    } else if (false) {\n      next = runTests;'),
  });
});

// ---------------------------------------------------------------------------
// Guard 19 -- fix-issue under --foreman never leaves the run waiting on a person (the skill's three foreman rules):
//   19a) a missing PR URL is recovered (branch lookup, one create retry) before the run parks as a failure;
//   19b) the Phase 1 foreman retry resumes that failure at Remote Review Disposition, not at Test Validation;
//   19c) an existing branch is reused or suffixed instead of asking a person to switch or rename it.
// ---------------------------------------------------------------------------



describe('Guard 19: fix-issue --foreman never waits on a person (fix-issue skill)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 19a',
    label:
      'Scenario: deleting the --foreman no-PR-URL recovery leaves only the REVIEW_BLOCKED report -- "under --foreman a missing PR URL is looked up by branch, creation is retried once, and only then is the run parked as a failure" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_4,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'under --foreman a missing PR URL is looked up by branch, creation is retried once, and only then is the run parked as a failure',
    mutate(text, a) {
      const lines = text.split('\n');
      const first = a.mdStepStart(lines, 'Remote Review Disposition');
      const rule = a.findLine(lines, /^No PR URL under --foreman:/, {
        from: first,
        to: a.mdStepEnd(lines, first),
        label: 'the "No PR URL under --foreman" paragraph of the Remote Review Disposition description',
      });
      lines.splice(rule, 1);
      return lines.join('\n');
    },
  });

  proveGuardMutationIsCaught({
    id: 'Guard 19b',
    label:
      'Scenario: dropping the "no PR URL" clause from the Phase 1 foreman retry sends it back to Test Validation -- "the Phase 1 foreman retry of a "no PR URL" failure resumes at Remote Review Disposition" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_1,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'the Phase 1 foreman retry of a "no PR URL" failure resumes at Remote Review Disposition',
    mutate: (text, a) => a.replace(text, '; a detail starting "no PR URL" resumes at Remote Review Disposition, never earlier', ''),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 19c',
    label:
      'Scenario: deleting the --foreman branch rule leaves only the question to a person -- "under --foreman an existing branch is never asked about" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_3,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'under --foreman an existing branch is never asked about',
    mutate: (text, a) =>
      a.replace(
        text,
        '; under --foreman never ask: reuse it (check it out, continue from its tip) when it belongs to this issue (named fix/issue-{number}-...) and can be checked out, else append the first numeric suffix (-2, -3, ...) free locally and on origin',
        ''
      ),
  });
});

// ---------------------------------------------------------------------------
// Harness self-checks: the proof gate must itself be able to fail.
// ---------------------------------------------------------------------------

