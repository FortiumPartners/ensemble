'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runObserved, runObservedSync } = require('../lib/toolchain/bead-observer');
const bridge = require('../lib/bead-hooks-bridge');

let root;
let opts;
let items;
let calls;
let events;
const adapter = { adapter: 'fake', capabilities: {} };
const selection = { 'bead.created': ['audit'], 'bead.started': ['audit'], 'bead.finished': ['audit'] };
const raw = jest.fn((capability, args) => {
  calls.push(capability);
  if (capability === 'tracker.list') return { ok: true, data: { items: Object.values(items) } };
  if (capability === 'tracker.show') return { ok: true, data: items[args.id] };
  if (capability === 'tracker.create' || capability === 'tracker.create-detailed') {
    const id = args.externalKey || 'new';
    items[id] = items[id] || { id, title: args.title, status: 'open' };
    if (args.badOutput) return { ok: false, error: { code: 'BAD_OUTPUT' } };
    return { ok: true, data: { id } };
  }
  if (args.fail) return { ok: false, error: { code: 'TOOL_FAILED', message: 'fake failure' } };
  if (capability !== 'tracker.update') {
    items[args.id].status = capability.startsWith('tracker.close') ? 'closed' : args.status;
  }
  if (args.badOutput) return { ok: false, error: { code: 'BAD_OUTPUT', message: 'write succeeded but its response was malformed' } };
  return { ok: true, data: { id: args.id } };
});

beforeEach(() => {
  const base = path.join(os.homedir(), '.omp', 'factory');
  fs.mkdirSync(base, { recursive: true });
  root = fs.mkdtempSync(path.join(base, 'bead-observer-test-'));
  opts = { projectRoot: root, runId: 'first', beadHooks: { warn: jest.fn() } };
  items = { a: { id: 'a', title: '[trd:demo:task:TRD-001] token=hide-me', status: 'open' } };
  calls = [];
  events = [];
  jest.spyOn(bridge, 'gate').mockReturnValue({ config: { events: selection }, projectRoot: root });
  jest.spyOn(bridge, 'deliverSync').mockImplementation((gate, event) => events.push(event));
  jest.spyOn(bridge, 'deliver').mockImplementation(async (gate, event) => events.push(event));
});
afterEach(() => {
  jest.restoreAllMocks();
  raw.mockClear();
  fs.rmSync(root, { recursive: true, force: true });
});

function sync(cap, args = {}, options = opts) {
  return runObservedSync(adapter, cap, args, options, raw);
}

test('unchanged claims, aliases, and changed run IDs do not duplicate real transitions', () => {
  sync('tracker.set-status', { id: 'a', status: 'in_progress' });
  sync('tracker.set-status', { id: 'a', status: 'in_progress' }, { ...opts, runId: 'second' });
  sync('tracker.close-with-reason', { id: 'a' });
  sync('tracker.close', { id: 'a' });
  sync('tracker.set-status', { id: 'a', status: 'closed' });
  expect(events.map(e => e.event)).toEqual(['bead.started', 'bead.finished']);
  expect(events[0]).toMatchObject({ bead_id: 'a', from_status: 'open', to_status: 'in_progress', run_id: 'first', trd_slug: 'demo' });
  expect(events[0].title).not.toContain('hide-me');
});

test('reopen and missing-reference reset permit legitimate later starts and finishes', () => {
  for (const status of ['in_progress', 'open', 'in_progress', 'closed', 'open', 'in_progress', 'closed']) {
    sync('tracker.set-status', { id: 'a', status });
  }
  expect(events.map(e => e.event)).toEqual(['bead.started', 'bead.started', 'bead.finished', 'bead.started', 'bead.finished']);
});

test('create and create-detailed replay require a new verified identity', () => {
  sync('tracker.create-detailed', { title: 'Created', externalKey: 'new' });
  sync('tracker.create-detailed', { title: 'Created', externalKey: 'new' });
  sync('tracker.create', { title: 'Created' });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ event: 'bead.created', bead_id: 'new', from_status: 'none', to_status: 'open' });
});

test('failed capabilities and notes updates emit nothing and preserve the exact result', () => {
  const result = sync('tracker.set-status', { id: 'a', status: 'closed', fail: true });
  expect(result).toEqual({ ok: false, error: { code: 'TOOL_FAILED', message: 'fake failure' } });
  sync('tracker.update', { id: 'a', fields: 'notes' });
  expect(events).toEqual([]);
});

test('a write followed by malformed adapter output still emits its verified transition without hiding failure', () => {
  const result = sync('tracker.close', { id: 'a', badOutput: true });
  expect(result.ok).toBe(false);
  expect(result.error.code).toBe('BAD_OUTPUT');
  expect(events.map(e => e.event)).toEqual(['bead.finished']);
  sync('tracker.close', { id: 'a' });
  expect(events).toHaveLength(1);
});

test('a created identity survives a missing returned ID by verifying the inventory delta', () => {
  expect(sync('tracker.create', { title: 'New', badOutput: true }).ok).toBe(false);
  sync('tracker.create', { title: 'New' });
  expect(events.map(e => e.event)).toEqual(['bead.created']);
});

