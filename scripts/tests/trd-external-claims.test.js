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
  /A NOT RUN is never scored as a pass/i,
  // 1. Zero-found is its own outcome, not a clean one.
  /NOT RUN \("no external claims found"\)/,
  /which is a different\s+statement from having verified them/,
  /a scan that found nothing cannot read like a\s+document with nothing to check/,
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
  // The lock rule, both halves.
  /A TRD may lock\s+carrying marked claims/,
  /it may not\s+do is lock carrying claims nobody looked at/,
];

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
