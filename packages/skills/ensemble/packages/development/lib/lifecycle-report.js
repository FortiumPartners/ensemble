'use strict';

/**
 * Lifecycle time and cost report engine (pure functions).
 *
 * This module holds tag derivation, the PRD/TRD pair check and input validation
 * (TRD-001), the span ledger helpers (TRD-002), time arithmetic (TRD-003) and
 * attribution and totals (TRD-005). Rendering and writing the report is TRD-006. Silence inside a span is
 * active time; only gaps between spans are removed (#640 decision 3).
 * Pure except readPhaseDefinitions, which reads the shipped config file.
 * Callers pass paths and text in, and get plain results back.
 */

const fs = require('fs');
const path = require('path');

const TAG_PATTERN = /^[0-9]{4}-[0-9a-f]{8}-[a-z0-9][a-z0-9-]*$/;
const REF_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const STEM_PREFIX = /^(?:PRD|TRD)-/;
const PHASES = ['Plan', 'Implement', 'Test', 'Verification'];
const EVENTS = ['start', 'end'];
const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config', 'lifecycle-report.json');
const LEDGER_DIR = path.join('.ensemble', 'state', 'lifecycle');
const REPORTS_DIR = path.join('docs', 'reports');

function isString(v) {
  return typeof v === 'string' && v.length > 0;
}

/** True when `tag` is `<year>-<8 hex>-<slug>`. */
function isValidTag(tag) {
  return isString(tag) && TAG_PATTERN.test(tag);
}

/** True when `ref` is 1-64 chars of [A-Za-z0-9._-] and not a dot-only name. */
function isValidRef(ref) {
  return isString(ref) && REF_PATTERN.test(ref) && !/^\.+$/.test(ref);
}

/** Validate a tag; returns {ok:true, tag} or {ok:false, code:'INVALID_INPUT', message}. */
function validateTag(tag) {
  if (!isValidTag(tag)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'tag must match <year>-<8 hex id>-<slug> (lowercase letters, digits, hyphens)' };
  }
  return { ok: true, tag };
}

/** Validate an optional ref. undefined/null are accepted (ref is optional). */
function validateRef(ref) {
  if (ref === undefined || ref === null) return { ok: true, ref: undefined };
  if (!isValidRef(ref)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'ref must be 1-64 characters of [A-Za-z0-9._-]' };
  }
  return { ok: true, ref };
}

/**
 * The shared stem of a PRD or TRD file path: the basename without the PRD-/TRD-
 * prefix and the .md extension. Returns null when the name carries no valid stem.
 */
function stemOf(filePath, role) {
  if (!isString(filePath)) return null;
  const base = path.basename(filePath.replace(/\\/g, '/')).replace(/\.md$/i, '');
  const stem = base.replace(STEM_PREFIX, '');
  if (role && !base.startsWith(`${role}-`)) return null;
  return isValidTag(stem) && STEM_PREFIX.test(base) ? stem : null;
}

// A conservative path charset: no shell metacharacter (; | & $ ` ( ) < > * ? ! # quotes, newline) can pass.
const SAFE_PATH = /^[A-Za-z0-9._/\\:@+~=,][A-Za-z0-9._\-/\\:@+~=, ]*$/; // no leading '-' (never an option)

/** True when `p` is a non-empty path made only of the conservative path charset. */
function isSafePath(p) {
  return isString(p) && SAFE_PATH.test(p);
}

/** Validate a path argument; ok:false carries INVALID_INPUT naming the problem. */
function validatePathArg(name, p) {
  if (!isString(p)) return { ok: false, code: 'INVALID_INPUT', message: `${name} path is required` };
  if (!isSafePath(p)) {
    return { ok: false, code: 'INVALID_INPUT', message: `${name} path contains characters outside letters, digits and . _ - / \\ : @ + ~ = , or space; refusing it` };
  }
  return { ok: true, path: p };
}

/**
 * The PRD path named by a TRD's `prd_reference:` frontmatter (or 'Based on PRD:' line).
 * Null when none is named. A path with shell metacharacters is returned as
 * {ok:false, code:'INVALID_INPUT'} by prdReferenceCheck, and as null here.
 */
function prdReferenceFromTrd(trdText) {
  const r = prdReferenceCheck(trdText);
  return r.ok ? r.path : null;
}

/** Like prdReferenceFromTrd, but says why: {ok:true, path|null} or {ok:false, code, message}. */
function prdReferenceCheck(trdText) {
  if (!isString(trdText)) return { ok: true, path: null };
  const m = /^prd_reference:\s*["']?([^\s"']+)["']?\s*$/m.exec(trdText)
    || /^Based on PRD:\s*(\S+)\s*$/m.exec(trdText);
  if (!m) return { ok: true, path: null };
  return validatePathArg('PRD reference', m[1]);
}

/**
 * Derive the report tag for a PRD/TRD pair. The tag is the shared stem.
 * Mismatch gives TAG_MISMATCH naming both stems; a path with no valid stem gives
 * INVALID_INPUT. Nothing is written here; callers must not write on ok:false.
 */
function deriveTag(prdPath, trdPath) {
  const prdStem = stemOf(prdPath, 'PRD');
  const trdStem = stemOf(trdPath, 'TRD');
  if (!prdStem || !trdStem) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: `cannot derive a tag: PRD stem=${prdStem || 'invalid'} (${prdPath}), TRD stem=${trdStem || 'invalid'} (${trdPath})`,
    };
  }
  if (prdStem !== trdStem) {
    return {
      ok: false,
      code: 'TAG_MISMATCH',
      prdStem,
      trdStem,
      message: `PRD stem "${prdStem}" and TRD stem "${trdStem}" differ; no report written`,
    };
  }
  return { ok: true, tag: trdStem, prdStem, trdStem };
}

/**
 * Report path for a validated tag: <root>/docs/reports/<tag>-lifecycle-report.md.
 * Refuses (PATH_ESCAPE / INVALID_INPUT) anything that would leave docs/reports.
 */
function reportPathFor(root, tag) {
  const v = validateTag(tag);
  if (!v.ok) return v;
  if (!isString(root)) return { ok: false, code: 'INVALID_INPUT', message: 'root is required' };
  const dir = path.resolve(root, REPORTS_DIR);
  const target = path.resolve(dir, `${tag}-lifecycle-report.md`);
  if (path.dirname(target) !== dir) {
    return { ok: false, code: 'PATH_ESCAPE', message: 'report path escapes docs/reports' };
  }
  return { ok: true, reportPath: target };
}

/** Validate one phase-span mark {phase, event, ref?}; ok:true carries the clean values. */
function validateMark(mark) {
  const m = mark && typeof mark === 'object' ? mark : {};
  if (!PHASES.includes(m.phase)) {
    return { ok: false, code: 'INVALID_INPUT', message: `phase must be one of ${PHASES.join(', ')}` };
  }
  if (!EVENTS.includes(m.event)) {
    return { ok: false, code: 'INVALID_INPUT', message: `event must be one of ${EVENTS.join(', ')}` };
  }
  const r = validateRef(m.ref);
  if (!r.ok) return r;
  return { ok: true, phase: m.phase, event: m.event, ref: r.ref };
}

/** A session id as readUsage accepts it: file-name safe, never a path. */
function validateSessionId(id) {
  return typeof id === 'string' && id.length <= 128 && /^[A-Za-z0-9._-]+$/.test(id) && !/^\.+$/.test(id);
}