test('no configuration, no selection, and recursive shell handlers do no observation work', () => {
  bridge.gate.mockReturnValue(null);
  sync('tracker.set-status', { id: 'a', status: 'in_progress' });
  expect(calls).toEqual(['tracker.set-status']);
  bridge.gate.mockReturnValue({ config: { events: selection }, projectRoot: root });
  calls = [];
  sync('tracker.close', { id: 'a' }, { ...opts, parentEnv: { ENSEMBLE_EVENT: 'bead.started' } });
  expect(calls).toEqual(['tracker.close']);
});

test('handler/bridge failure is warning only and a replay does not retry the handler', () => {
  bridge.deliverSync.mockImplementation(() => { throw new Error('handler crash'); });
  expect(sync('tracker.close', { id: 'a' })).toEqual({ ok: true, data: { id: 'a' } });
  sync('tracker.close', { id: 'a' });
  expect(bridge.deliverSync).toHaveBeenCalledTimes(1);
  expect(opts.beadHooks.warn).toHaveBeenCalled();
  expect(calls.filter(c => c === 'tracker.close')).toHaveLength(2);
});

test('unsafe state paths skip delivery but cannot prevent the mutation', () => {
  const outside = fs.mkdtempSync(path.join(path.dirname(root), 'bead-observer-outside-'));
  try {
    fs.symlinkSync(outside, path.join(root, '.ensemble'));
    expect(sync('tracker.close', { id: 'a' }).ok).toBe(true);
    expect(items.a.status).toBe('closed');
    expect(events).toEqual([]);
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(opts.beadHooks.warn).toHaveBeenCalled();
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
});

test('async and sync paths share transition state after a later export/commit failure', async () => {
  const result = await runObserved(adapter, 'tracker.close-with-reason', { id: 'a' }, opts, async (...args) => raw(...args));
  expect(result.ok).toBe(true);
  // The surrounding engine verb can fail after closure; retry sees the live closed state.
  sync('tracker.close', { id: 'a' }, { ...opts, runId: 'resumed' });
  expect(events).toHaveLength(1);
  expect(events[0].event).toBe('bead.finished');
});

test('overlapping async calls serialize snapshots and claim only one transition', async () => {
  await Promise.all([1, 2].map(() => runObserved(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts, async (...args) => {
    await new Promise(resolve => setTimeout(resolve, 10));
    return raw(...args);
  })));
  expect(events).toHaveLength(1);
});

test('unreadable observation state cannot invent a transition or prevent the original write', () => {
  raw.mockImplementationOnce(() => ({ ok: false, error: { code: 'UNAVAILABLE' } }));
  expect(sync('tracker.close', { id: 'a' }).ok).toBe(true);
  expect(items.a.status).toBe('closed');
  expect(events).toEqual([]);
  expect(calls.filter(c => c === 'tracker.close')).toHaveLength(1);
  expect(opts.beadHooks.warn).toHaveBeenCalled();
});

test('corrupt transition state consumes no handler attempt and leaves operation successful', () => {
  sync('tracker.set-status', { id: 'a', status: 'in_progress' });
  const home = path.join(root, '.ensemble/state/bead-events');
  const dir = path.join(home, fs.readdirSync(home)[0]);
  const record = fs.readdirSync(dir).find(name => name.endsWith('.json'));
  fs.writeFileSync(path.join(dir, record), '{bad-json');
  events = [];
  expect(sync('tracker.close', { id: 'a' }).ok).toBe(true);
  expect(events).toEqual([]);
  expect(opts.beadHooks.warn).toHaveBeenCalled();
});

test('a lock stranded by process death fails open with a warning and no duplicate attempt', () => {
  sync('tracker.set-status', { id: 'a', status: 'in_progress' });
  const home = path.join(root, '.ensemble/state/bead-events');
  const dir = path.join(home, fs.readdirSync(home)[0]);
  fs.writeFileSync(path.join(dir, 'observation.lock'), 'dead process');
  jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(6000);
  expect(sync('tracker.close', { id: 'a' }).ok).toBe(true);
  expect(events.map(e => e.event)).toEqual(['bead.started']);
  expect(opts.beadHooks.warn).toHaveBeenCalledWith(expect.stringContaining('lock busy'));
});

test('lock initialization failure closes its descriptor and does not strand a new lock', () => {
  const write = fs.writeFileSync;
  jest.spyOn(fs, 'writeFileSync').mockImplementation((file, ...args) => {
    if (typeof file === 'number') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return write(file, ...args);
  });
  expect(sync('tracker.close', { id: 'a' }).ok).toBe(true);
  const home = path.join(root, '.ensemble/state/bead-events');
  const dir = path.join(home, fs.readdirSync(home)[0]);
  expect(fs.existsSync(path.join(dir, 'observation.lock'))).toBe(false);
  expect(events).toEqual([]);
});

test('an explicitly incomplete create inventory skips observation without blocking creation', () => {
  raw.mockImplementationOnce(() => ({ ok: true, data: { items: [], total: 99, has_more: true } }));
  expect(sync('tracker.create', { title: 'New' }).ok).toBe(true);
  expect(items.new).toBeDefined();
  expect(events).toEqual([]);
  expect(opts.beadHooks.warn).toHaveBeenCalled();
});
