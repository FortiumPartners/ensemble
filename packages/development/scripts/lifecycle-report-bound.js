#!/usr/bin/env node
'use strict';

/**
 * lifecycle-report-bound.js -- measure the lifecycle report's 10 s generation bound on a large
 * transcript directory (TRD-2026-e58625f1 TRD-007, PRD REQ-004).
 *
 * Usage: node scripts/lifecycle-report-bound.js [--size-mb <n>] [--expect any|complete|partial]
 *          [--budget-ms <n>] [--scratch <dir>]
 *   With --size-mb: one directory of about that size. Without it: the full-size pair, a "complete"
 *   directory (COMPLETE_MB, below the 256 MB total read cap) and a "partial" directory (PARTIAL_MB,
 *   above it), so both outcomes are exercised. --expect is accepted only with --size-mb (it defaults to
 *   `any`); the pair always expects one complete and one partial, and a partial may stop on either read cap.
 *
 * Each directory is built from streamed synthetic transcripts (tests/helpers/lifecycle-transcripts.js),
 * the real CLI (lib/lifecycle-report-cli.js generate) runs as a child process with process start
 * included in the measured time, one JSON line is printed per directory
 * {label, sizeBytes, files, elapsedMs, budgetMs, usageStatus, reason, bound, expect, ok}, and the
 * directory is removed. Exit 0 when every check passes, 1 when a time, expectation or run fails.
 * Scratch lives under ~/.omp/lifecycle-bound/; a path under the OS temp directory is refused.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildTranscriptDir } = require('../tests/helpers/lifecycle-transcripts');

const MB = 1024 * 1024;
const CLI = path.join(__dirname, '..', 'lib', 'lifecycle-report-cli.js');
const DEFAULT_BUDGET_MS = 10000;
// Calibrated size of the "complete" directory (goal 200 MB; the largest that reads completely in
// at most half the budget on the reference machine). The "partial" one is above the 256 MB cap.
const COMPLETE_MB = 200;
const PARTIAL_MB = 300;
// Each file stays under the 64 MB per-file read cap.
const FILE_MB = 32;
const TAG = '2026-b0b0b0b1-lifecycle-bound';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (!k.startsWith('--')) throw new Error(`unexpected argument: ${k}`);
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${k} needs a value`);
    out[k.slice(2)] = argv[i + 1];
    i += 1;
  }
  const known = new Set(['size-mb', 'expect', 'budget-ms', 'scratch']);
  for (const k of Object.keys(out)) if (!known.has(k)) throw new Error(`unknown flag: --${k}`);
  const num = (name, dflt, min) => {
    if (out[name] === undefined) return dflt;
    const n = Number(out[name]);
    if (!Number.isFinite(n) || n < min) throw new Error(`--${name} must be a number >= ${min}`);
    return n;
  };
  const expect = out.expect === undefined ? undefined : out.expect;
  if (expect !== undefined && !['any', 'complete', 'partial'].includes(expect)) throw new Error('--expect must be any, complete or partial');
  if (expect !== undefined && out['size-mb'] === undefined) throw new Error('--expect needs --size-mb: the full-size pair expects one complete and one partial');
  return { sizeMb: num('size-mb', undefined, 1), expect, budgetMs: num('budget-ms', DEFAULT_BUDGET_MS, 1), scratch: out.scratch };
}

// The operator's own home, read once at load. A scratch path under it is allowed even when that home is itself
// under the OS temp directory (a sandboxed runner points HOME there): the home is the operator's choice.
const HOME_AT_LOAD = os.homedir();
function underHome(abs) {
  const rel = path.relative(HOME_AT_LOAD, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function underTmp(p) {
  const abs = path.resolve(p);
  if (underHome(abs)) return false;
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* not created yet */ }
  const tmps = new Set([os.tmpdir(), '/tmp', '/private/tmp']);
  try { tmps.add(fs.realpathSync(os.tmpdir())); } catch { /* ignore */ }
  for (const t of tmps) {
    for (const c of [abs, real]) {
      const rel = path.relative(t, c);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true;
    }
  }
  return false;
}

/** Which read bound a partial reason names: 'byte cap', 'time cap', or null. */
function boundOf(reason) {
  if (typeof reason !== 'string') return null;
  if (/byte limit|byte per-file limit/.test(reason)) return 'byte cap';
  if (/time limit/.test(reason)) return 'time cap';
  return null;
}

/**
 * Whether a usage status meets an expectation. "complete" is met by a full read, and also by a partial that
 * stopped on the time cap: a slow machine can reach the 6 s read cap before a 200 MB directory is read, and
 * that is still the bound holding with an honest label. "partial" needs a named read bound (either cap).
 */
