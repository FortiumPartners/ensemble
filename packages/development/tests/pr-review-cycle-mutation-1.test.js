'use strict';

/** Guards 1 to 3d. Split from pr-review-cycle-mutation.test.js so jest runs the parts in parallel (issue #650); the harness is helpers/pr-review-mutation.js. */

const { proveGuardMutationIsCaught, STATUS_FILES } = require('./helpers/pr-review-mutation');

describe('Guard 1: head-binding (pr-review-remote.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 1',
    label:
      'Scenario: dropping the head-equality check lets a stale-head bot review count -- "older head review does not count" fails against the mutant',
    files: ['lib/pr-review-remote.js', 'tests/pr-review-remote.test.js'],
    targetRel: 'lib/pr-review-remote.js',
    testFileRel: 'tests/pr-review-remote.test.js',
    testTitle: 'older head review does not count',
    mutate: (text, a) => a.replace(text, 'hasValue(item.commitSha) && item.commitSha === headSha', 'hasValue(item.commitSha)'),
  });
});

// ---------------------------------------------------------------------------
// Guard 2 -- no early REVIEW_COMPLETE in lib/pr-review-status.js: an
// unresolved actionable finding, a failed test, a pending remote review, a
// stale reviewed-head SHA and a missing required fact must each independently
// prevent completion. 2a-2c mutate the local phase, which is what callers
// publish on, so each is caught by the local-phase gate's own test; 2d mutates
// the overall status; 2e removes the required-facts gate.
// ---------------------------------------------------------------------------

/** What a guard on the status grader mirrors into its temp tree: the grader, every module it requires, and its contract test. */


describe('Guard 2: no early REVIEW_COMPLETE (pr-review-status.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 2a',
    label:
      'Scenario: ignoring actionableCount in localPhase lets an unresolved finding slip through -- "a single local blocker keeps the local phase pending, not complete: unresolved finding" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a single local blocker keeps the local phase pending, not complete: unresolved finding',
    mutate: (text, a) => a.replace(text, 'actionableCount === 0 && coverageOpen === 0 && !isStale', 'coverageOpen === 0 && !isStale'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 2b',
    label:
      'Scenario: ignoring isStale in localPhase lets a stale reviewed-head SHA slip through -- "a single local blocker keeps the local phase pending, not complete: stale SHA" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a single local blocker keeps the local phase pending, not complete: stale SHA',
    mutate: (text, a) => a.replace(text, 'actionableCount === 0 && coverageOpen === 0 && !isStale', 'actionableCount === 0 && coverageOpen === 0'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 2c',
    label:
      'Scenario: dropping the tests condition from the local phase lets failed tests publish -- "a single local blocker keeps the local phase pending, not complete: failed test" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a single local blocker keeps the local phase pending, not complete: failed test',
    // Failed tests are also kept out of REVIEW_COMPLETE by fullyComplete, so that second layer is not the guard under
    // proof: callers publish on localPhase alone, which is what a failed test must keep out of LOCAL_REVIEW_COMPLETE.
    mutate: (text, a) => a.replace(text, 'tests.passed === true || tests.skipped === true', 'true'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 2d',
    label:
      'Scenario: dropping remotePhase from fullyComplete lets a pending remote review slip through -- "each blocker alone prevents completion: pending review" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'each blocker alone prevents completion: pending review',
    mutate: (text, a) =>
      a.replace(text, "remotePhase === 'REMOTE_REVIEW_COMPLETE' &&\n    tests.passed === true &&", 'tests.passed === true &&'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 2e',
    label:
      'Scenario: disabling the required-facts gate lets missing facts through -- "a missing baseSha is never complete: blocked" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a missing baseSha is never complete: blocked',
    mutate: (text, a) => a.replace(text, 'if (missingFacts.length > 0) {', 'if (false) {'),
  });
});

// ---------------------------------------------------------------------------
// Guard 3 -- round cap: the shared roundCap (default 3) must actually block further
// automatic rounds once the cap is reached with actionable findings.
//
// Two mutants, because a cap has two ways to be useless (TRD-014, AC-025-1 and
// AC-025-2): 3a never stops the loop, 3b stops it whatever the repository
// configured. The second is the case that must be REFUSED -- a gate that
// always blocks would pass 3a's test while making the configured cap a lie.
// ---------------------------------------------------------------------------

describe('Guard 3: round cap roundCap (pr-review-status.js)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 3a',
    label:
      'Scenario: disabling roundLimitReached lets the cap be exceeded -- "round limit never completes" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'round limit never completes',
    mutate: (text, a) =>
      a.replace(
        text,
        'const roundLimitReached = actionableCount > 0 && roundsUsed >= roundCap;',
        'const roundLimitReached = false;'
      ),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 3b',
    label:
      'Scenario: ignoring roundCap makes every open finding "at the cap" -- "a larger repository cap really does allow another round before the block" fails against the mutant',
    files: STATUS_FILES,
    targetRel: 'lib/pr-review-status.js',
    testFileRel: 'tests/pr-review-status.test.js',
    testTitle: 'a larger repository cap really does allow another round before the block',
    mutate: (text, a) =>
      a.replace(
        text,
        'const roundLimitReached = actionableCount > 0 && roundsUsed >= roundCap;',
        'const roundLimitReached = actionableCount > 0;'
      ),
  });
});

