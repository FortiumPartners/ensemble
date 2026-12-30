'use strict';

/** TRD-003-TEST: window, elapsed and active time arithmetic. Synthetic fixtures only. */

const lr = require('../lib/lifecycle-report');

const T = (hm, day = '22') => `2026-12-${day}T${hm}:00.000Z`;
const e = (phase, event, ts) => ({ phase, event, ref: null, ts });

describe('uninterrupted (AC-004-1)', () => {
  test('10:00 to 11:00 -> elapsed and active are 3600 s, no gaps', () => {
    const t = lr.phaseTime([e('Implement', 'start', T('10:00')), e('Implement', 'end', T('11:00'))], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 3600, activeSec: 3600, gaps: [] });
  });

  test('activity records inside a span change nothing', () => {
    const t = lr.computeTime([{ startMs: Date.parse(T('10:00')), endMs: Date.parse(T('11:00')) }],
      { activity: [T('10:20'), T('10:40')] });
    expect(t).toMatchObject({ elapsedSec: 3600, activeSec: 3600, gaps: [] });
  });
});

describe('parked gap (AC-004-2)', () => {
  test('2 h between a failed end and the retry start is in elapsed, out of active, and named', () => {
    const entries = [
      e('Test', 'start', T('10:00')), e('Test', 'end', T('10:30')),
      e('Test', 'start', T('12:30')), e('Test', 'end', T('13:00')),
    ];
    const t = lr.phaseTime(entries, 'Test');
    expect(t.elapsedSec).toBe(3 * 3600);
    expect(t.activeSec).toBe(3600);
    expect(t.gaps).toEqual([{ startMs: Date.parse(T('10:30')), endMs: Date.parse(T('12:30')), seconds: 7200, kind: 'parked' }]);
  });

  test('a 2 h silence inside one span is active time, not a gap (#640 decision 3)', () => {
    const t = lr.phaseTime([e('Test', 'start', T('10:00')), e('Test', 'end', T('13:00'))], 'Test',
      { activity: [T('10:10'), T('10:30'), T('12:30'), T('12:40')] });
    expect(t.elapsedSec).toBe(3 * 3600);
    expect(t.activeSec).toBe(3 * 3600);
    expect(t.gaps).toEqual([]);
  });

  test('there is no idle threshold any more', () => {
    expect(lr.DEFAULT_IDLE_THRESHOLD_SEC).toBeUndefined();
    const seg = [{ startMs: Date.parse(T('10:00')), endMs: Date.parse(T('11:00')) }];
    expect(lr.computeTime(seg, { activity: [T('10:00'), T('10:31')], idleThresholdSec: 0 })).toMatchObject({ activeSec: 3600, gaps: [] });
  });
});

describe('unfinished or missing records (AC-004-3)', () => {
  test.each([
    ['start with no end', [e('Verification', 'start', T('10:00'))]],
    ['end with no start', [e('Verification', 'end', T('10:00'))]],
    ['no records for the phase', [e('Plan', 'start', T('10:00')), e('Plan', 'end', T('11:00'))]],
    ['second start never ended', [e('Verification', 'start', T('10:00')), e('Verification', 'end', T('10:30')), e('Verification', 'start', T('11:00'))]],
    ['unparseable timestamp', [e('Verification', 'start', 'not a time'), e('Verification', 'end', T('11:00'))]],
  ])('%s -> both unknown', (_n, entries) => {
    const t = lr.phaseTime(entries, 'Verification');
    expect(t.elapsedSec).toBe('unknown');
    expect(t.activeSec).toBe('unknown');
  });
});

