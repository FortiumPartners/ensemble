'use strict';

/**
 * Plan coverage (issue #642): does the task list that exists NOW (the beads in the tracker)
 * reflect the PRD and the TRD completely? `trd-cli validate` (#641) checks the TRD against the
 * PRD; this checks the generated beads against both, before any execution starts.
 *
 * Pure: a parsed TRD, the PRD context and the tracker rows in; findings out. Reading the tracker
 * (live, never a cached scaffold output) is the caller's job.
 *
 * Finding codes (`PLAN_*`), each naming the ids that need fixing:
 *   PLAN_TASK_MISSING    a TRD task (implementation, -TEST or synthesized test) has no bead
 *   PLAN_TASK_DUPLICATE  a TRD task has more than one bead
 *   PLAN_REQ_UNREACHED   a PRD requirement appears on no task bead
 *   PLAN_AC_MISSING      a PRD criterion, with its full Given/When/Then, is on no task bead
 *   PLAN_AC_UNTESTED     a PRD criterion is on no test bead and is not declared manually verified
 *   PLAN_ORPHAN_BEAD     a task bead whose task id the TRD does not define
 *   PLAN_ORPHAN_REF      a REQ or AC id on a bead that the PRD does not define
 *   PLAN_PRD_UNRESOLVED  the TRD (or the caller) names a PRD that cannot be found or yields no requirements, so
 *                        requirement and criterion coverage cannot be checked; never a silent skip
 */

const { buildScaffoldPlan } = require('./scaffold-planner');
const { parseTitlePrefix } = require('./bead-refs');

/** The error code a driver switches on: a bad plan, never a build failure. */
const PLAN_INCOMPLETE = 'PLAN_INCOMPLETE';

const FIX_HINT =
  'Fix the plan before executing: re-run the scaffold (`ensemble implement scaffold <trd>`, idempotent, creates what is missing), ' +
  'or fix the TRD and re-run `trd-cli validate` then the scaffold. Do not skip or override this check.';

const norm = (text) =>
  String(text == null ? '' : text)
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();

/** A bead title is attacker-editable text; ids from it go into messages that a skill splices into a shell argument. */
const safeId = (text) => String(text == null ? '' : text).replace(/[^A-Za-z0-9._:-]/g, '?').slice(0, 64);

const REQ_ID_RE = /\bREQ-\d+\b/gi;
const AC_ID_RE = /\bAC-\d+-\d+\b/gi;

function idsIn(text, re) {
  return [...new Set((String(text || '').match(re) || []).map((id) => id.toUpperCase()))];
}

/** Whether `description` carries the criterion: its id and every clause of its Given/When/Then. */
function carriesAc(normalizedDescription, ac) {
  if (!new RegExp(`\\b${ac.id}\\b`, 'i').test(normalizedDescription)) return false;
  const clauses = [ac.given, ac.when, ac.then].map(norm).filter(Boolean);
  // A free-text criterion has no clauses and the scaffold prints only its id, so the id is all a bead can carry.
  if (clauses.length === 0) return true;
  return clauses.every((clause) => normalizedDescription.includes(clause));
}

/**
 * @param {object} input
 * @param {object} input.parsed       parseTRD() output
 * @param {object} input.prdContext   extractPrdContext() output ({requirements, acs}; empty when no PRD)
 * @param {string} input.slug         the TRD's slug (bead titles are `[trd:<slug>:task:<ID>]`)
 * @param {object[]} input.issues     tracker rows: {id, title, status, description}; descriptions must be filled in
 * @param {boolean} [input.prdNamed]  a PRD is named (by the TRD or the caller); with no requirements read from it that is a finding
 * @returns {{ok: boolean, code: string|null, findings: Array<{code: string, ids: string[], message: string}>,
 *   stats: object, hint: string|null}}
 */
