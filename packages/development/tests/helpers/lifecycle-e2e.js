'use strict';

/**
 * End-to-end harness for the lifecycle report (TRD-2026-e58625f1 TRD-003).
 *
 * Drives the real `implement close` through `main()` in a real git repository, with phase marks
 * written by the real `mark` function and session transcripts built by `lifecycle-transcripts.js`.
 * The transcript reader finds sessions under `os.homedir()`, so a run points `HOME` at a scratch
 * directory under `~/.omp/lifecycle-e2e/` for its duration and removes it afterwards, whatever happens.
 * The report text is read from disk, never from the verb's result. Nothing here computes a figure the
 * report is supposed to compute: parsing only splits the report text into its two renderings.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const { mark } = require('../../lib/lifecycle-report-cli');
const { deriveStatus } = require('../../lib/pr-review-status');
const { statePath, writeState } = require('../../lib/pr-review-state');
const { makeCtx, runMain } = require('./engine-run');
const { TAG, closeRepo } = require('./close-repo-fixture');
const { buildTranscriptDir } = require('./lifecycle-transcripts');

/** The home directory before any scratch swap: the scratch base never nests under a scratch home. */
const REAL_HOME = os.homedir();
const SCRATCH_BASE = path.join(REAL_HOME, '.omp', 'lifecycle-e2e');
const PHASES = ['Plan', 'Implement', 'Test', 'Verification'];
const DEFAULT_NOW = Math.floor(Date.UTC(2026, 2, 14, 12, 0, 0) / 1000);

function realOrSelf(p) {
  try { return fs.realpathSync(p); } catch { return p; }
}


// The operator's own home, read once at load. A scratch path under it is allowed even when that home is itself
// under the OS temp directory (a sandboxed runner points HOME there): the home is the operator's choice.
const HOME_AT_LOAD = os.homedir();
function underHome(abs) {
  const rel = path.relative(HOME_AT_LOAD, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Throws when `dir` is, or is under, the OS temp directory (wiped on reboot; never used for scratch) and not under the operator's home. */
function assertNotTemp(dir) {
  const abs = path.resolve(dir);
  if (underHome(abs)) return abs;
  for (const tmp of new Set([os.tmpdir(), realOrSelf(os.tmpdir()), '/tmp', '/private/tmp'])) {
    const rel = path.relative(tmp, abs);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error(`lifecycle-e2e: refusing a scratch path under the OS temp directory: ${abs}`);
    }
  }
  return abs;
}

/**
 * Run `fn(scratchHome)` with `HOME` pointing at a fresh scratch directory under `~/.omp/lifecycle-e2e/`.
 * `HOME` is restored and the directory removed even when `fn` throws or rejects. `opts.base` can name
 * another base directory (a path under the OS temp directory is refused).
 * @param {(home: string) => any} fn
 * @param {{base?: string}} [opts]
 */
function withScratchHome(fn, opts = {}) {
  const base = assertNotTemp(opts.base || SCRATCH_BASE);
  fs.mkdirSync(base, { recursive: true });
  const home = fs.mkdtempSync(path.join(base, 'home-'));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  // Under jest, process.env is a copy that the native os.homedir() never sees, so the lookup is swapped too.
  const savedHomedir = os.homedir;
  const restore = () => {
    os.homedir = savedHomedir;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  };
  let out;
  try {
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    os.homedir = () => home;
    out = fn(home);
  } catch (e) {
    restore();
    throw e;
  }
  if (out && typeof out.then === 'function') return out.then(v => { restore(); return v; }, e => { restore(); throw e; });
  restore();
  return out;
}

/** Claude Code's session directory for a project root, under the current `HOME`. */
function sessionDirFor(root) {
  return path.join(os.homedir(), '.claude', 'projects', path.resolve(root).replace(/[^A-Za-z0-9]/g, '-'));
}

const toIso = t => new Date(t);

/**
 * Write phase marks with the real `mark` function. `spans` is `[{phase, start, end, ref?}]`, start and end
 * as epoch milliseconds or ISO strings. Marks are appended in span order, start then end.
 */
function writeMarks(root, tag, spans) {
  const written = [];
  for (const sp of spans) {
    for (const event of ['start', 'end']) {
      const at = toIso(event === 'start' ? sp.start : sp.end);
      const r = mark({ tag, root, phase: sp.phase, event, ...(sp.ref ? { ref: sp.ref } : {}) }, { now: () => at });
      if (!r.ok) throw new Error(`writeMarks: ${r.code}: ${r.message}`);
      written.push(r.entry);
    }
  }
  return written;
}

/** Build transcripts in the session directory for `root`, under the current (scratch) `HOME`. */
function writeTranscripts(root, opts) {
  return buildTranscriptDir({ ...opts, dir: sessionDirFor(root) });
}

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();
}

