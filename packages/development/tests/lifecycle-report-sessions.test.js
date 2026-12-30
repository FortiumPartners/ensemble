'use strict';

/**
 * #635: cost is keyed to the run's own sessions; where they are unknown the cost says it includes other sessions; the
 * per-phase split of overlapping parallel tracks is flagged; the total includes usage outside every span (#640, decision 4).
 * Synthetic fixtures only, written under the repository's own tests/fixtures/.tmp-* directory and removed afterwards.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('../lib/lifecycle-report');
const us = require('../lib/lifecycle-usage-sources');
const cli = require('../lib/lifecycle-report-cli');

// Outside the package tree: another suite copies tests/ while this one runs, and a directory appearing under it mid-copy breaks that copy.
const BASE = path.join(os.tmpdir(), `lifecycle-sessions-${process.pid}`);
const T = hm => `2026-12-22T${hm}:00.000Z`;
const e = (phase, event, hm, extra = {}) => ({ phase, event, ref: null, ts: T(hm), ...extra });
const PL = { ok: true, models: { m: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0 } } };
const rec = hm => ({ ts: T(hm), model: 'm', inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
const byName = (r, n) => r.phases.find(p => p.phase === n);
const transcriptLine = (hm, id) => JSON.stringify({ timestamp: T(hm), requestId: id, message: { model: 'claude-opus-5-5', usage: { input_tokens: 1e6, output_tokens: 0 } } });

let dir;
beforeEach(() => {
  fs.mkdirSync(BASE, { recursive: true });
  dir = fs.mkdtempSync(path.join(BASE, 'case-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
afterAll(() => fs.rmSync(BASE, { recursive: true, force: true }));

describe('session ids', () => {
  test('validateSessionId accepts file-name-safe ids only', () => {
    for (const ok of ['abc', 'a1-b2_c3.d4', 'f'.repeat(128)]) expect(lr.validateSessionId(ok)).toBe(true);
    for (const bad of ['', '..', '.', 'a/b', 'a b', '../x', 'f'.repeat(129), 7, null, undefined]) expect(lr.validateSessionId(bad)).toBe(false);
  });
  test('resolveSessionId reads the same variables as the confirm gate, in the same order', () => {
    expect(lr.resolveSessionId({ ENSEMBLE_SESSION_ID: 'e', CLAUDE_SESSION_ID: 'c', CLAUDE_CODE_SESSION_ID: 'cc' })).toBe('e');
    expect(lr.resolveSessionId({ CLAUDE_SESSION_ID: 'c', CLAUDE_CODE_SESSION_ID: 'cc' })).toBe('c');
    expect(lr.resolveSessionId({ CLAUDE_CODE_SESSION_ID: 'cc' })).toBe('cc');
    expect(lr.resolveSessionId({ CLAUDE_CODE_SESSION_ID: '../x' })).toBeNull();
    expect(lr.resolveSessionId({})).toBeNull();
  });
  test('sessionIdsOf lists the distinct valid ids of the marks in first-seen order', () => {
    const entries = [e('Implement', 'start', '10:00', { sessionId: 's1' }), e('Implement', 'end', '10:30', { sessionId: 's1' }), e('Test', 'start', '10:30', { sessionId: 's2' }), e('Test', 'end', '11:00', { sessionId: '../bad' }), e('Test', 'end', '11:00')];
    expect(lr.sessionIdsOf(entries)).toEqual(['s1', 's2']);
    expect(lr.sessionIdsOf(null)).toEqual([]);
  });
  test('mark records the session it was written from, and only a valid one', () => {
    const root = fs.mkdtempSync(path.join(dir, 'root-'));
    const tag = '2026-12ab3c4d-demo'.replace('2026-12ab3c4d', '2026-0a1b2c3d');
    const now = () => new Date(T('10:00'));
    const withSession = cli.mark({ tag, phase: 'Implement', event: 'start', root }, { now, env: { CLAUDE_CODE_SESSION_ID: 'sess-1' } });
    expect(withSession.entry.sessionId).toBe('sess-1');
    const without = cli.mark({ tag, phase: 'Implement', event: 'end', root }, { now, env: {} });
    expect(without.entry).not.toHaveProperty('sessionId');
    const invalid = cli.mark({ tag, phase: 'Test', event: 'start', root }, { now, env: { CLAUDE_CODE_SESSION_ID: '../x' } });
    expect(invalid.entry).not.toHaveProperty('sessionId');
  });
});

describe('sessionKeying', () => {
  const m = (sessionId) => ({ ...e('Implement', 'start', '10:00'), ...(sessionId ? { sessionId } : {}) });
  test('complete only when every mark names a valid session', () => {
    expect(lr.sessionKeying([m('a'), m('b')])).toEqual({ ids: ['a', 'b'], complete: true, reason: null });
  });
  test('one mark without a session id makes it incomplete, and the ids found are still listed', () => {
    expect(lr.sessionKeying([m('a'), m(null)])).toMatchObject({ ids: ['a'], complete: false, reason: '1 mark(s) record no session id' });
  });
  test('an unusable id, no marks, no ids and more than the cap are incomplete with a reason', () => {
    expect(lr.sessionKeying([m('a'), m('../x')])).toMatchObject({ complete: false, reason: '1 mark(s) record an unusable session id' });
    expect(lr.sessionKeying([])).toMatchObject({ ids: [], complete: false });
    expect(lr.sessionKeying([m(null)])).toMatchObject({ complete: false, reason: 'no mark records a session id' });
    const many = Array.from({ length: 51 }, (_, i) => m(`s${i}`));
    const k = lr.sessionKeying(many);
    expect(k.complete).toBe(false);
    expect(k.ids).toHaveLength(50);
    expect(k.reason).toContain('more than 50');
  });
});

describe('readUsage keyed to sessions', () => {
  function sessions() {
    const sd = path.join(dir, 'sessions');
    fs.mkdirSync(path.join(sd, 'mine', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(sd, 'mine.jsonl'), `${transcriptLine('10:10', 'r1')}\n`);
    fs.writeFileSync(path.join(sd, 'mine', 'subagents', 'agent-1.jsonl'), `${transcriptLine('10:20', 'r2')}\n`);
    fs.writeFileSync(path.join(sd, 'other.jsonl'), `${transcriptLine('10:15', 'r3')}\n${transcriptLine('10:25', 'r4')}\n`);
    return sd;
  }
  test('with session ids only those sessions and their subagents are read, scope run-sessions', () => {
    const r = us.readUsage({ sessionDir: sessions(), sessionIds: ['mine'] });
    expect(r.ok).toBe(true);
    expect(r.records.map(x => x.ts)).toEqual([T('10:10'), T('10:20')]);
    expect(r.scope).toBe('run-sessions');
    expect(r.sessions).toEqual(['mine']);
  });
  test('with several ids each is read once, even when listed twice', () => {
    const r = us.readUsage({ sessionDir: sessions(), sessionIds: ['mine', 'other', 'mine'] });
    expect(r.records).toHaveLength(4);
    expect(r.sessions).toEqual(['mine', 'other']);
  });
  test('without ids every session is read and the scope says so', () => {
    const r = us.readUsage({ sessionDir: sessions() });
    expect(r.records).toHaveLength(4);
    expect(r.scope).toBe('all-sessions');
  });
  test('an invalid or empty id list is refused, never widened to every session', () => {
    expect(us.readUsage({ sessionDir: sessions(), sessionIds: ['../x'] })).toMatchObject({ ok: false, reason: 'invalid session id' });
    expect(us.readUsage({ sessionDir: sessions(), sessionIds: [] })).toMatchObject({ ok: false, reason: 'invalid session id' });
  });
  test('sessions lists the ids that had a transcript and missingSessions the rest', () => {
    const r = us.readUsage({ sessionDir: sessions(), sessionIds: ['mine', 'ghost'] });
    expect(r.ok).toBe(true);
    expect(r.sessions).toEqual(['mine']);
    expect(r.missingSessions).toEqual(['ghost']);
  });
  test('ids with no transcript on disk are unavailable, not an empty measured cost', () => {
    expect(us.readUsage({ sessionDir: sessions(), sessionIds: ['nope'] })).toMatchObject({ ok: false, status: 'unavailable' });
  });
  test('when none of the ids has a transcript the failure still names them, so the caller can widen (#677)', () => {
    expect(us.readUsage({ sessionDir: sessions(), sessionIds: ['nope', 'gone'] })).toMatchObject({ ok: false, status: 'unavailable', scope: 'run-sessions', sessions: [], missingSessions: ['nope', 'gone'] });
    expect(us.readUsage({ sessionDir: sessions() }).missingSessions).toEqual([]); // an all-sessions read never has a missing one
  });
});

describe('generate keys the cost to the run sessions', () => {
  const TAG = '2026-0a1b2c3d-demo';
  function project(markSession) {
    const root = fs.mkdtempSync(path.join(dir, 'proj-'));
    const ledgerDir = path.join(root, '.ensemble', 'state', 'lifecycle');
    fs.mkdirSync(ledgerDir, { recursive: true });
    const sid = markSession ? { sessionId: markSession } : {};
    const entries = [e('Implement', 'start', '10:00', sid), e('Implement', 'end', '11:00', sid)];
    fs.writeFileSync(path.join(ledgerDir, `${TAG}.jsonl`), entries.map(x => JSON.stringify(x)).join('\n') + '\n');
    const sd = path.join(root, 'sessions');
    fs.mkdirSync(sd, { recursive: true });
    fs.writeFileSync(path.join(sd, 'mine.jsonl'), `${transcriptLine('10:10', 'r1')}\n`);
    fs.writeFileSync(path.join(sd, 'other.jsonl'), `${transcriptLine('10:20', 'r2')}\n${transcriptLine('10:30', 'r3')}\n`);
    fs.mkdirSync(path.join(root, 'docs', 'PRD'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs', 'TRD'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'PRD', 'PRD-2026-0a1b2c3d-demo.md'), '# prd\n');
    fs.writeFileSync(path.join(root, 'docs', 'TRD', 'TRD-2026-0a1b2c3d-demo.md'), '# trd\n');
    return root;
  }
  const run = (root, deps = {}) => cli.generate({ root, trd: 'docs/TRD/TRD-2026-0a1b2c3d-demo.md', prd: 'docs/PRD/PRD-2026-0a1b2c3d-demo.md', 'session-dir': path.join(root, 'sessions') }, { now: () => new Date(T('12:00')), runReader: () => ({ ok: true, run: null }), ...deps });
  const figures = out => {
    const text = fs.readFileSync(out.reportPath, 'utf8');
    return { text, fm: require('js-yaml').load(/^---\n([\s\S]*?)\n---/.exec(text)[1]) };
  };

  test('marks that name a session: only that session is priced and the cost does not include other sessions', () => {
    const out = run(project('mine'));
    expect(out.ok).toBe(true);
    const { fm, text } = figures(out);
    expect(fm.usage.scope).toBe('run-sessions');
    expect(fm.usage.records).toBe(1);
    expect(fm.totals.cost.includesOtherSessions).toBe(false);
    expect(text).not.toContain('includes other sessions');
    expect(text).toContain("only this run's own 1 session(s)");
  });

  test('some marks without a session id: the figure is not keyed (it would be too low), every session is priced and the reason is shown', () => {
    const root = project('mine');
    const ledger = path.join(root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
    fs.appendFileSync(ledger, `${JSON.stringify(e('Test', 'start', '11:00'))}\n`);
    const { fm, text } = figures(run(root));
    expect(fm.usage.scope).toBe('all-sessions');
    expect(fm.usage.scopeReason).toBe('1 mark(s) record no session id');
    expect(fm.totals.cost.includesOtherSessions).toBe(true);
    expect(text).toContain('1 mark(s) record no session id');
  });

  test('a recorded session with no transcript: every session is priced and the report says why', () => {
    const root = project('mine');
    const ledger = path.join(root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
    fs.appendFileSync(ledger, `${JSON.stringify(e('Test', 'start', '11:00', { sessionId: 'ghost' }))}\n`);
    const { fm } = figures(run(root));
    expect(fm.usage.scope).toBe('all-sessions');
    expect(fm.usage.records).toBe(3);
    expect(fm.usage.scopeReason).toBe('1 recorded session(s) have no transcript');
    expect(fm.totals.cost.includesOtherSessions).toBe(true);
  });

  test('marks with no session id: every session is priced and the figures say they include other sessions', () => {
    const out = run(project(null));
    const { fm, text } = figures(out);
    expect(fm.usage.scope).toBe('all-sessions');
    expect(fm.usage.records).toBe(3);
    expect(fm.totals.cost.includesOtherSessions).toBe(true);
    expect(text).toMatch(/- Cost: [\d.]+ USD \(measured\) \(includes other sessions\)/);
    expect(text).toContain('the cost includes other sessions');
  });
});

describe('overlapping spans', () => {
  const build = (entries, records) => lr.buildPhaseReport({ entries, pair: {}, usage: { ok: true, records, skippedLines: 0, scope: 'run-sessions', sessions: ['s'] }, priceList: PL });

  test('alternating Implement and Test marks (one track, no overlap): every record lands in its own phase, nothing ambiguous', () => {
    const entries = [e('Implement', 'start', '10:00'), e('Implement', 'end', '10:30'), e('Test', 'start', '10:30'), e('Test', 'end', '11:00'), e('Implement', 'start', '11:00'), e('Implement', 'end', '11:30'), e('Test', 'start', '11:30'), e('Test', 'end', '12:00')];
    const r = build(entries, [rec('10:10'), rec('10:40'), rec('11:10'), rec('11:40'), rec('11:50')]);
    expect(byName(r, 'Implement').usageRecords).toBe(2);
    expect(byName(r, 'Test').usageRecords).toBe(3);
    expect(r.phases.every(p => p.ambiguousRecords === 0)).toBe(true);
  });

  test('one track handing over at an instant (Implement ends as Test starts) is not parallel: a record at that instant is not ambiguous', () => {
    const entries = [e('Implement', 'start', '10:00'), e('Implement', 'end', '10:30'), e('Test', 'start', '10:30'), e('Test', 'end', '11:00')];
    const r = build(entries, [rec('10:30'), rec('10:45')]);
    expect(r.phases.every(p => p.ambiguousRecords === 0)).toBe(true);
    expect(byName(r, 'Implement').usageRecords).toBe(1); // the instant goes to the earliest-started span, once
    expect(byName(r, 'Test').usageRecords).toBe(1);
  });

  test('parallel tracks (Implement and Test spans overlap): the covered records are counted as ambiguous and the total is still exact', () => {
    const entries = [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00'), e('Test', 'start', '10:30'), e('Test', 'end', '11:30')];
    const records = [rec('10:10'), rec('10:40'), rec('10:50'), rec('11:20')];
    const r = build(entries, records);
    expect(byName(r, 'Implement').usageRecords).toBe(3);
    expect(byName(r, 'Implement').ambiguousRecords).toBe(2); // 10:40 and 10:50 are in both spans
    expect(byName(r, 'Test').usageRecords).toBe(1);
    expect(byName(r, 'Test').ambiguousRecords).toBe(0);
    expect(r.totals.cost.usd).toBeCloseTo(records.length, 9);
  });

  test('the report says the split is not exact for a phase with ambiguous records', () => {
    const entries = [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00'), e('Test', 'start', '10:30'), e('Test', 'end', '11:30')];
    const text = lr.renderReport({ root: '/r', tag: 't', pair: { prdPath: 'docs/PRD/p.md', trdPath: 'docs/TRD/t.md' }, generatedAt: T('12:00'), priceListDate: '2026-12-22', report: build(entries, [rec('10:40')]), definitions: { ok: true, phases: [] } });
    expect(text).toContain('Implement: 1 usage record(s) fell in spans of more than one phase');
    expect(text).toContain('the split between phases is not exact, the total is');
  });
});

describe('the total includes usage outside every phase span (#640 decision 4)', () => {
  test('unattributed usage is added to the total and stays on its own line', () => {
    const r = lr.buildPhaseReport({ entries: [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00')], pair: {}, usage: { ok: true, records: [rec('10:30'), rec('15:00'), rec('16:00')], skippedLines: 0, scope: 'run-sessions', sessions: ['s'] }, priceList: PL });
    expect(byName(r, 'Implement').cost.usd).toBe(1);
    expect(r.unattributed).toMatchObject({ records: 2, cost: { usd: 2 } });
    expect(r.totals.cost).toMatchObject({ usd: 3, label: 'partial', excludesUnattributed: false, includesUnattributedUsd: 2 });
    // Three phases have no recorded activity, so the total is partial for that reason only.
    expect(r.totals.cost.missingPhases).toEqual(['Plan', 'Test', 'Verification']);
  });
  test('unattributed usage that cannot be priced is named as left out of the total', () => {
    const odd = { ts: T('15:00'), model: 'unpriced', inputTokens: 5, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const r = lr.buildPhaseReport({ entries: [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00')], pair: {}, usage: { ok: true, records: [rec('10:30'), odd], skippedLines: 0, scope: 'run-sessions', sessions: ['s'] }, priceList: PL });
    expect(r.totals.cost.excludesUnattributed).toBe(true);
    expect(r.totals.cost.label).toBe('partial');
    expect(r.totals.cost.usd).toBe(1);
  });
});

describe('Plan runs from the run index write no marks (#674)', () => {
  const m = (sessionId) => ({ ...e('Implement', 'start', '10:00'), sessionId });
  test('a Plan run that names no session leaves the keying incomplete, with the reason', () => {
    expect(lr.sessionKeying([m('a')], [{ runId: 'r1' }])).toMatchObject({ complete: false, reason: '1 Plan run(s) from the run index record no session id' });
  });
  test('a Plan run that names its sessions adds them and keeps the keying complete', () => {
    expect(lr.sessionKeying([m('a')], [{ runId: 'r1', sessionIds: ['p1', 'p2'] }])).toEqual({ ids: ['a', 'p1', 'p2'], complete: true, reason: null });
    expect(lr.sessionKeying([m('a')], [{ runId: 'r1', session_id: 'p1' }])).toMatchObject({ ids: ['a', 'p1'], complete: true });
  });
  test('an unusable Plan session id, or a failed lookup, is incomplete', () => {
    expect(lr.sessionKeying([m('a')], [{ runId: 'r1', sessionId: '../x' }]).complete).toBe(false);
    expect(lr.sessionKeying([m('a')], [], true)).toMatchObject({ complete: false, reason: 'the Plan run lookup failed, so its sessions are unknown' });
  });
  test('without Plan runs the marks alone decide, as before', () => {
    expect(lr.sessionKeying([m('a')], [])).toEqual({ ids: ['a'], complete: true, reason: null });
    expect(lr.sessionKeying([m('a')])).toEqual({ ids: ['a'], complete: true, reason: null });
  });

  const TAG = '2026-0a1b2c3d-demo';
  function project() {
    const root = fs.mkdtempSync(path.join(dir, 'proj-'));
    const ledgerDir = path.join(root, '.ensemble', 'state', 'lifecycle');
    fs.mkdirSync(ledgerDir, { recursive: true });
    fs.writeFileSync(path.join(ledgerDir, `${TAG}.jsonl`), [e('Implement', 'start', '10:00', { sessionId: 'mine' }), e('Implement', 'end', '11:00', { sessionId: 'mine' })].map(x => JSON.stringify(x)).join('\n') + '\n');
    const sd = path.join(root, 'sessions');
    fs.mkdirSync(sd, { recursive: true });
    fs.writeFileSync(path.join(sd, 'mine.jsonl'), `${transcriptLine('10:10', 'r1')}\n`);
    fs.writeFileSync(path.join(sd, 'planner.jsonl'), `${transcriptLine('09:40', 'p1')}\n`);
    for (const [d, k] of [['PRD', 'PRD'], ['TRD', 'TRD']]) {
      fs.mkdirSync(path.join(root, 'docs', d), { recursive: true });
      fs.writeFileSync(path.join(root, 'docs', d, `${k}-2026-0a1b2c3d-demo.md`), '# x\n');
    }
    return root;
  }
  const gen = (root, deps) => cli.generate({ root, trd: 'docs/TRD/TRD-2026-0a1b2c3d-demo.md', prd: 'docs/PRD/PRD-2026-0a1b2c3d-demo.md', 'session-dir': path.join(root, 'sessions') }, { now: () => new Date(T('12:00')), ...deps });
  const planRun = { runId: 'plan-1', createdAt: T('09:30'), artifacts: [{ type: 'beads_plan', recordedAt: T('09:50') }] };

  test('generate: every mark names a session but a Plan run does not, so the planning session is priced and the figure says it includes other sessions', () => {
    const root = project();
    const out = gen(root, { runReader: () => ({ ok: true, run: planRun }) });
    const fm = require('js-yaml').load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(out.reportPath, 'utf8'))[1]);
    expect(fm.usage.scope).toBe('all-sessions');
    expect(fm.usage.scopeReason).toBe('1 Plan run(s) from the run index record no session id');
    expect(fm.usage.records).toBe(2); // the planner session is now counted
    expect(fm.totals.cost.includesOtherSessions).toBe(true);
  });

  test('generate: a Plan run that names the planning session keeps the figure keyed to the run, Plan spend included', () => {
    const root = project();
    const out = gen(root, { runReader: () => ({ ok: true, run: { ...planRun, sessionIds: ['planner'] } }) });
    const fm = require('js-yaml').load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(out.reportPath, 'utf8'))[1]);
    expect(fm.usage.scope).toBe('run-sessions');
    expect(fm.usage.records).toBe(2);
    expect(fm.totals.cost.includesOtherSessions).toBe(false);
  });

  test('generate: the time budget is spent during the keyed read and a recorded session has no transcript: cost is unknown, not a low figure', () => {
    const root = project();
    fs.appendFileSync(path.join(root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`), `${JSON.stringify(e('Test', 'start', '11:00', { sessionId: 'ghost' }))}\n`);
    const t = { now: 0 };
    const real = us.readUsage;
    const spy = jest.spyOn(us, 'readUsage').mockImplementation(opts => {
      const r = real(opts);
      t.now += 20000; // the keyed read used up the 10 s generate budget
      return r;
    });
    try {
      const out = gen(root, { clock: () => t.now, runReader: () => ({ ok: true, run: null }) });
      expect(out.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1); // no time left for the wider read
      const fm = require('js-yaml').load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(out.reportPath, 'utf8'))[1]);
      expect(fm.usage.status).toBe('partial');
      expect(fm.usage.reason).toMatch(/1 recorded session\(s\) have no transcript/);
      expect(fm.totals.cost.usd).toBeNull();
      expect(fm.totals.cost.label).toBe('unknown');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('buildPhaseReport refuses a keyed read that is missing recorded sessions', () => {
  test('missingSessions makes the cost unknown with the reason, whoever read it', () => {
    const usage = { ok: true, records: [rec('10:30')], scope: 'run-sessions', sessions: ['a'], missingSessions: ['b'] };
    const r = lr.buildPhaseReport({ entries: [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00')], pair: {}, usage, priceList: PL });
    expect(byName(r, 'Implement').cost).toMatchObject({ label: 'unknown', usd: null });
    expect(r.usage.status).toBe('partial');
    expect(r.totals.cost.label).toBe('unknown');
  });
});

describe('every recorded session has no transcript (#677)', () => {
  const TAG = '2026-0a1b2c3d-demo';
  const yaml = require('js-yaml');
  const made = [];
  afterAll(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
  function project() {
    const root = fs.mkdtempSync(path.join(BASE, 'allmiss-'));
    made.push(root);
    const ledgerDir = path.join(root, '.ensemble', 'state', 'lifecycle');
    fs.mkdirSync(ledgerDir, { recursive: true });
    fs.writeFileSync(path.join(ledgerDir, `${TAG}.jsonl`), [e('Implement', 'start', '10:00', { sessionId: 'ghost' }), e('Implement', 'end', '11:00', { sessionId: 'ghost' })].map(x => JSON.stringify(x)).join('\n') + '\n');
    const sd = path.join(root, 'sessions');
    fs.mkdirSync(sd, { recursive: true });
    fs.writeFileSync(path.join(sd, 'other.jsonl'), `${transcriptLine('10:10', 'r1')}\n`);
    for (const k of ['PRD', 'TRD']) {
      fs.mkdirSync(path.join(root, 'docs', k), { recursive: true });
      fs.writeFileSync(path.join(root, 'docs', k, `${k}-${TAG}.md`), '# x\n');
    }
    return root;
  }
  const gen = (root, deps) => cli.generate({ root, trd: `docs/TRD/TRD-${TAG}.md`, prd: `docs/PRD/PRD-${TAG}.md`, 'session-dir': path.join(root, 'sessions') }, { now: () => new Date(T('12:00')), runReader: () => ({ ok: true, run: null }), ...deps });
  const front = out => yaml.load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(out.reportPath, 'utf8'))[1]);

  test('generate widens to every session and says why, as the guide states', () => {
    const out = gen(project());
    expect(out.ok).toBe(true);
    const fm = front(out);
    expect(fm.usage.scope).toBe('all-sessions');
    expect(fm.usage.scopeReason).toBe('1 recorded session(s) have no transcript');
    expect(fm.usage.records).toBe(1);
    expect(fm.totals.cost.includesOtherSessions).toBe(true);
  });

  test('with the time budget spent after the keyed read there is no widening, and the cost is unknown', () => {
    const t = { now: 0 };
    const real = us.readUsage;
    const spy = jest.spyOn(us, 'readUsage').mockImplementation(opts => {
      const r = real(opts);
      t.now += 20000;
      return r;
    });
    try {
      const out = gen(project(), { clock: () => t.now });
      expect(out.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const fm = front(out);
      expect(fm.totals.cost.label).toBe('unknown');
      expect(fm.totals.cost.usd).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
