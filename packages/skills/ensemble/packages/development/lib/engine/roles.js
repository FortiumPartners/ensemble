'use strict';

/**
 * TRD-016 (TRD-2026-d571763f): the roles a hand-off can name.
 *
 * A role is the contract between the engine and one kind of model work: the brief the engine
 * writes for the agent, the result the agent writes back, and the precondition the engine
 * re-derives from live state before it accepts that result. Both schemas are
 * `additionalProperties: false`, so a field nobody declared is a refusal rather than data the
 * engine might one day trust (Constitution Rule 6).
 *
 * Review criteria, fix strategies and tone are deliberately absent: they stay in skills and
 * prompts, never in the engine (Constitution Rule 8).
 *
 * A step id is `<role>` or `<role>--<label>`; the role is read off the step id, never off the
 * result file, because the file is exactly what is being checked.
 */

const path = require('path');
const { isClosed, readIssues } = require('./tracker');
const { isResult, refused } = require('./result');
const { currentBranch, git, gitProbe, remoteDefaultBranch } = require('./git');

const SHA = { pattern: '^[0-9a-f]{7,64}$', type: 'string' };
const TEXT = { maxLength: 20000, minLength: 1, type: 'string' };
const STEP = { pattern: '^[a-z][a-z0-9-]*(--[A-Za-z0-9_-]+)?$', type: 'string' };

/** Fields every brief and result repeats, so the engine can bind a file to its manifest. */
const bindingProperties = role => ({
  head: SHA,
  role: { const: role, type: 'string' },
  step: STEP,
});

function schema(role, properties, required) {
  return {
    additionalProperties: false,
    properties: { ...bindingProperties(role), ...properties },
    required: ['head', 'role', 'step', ...required].sort(),
    type: 'object',
  };
}

/**
 * What the engine dispatched is the `brief` it wrote, not what the result says. Every
 * precondition below reads the dispatched facts from the brief and checks them against live
 * state; a result field is only ever compared to the brief, never used as the thing checked.
 *
 * `bound` names the result fields that must equal the brief's, so a result cannot swap the
 * base a reviewer saw or the branch a PR is for.
 */

/**
 * The dispatched beads, all of them, must be closed in the tracker right now when the agent
 * says it finished. A `done` that names none, fewer or other beads than dispatched is a result
 * for a different job.
 */
function builderWavePrecondition(call, result, brief) {
  const dispatched = [...brief.beads].sort();
  const reported = [...result.beads].sort();
  const stray = reported.filter(id => !dispatched.includes(id));
  if (stray.length > 0 || (result.status === 'done' && reported.join('\n') !== dispatched.join('\n'))) {
    return refused(
      'BINDING_MISMATCH',
      `builder-wave result names beads [${reported.join(', ')}] but [${dispatched.join(', ')}] were dispatched`,
      { dispatched, reported }
    );
  }
  if (brief.delegation) {
    const outcome = require('./builder-wave').checkWave(call, result, brief);
    if (outcome) return outcome;
  }
  if (result.status === 'blocked') return null;
  const listed = readIssues(call, { all: true });
  if (isResult(listed)) return listed;
  const byId = new Map(listed.issues.map(issue => [String(issue && issue.id), issue]));
  const open = dispatched.filter(id => !byId.has(id) || !isClosed(byId.get(id)));
  if (open.length === 0) return null;
  return refused(
    'PRECONDITION_NOT_MET',
    `builder-wave result claims done but the tracker does not show ${open.join(', ')} closed`,
    { beads: open }
  );
}

/**
 * The dispatched base (from the brief) must be a strict ancestor of the live HEAD: there is a
 * diff to have reviewed. Ancestry is read as `merge-base == base`, not from `merge-base
 * --is-ancestor`'s exit status, so a git that cannot run stays UNAVAILABLE.
 */
