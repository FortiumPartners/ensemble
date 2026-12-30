'use strict';

/**
 * Issue #528: the process-spawning suites (kata-preflight, review-run-cli, ...) timed out under the parallel
 * `npm test` because the package ran with jest's default 5 s per-test timeout. Pin the headroom so it cannot be
 * dropped silently.
 */

// The default tier is what this test pins; the fast tier is covered by scripts/tests/test-tiers.test.js. CI sets
// ENSEMBLE_CI_TIERING (with a pull_request event) on the test job, so clear every variable the config reads.
const TIER_ENV = ['ENSEMBLE_TEST_TIER', 'ENSEMBLE_CI_TIERING', 'GITHUB_EVENT_NAME', 'GITHUB_BASE_REF'];
const saved = Object.fromEntries(TIER_ENV.map((k) => [k, process.env[k]]));
for (const k of TIER_ENV) delete process.env[k];
let config;
try {
  config = require('../jest.config.js');
} finally {
  for (const k of TIER_ENV) if (saved[k] !== undefined) process.env[k] = saved[k];
}

describe('development package jest config (#528)', () => {
  test('gives spawn-heavy tests at least 30 s each', () => {
    expect(config.testTimeout).toBeGreaterThanOrEqual(30000);
  });

  test('keeps a finite ceiling so a hung CLI still fails', () => {
    expect(config.testTimeout).toBeLessThanOrEqual(300000);
  });

  test('does not narrow test discovery', () => {
    expect(config.testMatch).toBeUndefined();
    expect(config.roots).toBeUndefined();
    expect(config.testPathIgnorePatterns).toBeUndefined();
  });
});
