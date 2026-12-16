'use strict';

/**
 * Issue 79: a tag such as `actions/checkout@v6` can be repointed by whoever controls the action repository, and
 * every workflow run then takes the new code. Every third-party action is referenced by the full commit SHA of the
 * release it was resolved to, with that release in a trailing comment so a reader (and Dependabot) can tell which
 * version it is. Repository-local actions and reusable workflows (`./...`) are not pinned: they come from the same commit.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const ROOT = path.resolve(__dirname, '..', '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const files = fs.readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).sort();

/** Every `uses:` in a workflow: job-level (reusable workflow) and step-level, with its source line. */
function usesOf(file) {
  const text = fs.readFileSync(path.join(WORKFLOWS, file), 'utf8');
  const lines = text.split('\n');
  const doc = yaml.load(text, { schema: yaml.CORE_SCHEMA });
  const values = [];
  for (const job of Object.values(doc.jobs || {})) {
    if (typeof job.uses === 'string') values.push(job.uses);
    for (const step of job.steps || []) if (typeof step.uses === 'string') values.push(step.uses);
  }
  return values.map((value) => ({ value, line: lines.find((l) => l.includes('uses:') && l.includes(value)) }));
}

describe('workflow actions are immutable references (issue 79)', () => {
  test('the workflows directory has workflows to check', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.flatMap(usesOf).length).toBeGreaterThan(40);
  });

  test.each(files)('%s pins every third-party action to a full commit SHA with a version comment', (file) => {
    for (const { value, line } of usesOf(file)) {
      if (value.startsWith('./')) continue;
      expect(value).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
      expect(line).toMatch(/@[0-9a-f]{40}\s+# v\d+\.\d+\.\d+\s*$/);
    }
  });

  test('Dependabot keeps updating the github-actions ecosystem (it reads the version comment)', () => {
    const config = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8'), { schema: yaml.CORE_SCHEMA });
    expect(config.updates.map((u) => u['package-ecosystem'])).toContain('github-actions');
  });
});
