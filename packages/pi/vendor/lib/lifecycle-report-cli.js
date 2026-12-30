#!/usr/bin/env node
'use strict';

/**
 * lifecycle-report-cli.js -- CLI over the lifecycle time and cost report.
 *
 * Usage: node lifecycle-report-cli.js generate --trd <path> [--prd <path>] [--root <dir>] [--session-dir <dir>]
 *          [--override-incomplete [--gap-count <n>]] [--expect 'Implement=bd-1,bd-2;Verification=bd-1']
 *          The PRD is resolved from the TRD's own prd_reference by default; --prd is for explicit use only
 *          and must never be filled from TRD/PRD text.
 *          `generate` builds and writes <root>/docs/reports/<tag>-lifecycle-report.md and prints
 *          {ok:true, reportPath, unknownPhases, missingMarks, missingRefMarks} or {ok:false, code, message}; exit 0 / 1, never throws.
 *        node lifecycle-report-cli.js mark --tag <tag> --phase <Plan|Implement|Test|Verification>
 *          --event <start|end> [--ref <id>] [--root <dir>]
 *
 * `mark` appends one JSON line {phase,event,ref,ts[,sessionId]} (sessionId: the session the mark was written from, when
 * the environment names one) to
 * <root>/.ensemble/state/lifecycle/<tag>.jsonl. Output is exactly one JSON object per
 * call: {ok:true, ledgerPath, entry} or {ok:false, code, message}. It never throws and
 * writes nothing when any input is invalid.
 */

const fs = require('fs');
const path = require('path');
const lr = require('./lifecycle-report');
const us = require('./lifecycle-usage-sources');
const loc = require('./lifecycle-session-locations');

// The whole command is bounded (10 s for an ordinary pair): each run lookup is capped well below that.
const RUN_LOOKUP_TIMEOUT_MS = 3000;
// One overall deadline for `generate` (REQ-013): the run lookups and the transcript read share it.
const GENERATE_BUDGET_MS = 10000;

function readLedger(ledgerPath) {
  let text;
  try { text = fs.readFileSync(ledgerPath, 'utf8'); } catch (e) { return []; }
  const entries = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object') entries.push(o);
    } catch (e) { /* a torn ledger line is skipped */ }
  }
  return entries;
}

const CLAUDE = 'Claude Code';

/**
 * Read every usage location through the source registry inside the shared budget (REQ-001, REQ-009).
 * Returns { usage, sources, locations:{checked, notes} }. `usage` is the readUsage-shaped result the report
 * engine prices: a location with transcripts that cannot be read in full, or that the budget never reached, makes the
 * whole figure unknown, never partial. A location that simply holds no transcripts (a worktree never used with Claude
 * Code) is not a failure and adds nothing.
 * It never throws: a failing source or location is reported as not-read with a reason.
 */