describe('parallel tracks pair marks by ref', () => {
  const m = (event, hhmm, ref) => ({ phase: 'Implement', event, ts: T(hhmm), ref });
  test('interleaved start,start,end,end with refs is timed as the union span', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('start', '10:10', 'b'), m('end', '10:30', 'a'), m('end', '10:50', 'b')], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 3000, activeSec: 3000, gaps: [] });
  });
  test('overlap is counted once, not summed', () => {
    const segs = lr.segmentsFromEntries([m('start', '10:00', 'a'), m('start', '10:10', 'b'), m('end', '10:30', 'a'), m('end', '10:40', 'b')], 'Implement');
    expect(segs.segments).toHaveLength(2);
    expect(lr.computeTime(segs.segments).activeSec).toBe(2400);
  });
  test('same-ref sequential retries pair in order and the park gap is removed from active', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('end', '10:10', 'a'), m('start', '11:00', 'a'), m('end', '11:10', 'a')], 'Implement');
    expect(t.elapsedSec).toBe(4200);
    expect(t.activeSec).toBe(1200);
    expect(t.gaps).toHaveLength(1);
  });
  test('a start whose ref never ends is unknown even when another ref closed', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('start', '10:10', 'b'), m('end', '10:30', 'b')], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 'unknown', activeSec: 'unknown', reason: 'Implement has a start with no end' });
  });
  test('an end whose ref never started is unknown', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('end', '10:30', 'b')], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 'unknown', reason: 'Implement has an end with no start' });
  });
  test('two starts in a row for one ref: the first is an interrupted attempt, the retry decides (AC-004-2)', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('start', '10:05', 'a'), m('end', '10:30', 'a')], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 1800, activeSec: 1500, interruptedAttempts: 1 });
    expect(t.gaps).toEqual([expect.objectContaining({ kind: 'interrupted', seconds: 300 })]);
  });
  test('a crashed attempt followed by a retry that never ends is still unknown for that phase', () => {
    const t = lr.phaseTime([m('start', '10:00', 'a'), m('start', '10:05', 'a')], 'Implement');
    expect(t).toMatchObject({ elapsedSec: 'unknown', reason: 'Implement has a start with no end' });
  });
  test('crash then retry stays known on every later regeneration of the append-only ledger', () => {
    const base = [m('start', '10:00', 'a'), m('start', '10:05', 'a'), m('end', '10:30', 'a')];
    expect(lr.phaseTime(base, 'Implement').elapsedSec).toBe(1800);
    expect(lr.phaseTime([...base, m('start', '11:00', 'b'), m('end', '11:10', 'b')], 'Implement').elapsedSec).toBe(4200);
  });
  test('marks without a ref keep the old in-order pairing', () => {
    expect(lr.phaseTime([m('start', '10:00', null), m('end', '10:20', null)], 'Implement').elapsedSec).toBe(1200);
    expect(lr.phaseTime([m('start', '10:00'), m('start', '10:05'), m('end', '10:20')], 'Implement').interruptedAttempts).toBe(1);
  });
});

describe('negative delta', () => {
  test('end before start is clamped to 0, never negative', () => {
    const t = lr.phaseTime([e('Test', 'start', T('11:00')), e('Test', 'end', T('10:00'))], 'Test');
    expect(t).toMatchObject({ elapsedSec: 0, activeSec: 0 });
  });
});

describe('Plan window and run lookup', () => {
  const pair = { prdPath: 'docs/PRD/PRD-x.md', trdPath: 'docs/TRD/TRD-x.md' };
  const run = (runId, createdAt, planAt) => ({
    runId, createdAt,
    artifacts: [{ type: 'trd', path: pair.trdPath, producingStage: 'trd_create', recordedAt: T('09:00') },
      ...(planAt ? [{ type: 'trd', path: pair.trdPath, producingStage: 'beads_plan', recordedAt: planAt }] : [])],
  });

  test('window runs from run creation to the beads_plan artifact', () => {
    const t = lr.planTime(pair, () => ({ ok: true, run: run('r1', T('08:00'), T('08:45')) }), []);
    expect(t).toMatchObject({ elapsedSec: 2700, activeSec: 2700, source: 'run-index', runIds: ['r1'] });
  });

  test('looks up both paths and returns every distinct run id', () => {
    const calls = [];
    const reader = p => { calls.push(p); return { ok: true, run: p === pair.prdPath ? run('r1', T('08:00'), T('08:30')) : run('r2', T('08:10'), T('08:40')) }; };
    const found = lr.lookupRuns(pair, reader);
    expect(calls).toEqual([pair.prdPath, pair.trdPath]);
    expect(found.runIds).toEqual(['r1', 'r2']);
  });

  test('the same run found by both paths is returned once', () => {
    const found = lr.lookupRuns(pair, () => ({ ok: true, run: run('r1', T('08:00'), T('08:30')) }));
    expect(found.runIds).toEqual(['r1']);
  });

  test('no run -> Plan time from marks', () => {
    const t = lr.planTime(pair, () => ({ ok: true, run: null }), [e('Plan', 'start', T('08:00')), e('Plan', 'end', T('09:00'))]);
    expect(t).toMatchObject({ elapsedSec: 3600, source: 'marks', runIds: [] });
  });

  test('no run and no marks -> unknown', () => {
    const t = lr.planTime(pair, () => null, []);
    expect(t).toMatchObject({ elapsedSec: 'unknown', activeSec: 'unknown', source: 'none', runIds: [] });
  });

  test('a failing reader never throws and is recorded', () => {
    let t;
    expect(() => { t = lr.planTime(pair, () => { throw new Error('boom'); }, []); }).not.toThrow();
    expect(t.lookupErrors).toHaveLength(2);
    expect(t.elapsedSec).toBe('unknown');
  });

  test('a CLI error envelope is recorded, not treated as a run', () => {
    const found = lr.lookupRuns(pair, () => ({ ok: false, code: 'INVALID_INPUT', message: 'bad path' }));
    expect(found.runs).toEqual([]);
    expect(found.errors[0].message).toBe('bad path');
  });

  test('default reader calls run-index-cli resolve-by-artifact with the path on stdin', () => {
    const seen = [];
    const reader = lr.makeRunIndexReader('/proj', (file, args, input) => { seen.push({ args, input: JSON.parse(input) }); return '{"ok":true,"run":null}'; });
    expect(reader(pair.trdPath)).toEqual({ ok: true, run: null });
    expect(seen[0].args[0]).toMatch(/run-index-cli\.js$/);
    expect(seen[0].args[1]).toBe('resolve-by-artifact');
    expect(seen[0].input).toEqual({ projectRoot: '/proj', path: pair.trdPath });
  });
});

