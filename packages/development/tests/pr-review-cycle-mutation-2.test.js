'use strict';

/** Guards 4, 5, 7 and 8. Split from pr-review-cycle-mutation.test.js so jest runs the parts in parallel (issue #650); the harness is helpers/pr-review-mutation.js. */

const { proveGuardMutationIsCaught, FIX_ISSUE_FILES, FIX_ISSUE_PHASE_4, ENGINE_GUARD_FILES } = require('./helpers/pr-review-mutation');

describe('Guard 4: review-before-publication ordering (fix-issue skill)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 4',
    label:
      'Scenario: swapping the Local Review and PR Creation step blocks reverses publication order -- "Validation & Delivery step order puts the local review before PR creation and the remote review after" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_4,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'Validation & Delivery step order puts the local review before PR creation and the remote review after',
    mutate(text, a) {
      const lines = text.split('\n');
      const review = a.mdStepStart(lines, 'Local Review and Batch Fix');
      const creation = a.mdStepStart(lines, 'PR Creation');
      const remote = a.mdStepStart(lines, 'Remote Review Disposition');
      if (!(review < creation && creation < remote)) {
        throw a.fail('the steps Local Review and Batch Fix, PR Creation, Remote Review Disposition', 'are no longer in that order');
      }
      // Swap the two whole step blocks so PR Creation physically precedes Local Review and Batch Fix, then put the
      // step numbers (`#### Step 4.N:`) back in their slots so sequential numbering (a different test's contract) still holds.
      const stepNumber = (heading) => heading.match(/^#### Step ([\d.]+):/)[1];
      const swapped = [...lines.slice(creation, remote), ...lines.slice(review, creation)];
      swapped[0] = lines[creation].replace(stepNumber(lines[creation]), stepNumber(lines[review]));
      swapped[remote - creation] = lines[review].replace(stepNumber(lines[review]), stepNumber(lines[creation]));
      return [...lines.slice(0, review), ...swapped, ...lines.slice(remote)].join('\n');
    },
  });
});

// ---------------------------------------------------------------------------
// Guard 5 -- Foreman artifact in the ensemble-fix-issue skill's Remote Review
// Disposition step: the artifact write must run for EVERY status, before any
// pending/blocked HALT.
// ---------------------------------------------------------------------------

describe('Guard 5: Foreman artifact written before the HALT (fix-issue skill)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 5',
    label:
      'Scenario: moving the Foreman artifact paragraph after the HALT paragraph -- "the Foreman artifact is written before the pending/blocked halt in Remote Review Disposition" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_4,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'the Foreman artifact is written before the pending/blocked halt in Remote Review Disposition',
    mutate(text, a) {
      const lines = text.split('\n');
      const first = a.mdStepStart(lines, 'Remote Review Disposition');
      const end = a.mdStepEnd(lines, first);
      const artifact = a.findLine(lines, /^Foreman artifact, for EVERY status/, {
        from: first,
        to: end,
        label: 'the "Foreman artifact, for EVERY status" paragraph of the Remote Review Disposition description',
      });
      const halt = a.findLine(lines, /^Only exactly REVIEW_COMPLETE proceeds/, {
        from: first,
        to: end,
        label: 'the "Only exactly REVIEW_COMPLETE proceeds" paragraph of the Remote Review Disposition description',
      });
      // Each paragraph is one line of the step's text, so exchanging the two lines puts the HALT paragraph ahead of
      // the artifact write.
      [lines[artifact], lines[halt]] = [lines[halt], lines[artifact]];
      return lines.join('\n');
    },
  });
});

// ---------------------------------------------------------------------------
// Guard 7 -- implement-trd-tasks runs through the engine, which owns the order:
//   7a) in stacked mode the phase story stays open until its pull request exists (the gate verb
//       closes it only in single-PR mode).
//   7b) the whole-branch review step sits BEFORE the close step in the engine's plan.
// ---------------------------------------------------------------------------

// The engine and the contract tests, with what they read (fixtures, helpers, the toolchain and the skill sources).


describe('Guard 7: stacked-close deferral and single-PR gate ordering (the engine behind implement-trd-tasks)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 7a',
    label:
      'Scenario 7a: closing a stacked story at the gate -- "the story stays open, nothing is committed, and the next step is stated" fails against the mutant',
    files: [...ENGINE_GUARD_FILES, 'tests/engine-implement-gate-2.test.js'],
    targetRel: 'lib/engine/verbs/implement-gate.js',
    testFileRel: 'tests/engine-implement-gate-2.test.js',
    testTitle: 'the story stays open, nothing is committed, and the next step is stated',
    // Invert the stacked test: the deferral now runs in single-PR mode and a stacked story falls through to the close.
    mutate: (text, a) => a.replace(text, 'if (action.createPr === true) {', 'if (action.createPr !== true) {'),
  });

  proveGuardMutationIsCaught({
    id: 'Guard 7b',
    label:
      'Scenario 7b: swapping the review and close steps of the engine plan -- "the plan runs each gate, then the whole-branch review, then closure, then the completion PR" fails against the mutant',
    files: [
      ...ENGINE_GUARD_FILES,
      'skills/ensemble-implement-trd-tasks',
      'skills/implement-trd-tasks-reference',
      'tests/implement-trd-tasks-engine-skill.test.js',
    ],
    targetRel: 'lib/engine/plan.js',
    testFileRel: 'tests/implement-trd-tasks-engine-skill.test.js',
    testTitle: 'the plan runs each gate, then the whole-branch review, then closure, then the completion PR',
    // Swap just the two step ids in place: the review is then planned after the close that is meant to need it.
    mutate: (text, a) => a.swap(text, "step('review-completion'", "step('close'"),
  });
});

// ---------------------------------------------------------------------------
// Guard 8 -- the fail-closed local review gate in the ensemble-fix-issue skill:
// only a returned localPhase of exactly LOCAL_REVIEW_COMPLETE may proceed to
// PR Creation; PENDING, BLOCKED and anything else halt.
// ---------------------------------------------------------------------------

describe('Guard 8: fix-issue local review gate is keyed on exactly LOCAL_REVIEW_COMPLETE (fix-issue skill)', () => {
  proveGuardMutationIsCaught({
    id: 'Guard 8',
    label:
      'Scenario: letting a PENDING local review proceed -- "only exactly LOCAL_REVIEW_COMPLETE passes the local review gate" fails against the mutant',
    files: FIX_ISSUE_FILES,
    targetRel: FIX_ISSUE_PHASE_4,
    testFileRel: 'tests/fix-issue-command.test.js',
    testTitle: 'only exactly LOCAL_REVIEW_COMPLETE passes the local review gate',
    mutate: (text, a) =>
      a.replace(
        text,
        "'LOCAL_REVIEW_COMPLETE' (exact match) proceeds",
        "'LOCAL_REVIEW_COMPLETE' or 'LOCAL_REVIEW_PENDING' (exact match) proceeds"
      ),
  });
});

// ---------------------------------------------------------------------------
// Guard 10 -- the verification vote threshold in lib/pr-review-votes.js
// (TRD-021, AC-025-1 and AC-025-2). The threshold also has two failure modes
// and both are proven: 10a lets a finding no majority verified through as
// `present`, so "verified" would mean nothing; 10b drops the critical/security
// bypass, so a rejected security finding would be filtered away instead of
// going to a person. 10b is the case that must be REFUSED -- a threshold that
// simply obeys the vote would pass 10a's test while silently closing the one
// class of finding a vote may never close.
// ---------------------------------------------------------------------------

