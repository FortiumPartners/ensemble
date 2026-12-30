'use strict';

/**
 * TRD-003 (TRD-2026-618a7d9b): the close-time lifecycle report step.
 *
 * `generateForClose` wraps the report generator so `implement close` can ask for the report
 * without the report ever changing the close. It never throws, and it answers one of:
 *
 *   { ok: true,  reportPath }   the report, as a path relative to the project root
 *   { ok: false, message }      one line saying why; no path
 *
 * It decides nothing about the verdict: a failure here is a line to print, not a refusal.
 * The budget is cooperative: the generator checks the clock between lookups, and this wrapper
 * also fails the step when the whole call took longer than the budget. A report that finished
 * whole but late is left in place and not claimed; nothing is deleted.
 */

const path = require('path');

/** The existing lifecycle-report time limit (REQ-013 of PRD-2026-a3e62a03), in milliseconds. */
const DEFAULT_BUDGET_MS = 10000;

function defaultGenerate(args, deps) {
  // Required lazily so a broken generator module is a step failure, not a load-time crash of the close.
  return require('../lifecycle-report-cli').generate(args, deps);
}

/**
 * One line with no absolute path in it: the project root (and its real path) becomes `<project>`, and any other
 * absolute POSIX or Windows path becomes `<path>`.
 */
function oneLine(text, roots) {
  let s = String(text === undefined || text === null ? '' : text);
  for (const r of roots) {
    if (r && r.length > 1) s = s.split(r).join('<project>');
  }
  s = s.replace(/[A-Za-z]:\\[^\s'"`)]*/g, '<path>');
  s = s.replace(/(^|[\s'"`(=:])(?:\/[^\s'"`),;:]+)+/g, '$1<path>');
  s = s.replace(/\s+/g, ' ').trim();
  return s || 'the report generator gave no reason';
}

/**
 * @param {{projectRoot: string}} call the dispatcher's call object
 * @param {{trdPath: string, override?: {verdict: string, gapCount: number}}} input
 * @param {{generate?: Function, clock?: () => number, budgetMs?: number}} [deps]
 * @returns {{ok: true, reportPath: string} | {ok: false, message: string}}
 */
function generateForClose(call, input, deps = {}) {
  const root = call && call.projectRoot;
  const roots = [root];
  try { roots.push(require('fs').realpathSync(root)); } catch (_e) { /* a missing root is reported below */ }
  const fail = cause => ({ ok: false, message: oneLine(cause, roots) });
  try {
    if (typeof root !== 'string' || !root) return fail('no project root to write the report under');
    const trdPath = input && input.trdPath;
    if (typeof trdPath !== 'string' || !trdPath) return fail('no TRD path to generate the report from');
    const clock = typeof deps.clock === 'function' ? deps.clock : Date.now;
    const budgetMs = Number.isFinite(deps.budgetMs) && deps.budgetMs > 0 ? deps.budgetMs : DEFAULT_BUDGET_MS;
    const generate = typeof deps.generate === 'function' ? deps.generate : defaultGenerate;
    const args = { trd: trdPath, root };
    if (input.override !== undefined) args.override = input.override;
    const startedAt = clock();
    const out = generate(args, { clock, budgetMs });
    const elapsed = clock() - startedAt;
    if (elapsed > budgetMs) return fail(`the lifecycle report took longer than its ${budgetMs / 1000} second time budget`);
    if (!out || typeof out !== 'object') return fail('the report generator returned no result');
    if (out.ok !== true) return fail(out.message);
    if (typeof out.reportPath !== 'string' || !out.reportPath) return fail('the report generator returned no report path');
    const abs = path.resolve(root, out.reportPath);
    const rel = path.relative(path.resolve(root), abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return fail('the report was written outside the project root');
    return { ok: true, reportPath: rel.split(path.sep).join('/') };
  } catch (e) {
    return fail(e && e.message ? e.message : 'the report generator failed');
  }
}

module.exports = { generateForClose, DEFAULT_BUDGET_MS };
