'use strict';

/** TRD-005-TEST: attribution to phases and totals. Synthetic fixtures and fixture prices only. */

const lr = require('../lib/lifecycle-report');

const T = (hm) => `2026-12-22T${hm}:00.000Z`;
const e = (phase, event, hm) => ({ phase, event, ref: null, ts: T(hm) });
const span = (phase, a, b) => [e(phase, 'start', a), e(phase, 'end', b)];
const PL = { ok: true, models: { m: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0 } } };
// One million input tokens at 1 USD per million = 1 USD per record.
const rec = (hm) => ({ ts: T(hm), model: 'm', inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
const build = (entries, records, extra = {}) => lr.buildPhaseReport({
  entries, pair: {}, usage: { ok: true, records, skippedLines: 0 }, priceList: PL, ...extra,
});
const byName = (r, n) => r.phases.find(p => p.phase === n);

describe('attributeUsage', () => {
  test('overlapping spans: a record counts once, in the earliest-started covering span', () => {
    const spans = [
      { phase: 'Test', startMs: Date.parse(T('10:30')), endMs: Date.parse(T('12:00')) },
      { phase: 'Implement', startMs: Date.parse(T('10:00')), endMs: Date.parse(T('11:00')) },
    ];
    const r = lr.attributeUsage([rec('10:15'), rec('10:45'), rec('11:30'), rec('13:00')], spans);
    expect(r.byPhase.Implement.map(x => x.ts)).toEqual([T('10:15'), T('10:45')]);
    expect(r.byPhase.Test.map(x => x.ts)).toEqual([T('11:30')]);
    expect(r.unattributed.map(x => x.ts)).toEqual([T('13:00')]);
  });
  test('an unreadable timestamp is unattributed, not dropped', () => {
    const r = lr.attributeUsage([{ ts: 'garbage' }], [{ phase: 'Plan', startMs: 0, endMs: 10 }]);
    expect(r.unattributed).toHaveLength(1);
  });
});

describe('no double count', () => {
  test('overlapping spans: phase costs plus unattributed equal the cost of all usage once', () => {
    const entries = [...span('Implement', '10:00', '11:00'), ...span('Test', '10:30', '12:00'), ...span('Verification', '10:45', '11:15')];
    const records = [rec('10:10'), rec('10:40'), rec('10:50'), rec('11:10'), rec('11:40'), rec('15:00')];
    const r = build(entries, records);
    const phaseSum = r.phases.reduce((a, p) => a + (p.cost.usd || 0), 0);
    expect(phaseSum + r.unattributed.cost.usd).toBeCloseTo(records.length, 9);
    // #640 decision 4: the total is the real spend, so it includes the unattributed usage.
    expect(r.totals.cost.usd).toBeCloseTo(records.length, 9);
    expect(r.phases.reduce((a, p) => a + p.usageRecords, 0) + r.unattributed.records).toBe(records.length);
    expect(r.unattributed.records).toBe(1);
    expect(r.totals.cost.excludesUnattributed).toBe(false);
    expect(r.totals.cost.includesUnattributedUsd).toBeCloseTo(1, 9);
  });
  test('no unattributed usage: the total is the phase sum', () => {
    const r = build([...span('Implement', '10:00', '11:00')], [rec('10:30')]);
    expect(r.totals.cost.excludesUnattributed).toBe(false);
    expect(r.totals.cost.usd).toBe(1);
  });
  test('a non-finite phase figure makes the phase unknown, not a poisoned total', () => {
    const r = build([...span('Implement', '10:00', '11:00')], [rec('10:30')], { priceUsage: () => ({ label: 'measured', usd: NaN }) });
    expect(Number.isNaN(r.totals.cost.usd)).toBe(false);
    const impl = lr.figuresOf({ tag: 't', report: r }).phases.find(p => p.phase === 'Implement');
    expect(impl.cost.label).toBe('unknown');
    expect(impl.cost.usd).toBeNull();
  });
});

describe('empty phase kept', () => {
  test('no Test activity: Test appears as no recorded activity, with unknown time and cost', () => {
    const r = build([...span('Implement', '10:00', '11:00')], [rec('10:30')]);
    expect(r.phases.map(p => p.phase)).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
    expect(byName(r, 'Test')).toMatchObject({ status: 'no recorded activity', elapsedSec: 'unknown', activeSec: 'unknown' });
    expect(byName(r, 'Test').cost.label).toBe('unknown');
    expect(byName(r, 'Implement').status).toBe('recorded');
  });
  test('a phase with a broken record is unknown but still present, with its reason', () => {
    const r = build([e('Test', 'start', '10:00')], []);
    expect(byName(r, 'Test')).toMatchObject({ status: 'unknown', elapsedSec: 'unknown' });
    expect(byName(r, 'Test').reason).toMatch(/no end/);
  });
});

describe('totals', () => {
  const full = [...span('Plan', '08:00', '09:00'), ...span('Implement', '09:00', '11:00'), ...span('Test', '11:00', '12:00'), ...span('Verification', '12:00', '13:00')];
  test('four known phases: totals equal the sums, not partial, shares add to one', () => {
    const r = build(full, [rec('08:30'), rec('09:30'), rec('10:30'), rec('11:30'), rec('12:30')]);
    expect(r.totals.elapsedSec).toBe(5 * 3600);
    expect(r.totals.cost).toMatchObject({ label: 'measured', partial: false, phasesUnknown: 0 });
    expect(r.totals.cost.usd).toBeCloseTo(r.phases.reduce((a, p) => a + p.cost.usd, 0), 9);
    expect(r.totals.elapsedSec).toBe(r.phases.reduce((a, p) => a + p.elapsedSec, 0)); // back-to-back phases: wall-clock equals the sum
    expect(r.phases.reduce((a, p) => a + p.share.active, 0)).toBeCloseTo(1, 9);
    expect(r.phases.reduce((a, p) => a + p.share.cost, 0)).toBeCloseTo(1, 9);
  });
  test('one unknown phase: totals are partial and name the phase left out', () => {
    const r = build(full.filter(x => x.phase !== 'Test'), [rec('08:30'), rec('09:30'), rec('12:30')]);
    expect(r.totals.time).toMatchObject({ partial: true, phasesUnknown: 1, phasesKnown: 3, missingPhases: ['Test'] });
    expect(r.totals.cost).toMatchObject({ label: 'partial', partial: true, missingPhases: ['Test'] });
  });
  test('phases with spans but no usage while usage exists: cost unknown and named, not zero', () => {
    const r = build(full, [rec('08:30')]);
    expect(r.totals.cost.missingPhases).toEqual(['Implement', 'Test', 'Verification']);
    expect(r.totals.cost.usd).toBe(1);
  });
});

describe('usage source and activity', () => {
  test('unavailable usage: cost is unknown everywhere, never zero; time still reported', () => {
    const r = build([...span('Implement', '10:00', '11:00')], [], { usage: { ok: false, status: 'unavailable', reason: 'no usage source for runtime x' } });
    expect(byName(r, 'Implement').cost).toMatchObject({ label: 'unknown', usd: null });
    expect(byName(r, 'Implement').elapsedSec).toBe(3600);
    expect(r.totals.cost).toMatchObject({ label: 'unknown', usd: null });
    expect(r.usage).toMatchObject({ ok: false, status: 'unavailable' });
  });
  test('skippedLines from readUsage is carried into the model', () => {
    const r = build([...span('Implement', '10:00', '11:00')], [rec('10:30')], { usage: { ok: true, records: [rec('10:30')], skippedLines: 3 } });
    expect(r.usage.skippedLines).toBe(3);
  });
  test('a 2 h silence inside a span stays active time (#640 decision 3)', () => {
    const r = build([...span('Implement', '10:00', '13:00')], [rec('10:10'), rec('10:20'), rec('12:50')]);
    const p = byName(r, 'Implement');
    expect(p.elapsedSec).toBe(3 * 3600);
    expect(p.activeSec).toBe(p.elapsedSec);
    expect(p.gaps).toEqual([]);
  });
  test('Plan uses a run-index window and its segments feed attribution', () => {
    const run = { runId: 'r1', createdAt: T('08:00'), artifacts: [{ type: 'trd', path: 'docs/TRD/TRD-x.md', documentId: 'TRD-x', version: '1', producingStage: 'beads_plan', recordedAt: T('09:00') }] };
    const r = build([], [rec('08:30'), rec('09:30')], { pair: { prdPath: 'a.md', trdPath: 'b.md' }, runReader: () => ({ ok: true, run }) });
    expect(byName(r, 'Plan')).toMatchObject({ status: 'recorded', elapsedSec: 3600, usageRecords: 1 });
    expect(r.plan).toMatchObject({ source: 'run-index', runIds: ['r1'] });
    expect(r.unattributed.records).toBe(1);
  });
});