describe('robustness', () => {
  const ms = hm => Date.parse(T(hm));
  test('overlapping segments are merged, not double counted', () => {
    const t = lr.computeTime([{ startMs: ms('10:00'), endMs: ms('11:00') }, { startMs: ms('10:30'), endMs: ms('11:30') }]);
    expect(t).toMatchObject({ elapsedSec: 5400, activeSec: 5400, gaps: [] });
  });
  test('a negative delta inside a multi-segment phase is clamped', () => {
    const t = lr.computeTime([{ startMs: ms('10:00'), endMs: ms('10:30') }, { startMs: ms('12:00'), endMs: ms('11:00') }]);
    expect(t.activeSec).toBe(1800);
    expect(t.elapsedSec).toBe(7200);
    expect(t.gaps).toHaveLength(1);
  });
  test('reader keeps the CLI error envelope from a non-zero exit', () => {
    const reader = lr.makeRunIndexReader('/p', () => { const err = new Error('exit 1'); err.stdout = '{"ok":false,"code":"INVALID_INPUT","message":"bad"}'; throw err; });
    expect(reader('x')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const bad = lr.makeRunIndexReader('/p', () => { throw new Error('spawn'); });
    expect(() => bad('x')).toThrow('spawn');
  });
  test('runs lacking a beads_plan artifact are listed as skipped', () => {
    const t = lr.planTime({ prdPath: 'docs/PRD/PRD-x.md' }, () => ({ ok: true, run: { runId: 'r9', createdAt: T('08:00'), artifacts: [] } }), []);
    expect(t.skippedRunIds).toEqual(['r9']);
  });
  test('mixed runs: usable one is used, the other is listed as skipped', () => {
    const good = { runId: 'g', createdAt: T('08:00'), artifacts: [{ producingStage: 'beads_plan', recordedAt: T('08:30') }] };
    const bad = { runId: 'b', createdAt: 'nope', artifacts: [{ producingStage: 'beads_plan', recordedAt: T('08:30') }] };
    const t = lr.planTime({ prdPath: 'docs/PRD/PRD-x.md', trdPath: 'docs/TRD/TRD-x.md' }, p => ({ ok: true, run: p.includes('PRD') ? good : bad }), []);
    expect(t).toMatchObject({ elapsedSec: 1800, runIds: ['g', 'b'], skippedRunIds: ['b'] });
  });
  test('a run record without a runId is reported, not dropped silently', () => {
    const f = lr.lookupRuns({ prdPath: 'docs/PRD/PRD-x.md' }, () => ({ ok: true, run: { createdAt: T('08:00') } }));
    expect(f.runs).toEqual([]);
    expect(f.errors[0].message).toMatch(/runId/);
  });
  test('{ok:true} with no run key is no run, not an error', () => {
    const f = lr.lookupRuns({ prdPath: 'docs/PRD/PRD-x.md' }, () => ({ ok: true }));
    expect(f).toMatchObject({ runs: [], errors: [] });
  });
  test('a run without beads_plan falls back to Plan marks and still reports ids', () => {
    const pair = { trdPath: 'docs/TRD/TRD-x.md' };
    const t = lr.planTime(pair, () => ({ ok: true, run: { runId: 'r1', createdAt: T('08:00'), artifacts: [] } }),
      [e('Plan', 'start', T('08:00')), e('Plan', 'end', T('09:00'))]);
    expect(t).toMatchObject({ elapsedSec: 3600, source: 'marks', runIds: ['r1'], skippedRunIds: ['r1'] });
  });
  test('default exec is bounded: timeout, maxBuffer and piped stdio', () => {
    const cp = require('child_process');
    const spy = jest.spyOn(cp, 'execFileSync').mockReturnValue('{"ok":true,"run":null}');
    try {
      lr.makeRunIndexReader('/p')('docs/PRD/PRD-x.md');
      const opts = spy.mock.calls[0][2];
      expect(opts.timeout).toBeGreaterThan(0);
      expect(opts.maxBuffer).toBeGreaterThan(0);
      expect(opts.stdio).toEqual(['pipe', 'pipe', 'pipe']);
    } finally {
      spy.mockRestore();
    }
  });
  test('a re-planned run uses its latest beads_plan artifact', () => {
    const run = { runId: 'r1', createdAt: T('08:00'), artifacts: [
      { producingStage: 'beads_plan', recordedAt: T('09:00') }, { producingStage: 'beads_plan', recordedAt: T('08:30') }] };
    expect(lr.planSegmentFromRun(run)).toEqual({ startMs: Date.parse(T('08:00')), endMs: Date.parse(T('09:00')) });
  });
  test('a non-object run result is reported', () => {
    const f = lr.lookupRuns({ prdPath: 'docs/PRD/PRD-x.md' }, () => ({ ok: true, run: 'x' }));
    expect(f.runs).toEqual([]);
    expect(f.errors).toHaveLength(1);
  });
  test('non-ISO timestamps are unknown, not leniently parsed', () => {
    expect(lr.phaseTime([e('Test', 'start', '1'), e('Test', 'end', 'Dec 5')], 'Test').elapsedSec).toBe('unknown');
  });
  test('an impossible calendar date is unknown, not rolled over', () => {
    expect(lr.phaseTime([e('Test', 'start', '2026-02-30T10:00:00.000Z'), e('Test', 'end', '2026-03-02T11:00:00.000Z')], 'Test').elapsedSec).toBe('unknown');
  });
  test('activity outside a segment is ignored', () => {
    const seg = [{ startMs: Date.parse(T('10:00')), endMs: Date.parse(T('11:00')) }];
    expect(lr.computeTime(seg, { activity: [T('08:00'), T('13:00')] })).toMatchObject({ activeSec: 3600, gaps: [] });
  });
  test('Date and numeric timestamps are accepted by computeTime', () => {
    expect(lr.computeTime([{ startMs: new Date(T('10:00')), endMs: Date.parse(T('10:10')) }]).elapsedSec).toBe(600);
  });
  test.each([
    '2026-02-30T10:00:00+00:00', '2026-02-30T10:00:00-05:00', '2026-04-31T23:30:00-05:00', '2026-01-01T24:00:00+01:00', '2026-01-01T10:60:00Z',
  ])('impossible value %s is unknown for any offset form', bad => {
    expect(lr.phaseTime([e('Test', 'start', bad), e('Test', 'end', '2027-01-01T00:00:00Z')], 'Test').elapsedSec).toBe('unknown');
  });
  test('valid offset timestamps are accepted', () => {
    expect(lr.phaseTime([e('Test', 'start', '2026-12-22T10:00:00+01:00'), e('Test', 'end', '2026-12-22T09:30:00Z')], 'Test').elapsedSec).toBe(1800);
  });
  test('no-seconds timestamp with an offset is accepted', () => {
    expect(lr.phaseTime([e('Test', 'start', '2026-12-22T10:00+05:30'), e('Test', 'end', '2026-12-22T05:00Z')], 'Test').elapsedSec).toBe(1800);
  });
});