function reviewerPrecondition(call, result, brief) {
  if (result.base !== brief.base) {
    return refused('BINDING_MISMATCH', `reviewer result is for base ${result.base}, but ${brief.base} was dispatched`, {
      dispatched: brief.base,
      reported: result.base,
    });
  }
  const live = git(call, ['rev-parse', 'HEAD']);
  if (isResult(live)) return live;
  // Exit 1 from these two is the answer "no such commit" / "no common ancestor"; anything else
  // that goes wrong is a git outage and is passed through untouched.
  const resolved = gitProbe(call, ['rev-parse', '--verify', '--quiet', `${brief.base}^{commit}`]);
  if (isResult(resolved)) return resolved;
  if (resolved.exit === 1) {
    return refused('PRECONDITION_NOT_MET', `reviewer base ${brief.base} is not a commit in this repository`, {
      base: brief.base,
    });
  }
  const base = resolved.stdout.trim();
  const common = gitProbe(call, ['merge-base', base, live.trim()]);
  if (isResult(common)) return common;
  if (common.exit === 1 || common.stdout.trim() !== base || base === live.trim()) {
    return refused(
      'PRECONDITION_NOT_MET',
      `reviewer base ${brief.base} is not a strict ancestor of the live HEAD ${live.trim()}, so there is no diff to have reviewed`,
      { base, head: live.trim() }
    );
  }
  return null;
}

/** PR prose is for the dispatched feature branch, still checked out, and not the base branch. */
function prProsePrecondition(call, result, brief) {
  const branch = currentBranch(call);
  if (isResult(branch)) return branch;
  const base = remoteDefaultBranch(call);
  if (branch === '' || branch === base || branch !== brief.branch) {
    return refused(
      'PRECONDITION_NOT_MET',
      `pr-prose was dispatched for '${brief.branch}'; HEAD is ${branch === '' ? 'detached' : `on '${branch}'`}`,
      { base, branch, dispatched: brief.branch }
    );
  }
  return null;
}


/** Evidence is code the reviewer read: the planning documents are what is being checked against, not proof. */
const PLANNING_PATH_RE = /^docs\/(TRD|PRD)\//i;

/**
 * A criterion review must answer every criterion it was given, each once, and every `covered`
 * row must point at a real line of a real file at the live HEAD. Whether the code does what the
 * criterion says is the reviewer's judgement; that the answer is complete, and that its evidence
 * exists, is checked here and never taken on trust (Constitution Rule 6).
 */
function criteriaReviewPrecondition(call, result, brief) {
  const dispatched = brief.criteria.map(c => c.ac);
  const reported = result.rows.map(r => r.ac);
  const missing = dispatched.filter(id => !reported.includes(id));
  const unknown = [...new Set(reported.filter(id => !dispatched.includes(id)))];
  const repeated = [...new Set(reported.filter((id, i) => reported.indexOf(id) !== i))];
  if (missing.length > 0 || unknown.length > 0 || repeated.length > 0) {
    const parts = [
      missing.length > 0 ? `missing ${missing.join(', ')}` : '',
      unknown.length > 0 ? `unknown ${unknown.join(', ')}` : '',
      repeated.length > 0 ? `repeated ${repeated.join(', ')}` : '',
    ].filter(Boolean);
    return refused(
      'BINDING_MISMATCH',
      `criteria-review result must hold exactly one row per dispatched criterion (${parts.join('; ')})`,
      { dispatched, missing, repeated, unknown }
    );
  }

  for (const row of result.rows) {
    if (row.note.startsWith(FILL)) {
      return refused('TEMPLATE_UNFILLED', `${row.ac} still has the template's placeholder note: answer it`, { ac: row.ac });
    }
    if (row.status === 'covered' && row.evidence.length === 0) {
      return refused('EVIDENCE_MISSING', `${row.ac} is marked covered with no evidence: name the file and line that satisfy it`, { ac: row.ac });
    }
    for (const { file, line } of row.evidence) {
      const bad = checkEvidence(call, file, line);
      if (bad) return refused('EVIDENCE_INVALID', `${row.ac} evidence ${file}:${line}: ${bad}`, { ac: row.ac, file, line });
    }
  }
  return null;
}

