'use strict';

/** TRD-001-TEST: usage source registry with read / not-read status (PRD REQ-001). Synthetic fixtures only. */

const path = require('path');
const os = require('os');
const us = require('../lib/lifecycle-usage-sources');

const SESSION_DIR = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'proj');
const RUNTIMES = ['Claude Code', 'Codex', 'OpenCode', 'Pi', 'OMP', 'Foreman'];
const NOT_READ = ['Codex', 'OpenCode', 'Pi', 'OMP', 'Foreman'];

describe('readUsageSources', () => {
  test('one entry per registered runtime, in registry order', () => {
    const r = us.readUsageSources({ sessionDir: SESSION_DIR });
    expect(r.sources.map(s => s.runtime)).toEqual(RUNTIMES);
    expect(us.USAGE_SOURCE_RUNTIMES).toEqual(RUNTIMES);
  });

  test('a runtime with no reader is not-read with the fixed sentence and no records', () => {
    const r = us.readUsageSources({ sessionDir: SESSION_DIR });
    for (const name of NOT_READ) {
      const s = r.sources.find(x => x.runtime === name);
      expect(s).toEqual({ runtime: name, status: 'not-read', reason: `no verified usage record for ${name}` });
    }
  });

  test('Claude Code with opened records is read and contributes records', () => {
    const r = us.readUsageSources({ sessionDir: SESSION_DIR });
    const s = r.sources.find(x => x.runtime === 'Claude Code');
    expect(s).toEqual({ runtime: 'Claude Code', status: 'read' });
    expect(r.records.length).toBeGreaterThan(0);
  });

  test('Claude Code stays read when no record falls in the window', () => {
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, windowStartMs: Date.parse('2001-01-01T00:00:00Z'), windowEndMs: Date.parse('2001-01-02T00:00:00Z') });
    expect(r.sources.find(x => x.runtime === 'Claude Code').status).toBe('read');
  });

  test('Claude Code with a missing session directory is not-read with a reason and no zero cost', () => {
    const r = us.readUsageSources({ sessionDir: path.join(os.tmpdir(), 'no-such-dir-xyz') });
    const s = r.sources.find(x => x.runtime === 'Claude Code');
    expect(s.status).toBe('not-read');
    expect(s.reason).toBe('session directory not found');
    expect(r.records).toEqual([]);
  });

  test('no reason or note contains an absolute path or the home directory', () => {
    const r = us.readUsageSources({ sessionDir: path.join(os.homedir(), 'no-such-dir-xyz') });
    for (const s of r.sources) {
      if (s.reason) {
        expect(s.reason).not.toContain(os.homedir());
        expect(s.reason).not.toMatch(/(^|\s)\/[A-Za-z0-9._-]+\//);
      }
    }
  });
});

describe('TRD-002 extension point with attribution', () => {
  const rec = (model, input) => ({ ts: '2026-01-01T00:00:00Z', model, inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
  const prices = { ok: true, models: { 'm-1': { input: 1, output: 1, cacheWrite: 1, cacheRead: 1 } } };

  test('a supplied source is merged, priced like Claude records, and read', () => {
    const src = { runtime: 'Zed', attribution: 'exact', read: () => ({ ok: true, records: [rec('m-1', 1e6)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [src] });
    expect(r.sources.find(s => s.runtime === 'Zed')).toEqual({ runtime: 'Zed', status: 'read' });
    const mine = r.records.filter(x => x.model === 'm-1');
    expect(us.priceUsage(mine, prices)).toEqual({ label: 'measured', currency: 'USD', usd: 1 });
  });

  test('a throwing or unrecognised source is not-read with a reason and no records', () => {
    const boom = { runtime: 'Boom', read: () => { throw new Error('bad'); } };
    const odd = { runtime: 'Odd', read: () => ({ ok: true, records: 'nope' }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [boom, odd] });
    expect(r.sources.find(s => s.runtime === 'Boom')).toMatchObject({ status: 'not-read', reason: expect.stringContaining('bad') });
    expect(r.sources.find(s => s.runtime === 'Odd')).toMatchObject({ status: 'not-read', reason: expect.any(String) });
    expect(r.records.some(x => x.model === 'm-1')).toBe(false);
  });

  test('cost from only a shared source says it includes other sessions, and so does a mix with other sources', () => {
    const shared = { runtime: 'Sh', attribution: 'shared', read: () => ({ ok: true, records: [rec('m-1', 1e6)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [shared] });
    const only = r.records.filter(x => x.attribution === 'shared');
    expect(us.priceUsage(only, prices)).toMatchObject({ label: 'measured', note: 'includes other sessions' });
    // A phase that also holds records from a source that can be told apart still includes the shared source's other sessions.
    expect(us.priceUsage([...only, { ...rec('m-1', 1), attribution: 'exact' }], prices).note).toBe('includes other sessions');
    expect(us.priceUsage([{ ...rec('m-1', 1), attribution: 'exact' }], prices).note).toBeUndefined();
  });

  test('a model with no price in a further source is unknown and named', () => {
    const src = { runtime: 'Zed', read: () => ({ ok: true, records: [rec('mystery-9', 5)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [src] });
    const c = us.priceUsage(r.records.filter(x => x.model === 'mystery-9'), prices);
    expect(c).toMatchObject({ label: 'unknown', usd: null, models: ['mystery-9'] });
  });
});
