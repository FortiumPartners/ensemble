/**
 * Jest config for the development package.
 *
 * Many suites here spawn the real CLIs (kata-preflight, review-run-cli, toolchain-cli, ...) and wait for them. Jest's
 * default 5 s per-test timeout is enough on an idle machine but not when the whole repo's workers saturate it, so those
 * suites passed alone and timed out in a full `npm test` (issue #528). 60 s per test gives the spawn real headroom
 * without hiding a hang: a stuck process still fails, just later.
 */
const path = require('path');
const { ignorePatternsForPackage, resolveTier } = require('../../scripts/lib/test-tiers');

// The fast tier leaves out the integration tier (scripts/test-tiers.json). Tiering is opt-in (ENSEMBLE_CI_TIERING=1 in
// the test job of test.yml, or ENSEMBLE_TEST_TIER=fast locally); anything else runs everything, so a release path that
// forgets the variable still runs the full suite (issue #665).
const tier = resolveTier(process.env, path.join(__dirname, '..', '..')).tier;

module.exports = {
  testTimeout: 60000,
  // Overriding this replaces jest's default ['/node_modules/'], so the fast tier restates it.
  ...(tier === 'fast' && {
    testPathIgnorePatterns: ['/node_modules/', ...ignorePatternsForPackage(path.join(__dirname, '..', '..'), 'packages/development', tier)],
  }),
};