function readCoverage({ a, root, win, remaining, budgetMs, deps, sessionIds }) {
  const winOpts = { windowStartMs: win ? win.startMs : undefined, windowEndMs: win ? win.endMs : undefined };
  const clockOpt = deps.clock ? { clock: deps.clock } : {};
  const budgetReason = `the ${budgetMs} ms generate time budget was exhausted before this location`;
  const notes = [];
  let dirs;
  let early = null;
  if (a.runtime && String(a.runtime).toLowerCase() !== 'claude') {
    // Only Claude Code usage is read; any other runtime named here has no usage source (the pre-registry behaviour).
    const u = us.readUsage({ runtime: a.runtime });
    return { usage: u, sources: [{ runtime: CLAUDE, status: 'not-read', reason: u.reason || 'no usage source for this runtime' }], locations: { checked: 0, notes } };
  }
  if (a['session-dir']) {
    dirs = [a['session-dir']];
  } else {
    const resolved = loc.resolveSessionLocations({ root, env: deps.env || process.env, home: deps.home, exec: deps.gitExec });
    if (!resolved.ok) early = resolved.message;
    else if (resolved.unusable) early = `${resolved.unusable} (${resolved.setting})`;
    dirs = early ? [] : resolved.locations.map(l => l.dir);
    if (resolved.notes) notes.push(...resolved.notes);
  }
  // The project's own location is always tried (so a missing one is named); other candidates only when they exist.
  const todo = dirs.filter((d, i) => i === 0 || fs.existsSync(d));
  const optsFor = dir => ({ sessionDir: dir, ...(sessionIds ? { sessionIds } : {}), ...winOpts, maxMs: Math.min(Math.max(remaining(), 0), 6000), ...clockOpt });
  const guard = fn => { try { return fn(); } catch (e) { return { ok: false, status: 'unavailable', reason: 'usage reader failed' }; } };

  // The first location goes through the whole registry (every source named); the rest are Claude Code locations.
  let others = [];
  let extra = [];
  const results = [];
  let unreached = 0;
  let checked = 0;
  const reached = todo.length > 0 && remaining() > 0;
  const first = us.readUsageSources({ readClaude: o => us.readUsage(o), ...(reached ? optsFor(todo[0]) : { ...winOpts, ...clockOpt }), ...(deps.sources ? { sources: deps.sources } : {}) });
  others = first.sources.filter(s => s.runtime !== CLAUDE);
  const firstClaude = first.results[CLAUDE];
  const claudeRecords = new Set(firstClaude && Array.isArray(firstClaude.records) ? firstClaude.records : []);
  extra = first.records.filter(r => !claudeRecords.has(r));
  if (early) results.push({ ok: false, status: 'unavailable', reason: early });
  else if (todo.length === 0) results.push({ ok: false, status: 'unavailable', reason: 'session directory not found' });
  else if (!reached) unreached += todo.length;
  else { checked += 1; results.push(firstClaude || { ok: false, status: 'unavailable', reason: 'no verified usage record for Claude Code' }); }
  for (const dir of todo.slice(1)) {
    if (remaining() <= 0) { unreached += 1; continue; }
    checked += 1;
    results.push(guard(() => us.readUsage({ ...optsFor(dir), runtime: 'claude' })));
  }
  if (unreached > 0) notes.push(`${unreached} location(s) not reached: ${budgetReason}`);

  const sum = k => results.reduce((n, c) => n + (c[k] || 0), 0);
  const counters = { skippedLines: sum('skippedLines'), skippedFiles: sum('skippedFiles'), filteredFiles: sum('filteredFiles') };
  const partial = unreached > 0 ? `usage source partial: ${budgetReason}` : (results.find(c => c.status === 'partial') || {}).reason;
  // Which of the run's own sessions had a transcript in any checked location (a session is missing only if none holds it).
  const scopeOf = () => {
    const found = [...new Set(results.flatMap(c => (Array.isArray(c.sessions) ? c.sessions : [])))];
    return sessionIds
      ? { scope: 'run-sessions', sessions: found, missingSessions: sessionIds.filter(id => !found.includes(id)) }
      : { scope: 'all-sessions', sessions: found };
  };
  let usage;
  let claude;
  if (partial) {
    usage = { ok: false, status: 'partial', reason: partial, ...counters };
    claude = { runtime: CLAUDE, status: 'not-read', reason: partial };
  } else if (results.some(c => c.ok)) {
    // A request that two locations both hold (a transcript copied or resumed across checkouts) is priced once.
    const seen = new Set();
    const merged = results.filter(c => c.ok).flatMap(c => c.records).filter(r => {
      if (!r.requestKey) return true;
      if (seen.has(r.requestKey)) return false;
      seen.add(r.requestKey);
      return true;
    });
    usage = { ok: true, records: [...merged, ...extra], ...counters, ...scopeOf() };
    claude = { runtime: CLAUDE, status: 'read' };
  } else {
    const f = results[0] || { status: 'unavailable', reason: 'session directory not found' };
    // N is the number of candidate locations resolved (the project's own plus each worktree), as the TRD words it.
    const reason = dirs.length > 1 ? loc.noRecordsReason(dirs.length) : f.reason;
    usage = extra.length > 0 ? { ok: true, records: extra, ...counters, ...scopeOf() } : { ok: false, status: f.status || 'unavailable', reason, ...counters, ...(sessionIds ? scopeOf() : {}) };
    claude = { runtime: CLAUDE, status: 'not-read', reason };
  }
  return { usage, sources: [claude, ...others], locations: { checked, notes } };
}