/** The session id this process runs under, from the environment (the same names the toolchain confirm gate reads), or null. */
function resolveSessionId(env) {
  const e = env || {};
  for (const k of ['ENSEMBLE_SESSION_ID', 'CLAUDE_SESSION_ID', 'CLAUDE_CODE_SESSION_ID']) if (validateSessionId(e[k])) return e[k];
  return null;
}

const MAX_RUN_SESSIONS = 50;

/**
 * The run's own sessions, from its marks. `complete` is true only when the figure keyed to them is the run's whole spend:
 * every mark names a valid session, the Plan runs of the run index (which write no marks) name theirs, the lookup of those
 * runs did not fail, and there are at most MAX_RUN_SESSIONS of them. Otherwise `ids` is still the valid ones,
 * `complete` is false and `reason` says why, and the caller prices every session and labels the cost instead of showing a
 * figure that may be too low as measured.
 */
function sessionKeying(entries, planRuns, planLookupFailed) {
  const ids = [];
  let unmarked = 0;
  let invalid = 0;
  const list = Array.isArray(entries) ? entries.filter(e => e && typeof e === 'object') : [];
  for (const e of list) {
    if (e.sessionId === undefined || e.sessionId === null) { unmarked += 1; continue; }
    if (!validateSessionId(e.sessionId)) { invalid += 1; continue; }
    if (!ids.includes(e.sessionId)) ids.push(e.sessionId);
  }
  // The Plan run found in the run index writes no marks. Its sessions count as the run's own only when the record names
  // them (sessionIds, sessionId or session_id); a run that does not leaves Plan spend outside the keyed set.
  let planUnkeyed = 0;
  for (const run of Array.isArray(planRuns) ? planRuns : []) {
    const named = [].concat(run && run.sessionIds, run && run.sessionId, run && run.session_id).filter(v => v !== undefined && v !== null);
    const good = named.filter(validateSessionId);
    if (good.length === 0 || good.length !== named.length) planUnkeyed += 1;
    for (const id of good) if (!ids.includes(id)) ids.push(id);
  }
  const capped = ids.length > MAX_RUN_SESSIONS;
  let reason = null;
  if (list.length === 0 || ids.length === 0) reason = 'no mark records a session id';
  else if (unmarked > 0) reason = `${unmarked} mark(s) record no session id`;
  else if (invalid > 0) reason = `${invalid} mark(s) record an unusable session id`;
  else if (planLookupFailed) reason = 'the Plan run lookup failed, so its sessions are unknown';
  else if (planUnkeyed > 0) reason = `${planUnkeyed} Plan run(s) from the run index record no session id`;
  else if (capped) reason = `the marks name more than ${MAX_RUN_SESSIONS} sessions`;
  return { ids: capped ? ids.slice(0, MAX_RUN_SESSIONS) : ids, complete: reason === null, reason };
}

/** The distinct valid session ids the ledger marks recorded, in first-seen order, capped. */
function sessionIdsOf(entries) {
  return sessionKeying(entries).ids;
}

/** Ledger path for a validated tag: <root>/.ensemble/state/lifecycle/<tag>.jsonl. */
function ledgerPathFor(root, tag) {
  const v = validateTag(tag);
  if (!v.ok) return v;
  if (!isString(root)) return { ok: false, code: 'INVALID_INPUT', message: 'root is required' };
  const dir = path.resolve(root, LEDGER_DIR);
  const target = path.resolve(dir, `${tag}.jsonl`);
  if (path.dirname(target) !== dir) {
    return { ok: false, code: 'PATH_ESCAPE', message: 'ledger path escapes .ensemble/state/lifecycle' };
  }
  return { ok: true, ledgerPath: target, ledgerDir: dir };
}

/**
 * Read the phase definitions (the activities counted in each phase) from the shipped
 * config. Identical for every report: no per-feature input is accepted. Returns
 * {ok:true, phases:[{id, activities[]}]} in the fixed lifecycle order.
 */
function readPhaseDefinitions(configPath = DEFAULT_CONFIG_PATH, projectPhases) {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) {
    return { ok: false, code: 'CONFIG_ERROR', message: `cannot read lifecycle report config: ${e.message}` };
  }
  const check = (list, where) => {
    const ids = list.map(p => p && p.id);
    const okShape = ids.length === PHASES.length && PHASES.every((id, i) => ids[i] === id)
      && list.every(p => Array.isArray(p.activities) && p.activities.length > 0 && p.activities.every(isString));
    return okShape ? null : { ok: false, code: 'CONFIG_ERROR', message: `${where} must define ${PHASES.join(', ')} in order, each with a non-empty activities list` };
  };
  const list = cfg && Array.isArray(cfg.phases) ? cfg.phases : [];
  const bad = check(list, 'config');
  if (bad) return bad;
  // A project override replaces the descriptive grouping (the activities each phase covers); the phase ids stay fixed.
  let use = list;
  if (projectPhases !== undefined) {
    if (!Array.isArray(projectPhases)) return { ok: false, code: 'CONFIG_ERROR', message: 'project config phases must be a list' };
    const badp = check(projectPhases, 'project config phases');
    if (badp) return badp;
    use = projectPhases;
  }
  return { ok: true, phases: use.map(p => ({ id: p.id, activities: p.activities.slice() })) };
}

/**
 * The per-project override file <root>/.ensemble/lifecycle-report.json, for the one non-price setting:
 * `phases` (the activities each phase covers, same shape as the shipped config). Prices are read by
 * lifecycle-usage-sources. An `idleThresholdSec` left in an older file is ignored: silence inside a span
 * is active time (owner decision 3 of #640).
 * Returns {ok:true, phases?} or {ok:false, code:'CONFIG_ERROR', message}. A missing file is fine.
 */
function readProjectSettings(root) {
  const out = { ok: true };
  if (!isString(root)) return out;
  const file = path.join(root, '.ensemble', 'lifecycle-report.json');
  if (!fs.existsSync(file)) return out;
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { ok: false, code: 'CONFIG_ERROR', message: `cannot read project lifecycle report config: ${e.message}` };
  }
  if (!cfg || typeof cfg !== 'object') return out;
  if (cfg.phases !== undefined) out.phases = cfg.phases;
  return out;
}