function checkPlanCoverage({ parsed, prdContext, slug, issues, prdNamed = false }) {
  const requirements = (prdContext && prdContext.requirements) || {};
  const acs = (prdContext && prdContext.acs) || {};
  const hasPrd = Object.keys(requirements).length > 0;

  const plan = buildScaffoldPlan(parsed, {
    trdSlug: slug,
    trdFilePath: '',
    prdFilePath: '',
    prdContext: { requirements: {}, acs: {} },
  });
  const expected = [...plan.tasks, ...plan.synthesizedTests].map((t) => t.id);
  const expectedSet = new Set(expected.map((id) => id.toLowerCase()));

  const taskBeads = [];
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (!issue || typeof issue !== 'object') continue;
    const info = parseTitlePrefix(issue.title);
    if (!info || info.slug !== slug || !info.taskId) continue;
    taskBeads.push({
      id: String(issue.id),
      taskId: info.taskId,
      isTest: info.kind === 'test' || info.kind === 'synth',
      description: String(issue.description == null ? '' : issue.description),
      normalized: norm(issue.description),
    });
  }

  const findings = [];
  const add = (code, ids, message) => findings.push({ code, ids, message });

  // 1. Every task has exactly one bead.
  const byTask = new Map();
  for (const bead of taskBeads) {
    const key = bead.taskId.toLowerCase();
    if (!byTask.has(key)) byTask.set(key, []);
    byTask.get(key).push(bead);
  }
  const missing = expected.filter((id) => !byTask.has(id.toLowerCase()));
  if (missing.length) add('PLAN_TASK_MISSING', missing, `TRD task(s) with no bead: ${missing.join(', ')}`);
  const duplicated = expected.filter((id) => (byTask.get(id.toLowerCase()) || []).length > 1);
  if (duplicated.length) add('PLAN_TASK_DUPLICATE', duplicated, `TRD task(s) with more than one bead: ${duplicated.join(', ')}`);

  // 4a. No orphan beads.
  const orphanBeads = taskBeads.filter((b) => !expectedSet.has(b.taskId.toLowerCase())).map((b) => `${safeId(b.taskId)} (${safeId(b.id)})`);
  if (orphanBeads.length) add('PLAN_ORPHAN_BEAD', orphanBeads, `bead(s) whose task id the TRD does not define: ${orphanBeads.join(', ')}`);

  if (prdNamed && !hasPrd) {
    add('PLAN_PRD_UNRESOLVED', [], 'the PRD the TRD names was not found or has no requirements, so requirement and acceptance-criterion coverage cannot be checked');
  }

  if (hasPrd) {
    // 2. Every requirement is reached by a task bead.
    const unreached = Object.keys(requirements).filter(
      (reqId) => !taskBeads.some((b) => idsIn(b.description, REQ_ID_RE).includes(reqId.toUpperCase()))
    );
    if (unreached.length) add('PLAN_REQ_UNREACHED', unreached, `PRD requirement(s) no task bead reaches: ${unreached.join(', ')}`);

    // 3. Every criterion is on a bead (full text) and on a test bead, or declared manual.
    const manual = new Set();
    for (const task of Object.values((parsed && parsed.tasksById) || {})) {
      for (const m of task.manualAcs || []) manual.add(String(m.ac).toUpperCase());
    }
    const absent = [];
    const untested = [];
    for (const ac of Object.values(acs)) {
      // A criterion declared "Manually verified PRD ACs:" is never printed on a bead by the scaffold, so it
      // needs neither a carrier nor a test bead; the TRD's own declaration (checked by `trd-cli validate`) covers it.
      if (manual.has(ac.id.toUpperCase())) continue;
      const carriers = taskBeads.filter((b) => carriesAc(b.normalized, ac));
      if (carriers.length === 0) absent.push(ac.id);
      else if (!carriers.some((b) => b.isTest)) untested.push(ac.id);
    }
    if (absent.length) add('PLAN_AC_MISSING', absent, `PRD acceptance criteria (with full Given/When/Then) on no task bead: ${absent.join(', ')}`);
    if (untested.length) add('PLAN_AC_UNTESTED', untested, `PRD acceptance criteria on no -TEST bead and not declared "Manually verified PRD ACs:": ${untested.join(', ')}`);

    // 4b. No REQ or AC id on a bead that the PRD does not define.
    const reqKeys = new Set(Object.keys(requirements).map((k) => k.toUpperCase()));
    const acKeys = new Set(Object.keys(acs).map((k) => k.toUpperCase()));
    const strays = [];
    for (const bead of taskBeads) {
      for (const id of idsIn(bead.description, REQ_ID_RE)) if (!reqKeys.has(id)) strays.push(`${id} on ${safeId(bead.taskId)}`);
      for (const id of idsIn(bead.description, AC_ID_RE)) if (!acKeys.has(id)) strays.push(`${id} on ${safeId(bead.taskId)}`);
    }
    if (strays.length) add('PLAN_ORPHAN_REF', strays, `REQ/AC id(s) on a bead that the PRD does not define: ${strays.join(', ')}`);
  }

  return {
    ok: findings.length === 0,
    code: findings.length === 0 ? null : PLAN_INCOMPLETE,
    findings,
    hint: findings.length === 0 ? null : FIX_HINT,
    stats: {
      acs: Object.keys(acs).length,
      beads: taskBeads.length,
      requirements: Object.keys(requirements).length,
      tasks: expected.length,
    },
  };
}

/** One-paragraph refusal text: every finding, then how to fix it. */
function formatPlanRefusal(result) {
  return [`${PLAN_INCOMPLETE}: the task list does not cover the PRD/TRD; execution is refused.`, ...result.findings.map((f) => `  ${f.code}: ${f.message}`), result.hint].join('\n');
}

module.exports = { PLAN_INCOMPLETE, checkPlanCoverage, formatPlanRefusal };
