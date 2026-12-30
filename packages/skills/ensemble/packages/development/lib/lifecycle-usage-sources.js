'use strict';

/**
 * Lifecycle report usage source and pricing (TRD-004).
 *
 * readUsage reads Claude Code session transcripts and keeps ONLY timestamp, model and
 * the four token counts. No message content ever leaves this module.
 * Pricing turns usage into USD from an editable price list: `measured` when priced,
 * `unknown` (never zero) when no source, no price, or a needed rate is missing.
 * The session directory is a parameter; nothing here reads the home directory itself.
 */

const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config', 'lifecycle-report.json');
const OVERRIDE_RELATIVE = path.join('.ensemble', 'lifecycle-report.json');
// cache_creation_input_tokens is priced at the single cacheWrite rate (the 5-minute write rate);
// 1-hour-TTL cache writes are not distinguished in the transcript usage fields we keep.
const RATE_KEYS = ['input', 'output', 'cacheWrite', 'cacheRead'];
const TOKEN_FIELD = { input: 'inputTokens', output: 'outputTokens', cacheWrite: 'cacheWriteTokens', cacheRead: 'cacheReadTokens' };

// Read bounds (REQ-013: generation within 10 s). Transcripts are streamed in chunks, never loaded whole;
// exceeding any bound makes the usage source partial (cost unknown with the reason), never a silent cut.
const LIMITS = { maxFileBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024, maxMs: 6000, maxLineChars: 8 * 1024 * 1024 };
const CHUNK_BYTES = 1024 * 1024;
// A transcript is only read when it can overlap the ledger window (opts.windowStartMs..windowEndMs, epoch ms),
// widened by this margin on both sides for clock skew and late flushes.
const WINDOW_MARGIN_MS = 60 * 60 * 1000;
const PEEK_BYTES = 64 * 1024;

// A model id copied into the report is limited to a conservative charset and length (REQ-012).
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

function count(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

function listJsonl(dir) {
  try {
    return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort().map(f => path.join(dir, f));
  } catch (e) {
    return [];
  }
}

/** Epoch ms of the first line with a parsable timestamp in the first PEEK_BYTES of a file; NaN when none. */
function firstTimestampMs(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(PEEK_BYTES);
    const n = fs.readSync(fd, buf, 0, PEEK_BYTES, 0);
    const lines = buf.toString('utf8', 0, n).split('\n');
    lines.pop(); // the last piece may be cut off (or empty after a final newline)
    for (const line of lines) {
      try {
        const t = Date.parse(JSON.parse(line).timestamp);
        if (Number.isFinite(t)) return t;
      } catch (e) { /* not a record line */ }
    }
  } catch (e) {
    /* unreadable: the caller keeps the file */
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_e) { /* already closed */ }
  }
  return NaN;
}

/**
 * Decide from stat (and, only when the file's birth time lies after the window, a bounded peek at its first
 * timestamp) whether a transcript can hold usage inside the window. Returns 'read', 'skip' or 'unreadable'.
 */
function inWindow(file, win) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return 'unreadable'; }
  if (Number.isFinite(win.startMs) && st.mtimeMs < win.startMs - win.marginMs) return 'skip';
  if (Number.isFinite(win.endMs) && st.birthtimeMs > 0 && st.birthtimeMs > win.endMs + win.marginMs) {
    // A copied or restored file is born late but holds old records: trust the first record over the birth time.
    const first = firstTimestampMs(file);
    if (Number.isFinite(first) && first > win.endMs + win.marginMs) return 'skip';
  }
  return 'read';
}

/** Extract the allowed fields from one parsed transcript line, or null when it carries no usage. */
function pick(obj) {
  const msg = obj && obj.message;
  const u = msg && msg.usage;
  if (!u || typeof u !== 'object') return null;
  if (typeof obj.timestamp !== 'string') return 'unusable';
  return {
    ts: obj.timestamp,
    model: typeof msg.model === 'string' && MODEL_ID.test(msg.model) ? msg.model : null,
    inputTokens: count(u.input_tokens),
    outputTokens: count(u.output_tokens),
    cacheReadTokens: count(u.cache_read_input_tokens),
    cacheWriteTokens: count(u.cache_creation_input_tokens)
  };
}

