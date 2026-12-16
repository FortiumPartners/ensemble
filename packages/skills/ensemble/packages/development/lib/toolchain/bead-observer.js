'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bridge = require('../bead-hooks-bridge');
const { parseTitlePrefix } = require('../bead-refs');
const { ensureStateDir } = require('./state-dir');

const MUTATIONS = new Set(['tracker.create', 'tracker.create-detailed', 'tracker.set-status',
  'tracker.close', 'tracker.close-with-reason', 'tracker.close-with-evidence', 'tracker.update', 'tracker.update-detailed']);
const STATUSES = new Set(['open', 'in_progress', 'closed']);
const LOCK_WAIT_MS = 5000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function safeDirectory(projectRoot, identity) {
  const root = fs.realpathSync(projectRoot);
  let dir = root;
  for (const part of ['.ensemble', 'state', 'bead-events', identity]) {
    dir = path.join(dir, part);
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(dir) !== dir) {
      throw new Error('unsafe bead observation state directory; delivery skipped');
    }
  }
  ensureStateDir(root, dir);
  return dir;
}

function writeClaim(file, value) {
  const temporary = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function context(adapter, capability, opts) {
  if (!MUTATIONS.has(capability)) return null;
  const env = opts.parentEnv || process.env;
  if ([env.ENSEMBLE_EVENT, process.env.ENSEMBLE_EVENT].some(value => /^bead\./.test(value || ''))) return null;
  const projectRoot = path.resolve(opts.projectRoot || (opts.execFileOptions || {}).cwd || process.cwd());
  const hooks = opts.beadHooks || {};
  const selection = bridge.gate(projectRoot, hooks);
  if (!selection) return null;
  // All callers of one adapter share a lock, including different actors, credentials, and capability aliases.
  const identity = hash(String(adapter.adapter));
  const dir = safeDirectory(projectRoot, identity);
  return { projectRoot, hooks, selection, dir, lock: path.join(dir, 'observation.lock') };
}

function acquire(ctx) {
  let fd;
  try {
    fd = fs.openSync(ctx.lock, 'wx', 0o600);
    try { fs.writeFileSync(fd, `${process.pid}\n`); }
    finally { fs.closeSync(fd); }
    return true;
  } catch (error) {
    if (fd !== undefined) {
      try { fs.unlinkSync(ctx.lock); } catch { /* A failed claim never controls the tracker. */ }
    }
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

function decode(result) {
  if (!result || result.ok !== true) throw new Error('tracker observation read did not succeed');
  let data = result.data;
  if (typeof data === 'string') data = JSON.parse(data);
  return data;
}

function idOf(value) {
  const id = value && value.id;
  return (typeof id === 'string' || typeof id === 'number') && String(id).trim() ? String(id).trim() : null;
}

function itemOf(result, id) {
  let data = decode(result);
  if (Array.isArray(data)) data = data[0];
  if (data && data.issue) data = data.issue;
  if (!data || idOf(data) !== id || !STATUSES.has(data.status)) throw new Error('tracker observation has no matching normalized ID/status');
  return { id, title: data.title, status: data.status, parent_id: data.parent_id,
    epic_id: data.epic_id, story_id: data.story_id, owner: data.owner };
}

function idsOf(result) {
  const data = decode(result);
  const rows = Array.isArray(data) ? data : data && (data.items || data.issues);
  if (!Array.isArray(rows) || (data && (data.has_more === true || data.total > rows.length)) || rows.some(row => !idOf(row))) {
    throw new Error('cannot verify a new identity from an incomplete tracker inventory');
  }
  return new Set(rows.map(idOf));
}

function isCreate(capability) { return capability === 'tracker.create' || capability === 'tracker.create-detailed'; }

function beforeCall(capability, args) {
  return isCreate(capability) ? ['tracker.list', { filter: 'all' }] : ['tracker.show', { id: args.id }];
}

function resultId(capability, args, result) {
  if (!isCreate(capability)) return String(args.id || '');
  try { return idOf(decode(result)); } catch { return null; }
}

function newIdentity(before, result) {
  const after = idsOf(result);
  const added = [...after].filter(id => !before.has(id));
  if (added.length > 1) throw new Error('create observation found multiple new identities; delivery skipped');
  return added[0] || null;
}

function eventFor(ctx, capability, args, opts, before, after) {
  const created = isCreate(capability);
  if (created && before.has(after.id)) return null;
  const from = created ? 'none' : before.status;
  if (from === after.status) return null;
  const key = hash(after.id);
  const file = path.join(ctx.dir, `${key}.json`);
  let generation = 0;
  if (fs.existsSync(file)) {
    if (!fs.lstatSync(file).isFile()) throw new Error('transition state is not a regular file');
    const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (previous.version !== 1 || !Number.isSafeInteger(previous.generation) || previous.generation < 0) {
      throw new Error('transition state is invalid; delivery skipped');
    }
    generation = previous.generation;
  }
  // Record changes before dispatch. Generation is diagnostic; serialized live snapshots suppress duplicates.
  writeClaim(file, { version: 1, generation: generation + 1, status: after.status });
  const event = created ? 'bead.created' : after.status === 'in_progress' ? 'bead.started' : after.status === 'closed' ? 'bead.finished' : null;
  if (!event || !ctx.selection.config.events[event]?.length) return null;
  const prefix = parseTitlePrefix(after.title);
  const known = opts.beadContext || {};
  return bridge.core().buildBeadEvent({
    event, bead_id: after.id, title: after.title || '', from_status: from, to_status: after.status,
    run_id: opts.runId, trd_slug: prefix ? prefix.slug : known.trd_slug,
    parent_id: after.parent_id || known.parent_id, epic_id: after.epic_id || known.epic_id,
    story_id: after.story_id || known.story_id, actor: after.owner || known.actor, role: known.role,
  });
}

function diagnostic(opts, error) { bridge.warn(opts.beadHooks || {}, error.message || String(error)); }
function release(ctx) {
  try { fs.unlinkSync(ctx.lock); } catch (error) { bridge.warn(ctx.hooks, `could not release observation lock: ${error.code}`); }
}

/** The mutation is executed once regardless of observer preparation, persistence, or dispatch failure. */
async function runObserved(adapter, capability, args, opts, execute) {
  let ctx;
  let locked = false;
  let before;
  try {
    ctx = context(adapter, capability, opts);
    if (ctx) {
      const until = Date.now() + LOCK_WAIT_MS;
      while (!(locked = acquire(ctx)) && Date.now() < until) await pause(10);
      if (!locked) throw new Error('observation lock busy; delivery skipped (a crashed owner requires manual lock removal)');
      const call = beforeCall(capability, args);
      const read = await execute(...call);
      before = isCreate(capability) ? idsOf(read) : itemOf(read, String(args.id));
    }
  } catch (error) {
    diagnostic(opts, error);
    if (locked) release(ctx);
    locked = false;
    ctx = null;
  }
  let result;
  let event;
  try {
    result = await execute(capability, args);
    if (ctx) {
      try {
        let id = resultId(capability, args, result);
        if (!id && isCreate(capability)) id = newIdentity(before, await execute('tracker.list', { filter: 'all' }));
        if (id) {
          const after = itemOf(await execute('tracker.show', { id }), id);
          event = eventFor(ctx, capability, args, opts, before, after);
        }
      } catch (error) { diagnostic(opts, error); }
    }
  } finally { if (locked) release(ctx); }
  if (event) {
    try { await bridge.deliver(ctx.selection, event, ctx.hooks); } catch (error) { diagnostic(opts, error); }
  }
  return result;
}

function runObservedSync(adapter, capability, args, opts, execute) {
  let ctx;
  let locked = false;
  let before;
  try {
    ctx = context(adapter, capability, opts);
    if (ctx) {
      const until = Date.now() + LOCK_WAIT_MS;
      const wait = new Int32Array(new SharedArrayBuffer(4));
      while (!(locked = acquire(ctx)) && Date.now() < until) Atomics.wait(wait, 0, 0, 10);
      if (!locked) throw new Error('observation lock busy; delivery skipped (a crashed owner requires manual lock removal)');
      const call = beforeCall(capability, args);
      const read = execute(...call);
      before = isCreate(capability) ? idsOf(read) : itemOf(read, String(args.id));
    }
  } catch (error) {
    diagnostic(opts, error);
    if (locked) release(ctx);
    locked = false;
    ctx = null;
  }
  let result;
  let event;
  try {
    result = execute(capability, args);
    if (ctx) {
      try {
        let id = resultId(capability, args, result);
        if (!id && isCreate(capability)) id = newIdentity(before, execute('tracker.list', { filter: 'all' }));
        if (id) {
          const after = itemOf(execute('tracker.show', { id }), id);
          event = eventFor(ctx, capability, args, opts, before, after);
        }
      } catch (error) { diagnostic(opts, error); }
    }
  } finally { if (locked) release(ctx); }
  if (event) {
    try { bridge.deliverSync(ctx.selection, event, ctx.hooks); } catch (error) { diagnostic(opts, error); }
  }
  return result;
}

module.exports = { runObserved, runObservedSync };
