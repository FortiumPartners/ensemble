'use strict';

/** TRD-007-TEST: the generate command contract. Synthetic fixtures in a temp project only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-demo-feature';
const CLI_PATH = path.join(__dirname, '..', 'lib', 'lifecycle-report-cli.js');
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function project() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-cli-'));
  roots.push(r);
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
  const ledgerDir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(ledgerDir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(ledgerDir, `${TAG}.jsonl`), [
    L('Plan', 'start', '08:00'), L('Plan', 'end', '09:00'),
    L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00'),
    L('Test', 'start', '10:00'), L('Test', 'end', '10:30'),
    L('Verification', 'start', '10:30'), L('Verification', 'end', '11:00'),
  ].join('\n') + '\n');
  const sess = path.join(r, 'sessions');
  fs.mkdirSync(sess);
  fs.writeFileSync(path.join(sess, 's1.jsonl'), `${JSON.stringify({ timestamp: '2026-12-22T09:30:00.000Z', requestId: 'a', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 1000000, output_tokens: 0 } } })}\n`);
  return r;
}
const args = (r) => ({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions') });
const noRuns = { runReader: () => ({ ok: true, run: null }) };

describe('generate', () => {
  test('the written report defines every phase, in the body and the frontmatter (AC-002-1)', () => {
    const r = project();
    const out = cli.generate(args(r), noRuns);
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    const fm = yaml.load(m[1]);
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'lifecycle-report.json'), 'utf8'));
    expect(cfg.phases.map(p => p.id)).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
    for (const p of cfg.phases) {
      expect(p.activities.length).toBeGreaterThan(0);
      const section = m[2].split(`## ${p.id}\n`)[1].split('\n## ')[0];
      for (const a of p.activities) expect(section).toContain(a);
      expect(fm.phases.find(x => x.phase === p.id).activities).toEqual(p.activities);
    }
  });
  test('success shape: ok, reportPath, unknownPhases, and the file exists', () => {
    const r = project();
    const out = cli.generate(args(r), noRuns);
    expect(out.ok).toBe(true);
    expect(out.unknownPhases).toEqual([]);
    expect(fs.existsSync(out.reportPath)).toBe(true);
    expect(path.basename(out.reportPath)).toBe(`${TAG}-lifecycle-report.md`);
  });
  test('failure shape: a missing TRD is ok:false with a code and writes nothing', () => {
    const r = project();
    fs.rmSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`));
    const out = cli.generate(args(r), noRuns);
    expect(out).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' });
    expect(typeof out.message).toBe('string');
    expect(fs.existsSync(path.join(r, 'docs', 'reports'))).toBe(false);
  });
  test('mismatched stems are TAG_MISMATCH and nothing is written', () => {
    const r = project();
    fs.writeFileSync(path.join(r, 'docs', 'TRD', 'TRD-2026-a3e62a03-other.md'), '#');
    const out = cli.generate({ ...args(r), trd: 'docs/TRD/TRD-2026-a3e62a03-other.md' }, noRuns);
    expect(out).toMatchObject({ ok: false, code: 'TAG_MISMATCH' });
    expect(fs.existsSync(path.join(r, 'docs', 'reports'))).toBe(false);
  });
  test('missing arguments and a throwing run lookup never throw', () => {
    expect(cli.generate({}, {})).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const r = project();
    const out = cli.generate(args(r), { runReader: () => { throw new Error('boom'); } });
    expect(out.ok).toBe(true);
  });
  test('missing ledger and usage still produce a report with unknown phases', () => {
    const r = project();
    fs.rmSync(path.join(r, '.ensemble'), { recursive: true });
    const out = cli.generate({ ...args(r), 'session-dir': path.join(r, 'nope') }, noRuns);
    expect(out.ok).toBe(true);
    expect(out.unknownPhases).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
  });
});

describe('main and the run lookup bound', () => {
  test('main turns an unexpected throw into ok:false INTERNAL, exit 1', () => {
    const w = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const deps = {};
    Object.defineProperty(deps, 'now', { get() { throw new Error('boom'); } });
    const code = cli.main(['generate', '--prd', 'a', '--trd', 'b'], deps);
    const printed = w.mock.calls.map(c => c[0]).join('');
    w.mockRestore();
    expect(code).toBe(1);
    expect(JSON.parse(printed.trim())).toMatchObject({ ok: false, code: 'INTERNAL' });
  });
  test('main survives a failing stdout write', () => {
    const w = jest.spyOn(process.stdout, 'write').mockImplementation(() => { throw new Error('EPIPE'); });
    const code = cli.main(['nope'], {});
    w.mockRestore();
    expect(code).toBe(1);
  });
  test('the run lookup is capped by the intended timeout', () => {
    const lr = require('../lib/lifecycle-report');
    const cp = require('child_process');
    const spy = jest.spyOn(cp, 'execFileSync').mockReturnValue('{"ok":true,"run":null}');
    try {
      lr.makeRunIndexReader('/x', undefined, 3000)('p');
      lr.makeRunIndexReader('/x')('p');
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[0][2]).toMatchObject({ timeout: 3000 });
      expect(spy.mock.calls[1][2]).toMatchObject({ timeout: 15000 });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('end to end through the CLI process', () => {
  test('generate writes a file holding all four phases and exits 0 (a small project; the 10 s bound is the realistic-size test below)', () => {
    const r = project();
    const p = spawnSync(process.execPath, [CLI_PATH, 'generate', '--prd', `docs/PRD/PRD-${TAG}.md`, '--trd', `docs/TRD/TRD-${TAG}.md`, '--root', r, '--session-dir', path.join(r, 'sessions')], { encoding: 'utf8', cwd: r });
    expect(p.status).toBe(0);
    const out = JSON.parse(p.stdout.trim());
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    const fm = yaml.load(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
    expect(fm.phases.map(x => x.phase)).toEqual(['Plan', 'Implement', 'Test', 'Verification']);
    for (const h of ['## Plan', '## Implement', '## Test', '## Verification']) expect(text).toContain(h);
    expect(fm.phases.find(x => x.phase === 'Implement').cost).toMatchObject({ label: 'measured', usd: 2 });
  });
  test('AC-013-2: a realistic project (many marks, ~60k usage records across 6 transcripts) is read in full, inside 10 s', () => {
    const r = project();
    const sd = path.join(r, 'sessions');
    const ts = (i) => new Date(Date.parse('2026-12-22T09:00:00.000Z') + (i % 3000) * 1000).toISOString();
    const rec = (f, i) => `${JSON.stringify({ timestamp: ts(i), requestId: `f${f}-r${i}`, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 4000 } } })}\n`;
    for (let f = 0; f < 6; f += 1) {
      let text = '';
      for (let i = 0; i < 10000; i += 1) text += rec(f, i);
      fs.writeFileSync(path.join(sd, `s${f}.jsonl`), text);
    }
    // Many marks: a long build alternates Implement and Test per task, 300 tasks.
    const ledger = path.join(r, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
    const marks = [];
    for (let k = 0; k < 300; k += 1) {
      const base = Date.parse('2026-12-22T09:00:00.000Z') + k * 10000;
      for (const [phase, off] of [['Implement', 0], ['Test', 5000]]) {
        marks.push({ phase, event: 'start', ref: `t${k}`, ts: new Date(base + off).toISOString() });
        marks.push({ phase, event: 'end', ref: `t${k}`, ts: new Date(base + off + 4000).toISOString() });
      }
    }
    fs.appendFileSync(ledger, marks.map(m => JSON.stringify(m)).join('\n') + '\n');
    const bytes = fs.readdirSync(sd).reduce((a, n) => a + fs.statSync(path.join(sd, n)).size, 0);
    expect(bytes).toBeGreaterThan(10 * 1024 * 1024); // the fixture is realistic in size, not a few lines
    const t0 = Date.now();
    const p = spawnSync(process.execPath, [CLI_PATH, 'generate', '--prd', `docs/PRD/PRD-${TAG}.md`, '--trd', `docs/TRD/TRD-${TAG}.md`, '--root', r, '--session-dir', sd], { encoding: 'utf8', cwd: r });
    const elapsed = Date.now() - t0;
    expect(p.status).toBe(0);
    const out = JSON.parse(p.stdout.trim());
    expect(out.ok).toBe(true);
    const fm = yaml.load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(out.reportPath, 'utf8'))[1]);
    expect(fm.usage.status).toBe('available'); // read in full: a partial read would make the cost unknown
    expect(fm.usage.records).toBe(60000);
    expect(fm.totals.cost.label).not.toBe('unknown');
    expect(elapsed).toBeLessThan(10000);
  });
  test('a failure prints ok:false JSON and exits 1', () => {
    const r = project();
    const p = spawnSync(process.execPath, [CLI_PATH, 'generate', '--prd', 'nope.md', '--trd', 'nope2.md', '--root', r], { encoding: 'utf8', cwd: r });
    expect(p.status).toBe(1);
    expect(JSON.parse(p.stdout.trim())).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' });
  });
  test('regeneration replaces the same file', () => {
    const r = project();
    cli.generate(args(r), noRuns);
    cli.generate(args(r), noRuns);
    expect(fs.readdirSync(path.join(r, 'docs', 'reports'))).toEqual([`${TAG}-lifecycle-report.md`]);
  });
});

describe('generate resolves the PRD from the TRD itself', () => {
  const trdFile = r => path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`);
  const withRef = (r, ref) => fs.writeFileSync(trdFile(r), `---\nprd_reference: ${ref}\n---\n# trd\n`);

  test('no --prd: the PRD comes from prd_reference and the report is written', () => {
    const r = project();
    withRef(r, `docs/PRD/PRD-${TAG}.md`);
    const rest = args(r);
    delete rest.prd;
    const out = cli.generate(rest, noRuns);
    expect(out.ok).toBe(true);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toContain(`docs/PRD/PRD-${TAG}.md`);
  });
  test('no --prd and no prd_reference: refused naming the gap', () => {
    const r = project();
    const rest = args(r);
    delete rest.prd;
    expect(cli.generate(rest, noRuns)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });
  test.each(['$(touch_pwned)', '`touch_pwned`', 'x;touch_pwned', '"$(id)"', 'a|b', 'a&b'])('a hostile prd_reference %s is refused as a hostile path and nothing runs or is written', ref => {
    const r = project();
    fs.writeFileSync(trdFile(r), `---\nprd_reference: ${ref}\n---\n# trd\n`);
    const rest = args(r);
    delete rest.prd;
    const p = spawnSync(process.execPath, [CLI_PATH, 'generate', '--trd', rest.trd, '--root', r, '--session-dir', rest['session-dir']], { encoding: 'utf8', cwd: r });
    expect(p.status).toBe(1);
    const res = JSON.parse(p.stdout.trim());
    expect(res).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(res.message).toMatch(/PRD reference path contains characters outside/);
    expect(fs.existsSync(path.join(r, 'pwned'))).toBe(false);
    expect(fs.existsSync(path.join(r, 'touch_pwned'))).toBe(false);
    expect(fs.existsSync(path.join(r, 'docs', 'reports'))).toBe(false);
  });
  test('an explicit --prd still works', () => {
    const r = project();
    expect(cli.generate(args(r), noRuns).ok).toBe(true);
  });
});
