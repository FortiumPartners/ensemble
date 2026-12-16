'use strict';

/**
 * `refine-trd` asks six questions of every TRD task -- failure and partial failure, which source
 * wins on conflict, step order, concurrent calls, who is authorized, and completeness against a
 * source of record with sibling-path parity -- and applies a finding for each one a task leaves
 * unstated.
 *
 * The rule lives in ONE shared skill, `core/skills/trd-task-check-families`, rather than inline in
 * `ensemble-refine-trd`, because that skill is ratcheted by `scripts/prompt-budget-baseline.json`
 * and had SIX words of headroom when this landed (2479 against 2485). The host carries a pointer;
 * the shared skill carries the contract. Same shape as `source-issue-reference`, which is the
 * worked example this follows.
 *
 * Five parts are load-bearing, and dropping any one turns the check into something that reports
 * success while measuring nothing:
 *
 *   0. The switch DEFAULTS OFF, and off reports `NOT RUN ("switch off")`. The check adds model
 *      work to every refine run, so it ships dark until a replay produces the two numbers the
 *      owner asked for. An on-by-default switch is the one change here that cannot be undone by
 *      reading a report afterwards.
 *   1. A NOT RUN is NEVER scored as a pass. This is the defect class this repository repeats most
 *      (a check that reports success while measuring nothing -- twelve instances by PR #103), and
 *      a readiness score that treats an unrun check as satisfied is exactly it. The skill must say
 *      so in those terms, and must give a NOT RUN reason for the no-task-list and no-tasks-parsed
 *      cases as well as the switch.
 *   2. ALL SIX families are named. Five is a measured failure, not a smaller version of the same
 *      check: the first five caught ~49% of the corpus against a 50% target, and the sixth took
 *      it to ~81%. A drop to five silently misses the target the check exists to hit, so the
 *      sixth family's two halves are asserted separately.
 *   3. A finding is APPLIED to the document, and an uninferable rule becomes a
 *      `[NEEDS CLARIFICATION]` marker rather than a guess. An invented concurrency guard reads
 *      like a decision somebody made, which is worse than a marked gap.
 *   4. The report counts CHECKED TASKS, not just findings. Without that count a run that examined
 *      nothing is indistinguishable from a run that found nothing -- and the second is a claim
 *      about the document.
 *
 * This is a static lint, because these instructions ARE the implementation -- there is no code
 * path to exercise. It pins the contract against a sync, a regeneration or an edit dropping it.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

const SHARED_SKILL = 'packages/core/skills/trd-task-check-families/SKILL.md';

/** The host skill that must point at the shared skill, and the phase it belongs in. */
const POINTER = 'packages/development/skills/ensemble-refine-trd/references/phase-2-trd-review.md';

