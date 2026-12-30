'use strict';

/** TRD-002-TEST: extension point for further usage sources with attribution (PRD REQ-002). Synthetic fixtures only. */

const path = require('path');
const us = require('../lib/lifecycle-usage-sources');

const SESSION_DIR = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'proj');
const rec = (model, input) => ({ ts: '2026-01-01T00:00:00Z', model, inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
const prices = { ok: true, models: { 'm-1': { input: 1, output: 1, cacheWrite: 1, cacheRead: 1 } } };
const find = (r, name) => r.sources.find(s => s.runtime === name);

describe('TRD-002-TEST extension point', () => {
  test('second source measured: priced model gives a measured cost and both sources are read', () => {
    const second = { runtime: 'Synthetic', attribution: 'exact', read: () => ({ ok: true, records: [rec('m-1', 2e6)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [second] });
    expect(find(r, 'Claude Code').status).toBe('read');
    expect(find(r, 'Synthetic').status).toBe('read');
    expect(us.priceUsage(r.records.filter(x => x.model === 'm-1'), prices)).toEqual({ label: 'measured', currency: 'USD', usd: 2 });
  });

  test('broken source: not-read with a reason, and the other source figure is unchanged', () => {
    const good = { runtime: 'Good', read: () => ({ ok: true, records: [rec('m-1', 3e6)] }) };
    const broken = { runtime: 'Broken', read: () => { throw new Error('disk on fire'); } };
    const before = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [good] });
    const after = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [good, broken] });
    const b = find(after, 'Broken');
    expect(b.status).toBe('not-read');
    expect(b.reason).toEqual(expect.stringContaining('disk on fire'));
    expect(find(after, 'Good').status).toBe('read');
    expect(after.records).toEqual(before.records);
    expect(us.priceUsage(after.records.filter(x => x.model === 'm-1'), prices))
      .toEqual(us.priceUsage(before.records.filter(x => x.model === 'm-1'), prices));
  });

  test('shared label: a shared source priced alone carries "includes other sessions"', () => {
    const shared = { runtime: 'Shared', attribution: 'shared', read: () => ({ ok: true, records: [rec('m-1', 1e6)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [shared] });
    expect(find(r, 'Shared')).toEqual({ runtime: 'Shared', status: 'read', attribution: 'shared' });
    const cost = us.priceUsage(r.records.filter(x => x.attribution === 'shared'), prices);
    expect(cost).toMatchObject({ label: 'measured', usd: 1, note: 'includes other sessions' });
  });

  test('shared label: a phase holding Claude Code and shared-source records is labelled too', () => {
    const exact = { ...rec('m-1', 1e6), attribution: 'exact' };
    const shared = { ...rec('m-1', 1e6), attribution: 'shared' };
    expect(us.priceUsage([exact, shared], prices)).toMatchObject({ label: 'measured', usd: 2, note: 'includes other sessions' });
    expect(us.priceUsage([exact, exact], prices)).toEqual({ label: 'measured', currency: 'USD', usd: 2 });
  });

  test('unpriced model: unknown, no figure, and the model is named', () => {
    const src = { runtime: 'Synthetic', read: () => ({ ok: true, records: [rec('mystery-9', 5)] }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [src] });
    const c = us.priceUsage(r.records.filter(x => x.model === 'mystery-9'), prices);
    expect(c).toMatchObject({ label: 'unknown', usd: null, models: ['mystery-9'] });
    expect(c.reason).toContain('mystery-9');
  });
});