const UNKNOWN = 'unknown';
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function toMs(ts) {
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : NaN;
  if (!isString(ts) || !ISO_TS.test(ts)) return NaN;
  // Reject impossible calendar/clock values (2026-02-30, hour 24) that Date.parse would roll over.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(ts);
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  const sec = m[6] === undefined ? undefined : Number(m[6]);
  const cal = new Date(Date.UTC(y, mo - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== mo - 1 || cal.getUTCDate() !== d) return NaN;
  if (h > 23 || mi > 59 || (sec !== undefined && sec > 59)) return NaN;
  return Date.parse(ts);
}

function unknownTime(reason) {
  return { elapsedSec: UNKNOWN, activeSec: UNKNOWN, gaps: [], reason };
}

/**
 * Pair a phase's ledger entries into closed segments. A start pairs with the next end that
 * carries the SAME ref (parallel build tracks each mark with their own task id, so the ledger
 * reads start,start,end,end); marks with no ref pair in ledger order among themselves. Within
 * one ref, entries are taken in ledger order. A trailing start with no later mark of its ref
 * (still open), an end with no start of its ref, or an unparseable timestamp make the phase
 * unknown. Two starts in a row for one ref mean the first attempt was interrupted (crashed,
 * parked, retried): it is recorded in `interrupted` ({startMs,endMs} = its start to the retry's
 * start), does not make the phase unknown, and the retry decides the outcome (AC-004-2).
 * Overlapping segments are merged by computeTime, so parallel tracks are never double counted.
 * Returns {ok:true, segments:[{startMs,endMs}], interrupted:[...]} or {ok:false, reason}.
 */
function segmentsFromEntries(entries, phase) {
  const list = (Array.isArray(entries) ? entries : []).filter(e => e && e.phase === phase);
  if (list.length === 0) return { ok: false, reason: `no ${phase} start or end record` };
  const segments = [];
  const interrupted = [];
  const open = new Map(); // ref ('' when none) -> start ms of the unclosed start
  for (const e of list) {
    const ms = toMs(e.ts);
    if (!Number.isFinite(ms) || !EVENTS.includes(e.event)) return { ok: false, reason: `${phase} has an unreadable record` };
    const key = isString(e.ref) ? e.ref : '';
    if (e.event === 'start') {
      if (open.has(key)) interrupted.push({ startMs: open.get(key), endMs: Math.max(open.get(key), ms) });
      open.set(key, ms);
    } else {
      if (!open.has(key)) return { ok: false, reason: `${phase} has an end with no start` };
      segments.push({ startMs: open.get(key), endMs: ms });
      open.delete(key);
    }
  }
  if (open.size > 0) return { ok: false, reason: `${phase} has a start with no end` };
  return { ok: true, segments, interrupted };
}

/**
 * Elapsed (wall-clock) and active time, in seconds, for closed segments.
 *  - elapsed: this phase's own span, first start (including an interrupted attempt) to last end, so it
 *    includes every gap. Spans of different phases can overlap, so they are not summed (see buildPhaseReport).
 *  - active: the time inside the phase's start/end spans. Everything inside a span counts as active, however
 *    long the model was silent (a long wait for a test run or a review is work in progress; owner decision 3 of
 *    #640). Only a gap BETWEEN spans is removed: the time between one segment's end and the next segment's start
 *    (paused, parked for failure, resumed later), and an interrupted attempt before a retry.
 *  Every removed gap is listed in `gaps` ({startMs,endMs,seconds,kind}) so none is silent.
 * A negative delta (end before start) is clamped to 0, as run-trace.js does.
 */
function computeTime(segments, options = {}) {
  const segs = (Array.isArray(segments) ? segments : []).map(s => ({ startMs: toMs(s && s.startMs), endMs: toMs(s && s.endMs) }));
  if (segs.length === 0 || segs.some(s => !Number.isFinite(s.startMs) || !Number.isFinite(s.endMs))) {
    return unknownTime('missing start or end record');
  }
  // Clamp negative deltas, then merge overlapping segments so shared time is counted once.
  const ordered = [];
  segs.map(s => ({ startMs: s.startMs, endMs: Math.max(s.startMs, s.endMs) }))
    .sort((a, b) => a.startMs - b.startMs)
    .forEach(s => {
      const prev = ordered[ordered.length - 1];
      if (prev && s.startMs <= prev.endMs) prev.endMs = Math.max(prev.endMs, s.endMs);
      else ordered.push(s);
    });
  let first = ordered[0].startMs;
  const last = ordered[ordered.length - 1].endMs;
  // An interrupted attempt that began before the first completed segment is part of the phase's elapsed time.
  const lead = (Array.isArray(options.interrupted) ? options.interrupted : [])
    .map(x => ({ startMs: toMs(x && x.startMs), endMs: toMs(x && x.endMs) }))
    .filter(x => Number.isFinite(x.startMs) && Number.isFinite(x.endMs) && x.startMs < first);
  const leadStart = lead.length > 0 ? Math.min(...lead.map(x => x.startMs)) : null;
  if (leadStart !== null) first = leadStart;
  const elapsedMs = last - first; // >= 0: merged segments are clamped and sorted

  const gaps = [];
  let activeMs = 0;
  ordered.forEach((s, i) => {
    activeMs += s.endMs - s.startMs; // clamped to >= start when merging; silence inside a span is active
    if (i > 0) {
      const prevEnd = ordered[i - 1].endMs;
      const d = s.startMs - prevEnd;
      if (d > 0) gaps.push({ startMs: prevEnd, endMs: s.startMs, seconds: d / 1000, kind: 'parked' });
    }
  });
  if (leadStart !== null) gaps.push({ startMs: leadStart, endMs: ordered[0].startMs, seconds: (ordered[0].startMs - leadStart) / 1000, kind: 'interrupted' });
  gaps.sort((a, b) => a.startMs - b.startMs);
  // Merged, clamped segments keep activeMs <= elapsedMs; the min is a cheap safety bound.
  const activeSec = Math.min(activeMs, elapsedMs) / 1000;
  return { elapsedSec: elapsedMs / 1000, activeSec, gaps };
}

/** Time for one phase from ledger entries. Unknown (both figures) when the record is incomplete. */
function phaseTime(entries, phase, options = {}) {
  const seg = segmentsFromEntries(entries, phase);
  if (!seg.ok) return unknownTime(seg.reason);
  return { ...computeTime(seg.segments, { ...options, interrupted: seg.interrupted }), interruptedAttempts: seg.interrupted.length };
}

/**
 * Find every run whose indexed artifacts include the pair's PRD or TRD path, through an
 * injected reader: reader(path) -> the run-index-cli `resolve-by-artifact` result
 * ({ok:true, run:<record|null>}); a bare record or null is also accepted. Runs are
 * de-duplicated by runId. Never throws: a failing lookup is recorded in `errors`.
 */
function lookupRuns(pair, reader) {
  const paths = [pair && pair.prdPath, pair && pair.trdPath].filter(isString);
  const runs = [];
  const errors = [];
  for (const p of paths) {
    let res;
    try {
      res = typeof reader === 'function' ? reader(p) : null;
    } catch (e) {
      errors.push({ path: p, message: String(e && e.message) });
      continue;
    }
    if (res && res.ok === false) { errors.push({ path: p, message: res.message || res.code || 'lookup failed' }); continue; }
    // {ok:true} with no run key means no run; a bare record (no ok key) is also accepted.
    const run = res && res.ok === true ? (res.run || null) : (res && res.run !== undefined ? res.run : res);
    if (run && typeof run === 'object' && !isString(run.runId)) { errors.push({ path: p, message: 'run record has no runId' }); continue; }
    if (run && typeof run !== 'object') { errors.push({ path: p, message: 'run lookup returned a non-object' }); continue; }
    if (run && typeof run === 'object' && isString(run.runId) && !runs.some(r => r.runId === run.runId)) runs.push(run);
  }
  return { runIds: runs.map(r => r.runId), runs, errors };
}

/** Plan window of one run: run creation to its `beads_plan` artifact. Null when either is missing. */
function planSegmentFromRun(run) {
  // A re-planned run may carry several beads_plan artifacts: the latest recordedAt closes the window.
  const plans = run && Array.isArray(run.artifacts)
    ? run.artifacts.filter(a => a && (a.producingStage === 'beads_plan' || a.type === 'beads_plan')) : [];
  const startMs = toMs(run && run.createdAt);
  const planEnds = plans.map(a => toMs(a.recordedAt)).filter(Number.isFinite);
  const endMs = planEnds.length > 0 ? Math.max(...planEnds) : NaN;
  return Number.isFinite(startMs) && Number.isFinite(endMs) ? { startMs, endMs } : null;
}

/**
 * Plan time for a pair. Runs found through the reader win (window = creation to beads_plan
 * artifact, one segment per run); with no usable run, Plan marks in the ledger are used;
 * otherwise unknown. Always returns the run ids found.
 */
function planTime(pair, reader, entries, options = {}) {
  const found = lookupRuns(pair, reader);
  const segments = found.runs.map(planSegmentFromRun).filter(Boolean);
  const skippedRunIds = found.runs.filter(r => !planSegmentFromRun(r)).map(r => r.runId);
  let time;
  let source;
  if (segments.length > 0) {
    time = computeTime(segments, options);
    source = 'run-index';
  } else {
    time = phaseTime(entries, 'Plan', options);
    source = time.elapsedSec === UNKNOWN ? 'none' : 'marks';
  }
  let planSegments = segments;
  let interrupted = [];
  if (source !== 'run-index') {
    const seg = segmentsFromEntries(entries, 'Plan');
    planSegments = seg.ok ? seg.segments : [];
    interrupted = seg.ok ? seg.interrupted : [];
  }
  return { ...time, source, segments: planSegments, interrupted, runIds: found.runIds, skippedRunIds, lookupErrors: found.errors };
}

/**
 * The time window that can hold this pair's usage: every ledger mark plus the Plan run windows.
 * Returns {startMs, endMs} or null when nothing dates the work (then no transcript is filtered out).
 */
function usageWindow(entries, pair, reader) {
  const times = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const ms = toMs(e && e.ts);
    if (Number.isFinite(ms)) times.push(ms);
  }
  if (typeof reader === 'function') {
    for (const run of lookupRuns(pair || {}, reader).runs) {
      const sg = planSegmentFromRun(run);
      if (sg) times.push(sg.startMs, sg.endMs);
      else {
        const c = toMs(run && run.createdAt);
        if (Number.isFinite(c)) times.push(c);
      }
    }
  }
  return times.length === 0 ? null : { startMs: Math.min(...times), endMs: Math.max(...times) };
}

