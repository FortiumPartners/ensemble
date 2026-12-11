'use strict';

/**
 * A TRD asserts things about systems this repository does not own -- an outside API's filters, a
 * library's defaults, another repository's endpoint shape. Each is a claim, and a wrong one is
 * not found until the build fails against the real thing. `trd-external-claims` makes refinement
 * probe each claim read-only or mark it UNVERIFIED in place.
 *
 * Shared skill under `packages/core/skills/` with a pointer from `ensemble-refine-trd`, the shape
 * `source-issue-reference` established, because refine-trd is ratcheted by
 * `scripts/prompt-budget-baseline.json` with almost no headroom.
 *
 * Five parts are load-bearing:
 *
 *   0. The switch DEFAULTS OFF and off reports `NOT RUN ("switch off")`, never a pass. Probing
 *      costs model work and network calls on every refine run.
 *   1. "Found nothing" and "verified everything" must render DIFFERENTLY. A scan that matched no
 *      claims reporting `0 UNVERIFIED` is this repository's most repeated defect -- a check that
 *      reports success while measuring nothing -- so the zero-found case has its own NOT RUN
 *      reason and the report carries a found-count beside the verified-count.
 *   2. A verification NAMES ITS PROBE inline. Without the probe named, "verified" is an
 *      impression, and an impression is what the check exists to replace.
 *   3. Probing may NOT provision. No database, container, migration or shared stack -- the cap
 *      this repository's review rules already impose on reproduction. Where settling a claim
 *      would need that, the unverifiability IS the finding.
 *   4. UNVERIFIED is marked IN PLACE and listed in the readiness report, with a SPECIFIC reason.
 *      A TRD may lock carrying marked claims; it may not lock carrying claims nobody looked at.
 *
 * Static lint: these instructions ARE the implementation, so there is no code path to exercise.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

const SHARED_SKILL = 'packages/core/skills/trd-external-claims/SKILL.md';
const POINTER = 'packages/development/skills/ensemble-refine-trd/references/phase-2-trd-review.md';

/** The rules the shared skill must state. `\s+` throughout: the prose is hard-wrapped. */
const CONTRACT = [
  // 0. Switch, exact env var, default, and NOT RUN.
  /ENSEMBLE_TRD_EXTERNAL_CLAIMS=on/,
  /\*\*Default OFF\.\*\*/,
  /NOT RUN \("switch off"\)/,
  /A NOT RUN is never scored as a pass, and it never blocks either/i,
  // 0b. A NOT RUN ABSTAINS. Codex found the original wording asserted the opposite -- that a
  // NOT RUN "does not let a TRD reach lock-ready" -- which, with the switch off by default,
  // blocked every TRD in the pipeline on a check nobody had turned on. Both directions are
  // pinned here because each alone is a defect: scored-as-pass is this repo's signature
  // failure, and scored-as-block is a pipeline stop.
  /It contributes nothing\s+to the Design Readiness scorecard/,
  /not a satisfied item, not a\s+failed one, absent/,
  /an unrun check that blocked would\s+make the default-off switch stop every TRD in the pipeline/i,
  // The gate named must be one that EXISTS. `lock-ready` and `lock readiness report` were
  // invented by the first draft of this skill and appear nowhere else in the repository; the
  // real gate is the Design Readiness scorecard, re-scored in refine-trd's phase 4. A test
  // that only checked for "a gate name" would have passed the invented one.
  /Design Readiness/,
  // 1. THREE renderings that must never collapse: unrun, ran-and-empty, ran-and-cleared. The
  // first draft spelled ran-and-empty as a NOT RUN, which made an inapplicable check
  // indistinguishable from an unrun one AND (with the old blocking claim) unsatisfiable.
  /\*\*A scan that ran and matched no claims is not a NOT RUN\.\*\*/,
  /It is a completed check with an\s+empty result/,
  /which reaches readiness as satisfied/,
  /Three\s+renderings that must never collapse into each other/,
  /External claims: 0 found/,
  /a scan that found nothing cannot read like a\s+document with nothing to check/,
  // The collab gap: Step 2.2 Synthesis, the only step this check hangs off, is skipped under
  // --collab/--long-lived. Reported as its own NOT RUN reason rather than left silent.
  /NOT RUN \("collab mode: synthesis step skipped"\)/,
  // What is and is not a claim -- the decision/claim boundary, with the worked pair that
  // makes it usable. Without it the check either scans everything or nothing.
  /"We will retry three times" is a decision/,
  /"The SDK retries\s+three times by default" is a claim/,
  // 2. The probe is named, and the preference order exists.
  /A verification with no probe\s+named is an impression/,
  /The package or source already on disk/,
  /The other repository's default branch/,
  /a contract on a feature branch is not a\s+contract/,
  /The real API, read-only/,
  // 3. The no-provisioning cap.
  /\*\*Reproduction may not provision\.\*\*/,
  /No database, container, migration or shared stack/,
  /the unverifiability is the\s+finding/,
  // 4. The three outcomes, each by name, and the marker's exact shape.
  /\*\*Verified\.\*\*/,
  /\*\*Corrected\.\*\*/,
  /\*\*UNVERIFIED\.\*\*/,
  /\[UNVERIFIED: <claim> -- <why it could not be probed>\]/,
  /"Could not verify" is not a reason/,
  // A corrected claim is not deleted: the design built on it may need revisiting.
  /Do not delete the claim silently/,
  // The readiness rule, both halves.
  /A TRD may reach\s+Design Readiness carrying marked claims/,
  /What it may not\s+do is pass carrying claims nobody looked at/,
];