/** A close repo with every build bead closed and a recorded completion review, so `implement close` is COMPLETE. */
function readyCloseRepo(opts) {
  const fx = closeRepo(opts);
  for (const issue of fx.tracker.issues()) if (issue.type !== 'epic') fx.tracker.setStatus(issue.id, 'closed');
  const sha = git(fx, ['rev-parse', 'HEAD']);
  const tree = git(fx, ['rev-parse', 'HEAD^{tree}']);
  const prId = `${fx.slug}-completion`;
  const status = deriveStatus({
    baseSha: sha,
    coverage: { gaps: [], status: 'complete' },
    findingCounts: { actionable: 0, awaitingDecision: 0, deferred: 0, total: 0 },
    headSha: sha,
    headTreeSha: tree,
    remotePhase: 'REMOTE_REVIEW_COMPLETE',
    reviewedHeadSha: sha,
    reviewedTreeSha: tree,
    roundsUsed: 0,
    tests: { command: 'npm test', exitCode: 0, passed: true },
  });
  const w = writeState(statePath(prId, fx.root), { ...status, headSha: sha, prId }, { cwd: fx.root });
  if (!w.ok) throw new Error(`readyCloseRepo: cannot record the review: ${JSON.stringify(w)}`);
  return fx;
}

/**
 * Run `implement close` through `main()` with the real registry, then read the report from disk.
 * @returns {{result: object, reportPath: string, exists: boolean, text: string|null}}
 */
function closeAndRead(fx, { args = [], now = DEFAULT_NOW, tag = TAG } = {}) {
  const ctx = makeCtx({ cwd: fx.root, env: fx.env, now });
  const result = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'close', fx.trdPath, ...args], ctx);
  const reportPath = path.join(fx.root, 'docs', 'reports', `${tag}-lifecycle-report.md`);
  const exists = fs.existsSync(reportPath);
  return { result, reportPath, exists, text: exists ? fs.readFileSync(reportPath, 'utf8') : null };
}

const NUM = String.raw`(-?\d+(?:\.\d+)?)`;

/** `120 s (2m)` -> {value: 120, unit: 's'}; `unknown` -> {value: null, unit: 's'}. */
function bodySeconds(line) {
  const m = new RegExp(String.raw`^- [A-Za-z ]+: ${NUM} s\b`).exec(line);
  return { value: m ? Number(m[1]) : null, unit: 's' };
}

/** `0.12 USD (measured)` -> {value: 0.12, unit: 'USD'}; `unknown (...)` -> {value: null, unit: 'USD'}. */
function bodyCost(line) {
  const m = new RegExp(String.raw`^- [A-Za-z ]+: ${NUM} USD\b`).exec(line);
  return { value: m ? Number(m[1]) : null, unit: 'USD' };
}

function sectionLines(text) {
  const sections = {};
  let current = null;
  for (const line of text.split('\n')) {
    const h = /^## (.+)$/.exec(line);
    if (h) { current = h[1]; sections[current] = []; continue; }
    if (current) sections[current].push(line);
  }
  return sections;
}

const pickLine = (lines, label) => (lines || []).find(l => l.startsWith(`- ${label}:`)) || '';

/**
 * Parse a report into the figures of its machine-readable block (`block`) and the same figures read
 * from its readable body (`body`). Seconds and USD carry their unit; `null` means "unknown".
 */
