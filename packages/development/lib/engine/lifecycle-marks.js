'use strict';

/**
 * Issue #633: phase marks written by the engine, not by an agent following prose.
 *
 * A hand-off is the engine dispatching work, and `implement accept` is the work coming back, so those two
 * are where a phase span starts and ends:
 *
 *   builder-wave     -> Implement      (the whole wave: the engine cannot see inside it)
 *   criteria-review  -> Verification
 *   reviewer         -> Verification
 *
 * The Test span of `implement verify` is written by that verb around its own suite run (`withSpan`).
 * A role that is not a phase (pr-prose) writes nothing.
 *
 * Nothing here can change a dispatch or a verdict: every function returns instead of throwing, and a mark
 * that cannot be written comes back as a `LIFECYCLE MARK FAILED: <cause>` line for the caller to carry.
 * The start of a span that never ends stays open on purpose (a crashed or stalled dispatch), and the report
 * then says so rather than inventing an end.
 *
 * `review run` dispatches are not marked here: a review is keyed by a PR and its run id, not a TRD, so there is no report
 * tag to write a mark under. Only a hand-off that passes `lifecycle.trd` (the builder wave and the criteria review) is marked.
 *
 * What stays with the agent: the Test and Verification dispatches INSIDE a builder wave. Those are made by the
 * beads-build skill, not by the engine, so the skill still writes their marks; the engine checks them at accept
 * (`checkWaveMarks`: every bead the wave closed needs a completed Test and Verification span) and warns about a gap
 * (see also `generate`'s mark check, which
 * reports a phase that ended up with no marks at all; it is a per-phase check unless the caller passes `--expect`, the refs that should each have a completed span).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { mark } = require('../lifecycle-report-cli');
const lr = require('../lifecycle-report');
const { parseTitlePrefix } = require('../bead-refs');
const { readIssues } = require('./tracker');
const { isResult } = require('./result');

const PHASE_OF_ROLE = Object.freeze({ 'builder-wave': 'Implement', 'criteria-review': 'Verification', reviewer: 'Verification' });

/** The report tag of a TRD path (`docs/TRD/TRD-<tag>.md`), or null when its name carries none. */
function tagOfTrd(trdPath) {
  if (typeof trdPath !== 'string' || !trdPath) return null;
  const base = path.basename(trdPath.replace(/\\/g, '/')).replace(/\.md$/i, '');
  if (!base.startsWith('TRD-')) return null;
  const v = lr.validateTag(base.slice(4));
  return v.ok ? v.tag : null;
}

/**
 * Write without following a link: a fresh exclusive temp file renamed over the target, so a link at the target is
 * replaced rather than written through (the same rule as the hand-off's own files).
 */
function writeSafely(target, body) {
  const tmp = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, body, { flag: 'wx' });
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

const failed = cause => `LIFECYCLE MARK FAILED: ${String(cause).replace(/\s+/g, ' ').trim()}`;

/** Appends one mark; returns null on success or the failure line. Never throws. */
function write(call, tag, phase, event, ref) {
  try {
    // The engine's own clock (`call.now`, epoch seconds), so a mark and the rest of the run agree on the time and a run
    // with an injected clock writes marks on that clock.
    const now = Number.isFinite(call.now) ? () => new Date(call.now * 1000) : undefined;
    const out = mark({ event, phase, ref, root: call.projectRoot, tag }, now ? { now } : {});
    return out.ok ? null : failed(out.message);
  } catch (e) {
    return failed(e && e.message ? e.message : 'the mark could not be written');
  }
}

/**
 * The start of the span for one handed-out step. `sidecarDir` holds what `markEnd` needs to close the span; `safeDir`
 * proves it (and creates it) inside the project's state directory and throws when it resolves outside.
 * @returns {string[]} failure lines (empty when nothing failed or nothing applies)
 */
function markStart(call, { lifecycle, role, safeDir, sidecarDir, step }) {
  const phase = PHASE_OF_ROLE[role];
  const tag = tagOfTrd(lifecycle && lifecycle.trd);
  if (!phase || !tag) return [];
  const line = write(call, tag, phase, 'start', step);
  if (line) return [line];
  try {
    if (typeof safeDir === 'function') safeDir(sidecarDir);
    else fs.mkdirSync(sidecarDir, { recursive: true });
    writeSafely(path.join(sidecarDir, `${step}.json`), `${JSON.stringify({ open: true, phase, step, tag })}\n`);
  } catch (e) {
    return [failed(`the span of ${step} was started but cannot be closed later: ${e.code || e.message}`)];
  }
  return [];
}

