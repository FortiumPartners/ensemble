'use strict';

/** #630 review round: one generate deadline (REQ-013), report paths relative to the root, strict flag parsing, project settings. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('../lib/lifecycle-report');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-demo-feature';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function project(extra = {}) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-dl-'));
  roots.push(r);
  for (const k of ['PRD', 'TRD']) {
    fs.mkdirSync(path.join(r, 'docs', k), { recursive: true });
    fs.writeFileSync(path.join(r, 'docs', k, `${k}-${TAG}.md`), `# ${k}\n`);
  }
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  fs.mkdirSync(path.join(r, 'sessions'));
  if (extra.override) fs.writeFileSync(path.join(r, '.ensemble', 'lifecycle-report.json'), JSON.stringify(extra.override));
  return r;
}
const gen = (r, deps, over = {}) => cli.generate({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions'), ...over }, deps);

describe('one overall generate deadline (REQ-013 / AC-013-2)', () => {
  test('a failing lookup is remembered: PRD and TRD are each asked once, not once per consumer', () => {
    const r = project();
    let calls = 0;
    const t = { now: 0 };
    const out = gen(r, { clock: () => t.now, runReader: () => { calls += 1; t.now += 10; throw new Error('index down'); } });
    expect(out.ok).toBe(true);
    expect(calls).toBe(2); // fails before the fix: usageWindow and planTime each repeated both lookups (4)
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).toMatch(/Plan run lookup failed .*index down/);
  });
  test('slow failing lookups stay inside the 10 s bound and the usage read becomes partial with the reason', () => {
    const r = project();
    let calls = 0;
    const t = { now: 0 };
    const out = gen(r, { clock: () => t.now, runReader: () => { calls += 1; t.now += 6000; throw new Error('timed out'); } });
    expect(out.ok).toBe(true);
    expect(calls).toBe(2);
    expect(t.now).toBe(12000); // two 6 s lookups; the second starts inside the budget, and the transcript read never starts past the deadline
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).toMatch(/Status: partial \(usage source partial: the 10000 ms generate time budget was exhausted/);
  });
  test('a lookup that would start after the deadline is not run, and says why', () => {
    const r = project();
    let calls = 0;
    const t = { now: 0 };
    const out = gen(r, { clock: () => t.now, runReader: () => { calls += 1; t.now += 11000; return { ok: true, run: null }; } });
    expect(out.ok).toBe(true);
    expect(calls).toBe(1);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toMatch(/time budget of 10000 ms exhausted before the run lookup/);
  });
});

describe('report paths never carry the local absolute path', () => {
  test('absolute PRD/TRD paths are written relative to the root', () => {
    const r = project();
    const out = gen(r, { runReader: () => ({ ok: true, run: null }) }, { prd: path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), trd: path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`) });
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).not.toContain(r);
    expect(text).not.toContain(os.homedir());
    expect(text).toContain(`docs/TRD/TRD-${TAG}.md`);
  });
  test('an absolute path outside the root is reduced to its file name', () => {
    expect(lr.renderReport({ root: '/work/proj', tag: TAG, pair: { prdPath: '/Users/someone/x/PRD-a.md', trdPath: 'docs/TRD/TRD-a.md' }, generatedAt: '2026-12-22T12:00:00Z', report: lr.buildPhaseReport({ entries: [], usage: { ok: false, reason: 'x' }, priceList: { ok: true, models: {} } }) })).not.toContain('/Users/someone');
  });
});

describe('lookup error text', () => {
  test('an absolute path inside a lookup error message does not reach the report', () => {
    const r = project();
    const out = gen(r, { runReader: () => { throw new Error('spawnSync /Users/x/bin/node ETIMEDOUT'); } });
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).not.toContain('/Users/x');
    expect(text).toMatch(/Plan run lookup failed .*ETIMEDOUT/);
  });
});

describe('flag parsing', () => {
  test('a flag with no value or a --prefixed value is refused with INVALID_INPUT, never dropped', () => {
    expect(cli.run(['mark', '--tag', TAG, '--phase', 'Plan', '--event', 'start', '--ref'])).toMatchObject({ ok: false, code: 'INVALID_INPUT', message: '--ref needs a value' });
    expect(cli.run(['mark', '--tag', TAG, '--phase', 'Plan', '--event', 'start', '--ref', '--root', '/x'])).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(cli.run(['generate', '--trd', '--prd', 'x'])).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(cli.parseArgs(['--ref', 'ok-1', '--tag', 't'])).toEqual({ ref: 'ok-1', tag: 't' });
  });
});

describe('project settings in .ensemble/lifecycle-report.json', () => {
  test('an invalid phase override is a CONFIG_ERROR', () => {
    expect(gen(project({ override: { phases: [{ id: 'Plan', activities: ['x'] }] } }), { runReader: () => ({ ok: true, run: null }) })).toMatchObject({ ok: false, code: 'CONFIG_ERROR' });
  });
  test('an idleThresholdSec left in an older project file is ignored, not an error', () => {
    expect(lr.readProjectSettings(project({ override: { idleThresholdSec: 7200 } }))).toEqual({ ok: true });
    const out = gen(project({ override: { idleThresholdSec: 'soon' } }), { runReader: () => ({ ok: true, run: null }) });
    expect(out.ok).toBe(true);
  });
  test('a phase override changes the definitions in the report', () => {
    const shipped = lr.readPhaseDefinitions().phases;
    const custom = shipped.map(p => ({ id: p.id, activities: [`Custom ${p.id} work`] }));
    const r = project({ override: { phases: custom } });
    const out = gen(r, { runReader: () => ({ ok: true, run: null }) });
    expect(out.ok).toBe(true);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toMatch(/Definition: Custom Implement work/);
  });
});