function readReportFigures(text) {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!fm) throw new Error('readReportFigures: no machine-readable block');
  const data = yaml.load(fm[1]);
  const sec = v => ({ value: typeof v === 'number' ? v : null, unit: 's' });
  const usd = c => ({ value: c && typeof c.usd === 'number' ? c.usd : null, unit: 'USD' });
  const block = { phases: {}, totals: {}, unattributed: {} };
  for (const p of data.phases) {
    block.phases[p.phase] = { elapsed: sec(p.elapsedSec), active: sec(p.activeSec), cost: usd(p.cost), usageRecords: p.usageRecords };
  }
  block.totals = { elapsed: sec(data.totals.elapsedSec), active: sec(data.totals.activeSec), cost: usd(data.totals.cost), excludesUnattributed: data.totals.cost.excludesUnattributed, includesUnattributedUsd: data.totals.cost.includesUnattributedUsd };
  block.unattributed = { records: data.unattributed.records, cost: usd(data.unattributed.cost) };
  block.usage = data.usage;

  const sections = sectionLines(text);
  const body = { phases: {}, totals: {}, unattributed: {} };
  for (const phase of PHASES) {
    const s = sections[phase];
    if (!s) continue;
    body.phases[phase] = {
      elapsed: bodySeconds(pickLine(s, 'Elapsed')),
      active: bodySeconds(pickLine(s, 'Active')),
      cost: bodyCost(pickLine(s, 'Cost')),
      usageRecords: Number((/(\d+)\s*$/.exec(pickLine(s, 'Usage records')) || [])[1]),
    };
  }
  const t = sections.Totals || [];
  body.totals = {
    elapsed: bodySeconds(pickLine(t, 'Elapsed')),
    active: bodySeconds(pickLine(t, 'Active')),
    cost: bodyCost(pickLine(t, 'Cost')),
    excludesUnattributed: /: yes$/.test(pickLine(t, 'Cost excludes unattributed usage')),
    // `Cost includes unattributed usage: yes (<n> USD, ...)` is printed only when some was added to the total; 0 otherwise.
    includesUnattributedUsd: Number((/\(([\d.]+) USD/.exec(pickLine(t, 'Cost includes unattributed usage')) || [])[1] || 0),
  };
  const u = sections['Unattributed usage'] || [];
  body.unattributed = {
    records: Number((/(\d+)\s*$/.exec(pickLine(u, 'Records')) || [])[1]),
    cost: bodyCost(pickLine(u, 'Cost')),
  };
  return { block, body, frontmatter: data };
}

/**
 * Price rates (USD per million tokens) that make every token count to the dollar: one token of each
 * kind costs a whole number of USD, so a single token missing from (or added to) a reported cost is a
 * difference far larger than the report's 4-decimal rounding.
 */
const UNIT_RATES = { input: 1e6, output: 2e6, cacheRead: 3e6, cacheWrite: 5e6 };
const PRICED_MODEL = 'claude-sonnet-4-5';

