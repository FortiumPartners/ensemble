'use strict';

/**
 * Whether the full-size bound checks run (TRD-2026-e58625f1 TRD-009).
 *
 * They run only when LIFECYCLE_BOUND_FULL=1 (the release gate sets it). LIFECYCLE_BOUND_SKIP_FULL, set to
 * anything but "" or "0", is an explicit opt-out that wins over LIFECYCLE_BOUND_FULL. Either way the
 * decision carries a reason, so a skip is never silent.
 */
function fullSizeDecision(env = process.env) {
  const skip = env.LIFECYCLE_BOUND_SKIP_FULL;
  const optOut = skip !== undefined && skip !== '' && skip !== '0';
  if (optOut) {
    return { run: false, reason: `full-size lifecycle bound checks skipped: LIFECYCLE_BOUND_SKIP_FULL=${skip} is set${env.LIFECYCLE_BOUND_FULL === '1' ? ' (it overrides LIFECYCLE_BOUND_FULL=1)' : ''}` };
  }
  if (env.LIFECYCLE_BOUND_FULL === '1') return { run: true, reason: 'full-size lifecycle bound checks run: LIFECYCLE_BOUND_FULL=1' };
  return { run: false, reason: 'full-size lifecycle bound checks skipped: set LIFECYCLE_BOUND_FULL=1 (or run npm run test:lifecycle-bound) to run the 200 MB and 300 MB directories' };
}

module.exports = { fullSizeDecision };
