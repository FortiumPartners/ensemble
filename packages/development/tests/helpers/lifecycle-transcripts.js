'use strict';

/**
 * Deterministic Claude-session transcript builder (TRD-2026-e58625f1 TRD-001, PRD AC-004-2).
 *
 * `buildTranscriptDir` writes `files` JSONL files of `bytesPerFile` bytes each, in the shape
 * `lib/lifecycle-usage-sources.js#readUsage` reads, with token totals known in advance so a
 * reported figure can be checked against an independent sum. The same seed always produces
 * byte-identical files and identical totals. Files are streamed in fixed chunks, so a directory
 * of hundreds of megabytes never sits in memory. Synthetic text only; no real content.
 *
 * Every usage line carries a unique requestId, so the last-wins sum the reader computes equals
 * the plain sum returned in `totals`. Padding lines carry no `usage` and bring a file to its size.
 * The directory is never created under the OS temp directory and never through a symlink.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/** Largest buffer handed to a single write: the builder never holds more than this of lines. */
const CHUNK_BYTES = 1024 * 1024;
/** Padding characters in each usage line (lines come out near 1 KB). */
const PAD_CHARS = 700;
const DEFAULT_MODELS = ['claude-sonnet-4-5-20250929'];

/** mulberry32: small deterministic PRNG. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

function assertSafeDir(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('buildTranscriptDir: dir is required');
  const abs = path.resolve(dir);
  for (const tmp of underHome(abs) ? [] : new Set([os.tmpdir(), realOrSelf(os.tmpdir()), '/tmp', '/private/tmp'])) {
    const rel = path.relative(tmp, abs);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error(`buildTranscriptDir: refusing a path under the OS temp directory: ${abs}`);
    }
  }
  let st = null;
  try { st = fs.lstatSync(abs); } catch { /* not created yet */ }
  if (st && st.isSymbolicLink()) throw new Error(`buildTranscriptDir: refusing a symlinked directory: ${abs}`);
  if (st && !st.isDirectory()) throw new Error(`buildTranscriptDir: not a directory: ${abs}`);
  return abs;
}

function intArg(name, v, min) {
  if (!Number.isInteger(v) || v < min) throw new Error(`buildTranscriptDir: ${name} must be an integer >= ${min}`);
  return v;
}

/**
 * `oversize` (bytes) makes the LAST file that size instead of `bytesPerFile`, so one file can exceed a lowered
 * per-file cap while the others stay under it. `unreadable` (a count) makes that many of the first files mode 000
 * after they are written (their modification time is set to their last record first, so they still overlap the
 * run); `unreadableFiles` lists their paths. Mode 000 blocks nothing for a user that can read any file (root).
 * @param {{dir:string, files?:number, bytesPerFile:number, startMs?:number, stepMs?:number, seed?:number, models?:string[], oversize?:number, unreadable?:number}} opts
 * @returns {{files:number, unreadableFiles:string[], bytes:number, records:number, totals:{input:number,output:number,cacheRead:number,cacheWrite:number}, firstTs:string|null, lastTs:string|null, byRequest:Map<string,object>}}
 */