function expectationMet(expect, status, bound) {
  if (expect === 'complete') return status === 'available' || (status === 'partial' && bound === 'time cap');
  if (expect === 'partial') return status === 'partial' && bound !== null;
  return true;
}

function writeRoot(root) {
  const trd = `docs/TRD/TRD-${TAG}.md`;
  const prd = `docs/PRD/PRD-${TAG}.md`;
  fs.mkdirSync(path.join(root, 'docs', 'TRD'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs', 'PRD'), { recursive: true });
  fs.writeFileSync(path.join(root, trd), `---\nprd_reference: ${prd}\n---\n# Bound fixture TRD\n`);
  fs.writeFileSync(path.join(root, prd), '# Bound fixture PRD\n');
  return trd;
}

function readStatus(reportPath) {
  const text = fs.readFileSync(reportPath, 'utf8');
  const at = text.indexOf('\n## Usage source');
  const m = at < 0 ? null : /^- Status: (\S+)(?: \((.*)\))?$/m.exec(text.slice(at));
  return m ? { status: m[1], reason: m[2] || null } : { status: 'unknown', reason: 'no usage status line in the report' };
}

function checkOne({ label, sizeMb, expect, budgetMs, base, buildOpts }) {
  const dir = path.join(base, `${label}-${process.pid}`);
  const root = path.join(dir, 'root');
  const sessions = path.join(dir, 'sessions');
  const line = { label, sizeBytes: 0, files: 0, elapsedMs: null, budgetMs, usageStatus: null, reason: null, bound: null, expect, ok: false };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    const nFiles = Math.max(1, Math.ceil(sizeMb / FILE_MB));
    const built = buildTranscriptDir({ dir: sessions, files: nFiles, bytesPerFile: Math.floor((sizeMb * MB) / nFiles), ...buildOpts });
    line.sizeBytes = built.bytes;
    line.files = built.files;
    const trd = writeRoot(root);
    const t0 = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [CLI, 'generate', '--trd', trd, '--root', root, '--session-dir', sessions], { encoding: 'utf8', maxBuffer: 16 * MB, timeout: Math.max(budgetMs * 3, 30000) });
    line.elapsedMs = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
    let result = null;
    try { result = JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { /* handled below */ }
    if (!result || !result.ok) {
      line.reason = `generate failed: ${result ? `${result.code}: ${result.message}` : `${r.error && r.error.code === 'ETIMEDOUT' ? 'timed out' : `exit ${r.status}`}, no JSON`}`;
      return line;
    }
    const u = readStatus(result.reportPath);
    line.usageStatus = u.status;
    line.reason = u.reason;
    line.bound = u.status === 'partial' ? boundOf(u.reason) : null;
    const timeOk = line.elapsedMs <= budgetMs;
    const expectOk = expectationMet(expect, u.status, line.bound);
    line.ok = timeOk && expectOk;
    if (!timeOk) line.reason = `${line.reason ? `${line.reason}; ` : ''}elapsed ${line.elapsedMs} ms is over the ${budgetMs} ms budget`;
    if (!expectOk) line.reason = `${line.reason ? `${line.reason}; ` : ''}expected ${expect}, got ${u.status}${expect === 'partial' && !line.bound ? ' with no named read bound' : ''}`;
    return line;
  } catch (e) {
    line.reason = `check failed: ${e.message}`;
    return line;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function main(argv = process.argv.slice(2), out = process.stdout) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    process.stderr.write(`lifecycle-report-bound: ${e.message}\n`);
    return 2;
  }
  const base = path.resolve(opts.scratch || path.join(os.homedir(), '.omp', 'lifecycle-bound'));
  if (underTmp(base)) {
    process.stderr.write(`lifecycle-report-bound: refusing a scratch path under the OS temp directory: ${base}\n`);
    return 2;
  }
  fs.mkdirSync(base, { recursive: true });
  const plan = opts.sizeMb !== undefined
    ? [{ label: 'custom', sizeMb: opts.sizeMb, expect: opts.expect || 'any' }]
    : [
      { label: 'complete', sizeMb: COMPLETE_MB, expect: opts.expect || 'complete' },
      { label: 'partial', sizeMb: PARTIAL_MB, expect: opts.expect || 'partial' },
    ];
  let code = 0;
  for (const p of plan) {
    const line = checkOne({ ...p, budgetMs: opts.budgetMs, base });
    out.write(`${JSON.stringify(line)}\n`);
    if (!line.ok) code = 1;
  }
  return code;
}

module.exports = { main, boundOf, expectationMet, parseArgs, underTmp, COMPLETE_MB, PARTIAL_MB };

if (require.main === module) process.exit(main());
