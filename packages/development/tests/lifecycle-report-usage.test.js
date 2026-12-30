'use strict';

/** TRD-004-TEST: usage reader, pricing and privacy. Reads only synthetic fixtures under tests/fixtures. */

const fs = require('fs');
const path = require('path');
const us = require('../lib/lifecycle-usage-sources');

const SESSION_DIR = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'proj');
const SECRET = 'sk-TESTSECRET-do-not-leak-12345';
const BASE = path.join(__dirname, 'fixtures', '.tmp-lifecycle-usage');
const CONFIG = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'config.json');

const rec = (model, over) => Object.assign({ ts: 't', model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, over);
const PL = { ok: true, models: { m1: { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 }, partial: { input: 1 } } };

describe('priceUsage', () => {
  test('measured: 1,000,000 input tokens at a stated price', () => {
    expect(us.priceUsage([rec('m1', { inputTokens: 1e6 })], PL)).toEqual({ label: 'measured', currency: 'USD', usd: 3 });
  });
  test('all four rates apply separately', () => {
    const r = us.priceUsage([rec('m1', { inputTokens: 1e6, outputTokens: 1e6, cacheWriteTokens: 1e6, cacheReadTokens: 1e6 })], PL);
    expect(r.usd).toBeCloseTo(3 + 15 + 3.75 + 0.3, 9);
  });
  test('unknown not zero: unavailable source', () => {
    const src = us.readUsage({ runtime: 'codex', sessionDir: SESSION_DIR });
    expect(src).toMatchObject({ ok: false, status: 'unavailable' });
    const r = us.priceUsage(src, PL);
    expect(r.label).toBe('unknown');
    expect(r.usd).toBeNull();
  });
  test('unknown not zero: no usage recorded, including all-zero records', () => {
    expect(us.priceUsage([], PL).label).toBe('unknown');
    expect(us.priceUsage([rec('<synthetic>')], PL)).toMatchObject({ label: 'unknown', usd: null });
  });
  test('missing price names the model', () => {
    const r = us.priceUsage([rec('nope', { inputTokens: 5 })], PL);
    expect(r).toMatchObject({ label: 'unknown', usd: null, models: ['nope'] });
    expect(r.reason).toContain('nope');
  });
  test('a missing needed rate is unknown; an unneeded one is not', () => {
    expect(us.priceUsage([rec('partial', { outputTokens: 1 })], PL)).toMatchObject({ label: 'unknown', models: ['partial'] });
    expect(us.priceUsage([rec('partial', { inputTokens: 1e6 })], PL).label).toBe('measured');
  });
  test('dated model id uses its base entry; look-alikes and prototype names do not', () => {
    expect(us.priceUsage([rec('m1-20250929', { inputTokens: 1e6 })], PL).usd).toBe(3);
    expect(us.priceUsage([rec('m1x', { inputTokens: 1 })], PL).label).toBe('unknown');
    expect(us.priceUsage([rec('toString', { inputTokens: 1 })], PL).label).toBe('unknown');
  });
});

describe('loadPriceList override', () => {
  let root;
  beforeEach(() => {
    fs.mkdirSync(BASE, { recursive: true });
    root = fs.mkdtempSync(path.join(BASE, 'root-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    try { fs.rmdirSync(BASE); } catch (e) { /* not empty or absent */ }
  });
  const writeOverride = body => {
    fs.mkdirSync(path.join(root, '.ensemble'), { recursive: true });
    fs.writeFileSync(path.join(root, '.ensemble', 'lifecycle-report.json'), JSON.stringify(body));
  };
  const usage = [rec('claude-sonnet-4-5', { inputTokens: 1e6 })];

  test('shipped price list carries four rates per model and a date', () => {
    const pl = us.loadPriceList({ root });
    expect(pl.ok).toBe(true);
    expect(pl.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const rates of Object.values(pl.models)) {
      expect(Object.keys(rates).sort()).toEqual(['cacheRead', 'cacheWrite', 'input', 'output']);
    }
  });
  // A wrong rate in the shipped table must trip something other than a copy of the table, so check what must hold for any
  // Anthropic price list: rates are positive and finite, a cache read costs less than fresh input, a cache write costs at
  // least fresh input, and output costs at least input. This still cannot prove a rate matches the vendor's published
  // price; that is checked by a maintainer when the table changes (the report states the list's date).
  test('every shipped rate is finite and positive, and the rates keep their usual order', () => {
    const pl = us.loadPriceList({ root });
    expect(Object.keys(pl.models).length).toBeGreaterThan(0);
    for (const [id, r] of Object.entries(pl.models)) {
      for (const k of ['input', 'output', 'cacheWrite', 'cacheRead']) {
        expect(Number.isFinite(r[k]) && r[k] > 0).toBe(true);
      }
      expect({ id, ok: r.cacheRead < r.input }).toEqual({ id, ok: true });
      expect({ id, ok: r.cacheWrite >= r.input }).toEqual({ id, ok: true });
      expect({ id, ok: r.output >= r.input }).toEqual({ id, ok: true });
    }
  });
  test('shipped price list equals the table reviewed on its date (a change to a rate must change this test on purpose; it does not check the vendor price)', () => {
    const pl = us.loadPriceList({ root });
    expect(pl.date).toBe('2026-12-22');
    const rate = (input, output, cacheWrite, cacheRead) => ({ input, output, cacheWrite, cacheRead });
    const expected = {
      'claude-fable-5-2': rate(8, 40, 10, 0.2),
      'claude-opus-5-5': rate(4, 20, 5, 0.2),
      'claude-opus-4-7': rate(5, 25, 6.25, 0.5),
      'claude-opus-4-5': rate(5, 25, 6.25, 0.5),
      'claude-sonnet-5-5': rate(2, 10, 2.5, 0.1),
      'claude-sonnet-4-5': rate(3, 15, 3.75, 0.3),
      'claude-sonnet-4-6': rate(3, 15, 3.75, 0.3),
      'claude-haiku-5-5': rate(0.1, 0.5, 0.125, 0.01),
    };
    expect(Object.keys(pl.models).sort()).toEqual(Object.keys(expected).sort());
    for (const [id, r] of Object.entries(expected)) expect({ ...pl.models[id] }).toEqual(r);
  });
  test('shipped price list explains its source and prices an unlisted model as unknown', () => {
    const pl = us.loadPriceList({ root });
    const raw = JSON.parse(fs.readFileSync(us.DEFAULT_CONFIG_PATH, 'utf8')).priceList;
    expect(typeof raw.note).toBe('string');
    expect(raw.note).toMatch(/lifecycle-report\.json/);
    expect(us.priceUsage([rec('claude-not-in-the-table', { inputTokens: 1 })], pl)).toMatchObject({ label: 'unknown', usd: null });
  });
  test('override changes the figure on the next read, no rebuild', () => {
    expect(us.priceUsage(usage, us.loadPriceList({ root, configPath: CONFIG })).usd).toBe(3);
    writeOverride({ priceList: { models: { 'claude-sonnet-4-5': { input: 4 } } } });
    expect(us.priceUsage(usage, us.loadPriceList({ root, configPath: CONFIG })).usd).toBe(4);
    writeOverride({ priceList: { models: { 'claude-sonnet-4-5': { input: 6 } } } });
    expect(us.priceUsage(usage, us.loadPriceList({ root, configPath: CONFIG })).usd).toBe(6);
  });
  test('override can add a model; shipped models keep their values', () => {
    writeOverride({ priceList: { models: { 'my-model': { input: 1, output: 2, cacheWrite: 3, cacheRead: 4 } } } });
    const pl = us.loadPriceList({ root, configPath: CONFIG });
    expect(us.priceUsage([rec('my-model', { outputTokens: 1e6 })], pl).usd).toBe(2);
    expect(us.priceUsage(usage, pl).usd).toBe(3);
  });
  test('malformed override is a CONFIG_ERROR, not silent defaults', () => {
    fs.mkdirSync(path.join(root, '.ensemble'), { recursive: true });
    fs.writeFileSync(path.join(root, '.ensemble', 'lifecycle-report.json'), '{nope');
    expect(us.loadPriceList({ root, configPath: CONFIG })).toMatchObject({ ok: false, code: 'CONFIG_ERROR' });
  });
  test('an unpriced model after loading stays unknown', () => {
    expect(us.priceUsage([rec('zzz', { inputTokens: 1 })], us.loadPriceList({ root, configPath: CONFIG })).models).toEqual(['zzz']);
  });
});

describe('readUsage', () => {
  test('main and sub-agent files read; repeated requestId counted once; bad line counted', () => {
    const r = us.readUsage({ sessionDir: SESSION_DIR, sessionId: 'sess1' });
    expect(r.ok).toBe(true);
    expect(r.skippedLines).toBe(1);
    expect(r.records.map(x => x.model).sort()).toEqual(['claude-haiku-4-5', 'claude-sonnet-4-5', 'claude-sonnet-4-5']);
    expect(r.records.find(x => x.inputTokens === 1e6).outputTokens).toBe(20);
    expect(r.records.find(x => x.inputTokens === 5)).toMatchObject({ outputTokens: 6, cacheWriteTokens: 7, cacheReadTokens: 8 });
    expect(r.records.find(x => x.model === 'claude-haiku-4-5')).toMatchObject({ inputTokens: 100, outputTokens: 200 });
  });
  test('records are time-ordered and without sessionId every session is read', () => {
    const r = us.readUsage({ sessionDir: SESSION_DIR });
    expect(r.records.map(x => x.ts)).toEqual([...r.records.map(x => x.ts)].sort());
    expect(r.records).toHaveLength(3);
  });
  test('unparsable timestamps sort after parsable ones, ties keep original order', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lifecycle-usage-order-'));
    try {
      const line = (id, ts) => JSON.stringify({ type: 'assistant', requestId: id, timestamp: ts, message: { id, model: 'claude-sonnet-4-5', usage: { input_tokens: Number(id.slice(1)), output_tokens: 1 } } });
      fs.writeFileSync(path.join(dir, 's.jsonl'), [
        line('r1', 'garbage'), line('r2', '2026-12-22T10:05:00Z'), line('r3', 'also bad'), line('r4', '2026-12-22T10:00:00Z'), line('r5', '2026-12-22T10:05:00Z'),
      ].join('\n') + '\n');
      const r = us.readUsage({ sessionDir: dir });
      expect(r.ok).toBe(true);
      expect(r.records.map(x => x.inputTokens)).toEqual([4, 2, 5, 1, 3]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  test('a usage line without a string timestamp is skipped and counted; message.id keys a record without requestId', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lifecycle-usage-keys-'));
    try {
      const usage = n => ({ input_tokens: n, output_tokens: 1 });
      fs.writeFileSync(path.join(dir, 's.jsonl'), [
        JSON.stringify({ requestId: 'x', message: { id: 'x', model: 'm', usage: usage(1) } }),
        JSON.stringify({ timestamp: '2026-12-22T10:00:00Z', message: { id: 'same', model: 'm', usage: usage(2) } }),
        JSON.stringify({ timestamp: '2026-12-22T10:00:01Z', message: { id: 'same', model: 'm', usage: usage(3) } }),
        JSON.stringify({ timestamp: '2026-12-22T10:00:02Z', message: { id: 'other', model: 'm', usage: usage(4) } }),
      ].join('\n') + '\n');
      const r = us.readUsage({ sessionDir: dir });
      expect(r.skippedLines).toBe(1);
      expect(r.records.map(x => x.inputTokens)).toEqual([3, 4]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  test('no content leaves the reader: only the six allowed keys, secret absent', () => {
    const r = us.readUsage({ sessionDir: SESSION_DIR });
    for (const x of r.records) {
      expect(Object.keys(x).sort()).toEqual(['cacheReadTokens', 'cacheWriteTokens', 'inputTokens', 'model', 'outputTokens', 'ts']);
    }
    const text = JSON.stringify(r) + JSON.stringify(us.priceUsage(r, us.loadPriceList({ configPath: CONFIG })));
    expect(text).not.toContain(SECRET);
    // The report-level secret-absence check is added with the renderer (TRD-006-TEST).
  });
  test('unavailable: other runtime, missing dir, bad session id', () => {
    expect(us.readUsage({ runtime: 'pi', sessionDir: SESSION_DIR }).status).toBe('unavailable');
    expect(us.readUsage({ sessionDir: path.join(SESSION_DIR, 'absent') }).status).toBe('unavailable');
    expect(us.readUsage({ sessionDir: SESSION_DIR, sessionId: '../x' }).status).toBe('unavailable');
  });
  test('end to end: fixture usage priced as measured', () => {
    const r = us.priceUsage(us.readUsage({ sessionDir: SESSION_DIR }), us.loadPriceList({ configPath: CONFIG }));
    expect(r.label).toBe('measured');
    expect(r.usd).toBeGreaterThan(3);
  });
  test('the fixture directory is under the tests directory, not the home session directory', () => {
    const rel = path.relative(__dirname, SESSION_DIR);
    expect(rel.startsWith('..') || path.isAbsolute(rel)).toBe(false);
    expect(SESSION_DIR.includes(`${path.sep}.claude${path.sep}`)).toBe(false);
  });
});