/** `Phase=ref,ref;Phase=ref` -> `{ Phase: [ref, ...] }`; anything malformed is ignored. */
function parseExpect(text) {
  const out = {};
  if (typeof text !== 'string') return out;
  for (const part of text.split(';')) {
    const [phase, list] = part.split('=');
    if (!phase || !list || !lr.WORK_PHASES.includes(phase.trim())) continue;
    out[phase.trim()] = list.split(',').map(r => r.trim()).filter(Boolean);
  }
  return out;
}

function generate(args, deps = {}) {
  let a = args || {};
  const now = deps.now || (() => new Date());
  if (typeof a.trd !== 'string' || !a.trd) {
    return { ok: false, code: 'INVALID_INPUT', message: 'generate requires --trd <path>' };
  }
  if (a.prd !== undefined) {
    const vp0 = lr.validatePathArg('PRD', a.prd);
    if (!vp0.ok) return vp0;
  }
  const vo = lr.validateOverride(a.override);
  if (!vo.ok) return vo;
  const vt = lr.validatePathArg('TRD', a.trd);
  if (!vt.ok) return vt;
  const root = a.root || process.cwd();
  const abs = p => path.resolve(root, p);
  try {
    if (!fs.statSync(abs(a.trd)).isFile()) throw new Error('not a file');
  } catch (e) {
    return { ok: false, code: 'FILE_NOT_FOUND', message: `TRD file not found: ${a.trd}` };
  }
  if (a.prd === undefined) {
    // The PRD path is read from the TRD here, never passed through a shell command line.
    let trdText;
    try { trdText = fs.readFileSync(abs(a.trd), 'utf8'); } catch (e) {
      return { ok: false, code: 'FILE_NOT_FOUND', message: `TRD file not found: ${a.trd}` };
    }
    const ref = lr.prdReferenceCheck(trdText);
    if (!ref.ok) return ref;
    if (!ref.path) return { ok: false, code: 'INVALID_INPUT', message: 'the TRD names no prd_reference; pass --prd <path> explicitly' };
    const candidates = [ref.path, path.join(path.dirname(a.trd), ref.path)];
    const found = candidates.find(c => { try { return fs.statSync(abs(c)).isFile(); } catch (e) { return false; } });
    a = Object.assign({}, a, { prd: found || ref.path });
  }
  if (typeof a.prd !== 'string' || !a.prd) {
    return { ok: false, code: 'INVALID_INPUT', message: '--prd needs a path' };
  }
  const vp = lr.validatePathArg('PRD', a.prd);
  if (!vp.ok) return vp;
  try {
    if (!fs.statSync(abs(a.prd)).isFile()) throw new Error('not a file');
  } catch (e) {
    return { ok: false, code: 'FILE_NOT_FOUND', message: `PRD file not found: ${a.prd}` };
  }
  const tag = lr.deriveTag(a.prd, a.trd);
  if (!tag.ok) return tag;
  const ledger = lr.ledgerPathFor(root, tag.tag);
  if (!ledger.ok) return ledger;
  const prices = us.loadPriceList({ root });
  if (!prices.ok) return prices;
  const project = lr.readProjectSettings(root);
  if (!project.ok) return project;
  const definitions = lr.readPhaseDefinitions(undefined, project.phases);
  if (!definitions.ok) return definitions;
  const entries = readLedger(ledger.ledgerPath);
  const clock = deps.clock || Date.now;
  const startedAt = clock();
  const budgetMs = Number.isFinite(deps.budgetMs) ? deps.budgetMs : GENERATE_BUDGET_MS;
  const remaining = () => budgetMs - (clock() - startedAt);
  const baseReader = deps.runReader
    || lr.makeRunIndexReader(root, deps.exec, () => Math.max(1, Math.min(RUN_LOOKUP_TIMEOUT_MS, remaining())));
  // The run lookup can start a process: ask once per path, whoever needs the answer, and remember a
  // failure as well as a success so a failing lookup is not repeated. A lookup that starts after the
  // deadline is not run and fails with that stated reason.
  const memo = new Map();
  const runReader = p => {
    if (!memo.has(p)) {
      try {
        if (remaining() <= 0) throw new Error(`generate time budget of ${budgetMs} ms exhausted before the run lookup`);
        memo.set(p, { value: baseReader(p) });
      } catch (e) { memo.set(p, { error: e }); }
    }
    const m = memo.get(p);
    if (m.error) throw m.error;
    return m.value;
  };
  const win = lr.usageWindow(entries, { prdPath: a.prd, trdPath: a.trd }, runReader);
  const left = remaining();
  const planLookup = lr.lookupRuns({ prdPath: a.prd, trdPath: a.trd }, runReader);
  const keying = lr.sessionKeying(entries, planLookup.runs, planLookup.errors.length > 0);
  const readOnce = keyed => readCoverage({ a, root, win, remaining, budgetMs, deps, ...(keyed ? { sessionIds: keying.ids } : {}) });
  let cover;
  let usage;
  if (left <= 0) {
    cover = readOnce(false);
    usage = { ok: false, status: 'partial', reason: `usage source partial: the ${budgetMs} ms generate time budget was exhausted before the transcript read`, skippedLines: 0, skippedFiles: 0 };
  } else {
    // Keyed to the run's own sessions only when the marks name all of them and every one has a transcript; otherwise a
    // figure keyed to some of them would be too low and still look measured, so price every session and say so.
    cover = readOnce(keying.complete);
    usage = cover.usage;
    let reason = keying.complete ? null : keying.reason;
    // ok:false too: when none of the recorded sessions has a transcript the keyed read fails, and every session is still priceable.
    if (usage.scope === 'run-sessions' && usage.missingSessions && usage.missingSessions.length > 0 && remaining() > 0) {
      reason = `${usage.missingSessions.length} recorded session(s) have no transcript`;
      cover = readOnce(false);
      usage = cover.usage;
    }
    if (usage.ok && usage.scope === 'all-sessions' && reason) usage = { ...usage, scopeReason: reason };
  }
  const report = lr.buildPhaseReport({
    entries,
    pair: { prdPath: a.prd, trdPath: a.trd },
    runReader,
    usage,
    priceList: prices,
  });
  // Issue #633: generate runs for a pair that completed, so a work phase with no mark at all means the marks were skipped.
  // This check is per phase: a bead or dispatch with no mark of its own is not detected by it while another one in the
  // same phase has a mark. When the caller passes the expected refs (`--expect`), `missingRefMarks` names each one
  // that has no completed span.
  const missingMarks = lr.WORK_PHASES.filter(ph => !entries.some(e => e && e.phase === ph));
  // `--expect 'Implement=bd-1,bd-2;Verification=bd-1'` (or `expectedRefs`): the dispatches that should have a completed span.
  const expected = a.expectedRefs || parseExpect(a.expect);
  const missingRefMarks = lr.missingRefMarks(entries, expected);
  const content = lr.renderReport({ root, tag: tag.tag, pair: { prdPath: a.prd, trdPath: a.trd }, generatedAt: now(), override: a.override, priceListDate: prices.date, report, definitions, usageSources: cover.sources, locations: cover.locations, missingMarks, missingRefMarks });
  const w = lr.writeReport(root, tag.tag, content);
  if (!w.ok) return w;
  return { ok: true, reportPath: w.reportPath, unknownPhases: report.phases.filter(p => p.elapsedSec === lr.UNKNOWN).map(p => p.phase), missingMarks, missingRefMarks };
}