/** @returns {string|null} why the evidence does not stand, or null when it does */
function checkEvidence(call, rawFile, line) {
  const file = rawFile.includes('\\') ? rawFile : path.posix.normalize(rawFile);
  if (file.startsWith('/') || file.split('/').includes('..') || file.includes('\\')) {
    return 'the path is outside the repository';
  }
  // `./docs/TRD/x.md` names the same blob as `docs/TRD/x.md`, so test the path git will resolve.
  if (PLANNING_PATH_RE.test(path.posix.normalize(file))) return 'a planning document is not evidence; cite the code or test';
  const shown = gitProbe(call, ['show', `HEAD:${file}`]);
  if (isResult(shown)) return shown.message || 'git could not be read';
  if (shown.exit !== 0) return 'the file does not exist at HEAD';
  // `git show HEAD:<dir>` exits 0 and prints a tree listing, so a directory would pass as evidence.
  const kind = gitProbe(call, ['cat-file', '-t', `HEAD:${file}`]);
  if (isResult(kind)) return kind.message || 'git could not be read';
  if (kind.exit !== 0 || kind.stdout.trim() !== 'blob') return 'the path is not a file at HEAD; cite a file';
  const lines = shown.stdout.split('\n').length - (shown.stdout.endsWith('\n') ? 1 : 0);
  if (line > lines) return `line ${line} is past the end of the file (${lines} lines)`;
  return null;
}

/** What a template field the agent must replace starts with, so an unfilled one is easy to see and never passes for real. */
const FILL = 'FILL: ';

/**
 * Each role's `resultTemplate(brief)` is a result that already satisfies the role's result schema: the binding fields
 * (`head`, `role`, `step`) and every field the brief fixes come from the brief, and the rest hold a value of the right type.
 * A string starting with `FILL: ` is the agent's to replace with what it actually found. Models guessed the shape from
 * prose and were refused with `INVALID_INPUT`; a template is the shape, so there is nothing to guess.
 */