const NO_ACTIVITY = 'no recorded activity';
const HAND_RUN_PLAN_REASON = 'no new-feature run records this pair and no Plan marks were written; a pair authored by hand has neither (see the guide, Pairs authored by hand)';

/**
 * Attribute usage records to phase spans. `spans` is [{phase, startMs, endMs}]. A record
 * counts once, in the earliest-started span that covers its timestamp (ties go to the
 * earlier phase in PHASES order). A record no span covers, or whose timestamp cannot be
 * read, is `unattributed`. A record covered by spans of more than one phase is still assigned to the earliest-started
 * one and is counted in `ambiguous[phase]`. Returns {byPhase: {phase: records[]}, unattributed: records[], ambiguous: {phase: n}}.
 */
function attributeUsage(records, spans) {
  const order = p => { const i = PHASES.indexOf(p); return i < 0 ? PHASES.length : i; };
  const sorted = (Array.isArray(spans) ? spans : [])
    .filter(sp => sp && Number.isFinite(sp.startMs) && Number.isFinite(sp.endMs))
    .sort((a, b) => a.startMs - b.startMs || order(a.phase) - order(b.phase));
  const byPhase = {};
  const ambiguous = {};
  for (const ph of PHASES) { byPhase[ph] = []; ambiguous[ph] = 0; }
  const unattributed = [];
  for (const r of Array.isArray(records) ? records : []) {
    const t = toMs(r && r.ts);
    const covering = Number.isFinite(t) ? sorted.filter(sp => t >= sp.startMs && t <= sp.endMs) : [];
    const span = covering[0];
    if (span) {
      (byPhase[span.phase] = byPhase[span.phase] || []).push(r);
      // Spans of different phases overlap (parallel tracks): nothing in a usage record says which track made it, so the
      // record is assigned by the rule above and counted here, so the report can say the split is not exact.
      // Spans that only touch at one instant (one track: Implement ends as Test starts) are not parallel tracks.
      const overlapsMore = o => o.phase !== span.phase && Math.min(o.endMs, span.endMs) - Math.max(o.startMs, span.startMs) > 0;
      if (covering.some(overlapsMore)) ambiguous[span.phase] = (ambiguous[span.phase] || 0) + 1;
    } else unattributed.push(r);
  }
  return { byPhase, unattributed, ambiguous };
}

function sumKnown(phases, pick) {
  const known = phases.filter(p => pick(p) !== null);
  return { known, missing: phases.filter(p => pick(p) === null).map(p => p.phase), total: known.reduce((a, p) => a + pick(p), 0) };
}

/**
 * Phase figures and totals. input:
 *   entries     ledger entries ({phase,event,ts})
 *   pair        {prdPath, trdPath} for the Plan run lookup
 *   runReader   see lookupRuns (optional)
 *   usage       readUsage result ({ok, records, skippedLines} or {ok:false, reason})
 *   priceList   loadPriceList result
 *   priceUsage  optional pricing function (default: lifecycle-usage-sources.priceUsage)
 *   options     (none used now; kept for callers)
 * Every phase is present. A phase with no span is marked `no recorded activity` and its
 * time and cost are unknown (never zero). Usage that falls outside every span is `unattributed`; it is
 * part of the total cost and shown on its own line (owner decision 4 of #640).
 */