function mark(args, deps = {}) {
  const now = deps.now || (() => new Date());
  const a = args || {};
  const t = lr.validateTag(a.tag);
  if (!t.ok) return t;
  const m = lr.validateMark(a);
  if (!m.ok) return m;
  const root = a.root || process.cwd();
  const p = lr.ledgerPathFor(root, t.tag);
  if (!p.ok) return p;
  const entry = { phase: m.phase, event: m.event, ref: m.ref === undefined ? null : m.ref, ts: now().toISOString() };
  // The session this mark was written from: the usage read keys to the run's own sessions, so it is recorded when known.
  const sessionId = lr.resolveSessionId(deps.env || process.env);
  if (sessionId) entry.sessionId = sessionId;
  try {
    const realRoot = fs.realpathSync(path.resolve(root));
    // Check the deepest existing ancestor BEFORE creating anything, so a symlinked .ensemble cannot send the ledger outside the root.
    let anc = p.ledgerDir;
    while (!fs.existsSync(anc)) anc = path.dirname(anc);
    const realAnc = fs.realpathSync(anc);
    if (realAnc !== realRoot && !realAnc.startsWith(realRoot + path.sep)) return { ok: false, code: 'PATH_ESCAPE', message: 'ledger directory resolves outside the project root' };
    fs.mkdirSync(p.ledgerDir, { recursive: true });
    if (fs.realpathSync(p.ledgerDir) !== path.join(realRoot, '.ensemble', 'state', 'lifecycle')) return { ok: false, code: 'PATH_ESCAPE', message: 'ledger directory resolves outside the project root' };
    try {
      if (fs.lstatSync(p.ledgerPath).isSymbolicLink()) return { ok: false, code: 'PATH_ESCAPE', message: 'ledger path is a symbolic link' };
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    fs.appendFileSync(p.ledgerPath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (e) {
    return { ok: false, code: 'LEDGER_UNWRITABLE', message: `cannot append to the lifecycle ledger: ${e.code || e.message}` };
  }
  return { ok: true, ledgerPath: p.ledgerPath, entry };
}

// Flags that take no value. Every other flag needs one.
const BOOLEAN_FLAGS = new Set(['--override-incomplete']);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    if (BOOLEAN_FLAGS.has(k)) {
      out[k.slice(2)] = true;
      continue;
    }
    // A flag needs a value that is not itself a flag: a missing or `--`-prefixed value is refused, never dropped.
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
      return { error: { ok: false, code: 'INVALID_INPUT', message: `${k} needs a value` } };
    }
    out[k.slice(2)] = argv[i + 1];
    i += 1;
  }
  return out;
}