/** Write the project price override (read by the report generator) for `model` under `root`. */
function writePriceOverride(root, rates = UNIT_RATES, model = PRICED_MODEL) {
  const file = path.join(root, '.ensemble', 'lifecycle-report.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ priceList: { models: { [model]: rates } } }, null, 2)}\n`);
  return file;
}

const toMs = t => (typeof t === 'number' ? t : Date.parse(t));
const SPAN_ORDER = p => { const i = PHASES.indexOf(p); return i < 0 ? PHASES.length : i; };

/** Cost in USD of builder records `[{usage:{input_tokens,...}}]` at `rates` (USD per million tokens). */
function costOf(records, rates = UNIT_RATES) {
  let usd = 0;
  for (const r of records) {
    usd += (r.usage.input_tokens / 1e6) * rates.input
      + (r.usage.output_tokens / 1e6) * rates.output
      + (r.usage.cache_read_input_tokens / 1e6) * rates.cacheRead
      + (r.usage.cache_creation_input_tokens / 1e6) * rates.cacheWrite;
  }
  return usd;
}

/**
 * The figures a report must state, computed ONLY from the builder's own records and the marks' spans,
 * never read back from a report. `builds` is one or more `buildTranscriptDir` results; `spans` is the
 * `writeMarks` input. A record counts in the earliest-starting span that covers its timestamp
 * (inclusive); one no span covers is unattributed.
 * @returns {{phases: Object, totals: {elapsedSec:number, cost:number, includesUnattributedUsd:number}, unattributed: {records:number, cost:number}, records:number}}
 */
function expectedFigures({ builds, spans, rates = UNIT_RATES }) {
  const all = [].concat(builds).flatMap(b => [...b.byRequest.values()]);
  const order = spans.map(s => ({ phase: s.phase, start: toMs(s.start), end: toMs(s.end) }))
    .sort((a, b) => a.start - b.start || SPAN_ORDER(a.phase) - SPAN_ORDER(b.phase));
  const phases = {};
  for (const sp of order) phases[sp.phase] = { elapsedSec: (sp.end - sp.start) / 1000, mine: [] };
  const unattributed = [];
  for (const r of all) {
    const t = Date.parse(r.ts);
    const sp = order.find(s => t >= s.start && t <= s.end);
    if (sp) phases[sp.phase].mine.push(r);
    else unattributed.push(r);
  }
  const out = { phases: {}, records: all.length };
  let elapsed = 0;
  let cost = 0;
  for (const [phase, p] of Object.entries(phases)) {
    // A phase with no usage records states its cost as unknown (null), never as zero.
    const c = p.mine.length === 0 ? null : costOf(p.mine, rates);
    out.phases[phase] = { elapsedSec: p.elapsedSec, records: p.mine.length, cost: c };
    elapsed += p.elapsedSec;
    cost += c === null ? 0 : c;
  }
  out.unattributed = { records: unattributed.length, cost: unattributed.length === 0 ? 0 : costOf(unattributed, rates) };
  // Decision 4 of #640: usage outside every span is priced INTO the total (and shown on its own line); here every
  // record can be priced, so nothing is left out.
  out.totals = { elapsedSec: elapsed, cost: cost + out.unattributed.cost, includesUnattributedUsd: out.unattributed.cost };
  return out;
}

const USD_TOLERANCE = 1e-3;

/**
 * Compare a parsed report (`readReportFigures` result) with `expectedFigures` output. Returns a list of
 * human-readable mismatches, empty when every figure agrees; each phase's seconds and USD carry their
 * units. Both renderings (machine-readable block and readable body) are checked.
 */
function compareFigures(figures, expected, { tolerance = USD_TOLERANCE } = {}) {
  const bad = [];
  const num = (where, got, want, unit, tol) => {
    if (got.unit !== unit) bad.push(`${where}: unit ${got.unit} !== ${unit}`);
    if (want === null) { if (got.value !== null) bad.push(`${where}: reported ${got.value} ${unit}, expected unknown`); return; }
    if (typeof got.value !== 'number') bad.push(`${where}: reported ${got.value}, expected ${want} ${unit}`);
    else if (Math.abs(got.value - want) > tol) bad.push(`${where}: reported ${got.value} ${unit}, expected ${want} ${unit}`);
  };
  for (const [side, f] of [['block', figures.block], ['body', figures.body]]) {
    for (const [phase, want] of Object.entries(expected.phases)) {
      const got = f.phases[phase];
      if (!got) { bad.push(`${side}.${phase}: phase missing from the report`); continue; }
      num(`${side}.${phase}.elapsed`, got.elapsed, want.elapsedSec, 's', 0.0005);
      num(`${side}.${phase}.active`, got.active, want.elapsedSec, 's', 0.0005);
      num(`${side}.${phase}.cost`, got.cost, want.cost, 'USD', tolerance);
      if (got.usageRecords !== want.records) bad.push(`${side}.${phase}.usageRecords: reported ${got.usageRecords}, expected ${want.records}`);
    }
    num(`${side}.totals.elapsed`, f.totals.elapsed, expected.totals.elapsedSec, 's', 0.0005);
    num(`${side}.totals.cost`, f.totals.cost, expected.totals.cost, 'USD', tolerance * Math.max(1, Object.keys(expected.phases).length));
    if (f.unattributed.records !== expected.unattributed.records) bad.push(`${side}.unattributed.records: reported ${f.unattributed.records}, expected ${expected.unattributed.records}`);
    if (expected.unattributed.records > 0) num(`${side}.unattributed.cost`, f.unattributed.cost, expected.unattributed.cost, 'USD', tolerance);
    // Every record here is priceable, so nothing is left out of the total and the whole unattributed cost is in it.
    if (f.totals.excludesUnattributed !== false) bad.push(`${side}.totals.excludesUnattributed: reported ${f.totals.excludesUnattributed}, expected false`);
    if (typeof f.totals.includesUnattributedUsd !== 'number' || Math.abs(f.totals.includesUnattributedUsd - expected.totals.includesUnattributedUsd) > tolerance) bad.push(`${side}.totals.includesUnattributedUsd: reported ${f.totals.includesUnattributedUsd}, expected ${expected.totals.includesUnattributedUsd}`);
  }
  if (figures.block.usage.records !== expected.records) bad.push(`usage.records: reported ${figures.block.usage.records}, expected ${expected.records}`);
  return bad;
}

const STEP_MODULE = '../../lib/engine/lifecycle-report-step';
const CLI_MODULE = '../../lib/lifecycle-report-cli';
const USAGE_MODULE = '../../lib/lifecycle-usage-sources';
const VERDICT_FIELDS = ['VERDICT', 'OVERRIDDEN', 'REVIEW', 'MODE', 'EPIC_ID', 'TRD_SLUG', 'REPORT_PATH'];
const LIFECYCLE_FIELDS = ['LIFECYCLE_REPORT_PATH', 'COMMIT', 'HEAD_SHA'];

/**
 * Split a close result's data: the fields that carry the verdict (VERDICT, the gap list read from the
 * completion report at REPORT_PATH, OVERRIDDEN, REVIEW, MODE, ...) apart from the lifecycle fields
 * (MESSAGE's lifecycle lines, LIFECYCLE_REPORT_PATH, COMMIT, HEAD_SHA). The reason text has the commit id masked,
 * since each scenario repository has its own.
 */
function splitCloseData(data, root) {
  const verdict = {};
  for (const k of VERDICT_FIELDS) verdict[k] = data[k];
  verdict.REASON = typeof data.REASON === 'string' ? data.REASON.replace(/HEAD [0-9a-f]{7,40}/g, 'HEAD <sha>') : data.REASON;
  const reportFile = data.REPORT_PATH ? path.join(root, data.REPORT_PATH) : null;
  verdict.GAPS = reportFile && fs.existsSync(reportFile)
    ? fs.readFileSync(reportFile, 'utf8').split('\n').filter(l => /gap/i.test(l) || /^\s*[-*] .*(FAIL|MISSING|UNCOVERED)/i.test(l))
    : null;
  const lines = String(data.MESSAGE || '').split('\n');
  const lifecycle = { MESSAGE_LIFECYCLE: lines.slice(1) };
  for (const k of LIFECYCLE_FIELDS) lifecycle[k] = data[k];
  return { verdict, lifecycle, verdictMessage: lines[0] };
}

/**
 * Close `fx` with report generation in `mode`:
 *   real    the real `generateForClose`
 *   off     the step module is replaced by one that writes nothing and reports "generation disabled"
 *   throws  the real step runs and the report generator under it throws (the step's contract is to turn a
 *           generator failure into a failure line; a step that itself throws is not a case the close verb handles,
 *           it surfaces as INTERNAL_ERROR, so it is not what "generation that throws" means here)
 * `usageOptions` (any mode) is merged into every `readUsage` call, which is how a partial source is provoked at the
 * report path (`maxFileBytes`, `maxTotalBytes`, `maxMs`, `clock`).
 * Mocks are installed with `jest.doMock` inside `jest.isolateModules` BEFORE the engine is required (the
 * close verb requires the step when it loads), and unmocked and reset afterwards.
 * @returns {{result: object, reportPath: string, exists: boolean, text: string|null, verdict: object, lifecycle: object, verdictMessage: string, mode: string}}
 */
/* `envNonInteractive`: pre-confirm through ENSEMBLE_NON_INTERACTIVE=1 instead of the --non-interactive flag, which --override-incomplete needs. */
function closeWithGeneration(fx, mode, { args = [], now = DEFAULT_NOW, tag = TAG, envNonInteractive = false, usageOptions = null } = {}) {
  if (!['real', 'off', 'throws'].includes(mode)) throw new Error(`closeWithGeneration: unknown mode ${mode}`);
  let engine;
  if (mode === 'real' && !usageOptions) engine = require('./engine-run');
  else {
    // The step requires the report generator lazily, when the close runs, so the module registry must not hold
    // an unmocked copy of it (or of the usage reader): start from an empty one.
    jest.resetModules();
    jest.isolateModules(() => {
      if (usageOptions) {
        // Lower the read caps (or inject a clock) through readUsage's own options: the report path takes none.
        jest.doMock(USAGE_MODULE, () => {
          const actual = jest.requireActual(USAGE_MODULE);
          return { ...actual, readUsage: o => actual.readUsage({ ...o, ...usageOptions }) };
        });
      }
      if (mode === 'off') {
        jest.doMock(STEP_MODULE, () => ({
          DEFAULT_BUDGET_MS: 10000,
          generateForClose: () => ({ ok: false, message: 'generation disabled' }),
        }));
      } else if (mode === 'throws') {
        jest.doMock(CLI_MODULE, () => ({
          ...jest.requireActual(CLI_MODULE),
          generate: () => { throw new Error('generation exploded'); },
        }));
      }
      engine = require('./engine-run');
    });
  }
  try {
    const env = envNonInteractive ? { ...fx.env, ENSEMBLE_NON_INTERACTIVE: '1' } : fx.env;
    const globals = envNonInteractive ? ['--run-id', 'r1'] : ['--run-id', 'r1', '--non-interactive'];
    const ctx = engine.makeCtx({ cwd: fx.root, env, now });
    const result = engine.runMain([...globals, 'implement', 'close', fx.trdPath, ...args], ctx);
    const reportPath = path.join(fx.root, 'docs', 'reports', `${tag}-lifecycle-report.md`);
    const exists = fs.existsSync(reportPath);
    const split = result.envelope && result.envelope.data ? splitCloseData(result.envelope.data, fx.root) : { verdict: null, lifecycle: null, verdictMessage: null };
    return { result, reportPath, exists, text: exists ? fs.readFileSync(reportPath, 'utf8') : null, mode, ...split };
  } finally {
    if (mode !== 'real' || usageOptions) {
      jest.dontMock(USAGE_MODULE);
      jest.dontMock(STEP_MODULE);
      jest.dontMock(CLI_MODULE);
      jest.resetModules();
    }
  }
}

/**
 * True when mode 000 actually blocks reading for this user (false for root). Probed in the scratch base, never
 * under the OS temp directory.
 */
function modeZeroBlocksReads() {
  fs.mkdirSync(SCRATCH_BASE, { recursive: true });
  const probe = path.join(fs.mkdtempSync(path.join(SCRATCH_BASE, 'probe-')), 'f');
  try {
    fs.writeFileSync(probe, 'x');
    fs.chmodSync(probe, 0o000);
    try { fs.closeSync(fs.openSync(probe, 'r')); return false; } catch { return true; }
  } finally {
    fs.rmSync(path.dirname(probe), { recursive: true, force: true });
  }
}

const CHECKOUT_ROOT = path.resolve(__dirname, '..', '..', '..');

/**
 * The real repository this checkout belongs to (never a scenario repo). A snapshot copy that is not a git
 * checkout (the review's test baseline runs in one) falls back to the checkout directory itself.
 */
function realRepo() {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return CHECKOUT_ROOT;
  }
}

/** `git status --porcelain` of the real repository, as a sorted list of lines; null when it is not a git checkout. */
function realRepoStatus() {
  try {
    return execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: realRepo(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(Boolean).sort();
  } catch {
    return null;
  }
}

/** Report files present under the real repository's `docs/reports/`. */
function realReports() {
  const dir = path.join(realRepo(), 'docs', 'reports');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

/** Entries currently under the scratch base (`~/.omp/lifecycle-e2e/`). */
function scratchEntries(base = SCRATCH_BASE) {
  return fs.existsSync(base) ? fs.readdirSync(base).sort() : [];
}

module.exports = {
  DEFAULT_NOW,
  modeZeroBlocksReads,
  closeWithGeneration,
  splitCloseData,
  realRepo,
  realRepoStatus,
  realReports,
  scratchEntries,
  PRICED_MODEL,
  UNIT_RATES,
  compareFigures,
  costOf,
  expectedFigures,
  writePriceOverride,
  PHASES,
  REAL_HOME,
  SCRATCH_BASE,
  closeAndRead,
  readReportFigures,
  readyCloseRepo,
  sessionDirFor,
  withScratchHome,
  writeMarks,
  writeTranscripts,
};
