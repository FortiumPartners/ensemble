'use strict';

/**
 * `ensemble implement review-criteria <trd>`: hand the PRD's binding acceptance criteria to an
 * independent reviewer (role `criteria-review`) once every mechanical check is clean.
 *
 * It exists because the mechanical checks of `implement verify` cannot see a criterion claimed
 * by a task that cannot satisfy it. The reviewer gets the diff and the criteria, never the TRD
 * (`pr-review-cycle/reference/scope-guidance-depth.md`: a reviewer that knows what the author
 * meant stops reviewing what the author wrote).
 *
 * Not ready is a refusal, not a hand-off: a reviewer reading unfinished work answers a question
 * nobody asked. A PRD with no binding criteria needs no review, and a review already recorded
 * for this HEAD is returned as is.
 */

const fs = require('fs');
const path = require('path');

const { INSTRUCTIONS, labelFor } = require('../criteria-review');
const { git, gitProbe } = require('../git');
const { handOff } = require('../handoff');
const { isResult, refused } = require('../result');
const { readIssues, scopeBeads } = require('../tracker');
const { requireTrd } = require('../trd-source');
const { runTrd } = require('../cli-json');
const { runVerification } = require('../verification');

/** Where the branch left the default branch; the root commit when there is no remote to ask. */
function reviewBase(call) {
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/dev', 'main', 'dev']) {
    const out = gitProbe(call, ['merge-base', 'HEAD', ref]);
    if (!isResult(out) && out.exit === 0 && out.stdout.trim() !== '') return out.stdout.trim();
  }
  const roots = git(call, ['rev-list', '--max-parents=0', 'HEAD']);
  return isResult(roots) ? roots : roots.trim().split('\n').pop();
}

function handler(call) {
  const trd = requireTrd(call);
  if (isResult(trd)) return trd;
  const trdPath = trd.path;

  const parse = runTrd(call, ['parse', trdPath]);
  const parsed = parse.json && parse.json.ok === true && parse.json.trd ? parse.json.trd : null;
  const text = fs.readFileSync(path.resolve(call.projectRoot, trdPath), 'utf8');
  const slug = String((parsed && parsed.slug) || require('../trd-source').slugOf(trdPath));

  const listed = readIssues(call, { all: true });
  if (isResult(listed)) return listed;
  const report = runVerification(call, { beads: scopeBeads(listed.issues, slug), parsed, slug, text, trdPath });
  if (isResult(report)) return report;

  const criteria = report.CRITERIA_TO_REVIEW;
  if (criteria.length === 0) {
    return { CRITERIA: 0, MESSAGE: 'no binding acceptance criteria to review', STATE: 'not-required', TRD_FILE_PATH: trdPath };
  }
  if (report.gaps.length > 0) {
    return refused(
      'REVIEW_NOT_READY',
      `${report.gaps.length} completion gap(s) remain; fix them before the criterion review (${report.reportPath})`,
      { gaps: report.gaps, reportPath: report.reportPath }
    );
  }
  if (report.CRITERIA_REVIEW === 'complete') {
    return {
      CRITERIA: criteria.length,
      MESSAGE: `criterion review already recorded for this HEAD (${report.reportPath})`,
      STATE: 'complete',
      TRD_FILE_PATH: trdPath,
    };
  }

  const head = git(call, ['rev-parse', 'HEAD']);
  if (isResult(head)) return head;
  return handOff(call, {
    agents: [
      {
        // The step id carries the short HEAD, so `verify` and `close` find this review by HEAD.
        label: labelFor(head),
        brief: {
          base: reviewBase(call),
          criteria,
          instructions: INSTRUCTIONS,
          prd: report.PRD_FILE_PATH,
        },
        name: 'criteria',
      },
    ],
    lifecycle: { trd: trdPath },
    role: 'criteria-review',
  });
}

const spec = {
  exitCodes: [0, 1, 2, 3, 5],
  group: 'implement',
  handler,
  inputSchema: {
    additionalProperties: false,
    properties: { trd: { type: 'string', 'x-operand': true } },
    type: 'object',
  },
  name: 'review-criteria',
  outputSchema: {
    additionalProperties: false,
    properties: {
      CRITERIA: { type: 'integer' },
      MESSAGE: { type: 'string' },
      STATE: { enum: ['not-required', 'complete'], type: 'string' },
      TRD_FILE_PATH: { type: 'string' },
    },
    required: [],
    type: 'object',
  },
  // It runs the whole verification, which writes the completion report, and writes the brief.
  policyKeys: [],
  sideEffect: 'write',
  summary: 'hand the binding acceptance criteria to an independent reviewer once completion is otherwise clean',
};

module.exports = { spec };
