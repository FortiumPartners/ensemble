'use strict';

/** TRD-006-TEST: rendering and placement. Synthetic fixtures and fixture prices only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const lr = require('../lib/lifecycle-report');
const us = require('../lib/lifecycle-usage-sources');

const TAG = '2026-a3e62a03-demo-feature';
const T = (hm) => `2026-12-22T${hm}:00.000Z`;
const e = (phase, event, hm) => ({ phase, event, ref: null, ts: T(hm) });
const PL = { ok: true, date: '2026-12-22', models: { m: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0 } } };
const rec = (hm) => ({ ts: T(hm), model: 'm', inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
const PAIR = { prdPath: `docs/PRD/PRD-${TAG}.md`, trdPath: `docs/TRD/TRD-${TAG}.md` };

const mkRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-render-'));
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));
function root() { const r = mkRoot(); roots.push(r); return r; }

function report(over = {}) {
  const entries = over.entries || [e('Implement', 'start', '10:00'), e('Implement', 'end', '11:00'), e('Verification', 'start', '11:00'), e('Verification', 'end', '11:30')];
  const rep = lr.buildPhaseReport({
    entries,
    pair: PAIR,
    runReader: over.runReader,
    usage: over.usage || { ok: true, records: [rec('10:10'), rec('10:20'), rec('11:10'), rec('15:00')], skippedLines: over.skipped || 0 },
    priceList: PL,
  });
  return { tag: TAG, pair: PAIR, generatedAt: '2026-12-22T20:00:00.000Z', priceListDate: PL.date, report: rep };
}
const split = (text) => {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return { fm: yaml.load(m[1]), body: m[2] };
};
const headings = (text) => text.split('\n').filter(l => /^## /.test(l));

describe('layout', () => {
  test('two different reports have the same headings in the same order', () => {
    const a = headings(lr.renderReport(report()));
    const b = headings(lr.renderReport(report({ entries: [], usage: { ok: false, status: 'unavailable', reason: 'none' } })));
    expect(a).toEqual(b);
    expect(a.slice(0, 4)).toEqual(['## Plan', '## Implement', '## Test', '## Verification']);
  });
  test('top of the report names ids, paths, date, runs and the price list date', () => {
    const rr = report({ runReader: () => ({ ok: true, run: { runId: 'run-7', createdAt: T('08:00'), artifacts: [{ type: 'beads_plan', recordedAt: T('09:00') }] } }) });
    const text = lr.renderReport(rr);
    const top = split(text).body.split('## Plan')[0];
    expect(top).toContain(`PRD-${TAG}`);
    expect(top).toContain(PAIR.trdPath);
    expect(top).toContain('2026-12-22T20:00:00.000Z');
    expect(top).toContain('run-7');
    expect(top).toContain('Price list date: 2026-12-22');
  });
});

describe('machine block', () => {
  test('frontmatter parses and holds the same figures as the body', () => {
    const { fm, body } = split(lr.renderReport(report()));
    expect(fm.tag).toBe(TAG);
    expect(fm.phases.map(p => p.phase)).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
    const impl = fm.phases.find(p => p.phase === 'Implement');
    expect(impl.elapsedSec).toBe(3600);
    expect(impl.cost).toMatchObject({ label: 'measured', usd: 2, currency: 'USD' });
    const section = body.split('## Implement')[1].split('## Test')[0];
    expect(section).toContain('Elapsed: 3600 s');
    expect(section).toContain('Cost: 2 USD (measured)');
    // The total is the real spend: the phases (3) plus the unattributed usage (1), which is also shown on its own line.
    expect(fm.totals.cost.usd).toBe(4);
    expect(body.split('## Totals')[1]).toContain('Cost: 4 USD');
    expect(fm.unattributed.records).toBe(1);
    expect(fm.unattributed.cost.usd).toBe(1);
  });
  test('no-activity and unknown figures are unknown, never zero, in both forms', () => {
    const { fm, body } = split(lr.renderReport(report()));
    const test = fm.phases.find(p => p.phase === 'Test');
    expect(test.status).toBe('no recorded activity');
    expect(test.elapsedSec).toBe('unknown');
    expect(test.cost.usd).toBeNull();
    expect(body.split('## Test')[1].split('## Verification')[0]).toContain('Cost: unknown');
  });
  test('skipped lines and the unattributed line are shown', () => {
    const { fm, body } = split(lr.renderReport(report({ skipped: 3 })));
    expect(fm.usage.skippedLines).toBe(3);
    expect(fm.totals.cost.excludesUnattributed).toBe(false);
    expect(fm.totals.cost.includesUnattributedUsd).toBeGreaterThan(0);
    expect(body).toContain('Transcript lines skipped: 3');
    expect(body).toContain('Cost includes unattributed usage: yes');
    expect(body).toContain('## Unattributed usage');
  });
  test('partial totals name the phase left out', () => {
    const { fm, body } = split(lr.renderReport(report()));
    expect(fm.totals.time.partial).toBe(true);
    expect(body.split('## Totals')[1]).toContain('partial: Plan, Test left out');
  });
  test('hostile text in a value cannot break the frontmatter or add a heading', () => {
    const rr = report();
    rr.pair = { prdPath: `docs/PRD/PRD-${TAG}.md\n---\n## Injected`, trdPath: PAIR.trdPath };
    const text = lr.renderReport(rr);
    const { fm } = split(text);
    expect(fm.tag).toBe(TAG);
    expect(headings(text)).not.toContain('## Injected');
  });
});

describe('placement', () => {
  test('both files: the completion report is untouched and the lifecycle report sits beside it', () => {
    const r = root();
    fs.mkdirSync(path.join(r, 'docs', 'reports'), { recursive: true });
    const completion = path.join(r, 'docs', 'reports', `${TAG}-completion-report.md`);
    fs.writeFileSync(completion, 'ORIGINAL');
    const w = lr.writeReport(r, TAG, lr.renderReport(report()));
    expect(w.ok).toBe(true);
    expect(path.basename(w.reportPath)).toBe(`${TAG}-lifecycle-report.md`);
    expect(fs.readFileSync(completion, 'utf8')).toBe('ORIGINAL');
    expect(fs.existsSync(w.reportPath)).toBe(true);
  });
  test('idempotent: a second generation replaces the one file', () => {
    const r = root();
    lr.writeReport(r, TAG, lr.renderReport(report()));
    const second = lr.renderReport({ ...report(), generatedAt: '2026-12-23T00:00:00.000Z' });
    lr.writeReport(r, TAG, second);
    expect(fs.readdirSync(path.join(r, 'docs', 'reports'))).toEqual([`${TAG}-lifecycle-report.md`]);
    expect(fs.readFileSync(path.join(r, 'docs', 'reports', `${TAG}-lifecycle-report.md`), 'utf8')).toBe(second);
  });
  test('an invalid tag is refused and nothing is written', () => {
    const r = root();
    expect(lr.writeReport(r, '../x', 'a')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(fs.existsSync(path.join(r, 'docs'))).toBe(false);
  });
  test('docs/reports symlinked outside the root is PATH_ESCAPE', () => {
    const r = root();
    const out = root();
    fs.mkdirSync(path.join(r, 'docs'));
    fs.symlinkSync(out, path.join(r, 'docs', 'reports'));
    expect(lr.writeReport(r, TAG, 'x')).toMatchObject({ ok: false, code: 'PATH_ESCAPE' });
    expect(fs.readdirSync(out)).toEqual([]);
  });
  test('docs symlinked outside the root creates nothing outside', () => {
    const r = root();
    const out = root();
    fs.symlinkSync(out, path.join(r, 'docs'));
    expect(lr.writeReport(r, TAG, 'x')).toMatchObject({ ok: false, code: 'PATH_ESCAPE' });
    expect(fs.readdirSync(out)).toEqual([]);
  });
  test('a planted symlink at the temp name is not followed', () => {
    const r = root();
    const out = root();
    fs.mkdirSync(path.join(r, 'docs', 'reports'), { recursive: true });
    fs.writeFileSync(path.join(out, 'victim'), 'KEEP');
    fs.symlinkSync(path.join(out, 'victim'), path.join(r, 'docs', 'reports', `.${TAG}-lifecycle-report.${process.pid}.tmp`));
    expect(lr.writeReport(r, TAG, 'new').ok).toBe(true);
    expect(fs.readFileSync(path.join(out, 'victim'), 'utf8')).toBe('KEEP');
  });
  test('a symlinked report file is refused', () => {
    const r = root();
    const out = root();
    fs.mkdirSync(path.join(r, 'docs', 'reports'), { recursive: true });
    fs.writeFileSync(path.join(out, 'victim'), 'KEEP');
    fs.symlinkSync(path.join(out, 'victim'), path.join(r, 'docs', 'reports', `${TAG}-lifecycle-report.md`));
    expect(lr.writeReport(r, TAG, 'x')).toMatchObject({ ok: false, code: 'PATH_ESCAPE' });
    expect(fs.readFileSync(path.join(out, 'victim'), 'utf8')).toBe('KEEP');
  });
  test('empty content is refused', () => {
    expect(lr.writeReport(root(), TAG, '')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });
});

describe('no sensitive content (report level)', () => {
  test('a secret-looking string in transcript message text is absent from the written file', () => {
    const r = root();
    const dir = path.join(r, 'sessions');
    fs.mkdirSync(dir);
    const SECRET = 'sk-ant-SECRET-0123456789abcdef';
    const line = (ts, text) => JSON.stringify({ timestamp: ts, requestId: `r-${ts}`, message: { model: 'm', content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 10 } } });
    fs.writeFileSync(path.join(dir, 's1.jsonl'), `${line(T('10:10'), `my key is ${SECRET}`)}\nnot json ${SECRET}\n`);
    const usage = us.readUsage({ sessionDir: dir });
    expect(usage.ok).toBe(true);
    expect(usage.skippedLines).toBe(1);
    const rr = report({ usage });
    const w = lr.writeReport(r, TAG, lr.renderReport(rr));
    const written = fs.readFileSync(w.reportPath, 'utf8');
    expect(written).not.toContain(SECRET);
    expect(written).not.toContain('my key is');
    expect(split(written).fm.usage.skippedLines).toBe(1);
  });
});