/**
 * Stream one file line by line through fixed-size chunks. Returns {bytes, longLines, exceeded?}
 * where `exceeded` names the bound that stopped the read, or {error:true} when it cannot be read.
 * A line longer than maxLineChars is skipped (counted) without being buffered.
 */
function streamLines(file, limits, started, clock, totalBefore, onLine) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch (e) {
    return { error: true };
  }
  const dec = new StringDecoder('utf8');
  const buf = Buffer.alloc(CHUNK_BYTES);
  let bytes = 0;
  let longLines = 0;
  let rest = '';
  let discarding = false;
  const feed = text => {
    let from = 0;
    for (;;) {
      const nl = text.indexOf('\n', from);
      if (nl < 0) break;
      if (discarding) discarding = false;
      else if (rest.length + (nl - from) > limits.maxLineChars) longLines += 1; // a complete line that is too long is skipped too
      else onLine(rest + text.slice(from, nl));
      rest = '';
      from = nl + 1;
    }
    if (!discarding) {
      rest += text.slice(from);
      if (rest.length > limits.maxLineChars) { discarding = true; longLines += 1; rest = ''; }
    }
  };
  try {
    for (;;) {
      if (clock() - started > limits.maxMs) return { bytes, longLines, exceeded: `read exceeded the ${limits.maxMs} ms time limit` };
      const n = fs.readSync(fd, buf, 0, CHUNK_BYTES, null);
      if (n === 0) break;
      bytes += n;
      if (bytes > limits.maxFileBytes) return { bytes, longLines, exceeded: `exceeds the ${limits.maxFileBytes} byte per-file limit` };
      if (totalBefore + bytes > limits.maxTotalBytes) return { bytes, longLines, exceeded: `pushes the total past the ${limits.maxTotalBytes} byte limit` };
      feed(dec.write(buf.subarray(0, n)));
    }
    feed(dec.end());
    if (!discarding && rest) { if (rest.length > limits.maxLineChars) longLines += 1; else onLine(rest); }
  } catch (e) {
    return { error: true };
  } finally {
    try { fs.closeSync(fd); } catch (_e) { /* already closed */ }
  }
  return { bytes, longLines };
}

/**
 * Read recorded usage for the project's session directory.
 * opts: { runtime='claude', sessionDir, sessionId?, sessionIds? }. With sessionId or sessionIds (a list, each checked
 * like sessionId), reads <id>.jsonl and <id>/subagents/*.jsonl for those sessions only and the result's `scope` is
 * 'run-sessions' and `missingSessions` lists the ids with no transcript; without, every top-level session file and its subagents and `scope` is 'all-sessions' (the figures can
 * include other sessions). `sessions` lists the ids that had a transcript. A record repeated under one requestId counts once
 * (the last occurrence wins, since streamed partials grow; message.id is the key when requestId is absent). Returns { ok:true, records, skippedLines } or
 * { ok:false, status:'unavailable', reason }, or { ok:false, status:'partial', reason } when a
 * size or time bound (opts.maxFileBytes, maxTotalBytes, maxMs, maxLineChars) is exceeded, or
 * when a transcript that can overlap the window cannot be read: the cost is then unknown with
 * that reason, never partial figures. Every result carries skippedLines and skippedFiles.
 * Window: with opts.windowStartMs / windowEndMs (epoch ms, from the ledger and Plan run) only transcripts
 * that can overlap [start - margin, end + margin] are read (opts.windowMarginMs, default 1 h); the
 * others are counted in `filteredFiles` and never opened. The size and time bounds apply to the files
 * that remain. Without a window every transcript is read.
 */