/** The rules the shared skill must state. `\s+` throughout: the prose is hard-wrapped. */
const CONTRACT = [
  // 0. The switch, its exact env var, and its default.
  /ENSEMBLE_TRD_CHECK_FAMILIES=on/,
  /\*\*Default OFF\.\*\*/,
  /NOT RUN \("switch off"\)/,
  // 1. NOT RUN is not a pass AND not a block. Codex found the first draft asserting the
  // second half backwards: a NOT RUN "does not let a TRD reach lock-ready", which with the
  // switch off by default stopped every TRD in the pipeline on a check nobody enabled. Both
  // directions are pinned, because each alone ships a defect.
  /A NOT RUN is never scored as a pass, and it never blocks either/i,
  /It contributes nothing\s+to the Design Readiness scorecard/,
  /not a satisfied item, not a\s+failed one, absent/,
  /An unrun check that\s+BLOCKED would be worse here, because the switch is off by default/,
  /every TRD in the\s+pipeline would stop on a check nobody turned on/,
  // The gate named must be one that EXISTS: `lock-ready` was invented by the first draft and
  // appears nowhere else in the repository. Design Readiness is the real scorecard.
  /Design Readiness/,
  /NOT RUN\s+\("no task\s+list"\)/,
  /NOT RUN \("no tasks parsed"\)/,
  // Step 2.2 Synthesis, the only step this check hangs off, is skipped under --collab and
  // --long-lived. Reported with its own reason rather than silently not happening.
  /NOT RUN \("collab mode: synthesis step\s+skipped"\)/,
  // The sentence that names the defect class, without which "not a pass" is an assertion
  // nobody can act on.
  /indistinguishable from a check that\s+found nothing/,
  // 2. All six families. One assertion each, so dropping any one fails loudly.
  /Failure, and partial failure/,
  /Which source wins on conflict/,
  /Step order/,
  /Concurrent calls/,
  /Who is authorized/,
  /Completeness against a source of record, and sibling parity/,
  // The sixth family's TWO halves are separate rules and a drop of either is a real loss.
  /raise a finding naming any\s+value the source has and the task does not/,
  /A rule stated for\s+create and not for update/,
  // The measurement that justifies six rather than five. Without it, a later edit trimming
  // the set back to five looks like a simplification.
  /first five families caught about 49% of known gaps/,
  /adding this one took it to about 81%/,
  // 3. Findings are applied, and an uninferable rule is marked rather than guessed.
  /A finding is applied to the document, not just reported/,
  /\[NEEDS CLARIFICATION: <the question>\]/,
  /an invented concurrency guard is worse than a marked gap/,
  // 4. The report counts checked tasks.
  /ran on 14 tasks, 9 findings/,
  /the count of checked tasks is evidence the check ran over the document/,
  // A task that states all six is still RECORDED as checked -- AC-006-2 is about the report,
  // not about the absence of a finding.
  /A task that states all six needs no finding, and the report still records that it was\s+checked/,
];

function read(relPath) {
  const file = path.join(ROOT, relPath);
  // A moved or renamed file must fail loudly, not pass on a missing one.
  expect(fs.existsSync(file)).toBe(true);
  return fs.readFileSync(file, 'utf8');
}

/** The ratchet's own word count (it leaves a front-matter `model:` line out), so this cannot drift from it. */
const { countWords: words } = require('../lib/prompt-budget');

