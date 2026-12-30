'use strict';

/**
 * Issue #642: the gate every path that starts execution passes through. It asks `trd-cli
 * check-plan` -- which reads the tracker live, never a cached scaffold output -- whether the
 * beads that exist now cover every TRD task, PRD requirement and PRD acceptance criterion, and
 * refuses with the distinct code `PLAN_INCOMPLETE` when they do not. It fails closed: a check
 * that cannot run is a refusal, never a pass. It changes nothing in the tracker.
 */

const { refused } = require('./result');
const { runTrd } = require('./cli-json');
const { PLAN_INCOMPLETE, formatPlanRefusal } = require('../plan-coverage');

/**
 * @param {object} call the dispatcher's call object
 * @param {string} trdPath
 * @returns {null|object} null when the plan is complete, else a tagged `PLAN_INCOMPLETE` refusal
 */
function requireCompletePlan(call, trdPath) {
  const answer = runTrd(call, ['check-plan', trdPath]);
  const json = answer.json;
  if (json && json.ok === true) return null;
  if (json && Array.isArray(json.findings) && json.findings.length > 0) {
    return refused(PLAN_INCOMPLETE, formatPlanRefusal(json), { findings: json.findings, hint: json.hint });
  }
  const reason = (json && json.error) || answer.stderr || `exit ${answer.exitCode}`;
  return refused(
    PLAN_INCOMPLETE,
    `${PLAN_INCOMPLETE}: plan coverage could not be checked, so execution is refused (${String(reason).trim().split('\n')[0]}). Fix the plan or the tracker and run again; do not skip or override this check.`,
    { findings: [] }
  );
}

module.exports = { requireCompletePlan };