/** The end of the span `markStart` opened for `step`; once only, so a repeated accept never writes a second end. */
function markEnd(call, { safeDir, sidecarDir, step }) {
  const file = path.join(sidecarDir, `${step}.json`);
  if (!fs.existsSync(sidecarDir)) return []; // nothing was ever opened for this run
  try {
    if (typeof safeDir === 'function') safeDir(sidecarDir);
  } catch (e) {
    return [failed(`the span of ${step} cannot be closed: ${e.code || e.message}`)];
  }
  let open;
  try {
    open = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    // No record means nothing was opened for this step (its start failed and already warned). A record that is there
    // but cannot be read or parsed leaves the start open, so say so instead of hiding it.
    if (e && e.code === 'ENOENT') return [];
    return [failed(`the span of ${step} cannot be closed: its record is unreadable: ${e.code || e.message}`)];
  }
  if (!open || open.open !== true) return [];
  // Close the record first, so a record that cannot be rewritten leaves no end behind: a repeated accept then retries
  // the whole close instead of writing a second end for the same span.
  try {
    writeSafely(file, `${JSON.stringify({ ...open, open: false })}\n`);
  } catch (e) {
    return [failed(`the span of ${step} cannot be closed: its record cannot be updated: ${e.code || e.message}`)];
  }
  const line = write(call, open.tag, open.phase, 'end', open.step);
  if (line) {
    // The end was not written, so the span is still open: put the record back so a repeated accept can try again.
    try {
      writeSafely(file, `${JSON.stringify(open)}\n`);
    } catch {
      // The failure line below already says the end is missing.
    }
    return [line];
  }
  return [];
}

/**
 * Issue #633 (O1): the Test and Verification dispatches inside a builder wave are made by the builder, not by the
 * engine, so the engine cannot write their marks at the moment they happen. What it can do is check, when it accepts
 * the wave, that every bead the wave closed has a completed Test span and a completed Verification span under its
 * task id (the ref the skill writes), and say which ones are missing. A gap is a warning, never a refusal.
 * @returns {string[]} `LIFECYCLE MARK MISSING: ...` lines (empty when all are present or nothing applies)
 */
function checkWaveMarks(call, { beads, safeDir, sidecarDir, step }) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(path.join(sidecarDir, `${step}.json`), 'utf8'));
  } catch {
    return []; // no span was opened for this step (marks off, or the start already warned)
  }
  if (!record || record.phase !== 'Implement' || typeof record.tag !== 'string') return [];
  try {
    if (typeof safeDir === 'function') safeDir(sidecarDir);
    const listed = readIssues(call, { all: true });
    if (isResult(listed)) return [failed('the in-wave Test and Verification marks could not be checked: the tracker could not be read')];
    const wanted = new Set(Array.isArray(beads) ? beads : []);
    const refs = [];
    for (const issue of listed.issues) {
      if (!issue || !wanted.has(String(issue.id))) continue;
      const info = parseTitlePrefix(String(issue.title == null ? '' : issue.title));
      if (info && info.taskId && !refs.includes(info.taskId)) refs.push(info.taskId);
    }
    if (refs.length === 0) return [];
    const ledger = lr.ledgerPathFor(call.projectRoot, record.tag);
    if (!ledger.ok) return [];
    let entries = [];
    try {
      entries = fs.readFileSync(ledger.ledgerPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    } catch (e) {
      if (!e || e.code !== 'ENOENT') return [failed('the in-wave Test and Verification marks could not be checked: the ledger is unreadable')];
    }
    return lr.missingRefMarks(entries, { Test: refs, Verification: refs })
      .map(m => `LIFECYCLE MARK MISSING: ${m.phase} for ${m.ref} has no completed span in the ledger (the builder wave should have marked it)`);
  } catch (e) {
    return [failed(`the in-wave Test and Verification marks could not be checked: ${e.code || e.message}`)];
  }
}

/**
 * Brackets `fn` with a start and an end mark for a phase the engine runs itself. The end is written even when
 * `fn` throws, so a verb that fails leaves a closed span, not an open one.
 * @returns {{value: *, warnings: string[]}}
 */
function withSpan(call, { phase, ref, trd }, fn) {
  const tag = tagOfTrd(trd);
  const warnings = [];
  if (!tag) return { value: fn(), warnings };
  const s = write(call, tag, phase, 'start', ref);
  if (s) warnings.push(s);
  try {
    return { value: fn(), warnings };
  } finally {
    // Only close a span that was opened: an end with no start makes the phase unknown.
    if (!s) {
      const e = write(call, tag, phase, 'end', ref);
      if (e) warnings.push(e);
    }
  }
}

module.exports = { PHASE_OF_ROLE, checkWaveMarks, markEnd, markStart, tagOfTrd, withSpan };
