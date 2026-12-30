'use strict';

/**
 * The per-criterion completion review: what `implement review-criteria` hands out and how
 * `implement verify` and `implement close` read the answer.
 *
 * The mechanical checks of `verification.js` prove a test task claims a criterion and that its
 * files exist. They cannot tell that a criterion about what a report shows was claimed by the
 * task that only writes marks. An independent reviewer is given the diff and the PRD's binding
 * criteria, never the TRD, the plan or the authoring conversation, and answers one row per
 * criterion with file and line evidence. A binding row that is `not-covered` or `not-verifiable` is a gap.
 *
 * The answer is bound to the HEAD it was given for: `readAccepted` returns nothing for a record
 * accepted at another HEAD, so a review never outlives the code it read.
 */

const MESSAGES = require('./messages');
const { git } = require('./git');
const { readAccepted } = require('./handoff');
const { isResult } = require('./result');
const { isValidRunId } = require('../toolchain/run-id');

/** The step id of the review at `head`; the short head keeps a re-review at a new HEAD from colliding. */
function labelFor(head) {
  return String(head).trim().slice(0, 12);
}

function stepFor(head) {
  return `criteria-review--${labelFor(head)}`;
}

/**
 * What the reviewer is told. Authored here because it is a contract with the engine, not review
 * policy: it fixes what the reviewer may read and the answer shape the engine will check.
 */
const INSTRUCTIONS = [
  'For each criterion in `criteria`, decide whether the code on this branch satisfies it, judging only from the code, the tests and the PRD named in `prd`.',
  'Do not read docs/TRD, task lists, beads, plans or any conversation: you are checking what was asked, not what the author intended.',
  'Run `git diff <base>..HEAD` for the change and read the files it touches.',
  'Answer every criterion exactly once. `covered` needs at least one file:line that satisfies it (code or a test that exercises it); `not-covered` means the behaviour the criterion states is absent or only partly there; `not-verifiable` means it cannot be judged from the repository (say why).',
  'A criterion is covered only when the behaviour it states is present, not when something nearby exists: a criterion about what a report shows is not covered by code that only records marks.',
].join('\n');

/**
 * The recorded review for the live HEAD, read against the criteria that bind now.
 *
 * @param {object} call the dispatcher's call object
 * @param {{ac: string, priority: string, req: string}[]} criteria the binding criteria of the PRD
 * @returns {{gaps: object[], rows: object[], state: 'missing'|'complete'}}
 */
function reviewOutcome(call, criteria) {
  const missing = { gaps: [], rows: [], state: 'missing' };
  if (!isValidRunId(call.globals && call.globals.runId)) return missing;
  const head = git(call, ['rev-parse', 'HEAD']);
  if (isResult(head)) return missing;
  const accepted = readAccepted(call, { step: stepFor(head) });
  if (accepted === null || isResult(accepted)) return missing;

  const byAc = new Map(accepted.result.rows.map(row => [row.ac, row]));
  // A PRD edited since the review has criteria the review never saw: that review is not this one.
  if (byAc.size !== criteria.length || criteria.some(c => !byAc.has(c.ac))) return missing;

  const rows = [];
  const gaps = [];
  for (const c of criteria) {
    const row = byAc.get(c.ac);
    rows.push({
      ac: c.ac,
      evidence: row.evidence.map(e => `${e.file}:${e.line}`),
      note: row.note,
      priority: c.priority,
      req: c.req,
      status: row.status,
    });
    if (row.status === 'not-covered' || row.status === 'not-verifiable') {
      const covered = row.status === 'not-covered';
      gaps.push({
        ac: c.ac,
        class: covered ? 'AC-NOT-COVERED' : 'AC-NOT-VERIFIABLE',
        detail: (covered ? MESSAGES.acNotCovered : MESSAGES.acNotVerifiable)(c.ac, c.req, c.priority, row.note),
        priority: c.priority,
        req: c.req,
      });
    }
  }
  return { gaps, rows, state: 'complete' };
}

module.exports = { INSTRUCTIONS, labelFor, reviewOutcome, stepFor };