function readUsage(opts = {}) {
  const { runtime = 'claude', sessionDir, sessionId } = opts;
  const sessionIds = Array.isArray(opts.sessionIds) ? opts.sessionIds : undefined;
  if (runtime !== 'claude') {
    return { ok: false, status: 'unavailable', reason: `no usage source for runtime ${String(runtime)}` };
  }
  if (typeof sessionDir !== 'string' || !fs.existsSync(sessionDir)) {
    return { ok: false, status: 'unavailable', reason: 'session directory not found' };
  }
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9._-]+$/.test(id) && !/^\.+$/.test(id);
  let ids;
  let scope = 'all-sessions';
  if (sessionIds !== undefined || sessionId !== undefined) {
    const wanted = sessionIds !== undefined ? sessionIds : [sessionId];
    if (wanted.length === 0 || !wanted.every(validId)) {
      return { ok: false, status: 'unavailable', reason: 'invalid session id' };
    }
    ids = [...new Set(wanted)];
    scope = 'run-sessions';
  } else {
    ids = listJsonl(sessionDir).map(f => path.basename(f, '.jsonl'));
  }
  const files = [];
  const found = [];
  for (const id of ids) {
    const before = files.length;
    const main = path.join(sessionDir, `${id}.jsonl`);
    if (fs.existsSync(main)) files.push(main);
    for (const f of listJsonl(path.join(sessionDir, id, 'subagents'))) files.push(f);
    if (files.length > before) found.push(id);
  }
  if (files.length === 0) {
    // A keyed read names the sessions it looked for, so the caller can widen to every session instead of giving up.
    return scope === 'run-sessions'
      ? { ok: false, status: 'unavailable', reason: 'no session transcripts found', scope, sessions: [], missingSessions: ids }
      : { ok: false, status: 'unavailable', reason: 'no session transcripts found' };
  }

  const win = {
    startMs: Number.isFinite(opts.windowStartMs) ? opts.windowStartMs : NaN,
    endMs: Number.isFinite(opts.windowEndMs) ? opts.windowEndMs : NaN,
    marginMs: Number.isFinite(opts.windowMarginMs) && opts.windowMarginMs >= 0 ? opts.windowMarginMs : WINDOW_MARGIN_MS
  };
  const limits = { ...LIMITS };
  for (const k of Object.keys(limits)) if (Number.isFinite(opts[k]) && opts[k] >= 0) limits[k] = opts[k];
  const clock = typeof opts.clock === 'function' ? opts.clock : Date.now;
  const started = clock();
  const byRequest = new Map();
  const loose = [];
  let skippedLines = 0;
  let skippedFiles = 0;
  let filteredFiles = 0;
  const unreadable = [];
  let totalBytes = 0;
  const onLine = line => {
    if (!line.trim()) return;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch (e) {
      skippedLines += 1;
      return;
    }
    const rec = pick(obj);
    if (!rec) return;
    if (rec === 'unusable') {
      skippedLines += 1;
      return;
    }
    const key = (typeof obj.requestId === 'string' && obj.requestId) || (obj.message && typeof obj.message.id === 'string' && obj.message.id) || '';
    if (key) {
      // The key travels with the record (not enumerable, so it never reaches a figure) so a request read from more than one location counts once.
      Object.defineProperty(rec, 'requestKey', { value: key, enumerable: false });
      byRequest.set(key, rec);
    } else loose.push(rec);
  };
  for (const file of files) {
    const verdict = inWindow(file, win);
    if (verdict === 'skip') {
      filteredFiles += 1;
      continue;
    }
    const over = verdict === 'unreadable' ? { error: true } : streamLines(file, limits, started, clock, totalBytes, onLine);
    if (over.error) {
      skippedFiles += 1;
      unreadable.push(path.basename(file));
      continue;
    }
    totalBytes += over.bytes;
    skippedLines += over.longLines;
    if (over.exceeded) {
      return { ok: false, status: 'partial', reason: `usage source partial: ${path.basename(file)} ${over.exceeded}`, skippedLines, skippedFiles, filteredFiles };
    }
  }
  if (unreadable.length > 0) {
    const shown = unreadable.slice(0, 3).join(', ');
    return {
      ok: false,
      status: 'partial',
      reason: `usage source partial: ${unreadable.length} transcript file(s) ${Number.isFinite(win.startMs) || Number.isFinite(win.endMs) ? 'that can overlap the window ' : ''}could not be read (${shown}${unreadable.length > 3 ? ', ...' : ''})`,
      skippedLines,
      skippedFiles,
      filteredFiles
    };
  }
  // Total order: parsable timestamps ascending, unparsable ones after them, ties by original index.
  const records = [...byRequest.values(), ...loose]
    .map((rec, i) => ({ rec, i, t: Date.parse(rec.ts) }))
    .sort((a, b) => {
      const an = Number.isNaN(a.t);
      const bn = Number.isNaN(b.t);
      if (an !== bn) return an ? 1 : -1;
      return (an ? 0 : a.t - b.t) || a.i - b.i;
    })
    .map(x => x.rec);
  return { ok: true, records, skippedLines, skippedFiles, filteredFiles, scope, sessions: found, missingSessions: ids.filter(id => !found.includes(id)) };
}