function buildPhaseReport(input = {}) {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const options = input.options || {};
  const priceFn = input.priceUsage || require('./lifecycle-usage-sources').priceUsage;
  let usage = input.usage || { ok: false, status: 'unavailable', reason: 'no usage source' };
  // A read keyed to recorded sessions, where some recorded session has no transcript, is missing that session's spend: the
  // figure would be too low and look measured. Whoever read it could not widen it (CLI: the time budget was spent), so
  // the cost is unknown with that reason, never a partial figure.
  if (usage.ok && Array.isArray(usage.missingSessions) && usage.missingSessions.length > 0) {
    usage = { ok: false, status: 'partial', reason: `usage source partial: ${usage.missingSessions.length} recorded session(s) have no transcript, so the cost of this run's own sessions is incomplete`, skippedLines: usage.skippedLines || 0, skippedFiles: usage.skippedFiles || 0 };
  }
  const records = usage.ok ? usage.records || [] : [];

  const plan = planTime(input.pair || {}, input.runReader, entries, options);
  const segmentsOf = {};
  const interruptedOf = {};
  const reasonOf = {};
  for (const ph of PHASES) {
    if (ph === 'Plan') {
      segmentsOf[ph] = plan.segments;
      interruptedOf[ph] = plan.interrupted || [];
      reasonOf[ph] = plan.reason;
      // Issue #636: no run, no failed lookup and no Plan mark is what a pair authored by hand looks like. Say so,
      // and say what to do, instead of a bare "no record". Any other reason (an open start, a failed lookup) keeps its own.
      if (plan.source === 'none' && plan.runIds.length === 0 && plan.skippedRunIds.length === 0 && plan.lookupErrors.length === 0
        && plan.reason === `no Plan start or end record`) reasonOf[ph] = HAND_RUN_PLAN_REASON;
    } else {
      const seg = segmentsFromEntries(entries, ph);
      segmentsOf[ph] = seg.ok ? seg.segments : [];
      interruptedOf[ph] = seg.ok ? seg.interrupted : [];
      reasonOf[ph] = seg.ok ? null : seg.reason;
    }
  }
  const spans = [];
  for (const ph of PHASES) for (const sg of segmentsOf[ph] || []) spans.push({ phase: ph, startMs: sg.startMs, endMs: sg.endMs });
  const att = attributeUsage(records, spans);

  const unavailableCost = () => ({ label: 'unknown', currency: 'USD', usd: null, reason: usage.reason || 'usage unavailable', models: [] });
  const phases = PHASES.map(ph => {
    const segs = segmentsOf[ph] || [];
    const mine = att.byPhase[ph] || [];
    const hasEntries = entries.some(e => e && e.phase === ph);
    let time;
    if (segs.length > 0) time = computeTime(segs, { ...options, interrupted: interruptedOf[ph] });
    else time = unknownTime(reasonOf[ph] || `no ${ph} start or end record`);
    const cost = usage.ok ? priceFn(mine, input.priceList) : unavailableCost();
    const status = segs.length === 0 && !hasEntries && !(ph === 'Plan' && plan.runIds.length > 0) ? NO_ACTIVITY
      : segs.length === 0 ? 'unknown' : 'recorded';
    return {
      phase: ph,
      status,
      elapsedSec: time.elapsedSec,
      activeSec: time.activeSec,
      gaps: time.gaps,
      cost,
      usageRecords: mine.length,
      ambiguousRecords: att.ambiguous[ph] || 0,
      interruptedAttempts: (interruptedOf[ph] || []).length,
      ...(time.reason ? { reason: time.reason } : {}),
    };
  });

  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const tElapsed = sumKnown(phases, p => num(p.elapsedSec));
  // Total elapsed is the wall-clock window: earliest start to latest end across all known phases. Phase
  // spans can overlap (Implement and Test alternate per task), so summing them would exceed wall-clock time.
  const marks = [];
  for (const ph of PHASES) {
    if (!phases.find(p => p.phase === ph && num(p.elapsedSec) !== null)) continue;
    for (const sg of segmentsOf[ph] || []) marks.push(sg.startMs, Math.max(sg.startMs, sg.endMs));
    for (const it of interruptedOf[ph] || []) marks.push(it.startMs);
  }
  const wallSec = marks.length > 0 ? (Math.max(...marks) - Math.min(...marks)) / 1000 : null;
  const tActive = sumKnown(phases, p => num(p.activeSec));
  const tCost = sumKnown(phases, p => (p.cost.label === 'measured' ? num(p.cost.usd) : null));
  // #640 decision 4: usage outside every phase span is part of the real spend, so the total includes it (and the report
  // still shows it on its own line). It is left out of the total only when it cannot be priced, and the total says so.
  const unattributedCost = !usage.ok ? unavailableCost()
    : att.unattributed.length === 0 ? { label: 'measured', currency: 'USD', usd: 0 }
      : priceFn(att.unattributed, input.priceList);
  const unattributedUsd = unattributedCost.label === 'measured' ? num(unattributedCost.usd) : null;
  const unattributedLeftOut = att.unattributed.length > 0 && unattributedUsd === null;
  const costTotal = tCost.total + (unattributedUsd !== null ? unattributedUsd : 0);
  const costKnown = tCost.known.length > 0 || (unattributedUsd !== null && att.unattributed.length > 0);
  for (const p of phases) {
    p.share = {
      active: num(p.activeSec) !== null && tActive.total > 0 ? p.activeSec / tActive.total : null,
      cost: num(p.cost.label === 'measured' ? p.cost.usd : null) !== null && costTotal > 0 ? p.cost.usd / costTotal : null,
    };
  }
  // Active time of different phases sums correctly unless parallel tracks overlap; never report more than wall-clock.
  const activeClamped = wallSec !== null && tActive.known.length > 0 && tActive.total > wallSec;
  const totals = {
    elapsedSec: wallSec !== null ? wallSec : UNKNOWN,
    activeSec: tActive.known.length > 0 ? (activeClamped ? wallSec : tActive.total) : UNKNOWN,
    activeClamped,
    time: { partial: tElapsed.missing.length > 0, phasesKnown: tElapsed.known.length, phasesUnknown: tElapsed.missing.length, missingPhases: tElapsed.missing },
    cost: {
      label: !costKnown ? 'unknown' : tCost.missing.length > 0 || unattributedLeftOut ? 'partial' : 'measured',
      currency: 'USD',
      usd: costKnown ? costTotal : null,
      // A total built from any phase that includes other sessions' usage includes it too.
      ...(phases.some(p => p.cost && p.cost.label === 'measured' && p.cost.note === 'includes other sessions') ? { note: 'includes other sessions' } : {}),
      partial: tCost.missing.length > 0 || unattributedLeftOut,
      excludesUnattributed: unattributedLeftOut,
      includesUnattributedUsd: unattributedUsd !== null ? unattributedUsd : 0,
      includesOtherSessions: usage.ok && usage.scope === 'all-sessions',
      phasesKnown: tCost.known.length,
      phasesUnknown: tCost.missing.length,
      missingPhases: tCost.missing,
    },
  };
  const unattributed = {
    records: att.unattributed.length,
    cost: unattributedCost,
  };
  return {
    phases,
    totals,
    unattributed,
    usage: { ok: Boolean(usage.ok), status: usage.ok ? 'available' : usage.status || 'unavailable', reason: usage.reason || null, records: records.length, skippedLines: usage.skippedLines || 0, skippedFiles: usage.skippedFiles || 0, filteredFiles: usage.filteredFiles || 0, scope: usage.ok ? (usage.scope || 'all-sessions') : null, scopeReason: usage.ok && usage.scopeReason ? usage.scopeReason : null, sessions: usage.ok && Array.isArray(usage.sessions) ? usage.sessions.length : 0 },
    plan: { source: plan.source, runIds: plan.runIds, skippedRunIds: plan.skippedRunIds, lookupErrors: plan.lookupErrors },
  };
}

/**
 * Default reader: runs `run-index-cli.js resolve-by-artifact` for one path and returns its
 * parsed JSON. `exec(file, args, input)` is injectable (default child_process.execFileSync).
 */
function makeRunIndexReader(projectRoot, exec, timeoutMs = 15000) {
  const run = exec || ((file, args, input) => require('child_process').execFileSync(file, args, { input, encoding: 'utf8', timeout: typeof timeoutMs === 'function' ? timeoutMs() : timeoutMs, maxBuffer: 4 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] }));
  const cli = path.join(__dirname, 'run-index-cli.js');
  return artifactPath => {
    try {
      return JSON.parse(run(process.execPath, [cli, 'resolve-by-artifact'], JSON.stringify({ projectRoot, path: artifactPath })));
    } catch (e) {
      // The CLI exits non-zero with a JSON {ok:false, code, message} on stdout; keep that detail.
      try {
        const body = JSON.parse(String(e && e.stdout));
        if (body && body.ok === false) return body;
      } catch (_ignored) { /* not JSON: fall through */ }
      throw e;
    }
  };
}

// ---- Rendering and writing (TRD-006) -------------------------------------------------