/**
 * Names the first draft invented and asserted an effect on. Nothing in the repository
 * implements them, so a skill promising they move is prose drift -- and the version that
 * promised it also made every TRD unsatisfiable. Asserted ABSENT so a later edit cannot
 * reintroduce the vocabulary.
 */
const INVENTED_GATE_NAMES = [/lock-ready/, /lock readiness/, /reach lock\b/];

function read(relPath) {
  const file = path.join(ROOT, relPath);
  expect(fs.existsSync(file)).toBe(true);
  return fs.readFileSync(file, 'utf8');
}

function words(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

describe('TRD external claim verification', () => {
  test('the assertion list is not empty, so a passing run measured something', () => {
    expect(CONTRACT.length).toBeGreaterThan(0);
  });

  test.each(CONTRACT.map((rx) => [String(rx), rx]))('the shared skill states %s', (_label, rx) => {
    expect(read(SHARED_SKILL)).toMatch(rx);
  });

  test('the shared skill declares the name the pointer resolves', () => {
    expect(read(SHARED_SKILL)).toMatch(/^name: trd-external-claims$/m);
  });

  test.each(INVENTED_GATE_NAMES.map((rx) => [String(rx), rx]))(
    'the shared skill does not claim an effect on %s, a gate nothing implements',
    (_label, rx) => {
      expect(read(SHARED_SKILL)).not.toMatch(rx);
    },
  );

  test('the gate this skill names is one that actually exists in the pipeline', () => {
    // The guard that makes the two assertions above more than a word ban: the replacement
    // must be a real concept. Design Readiness has its own refine-trd phase file, so this
    // fails if that phase is renamed or removed rather than silently drifting again.
    const skill = read(SHARED_SKILL);
    expect(skill).toMatch(/Design Readiness/);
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

  test('refine-trd points at the shared skill by name, not by a path', () => {
    const text = read(POINTER);
    expect(text).toMatch(/trd-external-claims/);
    expect(text).not.toMatch(/skills\/trd-external-claims\/SKILL\.md/);
  });

  test('the two check skills share one pointer in the finding-producing phase', () => {
    // Both checks feed Step 2.2's finding list, and both pointers must live there: a pointer
    // in a later phase would run the check after SELECTED_ITEMS was fixed, so neither could
    // reach the list. They share a line because refine-trd has 2 words of budget headroom.
    const text = read(POINTER);
    const synthesis = text.slice(text.indexOf('#### Step 2.2'), text.indexOf('#### Step 2.3'));
    expect(synthesis.length).toBeGreaterThan(200);
    expect(synthesis).toMatch(/trd-external-claims/);
    expect(synthesis).toMatch(/trd-task-check-families/);
  });

  test.each([
    ['pi', 'packages/pi/skills/trd-external-claims/SKILL.md'],
    ['full', 'packages/full/skills/core/trd-external-claims/SKILL.md'],
  ])('the %s bundle carries the shared skill', (_bundle, relPath) => {
    // Same reason as the sibling suite: a pointer whose target a bundle does not ship reads
    // exactly like a working one. The generated copy must still carry the no-provisioning cap,
    // so a truncated vendored copy fails here rather than shipping a check that may build a
    // database to settle a claim.
    const text = read(relPath);
    expect(text).toMatch(/^name: trd-external-claims$/m);
    expect(text).toMatch(/\*\*Reproduction may not provision\.\*\*/);
    // Same reason as the sibling suite: a bundle regenerated before the abstain fix would
    // satisfy the two lines above while shipping the claim that no TRD can ever satisfy.
    expect(text).toMatch(/never blocks either/);
    expect(text).not.toMatch(/lock readiness|lock-ready/);
  });

  test('the shared skill stays under the 1500-word skill ceiling', () => {
    const count = words(read(SHARED_SKILL));
    expect(count).toBeGreaterThan(400);
    expect(count).toBeLessThanOrEqual(1500);
  });

  test('mutation proof: dropping the no-provisioning cap fails the check', () => {
    const text = read(SHARED_SKILL);
    const rule = /\*\*Reproduction may not provision\.\*\*/;

    const weakened = text.replace(rule, 'Stand up whatever is needed to settle a claim.');
    expect(weakened).not.toBe(text);
    expect(text.length).toBeGreaterThan(1000);

    expect(text).toMatch(rule);
    expect(weakened).not.toMatch(rule);
  });
});