/**
 * Source registry (REQ-001). Each entry names a runtime and, when a verified usage reader exists, reads it.
 * Only Claude Code has a reader; the others are registered as not-read until one is added and verified.
 */
const SOURCE_REGISTRY = [
  // opts.readClaude lets the caller read through its own (possibly wrapped) readUsage, so every read goes the same way.
  { runtime: 'Claude Code', read: opts => (typeof opts.readClaude === 'function' ? opts.readClaude : readUsage)({ ...opts, runtime: 'claude' }) },
  { runtime: 'Codex' },
  { runtime: 'OpenCode' },
  { runtime: 'Pi' },
  { runtime: 'OMP' },
  { runtime: 'Foreman' }
];
const USAGE_SOURCE_RUNTIMES = SOURCE_REGISTRY.map(s => s.runtime);

/** Keep a reason free of absolute paths and the home directory. */
function scrubReason(text) {
  let out = String(text);
  const home = require('os').homedir();
  if (home) out = out.split(home).join('~');
  return out.replace(/(^|[\s(])(?:\/|[A-Za-z]:\\)[^\s,)]*/g, '$1<path>').replace(/~[^\s,)]*/g, '<path>');
}

/**
 * Read every registered usage source. Returns { sources:[{runtime, status:'read'|'not-read', reason?}], records }.
 * A runtime with no reader, or whose reader fails, is `not-read` with a reason and contributes no records
 * (its cost is unknown, never zero). A reader that opened its records is `read` even if none fell in the window.
 */