function r3(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : UNKNOWN; }
function usdFigure(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null; }
function pct(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 10 : null; }
/** One line of plain text: no newlines or markup-breaking control characters, bounded length. */
function oneLine(v, max = 300) {
  // eslint-disable-next-line no-control-regex
  const t = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}...` : t;
}
function costFigure(c) {
  const cost = c || {};
  return (cost.label === 'measured' || cost.label === 'partial') && typeof cost.usd === 'number' && Number.isFinite(cost.usd)
    ? { label: cost.label, currency: 'USD', usd: usdFigure(cost.usd), ...(cost.note === 'includes other sessions' ? { note: cost.note } : {}) }
    : { label: 'unknown', currency: 'USD', usd: null, reason: oneLine(cost.reason || (cost.label === 'measured' ? 'priced figure is not a finite number' : 'unavailable')), models: (cost.models || []).map(m => oneLine(m, 120)) };
}
/** A report path as written in the report: relative to the project root, never an absolute path or home directory. */
function reportPath(p, root) {
  const raw = String(p === undefined || p === null ? '' : p);
  if (!path.isAbsolute(raw) && !/^[A-Za-z]:[\\/]/.test(raw)) return raw.replace(/\\/g, '/');
  if (isString(root)) {
    const rel = path.relative(path.resolve(root), raw);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return path.basename(raw.replace(/\\/g, '/'));
}
/** Replace every absolute path in free text (an error message can name the node binary or a home directory). */
function stripAbsolutePaths(text) {
  return String(text === undefined || text === null ? '' : text).replace(/(^|[\s('"=:])(?:\/|[A-Za-z]:[\\/])[^\s'")]*/g, '$1<path>');
}
function docId(p) { return oneLine(path.basename(String(p || '').replace(/\\/g, '/')).replace(/\.md$/i, ''), 200); }

/**
 * The phase definitions a report carries: the caller's (input.definitions, as returned by
 * readPhaseDefinitions) or the shipped config. They are identical for every report. A
 * missing or unreadable config throws, so a report is never written without definitions.
 */
function definitionsFor(input) {
  const given = input && input.definitions;
  const d = given && given.ok ? given : readPhaseDefinitions();
  if (!d.ok) throw new Error(d.message);
  return d.phases;
}

/**
 * The figures of a report in the plain shape both the frontmatter and the body are made
 * from, so they cannot disagree. Seconds are rounded to milliseconds, USD to 4 decimals,
 * shares to a percent with one decimal.
 */
function figuresOf(input) {
  const i = input || {};
  const defs = definitionsFor(i);
  const activitiesOf = id => ((defs.find(d => d.id === id) || {}).activities || []).map(a => oneLine(a, 200));
  const rep = i.report || {};
  const pair = i.pair || {};
  const usage = rep.usage || {};
  return {
    tag: i.tag,
    prd: { id: docId(pair.prdPath), path: oneLine(reportPath(pair.prdPath, i.root), 400) },
    trd: { id: docId(pair.trdPath), path: oneLine(reportPath(pair.trdPath, i.root), 400) },
    generatedAt: new Date(i.generatedAt || Date.now()).toISOString(),
    priceListDate: i.priceListDate ? oneLine(i.priceListDate, 40) : UNKNOWN,
    runs: ((rep.plan && rep.plan.runIds) || []).map(r => oneLine(r, 120)),
    lookupErrors: ((rep.plan && rep.plan.lookupErrors) || []).map(e => oneLine(`${reportPath(e && e.path, i.root)}: ${stripAbsolutePaths(e && e.message)}`, 300)),
    phases: (rep.phases || []).map(p => ({
      phase: p.phase,
      activities: activitiesOf(p.phase),
      status: p.status,
      elapsedSec: r3(p.elapsedSec),
      activeSec: r3(p.activeSec),
      idleGaps: (p.gaps || []).map(g => ({ kind: g.kind, seconds: r3(g.seconds) })),
      cost: costFigure(p.cost),
      usageRecords: p.usageRecords || 0,
      ambiguousRecords: p.ambiguousRecords || 0,
      interruptedAttempts: p.interruptedAttempts || 0,
      activeSharePct: pct(p.share && p.share.active),
      costSharePct: pct(p.share && p.share.cost),
      ...(p.reason ? { reason: oneLine(p.reason) } : {}),
    })),
    totals: {
      elapsedSec: r3(rep.totals && rep.totals.elapsedSec),
      activeSec: r3(rep.totals && rep.totals.activeSec),
      activeClamped: Boolean(rep.totals && rep.totals.activeClamped),
      time: { ...(rep.totals && rep.totals.time), missingPhases: ((rep.totals && rep.totals.time && rep.totals.time.missingPhases) || []).slice() },
      cost: {
        ...costFigure({ label: rep.totals && rep.totals.cost && rep.totals.cost.label, usd: rep.totals && rep.totals.cost && rep.totals.cost.usd, note: rep.totals && rep.totals.cost && rep.totals.cost.note, reason: 'no phase cost is known' }),
        partial: Boolean(rep.totals && rep.totals.cost && rep.totals.cost.partial),
        excludesUnattributed: Boolean(rep.totals && rep.totals.cost && rep.totals.cost.excludesUnattributed),
        includesUnattributedUsd: usdFigure(rep.totals && rep.totals.cost && rep.totals.cost.includesUnattributedUsd) || 0,
        includesOtherSessions: Boolean(rep.totals && rep.totals.cost && rep.totals.cost.includesOtherSessions),
        missingPhases: ((rep.totals && rep.totals.cost && rep.totals.cost.missingPhases) || []).slice(),
      },
    },
    unattributed: { records: (rep.unattributed && rep.unattributed.records) || 0, cost: costFigure(rep.unattributed && rep.unattributed.cost) },
    usage: {
      status: usage.status || 'unavailable',
      reason: usage.reason ? oneLine(usage.reason) : null,
      records: usage.records || 0,
      skippedLines: usage.skippedLines || 0,
      skippedFiles: usage.skippedFiles || 0,
      scope: usage.scope === 'run-sessions' || usage.scope === 'all-sessions' ? usage.scope : 'unknown',
      scopeReason: usage.scopeReason ? oneLine(usage.scopeReason, 200) : null,
      sessions: usage.sessions || 0,
    },
    usage_sources: usageSourcesFigure(i.usageSources),
    locationsChecked: Number.isInteger(i.locations && i.locations.checked) ? i.locations.checked : 0,
    locationNotes: ((i.locations && i.locations.notes) || []).map(n => oneLine(n, 200)),
    ...(i.override !== undefined ? { override: overrideFigure(i.override) } : {}),
  };
}

/** Each usage source as read or not read, with its reason; the body and the frontmatter are both made from this. */
function usageSourcesFigure(list) {
  return (Array.isArray(list) ? list : []).filter(x => x && typeof x === 'object').map(x => ({
    runtime: oneLine(x.runtime || '(unnamed source)', 80),
    status: x.status === 'read' ? 'read' : 'not-read',
    reason: x.reason ? oneLine(x.reason, 200) : null,
    ...(x.attribution === 'shared' ? { attribution: 'shared' } : {}),
  }));
}

/** The override figure; a malformed marker throws rather than silently dropping the statement. */
function overrideFigure(o) {
  const v = validateOverride(o);
  if (!v.ok) throw new Error(`invalid close override: ${v.message}`);
  return { verdict: 'INCOMPLETE', overridden: true, gapCount: o.gapCount };
}

/**
 * Validate the close-override marker: undefined (none) or exactly { verdict: 'INCOMPLETE', gapCount }
 * with gapCount a non-negative integer. Anything else is INVALID_INPUT.
 */
function validateOverride(o) {
  if (o === undefined) return { ok: true };
  if (o === null || typeof o !== 'object' || Array.isArray(o) || o.verdict !== 'INCOMPLETE'
    || !Number.isInteger(o.gapCount) || o.gapCount < 0) {
    return { ok: false, code: 'INVALID_INPUT', message: "override must be { verdict: 'INCOMPLETE', gapCount: <non-negative integer> }" };
  }
  return { ok: true };
}

function yamlScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  return JSON.stringify(v); // JSON strings and booleans are valid YAML
}

/** Serialize plain data as block YAML. Strings are JSON-quoted, so no value can break the frontmatter. */
function toYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value.map(item => {
      if (item && typeof item === 'object') {
        const inner = toYaml(item, indent + 2).split('\n');
        inner[0] = `${pad}- ${inner[0].slice(indent + 2)}`;
        return inner.join('\n');
      }
      return `${pad}- ${yamlScalar(item)}`;
    }).join('\n');
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return `${pad}{}`;
    return keys.map(k => {
      const v = value[k];
      if (v && typeof v === 'object' && (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0)) return `${pad}${k}:\n${toYaml(v, indent + 2)}`;
      return `${pad}${k}: ${v && typeof v === 'object' ? (Array.isArray(v) ? '[]' : '{}') : yamlScalar(v)}`;
    }).join('\n');
  }
  return `${pad}${yamlScalar(value)}`;
}

function fmtDuration(sec) {
  if (typeof sec !== 'number') return UNKNOWN;
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m ${String(rest).padStart(2, '0')}s` : m > 0 ? `${m}m ${String(rest).padStart(2, '0')}s` : `${rest}s`;
}
function fmtSeconds(sec) { return typeof sec === 'number' ? `${sec} s (${fmtDuration(sec)})` : UNKNOWN; }
function fmtCost(c) {
  if (c.usd === null || c.usd === undefined) {
    const models = c.models && c.models.length > 0 ? `; models: ${c.models.join(', ')}` : '';
    return `unknown${c.reason ? ` (${c.reason}${models})` : ''}`;
  }
  return `${c.usd} USD (${c.label}${c.note ? `; ${c.note}` : ''})`;
}
function fmtPct(v) { return v === null || v === undefined ? 'unknown' : `${v} %`; }