// ---------------------------------------------------------------------------
// Guard 3c/3d -- cross-round repeat suppression in lib/pr-review-ledger.js
// (TRD-014, AC-025-1 and AC-025-2). Suppression also has two failure modes,
// and both are proven here: 3c stops recognising a repeat, so the author is
// asked the same question every round; 3d recognises too much, so a genuinely
// new defect is swallowed as a repeat of an unrelated one. The second is the
// case that must be refused -- "nothing new this round" is the one answer this
// module must never give wrongly.
// ---------------------------------------------------------------------------

describe('Guard 3c/3d: cross-round repeat suppression (pr-review-ledger.js)', () => {
  const LEDGER_FILES = [
    'lib/pr-review-ledger.js',
    'lib/pr-review-state.js',
    'lib/pr-review-scope.js',
    'tests/pr-review-repeats.test.js',
  ];

  proveGuardMutationIsCaught({
    id: 'Guard 3c',
    label:
      'Scenario: removing the already-recorded check re-posts every finding each round -- "the same defect in a later round is classified as a repeat and is not presented" fails against the mutant',
    files: LEDGER_FILES,
    targetRel: 'lib/pr-review-ledger.js',
    testFileRel: 'tests/pr-review-repeats.test.js',
    testTitle: 'the same defect in a later round is classified as a repeat and is not presented',
    mutate: (text, a) =>
      a.replace(
        text,
        'if (fingerprint !== null && firstByFingerprint.has(fingerprint) && firstByFingerprint.get(fingerprint).cleared !== true) {',
        'if (fingerprint !== null && firstByFingerprint.has(fingerprint) && firstByFingerprint.get(fingerprint).cleared !== true && false) {'
      ),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 3d',
    label:
      'Scenario: dropping the failure mode from the fingerprint swallows a new defect as a repeat -- "negative control: a different file or a different failure mode is a new finding, not a repeat" fails against the mutant',
    files: LEDGER_FILES,
    targetRel: 'lib/pr-review-ledger.js',
    testFileRel: 'tests/pr-review-repeats.test.js',
    testTitle: 'negative control: a different file or a different failure mode is a new finding, not a repeat',
    // The identity stays well-formed and consistent -- only the failure mode
    // leaves it -- so every finding in one file collapses onto the first one.
    mutate: (text, a) =>
      a.replace(
        text,
        'return `${path}::${mode}::${className === null ? \'\' : className.toLowerCase()}`;',
        'return `${path}::any::${className === null ? \'\' : className.toLowerCase()}`;'
      ),
  });
});

// ---------------------------------------------------------------------------
// Guard 4 -- review-before-publication ordering in the ensemble-fix-issue skill (the
// manifest commands/fix-issue.yaml carries no prompt; the workflow is its references/):
// Local Review and Batch Fix must happen before PR Creation.
// ---------------------------------------------------------------------------

// fix-issue is skill-backed: the manifest, its whole skill (SKILL.md + references/), the review skill it calls.
// The test also reads the run-index CLI and its generated store, and the tool-path-resolution cheat sheet.