// Turn --override-incomplete [--gap-count <n>] into the override marker generate expects.
function overrideFromFlags(parsed) {
  const { 'override-incomplete': flag, 'gap-count': gc, ...args } = parsed;
  const bad = message => ({ error: { ok: false, code: 'INVALID_INPUT', message } });
  if (gc !== undefined && !flag) return bad('--gap-count requires --override-incomplete');
  if (!flag) return { args };
  let gapCount = 0;
  if (gc !== undefined) {
    if (!/^\d+$/.test(gc) || !Number.isSafeInteger(Number(gc))) return bad('--gap-count must be a non-negative integer');
    gapCount = Number(gc);
  }
  return { args: { ...args, override: { verdict: 'INCOMPLETE', gapCount } } };
}

function run(argv, deps = {}) {
  const [cmd, ...rest] = argv;
  if (cmd === 'mark' || cmd === 'generate') {
    const parsed = parseArgs(rest);
    if (parsed.error) return parsed.error;
    if (cmd === 'mark') return mark(parsed, deps);
    const o = overrideFromFlags(parsed);
    if (o.error) return o.error;
    return generate(o.args, deps);
  }
  return { ok: false, code: 'INVALID_INPUT', message: 'unknown subcommand; expected: mark | generate' };
}

function main(argv = process.argv.slice(2), deps = {}) {
  let result;
  try {
    result = run(argv, deps);
  } catch (e) {
    result = { ok: false, code: 'INTERNAL', message: String(e && e.message) };
  }
  try {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (e) { /* a closed stdout must not turn into a throw; the exit code still reports the result */ }
  return result && result.ok ? 0 : 1;
}

module.exports = { mark, generate, run, main, parseArgs };

if (require.main === module) {
  process.exit(main());
}
