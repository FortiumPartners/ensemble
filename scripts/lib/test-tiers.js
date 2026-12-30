'use strict';

/**
 * CI test tiers (issue #665).
 *
 * Two tiers, defined in the repository and not in workflow YAML:
 *   - integration: the files listed in scripts/test-tiers.json (they spawn real CLIs or git and are slow);
 *   - fast: every other test file.
 * A file is in exactly one tier by construction (listed or not). checkTiers enforces that the list itself is
 * sound: no duplicates, no entry that is not an existing test file, so a rename cannot leave a stale entry
 * that silently moves a test into the fast tier.
 *
 * selectTier picks the tier a CI run uses. It fails safe: anything other than a pull request with a known,
 * non-empty change list in which EVERY file is on the INERT_PATHS list runs the full suite.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const TIERS_FILE = path.join('scripts', 'test-tiers.json');

/**
 * The fast tier is the exception, not the default. A pull request runs it only when every changed file is on this list
 * of paths no test reads: images and other binary assets, LICENSE and .editorconfig (.gitignore is not here: integration tests name it).
 * Everything else, including docs, skill/command/agent/hook sources, generated output, config, scripts and test files,
 * runs the full suite, because the integration tests read files nobody listed (config, docs, generated copies, every
 * test file for the kata audit) and an allow-list of those dependencies is never complete (#667 review rounds 1-3).
 * To speed up a class of PRs, add a path here only after checking that no integration test reads it; the test in
 * scripts/tests/test-tiers.test.js refuses a pattern that matches a file an integration test names.
 * Written down here and in docs/ci-test-tiers.md.
 */
const INERT_PATHS = [
  /\.(png|jpe?g|gif|svg|ico|webp)$/i,
  /^LICENSE(\.[a-z]+)?$/,
  /^\.editorconfig$/,
];

function loadTiers(root, override) {
  if (override) return override;
  const parsed = JSON.parse(fs.readFileSync(path.join(root, TIERS_FILE), 'utf8'));
  const ok = Array.isArray(parsed.integration);
  return { integration: ok ? parsed.integration : [], malformed: !ok };
}

/** Tracked and untracked (not ignored) test files, repo-relative with forward slashes. */
function listTestFiles(root) {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.test.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).filter((f) => !f.includes('node_modules/'));
}

/** Every tracked and untracked (not ignored) file, repo-relative with forward slashes. */
function listAllFiles(root) {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).filter((f) => !f.includes('node_modules/'));
}

function tierOf(file, root, override) {
  return new Set(loadTiers(root, override).integration).has(file) ? 'integration' : 'fast';
}

/** @returns {string[]} one message per problem; empty when the definition is sound */
function checkTiers(root, override) {
  const { integration, malformed } = loadTiers(root, override);
  const problems = [];
  if (malformed) problems.push(`${TIERS_FILE}: "integration" is missing or not an array (every test would silently count as fast)`);
  const all = new Set(listTestFiles(root));
  const seen = new Set();
  let previous = null;
  for (const f of integration) {
    if (typeof f !== 'string' || !f.endsWith('.test.js') || f.startsWith('..') || path.isAbsolute(f)) {
      problems.push(`${f}: not a repository test file path`);
      continue;
    }
    if (seen.has(f)) problems.push(`${f}: listed more than once`);
    if (previous !== null && f < previous) problems.push(`${f}: out of order (the list must stay sorted)`);
    if (!all.has(f)) problems.push(`${f}: does not exist (stale entry; a test left in the fast tier by a rename)`);
    // Only packages/development/jest.config.js applies this list, so an entry elsewhere would never leave the fast tier.
    if (!f.startsWith('packages/development/')) problems.push(`${f}: outside packages/development, whose jest config is the only one that applies the list`);
    seen.add(f);
    previous = f;
  }
  return problems;
}

/**
 * @param {{event?: string, changedFiles?: string[]|null}} run
 * @returns {{tier: 'fast'|'full', reason: string}}
 */
function selectTier(run, root, override) {
  const { event, changedFiles } = run || {};
  if (event !== 'pull_request') return { tier: 'full', reason: `event ${JSON.stringify(event || '')} is not a pull request` };
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return { tier: 'full', reason: 'the changed files are unknown or empty' };
  const integration = new Set(loadTiers(root, override).integration);
  for (const f of changedFiles) {
    if (integration.has(f)) return { tier: 'full', reason: `${f} is an integration test` };
    if (!INERT_PATHS.some((re) => re.test(f))) return { tier: 'full', reason: `${f} is not on the list of paths no test reads` };
  }
  return { tier: 'fast', reason: 'a pull request whose every changed file is on the list of paths no test reads' };
}

/** Jest ignore patterns (relative to a package dir) for the integration files of that package, when the tier is fast. */
function ignorePatternsForPackage(root, packageRel, tier) {
  if (tier !== 'fast') return [];
  const prefix = `${packageRel.replace(/\\/g, '/')}/`;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return loadTiers(root).integration.filter((f) => f.startsWith(prefix)).map((f) => `<rootDir>/${esc(f.slice(prefix.length))}$`);
}

/**
 * The tier this process runs, from its environment. Full unless tiering is switched on:
 *   - ENSEMBLE_CI_TIERING=1 (set by the test job of test.yml only): the selector decides from the event and the diff;
 *   - ENSEMBLE_TEST_TIER=fast: an explicit local request.
 * Everything else, including any error, is full.
 */
function resolveTier(env, root, diff) {
  try {
    if (env.ENSEMBLE_CI_TIERING === '1') {
      const changedFiles = diff ? diff(env, root) : changedFilesFromGit(env, root);
      return selectTier({ event: env.GITHUB_EVENT_NAME, changedFiles }, root);
    }
    if (env.ENSEMBLE_TEST_TIER === 'fast') return { tier: 'fast', reason: 'ENSEMBLE_TEST_TIER=fast' };
    return { tier: 'full', reason: 'tiering is not switched on' };
  } catch (e) {
    return { tier: 'full', reason: `could not decide (${e.message})` };
  }
}

/**
 * The files a pull request changes. `--no-renames` lists both the deleted source and the new name of a rename: with rename
 * detection only the new name appears, so `foo.js` renamed to `foo.svg` would look like an image-only change.
 */
function changedFilesFromGit(env, root) {
  const base = env.GITHUB_BASE_REF;
  if (!base) return null;
  try {
    const out = execFileSync('git', ['diff', '--name-only', '--no-renames', `origin/${base}...HEAD`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    return out.split('\n').filter(Boolean);
  } catch {
    return null;
  }
}

/** Jest ignore patterns (root-relative paths) for the evals the full tier owns, when the tier is fast. */
const FULL_ONLY_EVALS = [
  'evals/tests/ensemble-engine-workdir.test.js',
  'evals/tests/skills/ensemble-implement-trd-tasks.test.js',
  'evals/tests/skills/ensemble-implement-trd-tasks-mutation.test.js',
];

module.exports = { resolveTier, changedFilesFromGit, FULL_ONLY_EVALS, INERT_PATHS, TIERS_FILE, loadTiers, listTestFiles, listAllFiles, tierOf, checkTiers, selectTier, ignorePatternsForPackage };