function readUsageSources(opts = {}) {
  const sources = [];
  const records = [];
  const results = {};
  // Further sources arrive as opts.sources: [{runtime, read(opts), attribution}] (TRD-002). They are read and priced
  // exactly like Claude Code records; a source that throws or returns an unrecognised shape is not-read.
  const extra = Array.isArray(opts.sources) ? opts.sources.filter(s => s && typeof s === 'object') : [];
  for (const entry of [...SOURCE_REGISTRY, ...extra]) {
    const runtime = typeof entry.runtime === 'string' && entry.runtime ? entry.runtime : '(unnamed source)';
    const shared = entry.attribution === 'shared';
    const status = (st, reason) => ({ runtime, status: st, ...(reason ? { reason } : {}), ...(shared && st === 'read' ? { attribution: 'shared' } : {}) });
    if (typeof entry.read !== 'function') {
      sources.push(status('not-read', `no verified usage record for ${runtime}`));
      continue;
    }
    let res;
    try {
      res = entry.read(opts);
    } catch (e) {
      sources.push(status('not-read', scrubReason(`usage reader failed: ${(e && e.message) || 'error'}`)));
      continue;
    }
    results[runtime] = res;
    if (res && res.ok === true && Array.isArray(res.records) && res.records.every(r => r && typeof r === 'object')) {
      sources.push(status('read'));
      // Records from a shared source cannot be told apart from other work in the same period: mark them.
      // A loop, not push(...list): a large session directory yields enough records to overflow the call stack
      // when spread into one call's arguments.
      for (const rec of res.records) records.push(shared ? { ...rec, attribution: 'shared' } : rec);
    } else if (res && res.ok === true) {
      sources.push(status('not-read', `unrecognised usage record format from ${runtime}`));
    } else {
      sources.push(status('not-read', scrubReason((res && res.reason) || `no verified usage record for ${runtime}`)));
    }
  }
  return { sources, records, results };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Load the price list: shipped config with the project override merged over it
 * (per model, per rate). Re-read on every call, so edits apply without a rebuild.
 * Returns { ok:true, date, models } or { ok:false, code:'CONFIG_ERROR', message }.
 */
function loadPriceList(opts = {}) {
  const { root, configPath = DEFAULT_CONFIG_PATH, overridePath } = opts;
  let base;
  try {
    base = readJson(configPath);
  } catch (e) {
    return { ok: false, code: 'CONFIG_ERROR', message: `cannot read price list: ${e.message}` };
  }
  const merged = { date: null, models: Object.create(null) };
  const apply = list => {
    if (!list || typeof list !== 'object') return;
    if (typeof list.date === 'string') merged.date = list.date;
    const models = list.models && typeof list.models === 'object' ? list.models : {};
    for (const [id, rates] of Object.entries(models)) {
      if (id === '__proto__' || !rates || typeof rates !== 'object') continue;
      const entry = merged.models[id] || Object.create(null);
      for (const k of Object.keys(rates)) {
        if (k !== '__proto__') entry[k] = rates[k];
      }
      merged.models[id] = entry;
    }
  };
  apply(base.priceList);
  const ov = overridePath || (root ? path.join(root, OVERRIDE_RELATIVE) : null);
  if (ov && fs.existsSync(ov)) {
    try {
      apply(readJson(ov).priceList);
    } catch (e) {
      return { ok: false, code: 'CONFIG_ERROR', message: `cannot read project price override: ${e.message}` };
    }
  }
  return { ok: true, date: merged.date, models: merged.models };
}

function unknown(reason, models) {
  return { label: 'unknown', currency: 'USD', usd: null, reason, models: models || [] };
}

/**
 * Rates for a model id: exact match, else the longest configured id that the model id
 * extends at a hyphen boundary (claude-sonnet-4-5-20250929 uses claude-sonnet-4-5).
 */
function ratesFor(models, id) {
  if (!id) return undefined;
  if (Object.prototype.hasOwnProperty.call(models, id)) return models[id];
  let best;
  for (const key of Object.keys(models)) {
    if (id.startsWith(`${key}-`) && (best === undefined || key.length > best.length)) best = key;
  }
  return best === undefined ? undefined : models[best];
}

/**
 * Price recorded usage. `usage` is a readUsage result or an array of usage records
 * (for example the records inside one phase window).
 * Returns { label:'measured', currency:'USD', usd } or { label:'unknown', usd:null, reason, models }.
 * Never returns zero for a missing source, price or rate.
 */
function priceUsage(usage, priceList) {
  if (!usage || usage.ok === false) {
    return unknown((usage && usage.reason) || 'no usage source available');
  }
  const records = Array.isArray(usage) ? usage : usage.records;
  if (!Array.isArray(records) || records.length === 0) return unknown('no usage recorded');
  if (!priceList || priceList.ok === false || !priceList.models) return unknown('no price list available');

  const missing = new Set();
  let usd = 0;
  let priced = 0;
  for (const r of records) {
    if (RATE_KEYS.every(k => count(r[TOKEN_FIELD[k]]) === 0)) continue;
    priced += 1;
    const rates = ratesFor(priceList.models, r.model);
    if (!rates) {
      missing.add(r.model || '(unrecorded model)');
      continue;
    }
    for (const k of RATE_KEYS) {
      const tokens = count(r[TOKEN_FIELD[k]]);
      if (tokens === 0) continue;
      const rate = rates[k];
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) {
        missing.add(r.model);
        continue;
      }
      usd += (tokens / 1e6) * rate;
    }
  }
  if (priced === 0) return unknown('no usage recorded');
  if (missing.size > 0) {
    const models = [...missing].sort();
    return unknown(`missing price entry for ${models.join(', ')}`, models);
  }
  const measured = { label: 'measured', currency: 'USD', usd };
  // Usage from any source whose records cannot be told apart from other sessions carries that label, also when
  // the same phase holds records from a source that can (Claude Code).
  if (records.some(r => r.attribution === 'shared' && RATE_KEYS.some(k => count(r[TOKEN_FIELD[k]]) > 0))) {
    measured.attribution = 'shared';
    measured.note = 'includes other sessions';
  }
  return measured;
}

module.exports = { readUsage, readUsageSources, USAGE_SOURCE_RUNTIMES, loadPriceList, priceUsage, DEFAULT_CONFIG_PATH, OVERRIDE_RELATIVE };