const ROLES = Object.freeze({
  'builder-wave': {
    briefSchema: schema(
      'builder-wave',
      {
        beads: { items: { minLength: 1, type: 'string' }, minItems: 1, type: 'array' },
        delegation: {
          additionalProperties: false,
          properties: {
            retry: { enum: [0, 1], type: 'integer' },
            rootEpicId: { minLength: 1, type: 'string' },
            trd: { minLength: 1, type: 'string' },
          },
          required: ['retry', 'rootEpicId', 'trd'],
          type: 'object',
        },
        instructions: TEXT,
      },
      ['beads', 'instructions']
    ),
    deadlineSeconds: 7200,
    description: 'run /ensemble:beads-build for the listed beads',
    precondition: builderWavePrecondition,
    resultTemplate: brief => ({
      beads: [...brief.beads],
      ...(brief.delegation
        ? {
            bead_counts: { closed: 0, open: 0, total: 0 },
            branch_state: `${FILL}the branch state after the wave`,
            ending_head: `${FILL}output of git rev-parse HEAD after the wave`,
            exit_code: 0,
            last_task_closed: null,
            output: '',
            terminal_state: 'complete',
          }
        : {}),
      head: brief.head,
      role: brief.role,
      status: 'done',
      step: brief.step,
      summary: `${FILL}what the wave did, in a few sentences`,
    }),
    resultSchema: schema(
      'builder-wave',
      {
        beads: { items: { minLength: 1, type: 'string' }, type: 'array' },
        bead_counts: {
          additionalProperties: false,
          properties: {
            closed: { minimum: 0, type: 'integer' },
            open: { minimum: 0, type: 'integer' },
            total: { minimum: 0, type: 'integer' },
          },
          required: ['closed', 'open', 'total'],
          type: 'object',
        },
        branch_state: TEXT,
        ending_head: SHA,
        exit_code: { minimum: 0, type: 'integer' },
        last_task_closed: { type: ['string', 'null'] },
        output: { maxLength: 20000, type: 'string' },
        terminal_state: { enum: ['complete', 'blocked'], type: 'string' },
        status: { enum: ['done', 'blocked'], type: 'string' },
        summary: TEXT,
      },
      ['beads', 'status', 'summary']
    ),
  },
  'criteria-review': {
    briefSchema: schema(
      'criteria-review',
      {
        base: SHA,
        criteria: {
          items: {
            additionalProperties: false,
            properties: {
              ac: { minLength: 1, type: 'string' },
              priority: { enum: ['Must', 'Should'], type: 'string' },
              req: { minLength: 1, type: 'string' },
              reqTitle: { type: 'string' },
              text: TEXT,
            },
            required: ['ac', 'priority', 'req', 'reqTitle', 'text'],
            type: 'object',
          },
          minItems: 1,
          type: 'array',
        },
        instructions: TEXT,
        prd: { minLength: 1, type: 'string' },
      },
      ['base', 'criteria', 'instructions', 'prd']
    ),
    deadlineSeconds: 1800,
    description: 'judge, per acceptance criterion, whether the branch satisfies it, with file and line evidence',
    precondition: criteriaReviewPrecondition,
    resultTemplate: brief => ({
      head: brief.head,
      role: brief.role,
      rows: brief.criteria.map(c => ({
        ac: c.ac,
        evidence: [],
        note: `${FILL}why ${c.ac} is covered, not covered or not verifiable`,
        status: 'not-verifiable',
      })),
      step: brief.step,
    }),
    resultSchema: schema(
      'criteria-review',
      {
        rows: {
          items: {
            additionalProperties: false,
            properties: {
              ac: { minLength: 1, type: 'string' },
              evidence: {
                items: {
                  additionalProperties: false,
                  properties: { file: { minLength: 1, type: 'string' }, line: { minimum: 1, type: 'integer' } },
                  required: ['file', 'line'],
                  type: 'object',
                },
                type: 'array',
              },
              note: TEXT,
              status: { enum: ['covered', 'not-covered', 'not-verifiable'], type: 'string' },
            },
            required: ['ac', 'evidence', 'note', 'status'],
            type: 'object',
          },
          minItems: 1,
          type: 'array',
        },
      },
      ['rows']
    ),
  },
  'pr-prose': {
    briefSchema: schema('pr-prose', { base: SHA, branch: { minLength: 1, type: 'string' } }, ['base', 'branch']),
    deadlineSeconds: 900,
    description: 'write the Risk and How-to-revert text of a pull request',
    precondition: prProsePrecondition,
    resultTemplate: brief => ({
      head: brief.head,
      howToRevert: `${FILL}how to revert this pull request`,
      risk: `${FILL}what could go wrong when this merges`,
      role: brief.role,
      step: brief.step,
    }),
    resultSchema: schema('pr-prose', { howToRevert: TEXT, risk: TEXT }, ['howToRevert', 'risk']),
  },
  reviewer: {
    briefSchema: schema('reviewer', { base: SHA, prId: { minLength: 1, type: 'string' } }, ['base', 'prId']),
    deadlineSeconds: 1800,
    description: 'review one round of a diff and report findings',
    precondition: reviewerPrecondition,
    resultTemplate: brief => ({
      base: brief.base,
      findings: [],
      head: brief.head,
      role: brief.role,
      step: brief.step,
      verdict: 'pass',
    }),
    resultSchema: schema(
      'reviewer',
      {
        base: SHA,
        findings: {
          items: {
            additionalProperties: false,
            properties: { file: TEXT, line: { minimum: 1, type: 'integer' }, summary: TEXT },
            required: ['file', 'summary'],
            type: 'object',
          },
          type: 'array',
        },
        verdict: { enum: ['pass', 'findings'], type: 'string' },
      },
      ['base', 'findings', 'verdict']
    ),
  },
});

/**
 * @param {string} step `<role>` or `<role>--<label>`
 * @returns {string|null} the role the step names, when it is a registered one
 */
function roleOfStep(step) {
  if (typeof step !== 'string') return null;
  const role = step.split('--')[0];
  return Object.prototype.hasOwnProperty.call(ROLES, role) ? role : null;
}

/** @returns {object[]} the roles as `--describe` publishes them: schemas, never functions */
function describeRoles() {
  return Object.keys(ROLES)
    .sort()
    .map(name => ({
      briefSchema: ROLES[name].briefSchema,
      description: ROLES[name].description,
      name,
      resultSchema: ROLES[name].resultSchema,
    }));
}

module.exports = { ROLES, describeRoles, roleOfStep };
