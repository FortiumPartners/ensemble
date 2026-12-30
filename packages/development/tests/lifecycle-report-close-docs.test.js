'use strict';

/**
 * TRD-007-TEST: the guide, the changelog and the completion-verification skill agree that
 * `ensemble implement close` generates the lifecycle report (REQ-007, AC-007-1..3).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs', 'guides', 'lifecycle-report.md'), 'utf8');
const CHANGELOG = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
const SKILL = fs.readFileSync(path.join(__dirname, '..', 'skills', 'completion-verification', 'SKILL.md'), 'utf8');

/**
 * The changelog section (from its `## [` heading to the next one) that holds the `implement close`
 * lifecycle-report entry for #632. It does not care which heading that is: the entry sits under
 * `## [Unreleased]` until a release moves it under a version heading.
 */
function sectionHoldingEntry(changelog) {
  const sections = changelog.split(/\n(?=## \[)/);
  return sections.find((s) => /implement close/.test(s) && /lifecycle report/i.test(s) && s.includes('#632')) || '';
}

const unreleased = sectionHoldingEntry(CHANGELOG);
const step5b = SKILL.slice(SKILL.indexOf('### Step 5b'), SKILL.indexOf('### Step 6'));
const ONLY_PATH = /\b(only|sole|live) (path|way|trigger)\b|\bthe (only|live) (path|way|trigger|source)\b/i;

describe('lifecycle report close docs', () => {
  test('guide names the path, the failure line, WARNINGS, the override and untracked output', () => {
    expect(GUIDE).toContain('ensemble implement close');
    expect(GUIDE).toContain('LIFECYCLE REPORT FAILED');
    expect(GUIDE).toContain('WARNINGS');
    expect(GUIDE).toContain('--override-incomplete');
    expect(GUIDE).toMatch(/states that the INCOMPLETE verdict was overridden/);
    expect(GUIDE).toMatch(/genuinely `INCOMPLETE` completion verdict/);
    expect(GUIDE).toMatch(/only overrode a missing per-criterion review \(verdict `COMPLETE`\): it writes an ordinary report/);
    expect(unreleased).toMatch(/only overrode a missing per-criterion review/);
    expect(GUIDE).toMatch(/untracked/);
    expect(GUIDE).toContain('(not committed)');
  });

  test('changelog records close generating the report and #632', () => {
    expect(unreleased).toMatch(/### Added/);
    expect(unreleased).toMatch(/implement close/);
    expect(unreleased).toMatch(/lifecycle report/i);
    expect(unreleased).toContain('#632');
  });

  test('neither the guide nor Step 5b calls the skill step the only or live path', () => {
    expect(GUIDE).not.toMatch(ONLY_PATH);
    expect(step5b).not.toMatch(ONLY_PATH);
    expect(step5b).toContain('`ensemble implement close` generates the report');
    expect(step5b).toContain('earlier, optional trigger');
  });

  test('Step 5b still runs generate --trd, and only on COMPLETE', () => {
    expect(step5b).toContain('Runs only when the verdict is COMPLETE');
    expect(step5b).toContain('generate --trd');
    expect(step5b).toContain('INCOMPLETE writes no lifecycle report');
  });

  describe('sectionHoldingEntry does not depend on the entry staying under [Unreleased]', () => {
    const entry = '### Added\n\n- `ensemble implement close` now generates the lifecycle report (#632).\n';
    const other = '### Fixed\n\n- something unrelated.\n';

    test.each([
      ['[Unreleased]', `# Changelog\n\n## [Unreleased]\n\n${entry}\n## [10.3.0] - 2026-12-22\n\n${other}`],
      ['a version heading', `# Changelog\n\n## [Unreleased]\n\n## [10.4.0] - 2026-12-24\n\n${entry}\n## [10.3.0] - 2026-12-22\n\n${other}`],
    ])('finds the entry under %s', (_name, changelog) => {
      const section = sectionHoldingEntry(changelog);
      expect(section).toMatch(/### Added/);
      expect(section).toContain('#632');
      expect(section).not.toContain('something unrelated');
    });

    test('returns an empty section when the entry is absent', () => {
      expect(sectionHoldingEntry(`## [Unreleased]\n\n${other}`)).toBe('');
    });
  });
});