describe('TRD task check families', () => {
  test('the assertion list is not empty, so a passing run measured something', () => {
    expect(CONTRACT.length).toBeGreaterThan(0);
  });

  test.each(CONTRACT.map((rx) => [String(rx), rx]))('the shared skill states %s', (_label, rx) => {
    expect(read(SHARED_SKILL)).toMatch(rx);
  });

  test('the shared skill declares the name the pointer resolves', () => {
    expect(read(SHARED_SKILL)).toMatch(/^name: trd-task-check-families$/m);
  });

  test.each([[/lock-ready/], [/lock readiness/], [/reach lock\b/]])(
    'the shared skill does not claim an effect on %s, a gate nothing implements',
    (rx) => {
      // Asserted ABSENT: these names were invented by the first draft and appear nowhere
      // else in the repository, so a skill claiming they move is prose drift. The version
      // that claimed it also made every TRD unsatisfiable while the switch stayed off.
      expect(read(SHARED_SKILL)).not.toMatch(rx);
    },
  );

  test('the gate this skill names is one that actually exists in the pipeline', () => {
    // Keeps the two assertions above from being a mere word ban: the replacement has to be a
    // real concept, so this fails if that phase file is renamed rather than drifting again.
    expect(read(SHARED_SKILL)).toMatch(/Design Readiness/);
    expect(
      fs.existsSync(
        path.join(
          ROOT,
          'packages/development/skills/ensemble-refine-trd/references',
          'phase-4-design-readiness-gate-re-score.md',
        ),
      ),
    ).toBe(true);
  });

  test('mutation proof: re-asserting the blocking claim fails the check', () => {
    // The specific regression Codex caught. A later edit that "simplifies" the abstain rule
    // back to a block must go red, so the direction is pinned and not just the wording.
    const text = read(SHARED_SKILL);
    const rule = /A NOT RUN is never scored as a pass, and it never blocks either/;

    const reverted = text.replace(
      rule,
      'A NOT RUN is never scored as a pass and does not let a TRD reach lock-ready',
    );
    expect(reverted).not.toBe(text);
    expect(reverted).toMatch(/lock-ready/);

    expect(text).toMatch(rule);
    expect(reverted).not.toMatch(rule);
  });

  test('refine-trd points at the shared skill by name, not by a path', () => {
    const text = read(POINTER);
    expect(text).toMatch(/trd-task-check-families/);
    // A relative path cannot be right everywhere the host ships: the skill lives in
    // packages/core, and in the full bundle it is under skills/core/. One spelling cannot
    // satisfy both, and a pointer to a path that is not there reads exactly like a good one.
    expect(text).not.toMatch(/skills\/trd-task-check-families\/SKILL\.md/);
  });

  test('the pointer sits in the phase that produces findings, not a later one', () => {
    // Step 2.2 Synthesis is where findings are listed and where --foreman selects them all. A
    // pointer in the enhancement phase would run the check after the finding list was fixed,
    // so the families could never reach SELECTED_ITEMS.
    const text = read(POINTER);
    const synthesis = text.slice(text.indexOf('#### Step 2.2'), text.indexOf('#### Step 2.3'));
    expect(synthesis.length).toBeGreaterThan(200);
    expect(synthesis).toMatch(/trd-task-check-families/);
  });

  test('refine-trd stays within its prompt-budget baseline', () => {
    // The whole reason the rule is a separate skill. If this ever fails, the fix is to trim
    // the host or shrink the pointer -- never to inline the contract.
    const baseline = JSON.parse(
      read('scripts/prompt-budget-baseline.json'),
    )['packages/development/skills/ensemble-refine-trd/SKILL.md'];
    expect(typeof baseline).toBe('number');

    const dir = path.join(ROOT, 'packages/development/skills/ensemble-refine-trd');
    let total = words(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
    for (const file of fs.readdirSync(path.join(dir, 'references'))) {
      total += words(fs.readFileSync(path.join(dir, 'references', file), 'utf8'));
    }
    expect(total).toBeLessThanOrEqual(baseline);
  });

  test.each([
    ['pi', 'packages/pi/skills/trd-task-check-families/SKILL.md'],
    ['full', 'packages/full/skills/core/trd-task-check-families/SKILL.md'],
  ])('the %s bundle carries the shared skill', (_bundle, relPath) => {
    // A pointer to a skill a bundle does not carry resolves to nothing, and a pointer and an
    // absent target look identical in the source tree. This is the repository's most repeated
    // defect shape and an upstream issue was filed for its Codex instance the day this landed,
    // so the two bundles the live harnesses load are asserted here. Not just present: the
    // generated copy must still hold the switch default, since a stale or truncated vendored
    // copy is indistinguishable from a good one by existence alone.
    const text = read(relPath);
    expect(text).toMatch(/^name: trd-task-check-families$/m);
    expect(text).toMatch(/\*\*Default OFF\.\*\*/);
    // The abstain rule is now the load-bearing one, so the bundles are pinned on it too. A
    // bundle regenerated before the fix would otherwise satisfy the two lines above while
    // shipping the claim that stops every TRD in the pipeline.
    expect(text).toMatch(/never blocks either/);
    expect(text).not.toMatch(/lock-ready/);
  });

  test('the shared skill stays under the 1500-word skill ceiling', () => {
    const count = words(read(SHARED_SKILL));
    // Non-trivially sized too: an empty or gutted file would otherwise pass the ceiling.
    expect(count).toBeGreaterThan(400);
    expect(count).toBeLessThanOrEqual(1500);
  });

  test('mutation proof: flipping the switch default to on fails the check', () => {
    const text = read(SHARED_SKILL);
    const rule = /\*\*Default OFF\.\*\*/;

    const flipped = text.replace(rule, '**Default ON.**');
    // Prove the mutation applied and the file is non-trivially sized, so neither a no-op edit
    // nor an empty file passes here.
    expect(flipped).not.toBe(text);
    expect(text.length).toBeGreaterThan(1000);

    expect(text).toMatch(rule);
    expect(flipped).not.toMatch(rule);
  });
});
