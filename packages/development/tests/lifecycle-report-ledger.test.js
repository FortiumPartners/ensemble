'use strict';

/** TRD-002-TEST: phase span ledger, the mark command, and phase definitions. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('../lib/lifecycle-report');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-x';
let BASE;
const FIXED = new Date('2026-12-22T10:00:00.000Z');
const deps = { env: {}, now: () => FIXED };

let root;
beforeAll(() => {
  BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-ledger-'));
});
afterAll(() => {
  fs.rmSync(BASE, { recursive: true, force: true });
});
beforeEach(() => {
  root = fs.mkdtempSync(path.join(BASE, 'root-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const ledger = () => path.join(root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
const lines = () => (fs.existsSync(ledger()) ? fs.readFileSync(ledger(), 'utf8').split('\n').filter(Boolean) : []);

describe('mark', () => {
  test('append: exactly one line with the stamped timestamp', () => {
    const r = cli.mark({ tag: TAG, phase: 'Plan', event: 'start', ref: 'br-1', root }, deps);
    expect(r.ok).toBe(true);
    expect(lines()).toHaveLength(1);
    expect(JSON.parse(lines()[0])).toEqual({ phase: 'Plan', event: 'start', ref: 'br-1', ts: FIXED.toISOString() });
    cli.mark({ tag: TAG, phase: 'Plan', event: 'end', root }, deps);
    expect(lines()).toHaveLength(2);
    expect(JSON.parse(lines()[1]).ref).toBeNull();
  });

  test('rejection: phase deploy -> INVALID_INPUT, no new line', () => {
    cli.mark({ tag: TAG, phase: 'Plan', event: 'start', root }, deps);
    const r = cli.mark({ tag: TAG, phase: 'deploy', event: 'start', root }, deps);
    expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(lines()).toHaveLength(1);
  });

  test.each([
    ['event', { phase: 'Test', event: 'pause' }],
    ['ref', { phase: 'Test', event: 'start', ref: '../etc' }],
    ['tag', { tag: '../evil', phase: 'Test', event: 'start' }],
  ])('invalid %s -> INVALID_INPUT, nothing created', (_n, extra) => {
    const r = cli.mark({ tag: TAG, root, ...extra }, deps);
    expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(fs.existsSync(path.join(root, '.ensemble'))).toBe(false);
  });

  test('unwritable ledger dir -> ok:false, no throw', () => {
    fs.writeFileSync(path.join(root, '.ensemble'), 'a file, so the directory cannot be made');
    let r;
    expect(() => { r = cli.mark({ tag: TAG, phase: 'Plan', event: 'start', root }, deps); }).not.toThrow();
    expect(r.ok).toBe(false);
  });

  test('run emits one JSON result per call via main', () => {
    const out = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation(s => { out.push(s); return true; });
    const code = cli.main(['mark', '--tag', TAG, '--phase', 'Test', '--event', 'start', '--root', root], deps);
    spy.mockRestore();
    expect(code).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]).ok).toBe(true);
  });
});

describe('phase definitions', () => {
  test('shipped config lists activities for all four phases in order', () => {
    const d = lr.readPhaseDefinitions();
    expect(d.ok).toBe(true);
    expect(d.phases.map(p => p.id)).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
    d.phases.forEach(p => expect(p.activities.length).toBeGreaterThan(0));
    expect(d.phases[1].activities.join(' ')).toMatch(/tests/i);
    expect(d.phases[3].activities.join(' ')).toMatch(/review/i);
  });

  test('identical definitions across two features', () => {
    expect(lr.readPhaseDefinitions()).toEqual(lr.readPhaseDefinitions());
    expect(lr.readPhaseDefinitions.length).toBeLessThanOrEqual(1); // only an optional config path, no feature input
    expect(lr.readPhaseDefinitions().phases.map(p => p.id)).toEqual(lr.PHASES);
  });

  test('malformed config is refused', () => {
    const bad = path.join(root, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ phases: [{ id: 'Plan', activities: [] }] }));
    expect(lr.readPhaseDefinitions(bad).ok).toBe(false);
    expect(lr.readPhaseDefinitions(path.join(root, 'missing.json')).ok).toBe(false);
  });
});