function buildTranscriptDir(opts = {}) {
  const dir = assertSafeDir(opts.dir);
  const files = intArg('files', opts.files === undefined ? 1 : opts.files, 1);
  const bytesPerFile = intArg('bytesPerFile', opts.bytesPerFile, 0);
  const startMs = opts.startMs === undefined ? Date.UTC(2026, 0, 1) : opts.startMs;
  const stepMs = opts.stepMs === undefined ? 1000 : opts.stepMs;
  const seed = opts.seed === undefined ? 1 : opts.seed;
  const models = Array.isArray(opts.models) && opts.models.length > 0 ? opts.models : DEFAULT_MODELS;
  const oversize = opts.oversize === undefined ? null : intArg('oversize', opts.oversize, 0);
  const unreadable = intArg('unreadable', opts.unreadable === undefined ? 0 : opts.unreadable, 0);
  if (unreadable > files) throw new Error('buildTranscriptDir: unreadable cannot exceed files');
  const unreadableFiles = [];
  if (!Number.isFinite(startMs) || !Number.isFinite(stepMs) || stepMs < 0) throw new Error('buildTranscriptDir: startMs/stepMs must be finite, stepMs >= 0');

  fs.mkdirSync(dir, { recursive: true });
  const rand = prng(seed);
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const byRequest = new Map();
  let records = 0;
  let bytes = 0;
  let firstTs = null;
  let lastTs = null;
  const tag = (seed >>> 0).toString(16);

  const usageLine = (n, padLen) => {
    const usage = {
      input_tokens: 1 + Math.floor(rand() * 5000),
      output_tokens: 1 + Math.floor(rand() * 2000),
      cache_read_input_tokens: Math.floor(rand() * 20000),
      cache_creation_input_tokens: Math.floor(rand() * 3000)
    };
    const model = models[Math.floor(rand() * models.length)];
    const ts = new Date(startMs + n * stepMs).toISOString();
    const requestId = `req_${tag}_${n}`;
    const line = JSON.stringify({ timestamp: ts, requestId, message: { id: `msg_${tag}_${n}`, model, usage }, pad: 'x'.repeat(padLen) }) + '\n';
    return { line, ts, requestId, model, usage };
  };
  // A padding-only line `{"pad":"..."}\n` costs 11 bytes of overhead.
  const padOnly = len => JSON.stringify({ pad: 'x'.repeat(Math.max(0, len - 11)) }) + '\n';
  const baseLen = JSON.stringify({ timestamp: new Date(startMs).toISOString(), requestId: `req_${tag}_0000000`, message: { id: `msg_${tag}_0000000`, model: models.reduce((m, x) => (x.length > m.length ? x : m), ''), usage: { input_tokens: 5000, output_tokens: 2000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 3000 } }, pad: '' }).length + 64;

  // baseLen is an upper bound on a usage line without padding, so the loop never overshoots a file.
  const lineTarget = baseLen + PAD_CHARS;
  let n = 0;
  for (let f = 0; f < files; f += 1) {
    const file = path.join(dir, `session-${tag}-${String(f).padStart(4, '0')}.jsonl`);
    const fileBytes = oversize !== null && f === files - 1 ? oversize : bytesPerFile;
    const fd = fs.openSync(file, 'w');
    let pending = [];
    let pendingBytes = 0;
    let written = 0;
    const flush = () => {
      if (pendingBytes === 0) return;
      const buf = Buffer.from(pending.join(''), 'utf8');
      fs.writeSync(fd, buf, 0, buf.length);
      pending = [];
      pendingBytes = 0;
    };
    const emit = s => {
      if (pendingBytes + s.length > CHUNK_BYTES) flush();
      pending.push(s);
      pendingBytes += s.length;
      written += s.length;
    };
    try {
      for (;;) {
        const remaining = fileBytes - written;
        if (remaining < lineTarget + 11) break; // leave room for one exact padding line
        const u = usageLine(n, PAD_CHARS);
        emit(u.line);
        totals.input += u.usage.input_tokens;
        totals.output += u.usage.output_tokens;
        totals.cacheRead += u.usage.cache_read_input_tokens;
        totals.cacheWrite += u.usage.cache_creation_input_tokens;
        byRequest.set(u.requestId, { ts: u.ts, model: u.model, usage: u.usage });
        if (firstTs === null) firstTs = u.ts;
        lastTs = u.ts;
        records += 1;
        n += 1;
      }
      const tail = fileBytes - written;
      if (tail >= 11) emit(padOnly(tail));
      flush();
    } finally {
      fs.closeSync(fd);
    }
    bytes += written;
    if (f < unreadable) {
      const at = new Date(lastTs === null ? startMs : Date.parse(lastTs));
      fs.utimesSync(file, at, at);
      fs.chmodSync(file, 0o000);
      unreadableFiles.push(file);
    }
  }
  return { files, unreadableFiles, bytes, records, totals, firstTs, lastTs, byRequest };
}

module.exports = { buildTranscriptDir, CHUNK_BYTES };
