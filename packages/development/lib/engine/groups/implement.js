'use strict';

/**
 * TRD-006 (TRD-2026-d571763f): the `implement` group -- the preflight decisions of
 * implement-trd-tasks, each one a verb.
 *
 * The group is a table, not a dispatcher: it holds the verb specs and hands them to the registry,
 * which is the one place a verb becomes callable (Constitution Rule 4 -- there is no second
 * dispatcher). Each verb lives in its own module under `verbs/` and exports its full spec.
 */

const SPECS = [
  require('../verbs/implement-accept').spec,
  require('../verbs/implement-args').spec,
  require('../verbs/implement-bead-health').spec,
  require('../verbs/implement-branch').spec,
  ...require('../verbs/implement-close').specs,
  require('../verbs/implement-delegate').spec,
  require('../verbs/implement-env').spec,
  require('../verbs/implement-gate').spec,
  require('../verbs/implement-next').spec,
  require('../verbs/implement-plan').spec,
  require('../verbs/implement-pr').spec,
  require('../verbs/implement-resume').spec,
  require('../verbs/implement-review-criteria').spec,
  require('../verbs/implement-scaffold').spec,
  require('../verbs/implement-team').spec,
  require('../verbs/implement-verify').spec,
];

/**
 * @param {{register: Function}} registry
 * @returns {object[]} the registered specs
 */
function register(registry) {
  return SPECS.map(spec => registry.register(spec));
}

module.exports = { group: 'implement', register, verbs: SPECS };