/**
 * Render the lifecycle report: YAML frontmatter holding every figure in machine-readable
 * form, then the body with the same figures and units. Headings are fixed and in a fixed
 * order: Close override (only when the close overrode an INCOMPLETE verdict; emitted first),
 * Plan, Implement, Test, Verification, Totals, Unattributed usage, Usage source, Notes.
 * Only figures, ids, paths and short reasons are written; no transcript text can reach here.
 */
function renderReport(input) {
  const f = figuresOf(input);
  const out = [];
  out.push('---', toYaml({ lifecycleReport: 1, ...f }), '---', '');
  out.push(`# Lifecycle time and cost report: ${f.tag}`, '');
  out.push(`- PRD: ${f.prd.id} (${f.prd.path})`);
  out.push(`- TRD: ${f.trd.id} (${f.trd.path})`);
  out.push(`- Generated: ${f.generatedAt}`);
  out.push(`- Runs counted: ${f.runs.length > 0 ? f.runs.join(', ') : 'none found'}`);
  out.push(`- Price list date: ${f.priceListDate}`, '');
  if (f.override) {
    out.push('## Close override', '');
    out.push(`- Verdict: ${f.override.verdict}`);
    out.push('- Close: overridden');
    out.push(`- Gap count: ${f.override.gapCount}`, '');
  }
  const t0 = f.totals;
  for (const p of f.phases) {
    out.push(`## ${p.phase}`, '');
    out.push(`- Definition: ${p.activities.length > 0 ? p.activities.join('; ') : 'none'}`);
    out.push(`- Status: ${p.status}`);
    out.push(`- Elapsed: ${fmtSeconds(p.elapsedSec)}${typeof p.elapsedSec === 'number' ? ' (own span; spans of different phases can overlap)' : ''}`);
    out.push(`- Active: ${fmtSeconds(p.activeSec)}`);
    out.push(`- Cost: ${fmtCost(p.cost)}${t0.cost.includesOtherSessions && p.cost.usd !== null ? ' (includes other sessions)' : ''}`);
    out.push(`- Usage records: ${p.usageRecords}${p.ambiguousRecords > 0 ? ` (${p.ambiguousRecords} fell in overlapping spans of other phases; the phase split is not exact)` : ''}`);
    out.push(`- Share of active time: ${fmtPct(p.activeSharePct)}`);
    out.push(`- Interrupted attempts: ${p.interruptedAttempts}`);
    out.push(`- Share of cost: ${fmtPct(p.costSharePct)}`);
    out.push(`- Idle gaps removed: ${p.idleGaps.length === 0 ? 'none' : p.idleGaps.map(g => `${g.kind} ${g.seconds} s`).join(', ')}`);
    if (p.reason) out.push(`- Reason: ${p.reason}`);
    out.push('');
  }
  const t = f.totals;
  out.push('## Totals', '');
  out.push(`- Elapsed: ${fmtSeconds(t.elapsedSec)} (wall-clock, earliest start to latest end)${t.time.partial ? ` (partial: ${t.time.missingPhases.join(', ')} left out)` : ''}`);
  out.push(`- Active: ${fmtSeconds(t.activeSec)}${t.time.partial ? ` (partial: ${t.time.missingPhases.join(', ')} left out)` : ''}`);
  out.push(`- Cost: ${fmtCost(t.cost)}${t.cost.usd !== null && t.cost.includesOtherSessions ? ' (includes other sessions)' : ''}${t.cost.partial && t.cost.missingPhases.length > 0 ? ` (partial: ${t.cost.missingPhases.join(', ')} left out)` : ''}`);
  if (f.unattributed.records > 0 && !t.cost.excludesUnattributed) out.push(`- Cost includes unattributed usage: yes (${t.cost.includesUnattributedUsd} USD, shown on its own line below)`);
  out.push(`- Cost excludes unattributed usage: ${t.cost.excludesUnattributed ? 'yes' : 'no'}`, '');
  out.push('## Unattributed usage', '');
  out.push(`- Records: ${f.unattributed.records}`);
  out.push(`- Cost: ${fmtCost(f.unattributed.cost)}`, '');
  out.push('## Usage source', '');
  out.push(`- Status: ${f.usage.status}${f.usage.reason ? ` (${f.usage.reason})` : ''}`);
  out.push(`- Sessions: ${f.usage.scope === 'run-sessions' ? `only this run's own ${f.usage.sessions} session(s), as recorded on its marks` : f.usage.scope === 'all-sessions' ? `every session in the project window (${f.usage.scopeReason || 'the run has no recorded session ids'}), so the cost includes other sessions` : 'unknown'}`);
  out.push(`- Records read: ${f.usage.records}`);
  out.push(`- Transcript lines skipped: ${f.usage.skippedLines}`);
  out.push(`- Transcript files skipped: ${f.usage.skippedFiles}`, '');
  out.push('## Usage sources', '');
  if (f.usage_sources.length === 0) out.push('- none reported');
  for (const x of f.usage_sources) out.push(`- ${x.runtime}: ${x.status === 'read' ? 'read' : 'not read'}${x.reason ? ` (${x.reason})` : ''}${x.attribution === 'shared' ? ' (includes other sessions)' : ''}`);
  out.push(`- Locations checked: ${f.locationsChecked}`, '');
  out.push('## Notes', '');
  out.push('- Cost is computed from recorded token counts and the price list dated above; it is a measured figure, not a bill.');
  out.push('- Cache-creation tokens are all priced at the 5-minute cache-write rate; 1-hour cache writes are not distinguished in the transcripts, so a measured cost can understate real spend.');
  out.push('- Total elapsed is the wall-clock window, not the sum of phase spans: Implement and Test can alternate, so their spans overlap. Shares use active time.');
  for (const p of f.phases) if (p.interruptedAttempts > 0) out.push(`- ${p.phase}: ${p.interruptedAttempts} interrupted attempt(s) (started, never ended, then retried); an interrupted attempt is not counted as active time.`);
  if (t.activeClamped) out.push('- Total active time was limited to the wall-clock window because phase segments overlap.');
  out.push('- unknown means the figure could not be measured; it is never shown as zero.');
  if (f.usage.skippedLines > 0) out.push(`- ${f.usage.skippedLines} transcript line(s) could not be read and were skipped.`);
  if (f.usage.skippedFiles > 0) out.push(`- ${f.usage.skippedFiles} transcript file(s) that can overlap the work could not be read and were skipped; cost is unknown for that reason.`);
  for (const n of f.locationNotes) out.push(`- ${n}.`);
  if (f.usage_sources.some(x => x.status !== 'read')) out.push('- A runtime listed as not read has unknown cost, never zero.');
  for (const e of f.lookupErrors) out.push(`- Plan run lookup failed (${e}); Plan time may come from marks or be unknown.`);
  if (t.cost.excludesUnattributed) out.push('- The cost total excludes usage that fell outside every phase span because it could not be priced (see Unattributed usage).');
  if (t.cost.includesOtherSessions) out.push(`- The run's sessions could not all be identified (${f.usage.scopeReason || 'no recorded session ids'}), so every session in the project window was priced: the cost includes other sessions and can be too high.`);
  for (const p of f.phases) if (p.ambiguousRecords > 0) out.push(`- ${p.phase}: ${p.ambiguousRecords} usage record(s) fell in spans of more than one phase (parallel tracks) and were assigned to the earliest-started span; the split between phases is not exact, the total is.`);
  const missing = Array.isArray(input && input.missingMarks) ? input.missingMarks.filter(ph => WORK_PHASES.includes(ph)) : [];
  if (missing.length > 0) out.push(`- Mark check: ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no recorded marks although the pair completed. The engine writes these marks around its own dispatches (implement delegate, verify, review-criteria) and the build skills write the rest, so this run skipped them; the figures for ${missing.length === 1 ? 'that phase are' : 'those phases are'} unknown, not zero.`);
  const refs = Array.isArray(input && input.missingRefMarks) ? input.missingRefMarks : [];
  if (refs.length > 0) out.push(`- Mark check: ${refs.length} expected dispatch(es) have no completed span (a start and an end for the same ref): ${refs.map(r => `${r.phase} ${r.ref}`).join(', ')}. Their time is not in the figures above.`);
  out.push('');
  return out.join('\n');
}

/**
 * The expected refs (`{ phase: [ref, ...] }`) that have no completed span in the ledger: a `start` and a later `end`
 * with the same ref in that phase. Unlike a per-phase check, one bead with marks does not hide another without.
 * @returns {{phase: string, ref: string}[]}
 */
function missingRefMarks(entries, expected) {
  const out = [];
  for (const phase of WORK_PHASES) {
    for (const ref of (expected && Array.isArray(expected[phase]) ? expected[phase] : [])) {
      let started = false;
      let done = false;
      for (const e of entries) {
        if (!e || e.phase !== phase || e.ref !== ref) continue;
        if (e.event === 'start') started = true;
        else if (e.event === 'end' && started) done = true;
      }
      if (!done) out.push({ phase, ref });
    }
  }
  return out;
}

/**
 * Write `content` as <root>/docs/reports/<tag>-lifecycle-report.md, replacing the same file
 * on a second generation. Only that one file is created or replaced; the directory must
 * resolve inside the root (a symlinked docs/reports pointing elsewhere is PATH_ESCAPE).
 * The write is atomic (temp file in the same directory, then rename).
 */
function writeReport(root, tag, content) {
  const p = reportPathFor(root, tag);
  if (!p.ok) return p;
  if (typeof content !== 'string' || content.length === 0) return { ok: false, code: 'INVALID_INPUT', message: 'report content is empty' };
  const dir = path.dirname(p.reportPath);
  const tmp = path.join(dir, `.${tag}-lifecycle-report.${process.pid}.tmp`);
  try {
    const realRoot = fs.realpathSync(path.resolve(root));
    // Check the deepest existing ancestor BEFORE creating anything, so a symlinked docs/ cannot make us create dirs outside the root.
    let anc = dir;
    while (!fs.existsSync(anc)) anc = path.dirname(anc);
    const realAnc = fs.realpathSync(anc);
    if (realAnc !== realRoot && !realAnc.startsWith(realRoot + path.sep)) return { ok: false, code: 'PATH_ESCAPE', message: 'docs/reports resolves outside the project root' };
    fs.mkdirSync(dir, { recursive: true });
    const realDir = fs.realpathSync(dir);
    if (realDir !== path.join(realRoot, REPORTS_DIR)) return { ok: false, code: 'PATH_ESCAPE', message: 'docs/reports resolves outside the project root' };
    try {
      if (fs.lstatSync(p.reportPath).isSymbolicLink()) return { ok: false, code: 'PATH_ESCAPE', message: 'report path is a symbolic link' };
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try {
      fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      fs.unlinkSync(tmp); // a stale or planted entry: remove the name itself (never its target), retry once
      fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
    }
    fs.renameSync(tmp, p.reportPath);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_ignored) { /* nothing to remove */ }
    return { ok: false, code: 'REPORT_UNWRITABLE', message: `cannot write the lifecycle report: ${e.code || e.message}` };
  }
  return { ok: true, reportPath: p.reportPath };
}

/** The phases whose marks are expected for a completed pair (Plan time can also come from the run index). */
const WORK_PHASES = Object.freeze(['Implement', 'Test', 'Verification']);

module.exports = {
  WORK_PHASES,
  missingRefMarks,
  figuresOf,
  toYaml,
  renderReport,
  validateOverride,
  writeReport,
  NO_ACTIVITY,
  attributeUsage,
  buildPhaseReport,
  makeRunIndexReader,
  UNKNOWN,
  segmentsFromEntries,
  computeTime,
  phaseTime,
  lookupRuns,
  usageWindow,
  planSegmentFromRun,
  planTime,
  PHASES,
  EVENTS,
  DEFAULT_CONFIG_PATH,
  validateMark,
  validateSessionId,
  resolveSessionId,
  sessionIdsOf,
  sessionKeying,
  ledgerPathFor,
  readPhaseDefinitions,
  readProjectSettings,
  TAG_PATTERN,
  REF_PATTERN,
  isValidTag,
  isValidRef,
  validateTag,
  validateRef,
  stemOf,
  prdReferenceFromTrd,
  prdReferenceCheck,
  isSafePath,
  validatePathArg,
  deriveTag,
  reportPathFor,
};
