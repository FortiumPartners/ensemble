'use strict';

/**
 * A PRD or TRD names the tracker issue it answers with a frontmatter `Source:` line
 * (`Source: acme/platform#183`, or a bare `#183` meaning this repository). Downstream
 * grooming reads that line to count "PRD written" and "TRD written" as pick-up stages instead of
 * waiting for a pull request to open, so a document that omits it is invisible to everything but
 * a human reading the file.
 *
 * The rule lives in ONE shared skill, `core/skills/source-issue-reference`, because
 * `ensemble-create-prd` and `ensemble-create-trd` are both over the 1500-word skill ceiling and
 * ratcheted by `scripts/prompt-budget-baseline.json` -- they had 2 and 3 words of headroom when
 * this landed, so the rule could not be stated inline in either without cutting instructions that
 * are there to stop known failures. The host skills carry a pointer; the shared skill carries the
 * contract. This mirrors `tool-path-resolution`, which `ensemble-create-trd` already resolves the
 * same way.
 *
 * Three parts are load-bearing, and dropping any one is worse than not having the feature:
 *
 *   1. The line is CONDITIONAL -- present only when the run genuinely started from an issue. A
 *      `Source:` carrying a placeholder, `none`, an empty value, or a number guessed from the
 *      branch name reads to a parser exactly like a real reference, so an invented line is a
 *      false fact rather than a harmless default.
 *   2. The TRD COPIES the PRD's value verbatim rather than re-deriving it. Two documents in one
 *      effort disagreeing about which issue they answer is the defect that makes stage counts
 *      untrustworthy.
 *   3. The shared skill SHIPS wherever the host skills ship. A pointer to a skill a bundle does
 *      not carry resolves to nothing, which is this repo's most repeated defect shape (grouped
 *      adapters invisible in every install, the full bundle's flattened symlinks). A pointer and
 *      an absent target both look fine in the source tree.
 *
 * This is a static lint, because these instructions ARE the implementation -- there is no code
 * path to exercise. It pins the contract against a sync, a regeneration or an edit dropping it.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

const SHARED_SKILL = 'packages/core/skills/source-issue-reference/SKILL.md';

/** The rules the shared skill must state. Each host skill only points at it. */
const CONTRACT = [
  // All three accepted spellings, so a URL-only or shorthand-only reader is caught.
  /\/issues\/<N>|issues\/183/,
  /<owner>\/<repo>#<N>/,
  /bare `#<N>`/,
  // A pull request is not an issue.
  /`\/pull\/<N>` URL is a pull request, not an issue/,
  // The bare-reference restriction, without which any number in prose becomes a reference.
  /consists only of issue references/,
  // The restriction must still admit the forms the skill's own examples use, or it
  // contradicts itself: `Closes: #12` (punctuation between) and `Fixes #183 and #184`
  // (a continued run). An earlier draft said "directly preceded by" and rejected both.
  /`Closes: #12` and `fixes #12` both count/,
  /`Fixes #183 and #184` resolve to both/,
  // Resolution order.
  /FOREMAN_TASK_TITLE/,
  /FOREMAN_TASK_DESCRIPTION/,
  // The conditional half.
  /the `Source:` line is omitted entirely/,
  /Never emit `Source:` carrying a placeholder/,
  // `\s+` throughout, because the skill's prose is hard-wrapped and a line break must not
  // read as a missing rule.
  /never infer\s+the reference from the branch name/,
  // The TRD-copies half.
  /copy the source PRD's\s+frontmatter `Source:` value \*\*verbatim\*\*/,
  /do not re-derive, reformat or extend it/,
  // A PRD without the key gives the TRD none, rather than the TRD resolving its own from a
  // narrower input set than the PRD scanned -- the same disagreement from the other direction.
  /A PRD with no `Source:` key gives the TRD none/,
  // Provenance prose stays out of the key, and the meeting note has a home.
  /belongs in the document \*\*body\*\*/,
  /records the meeting in its body/,
  // The key is a plain frontmatter line even where surrounding metadata is rendered bold,
  // which is how the --parser-tables mode renders it.
  /never `\*\*Source\*\*:`/,
];

/** Each host skill file that must point at the shared skill. */
const POINTERS = [
  'packages/product/skills/ensemble-create-prd/references/phase-3-research-and-context.md',
  'packages/product/skills/ensemble-create-prd/references/phase-7-output-management.md',
  'packages/development/skills/ensemble-create-trd/references/phase-6-output-management.md',
];

/**
 * Bundles that must carry the shared skill. `pi` and `full` are the two surfaces the live
 * harnesses load. Codex is deliberately absent: it ships no core non-adapter, non-framework
 * skill at all, so `tool-path-resolution` -- the precedent this follows -- is missing there too.
 * That gap is pre-existing and tracked separately; asserting it here would pin it as correct.
 */
const BUNDLES = [
  ['pi', 'packages/pi/skills/source-issue-reference/SKILL.md'],
  ['full', 'packages/full/skills/core/source-issue-reference/SKILL.md'],
];

function read(relPath) {
  const file = path.join(ROOT, relPath);
  // A moved or renamed file must fail loudly, not pass on a missing one.
  expect(fs.existsSync(file)).toBe(true);
  return fs.readFileSync(file, 'utf8');
}

describe('PRD/TRD documents name the issue they answer', () => {
  test('the assertion lists are not empty, so a passing run measured something', () => {
    expect(CONTRACT.length).toBeGreaterThan(0);
    expect(POINTERS.length).toBeGreaterThan(0);
    expect(BUNDLES.length).toBeGreaterThan(0);
  });

  test.each(CONTRACT.map((rx) => [String(rx), rx]))('the shared skill states %s', (_label, rx) => {
    expect(read(SHARED_SKILL)).toMatch(rx);
  });

  test('the shared skill declares the name the pointers resolve', () => {
    expect(read(SHARED_SKILL)).toMatch(/^name: source-issue-reference$/m);
  });

  test.each(POINTERS)('%s points at the shared skill', (relPath) => {
    expect(read(relPath)).toMatch(/source-issue-reference/);
  });

  test.each(POINTERS)('%s names the skill, not a path that does not resolve', (relPath) => {
    // The pointer must name the skill and let the harness locate it. A relative path cannot be
    // right everywhere the host skill ships: the skill lives in packages/core, so
    // `skills/source-issue-reference/SKILL.md` is wrong from packages/product, and in the full
    // bundle the file is at `skills/core/source-issue-reference/SKILL.md`. One spelling cannot
    // satisfy both, and a pointer to a path that is not there reads exactly like a good one.
    expect(read(relPath)).not.toMatch(/skills\/source-issue-reference\/SKILL\.md/);
  });

  test.each(BUNDLES)('the %s bundle carries the shared skill', (_bundle, relPath) => {
    // Not just present: the generated copy must still hold the contract, since a stale or
    // truncated vendored copy is indistinguishable from a good one by existence alone.
    const text = read(relPath);
    expect(text).toMatch(/^name: source-issue-reference$/m);
    expect(text).toMatch(/Never emit `Source:` carrying a placeholder/);
  });

  test('mutation proof: dropping the no-invention rule fails the check', () => {
    const text = read(SHARED_SKILL);
    const rule = /Never emit `Source:` carrying a placeholder/;

    const weakened = text.replace(rule, 'Emit Source: none when unknown');
    // Prove the mutation applied and the file is non-trivially sized, so neither a no-op edit
    // nor an empty file passes here.
    expect(weakened).not.toBe(text);
    expect(text.length).toBeGreaterThan(1000);

    expect(text).toMatch(rule);
    expect(weakened).not.toMatch(rule);
  });
});
