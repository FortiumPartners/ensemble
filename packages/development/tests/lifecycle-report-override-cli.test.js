'use strict';

/** TRD-002-TEST: --override-incomplete on the direct report command. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-demo-feature';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function project() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-ovc-'));
  roots.push(r);
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}
const deps = { runReader: () => ({ ok: true, run: null }), now: () => new Date('2026-12-23T00:00:00.000Z') };
const reportFile = r => path.join(r, 'docs', 'reports', `${TAG}-lifecycle-report.md`);
const argvFor = (r, ...extra) => ['generate', '--prd', `docs/PRD/PRD-${TAG}.md`, '--trd', `docs/TRD/TRD-${TAG}.md`, '--root', r, '--session-dir', path.join(r, 'sessions'), ...extra];

describe('parseArgs', () => {
  test('--override-incomplete is a boolean flag and does not consume the next token', () => {
    expect(cli.parseArgs(['--override-incomplete', '--trd', 'x'])).toEqual({ 'override-incomplete': true, trd: 'x' });
    expect(cli.parseArgs(['--trd', 'x', '--override-incomplete'])).toEqual({ trd: 'x', 'override-incomplete': true });
  });

  test('other flags still refuse a missing value', () => {
    expect(cli.parseArgs(['--trd']).error).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(cli.parseArgs(['--trd', '--override-incomplete']).error).toMatchObject({ code: 'INVALID_INPUT' });
    expect(cli.parseArgs(['--override-incomplete', '--gap-count']).error).toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('generate --override-incomplete', () => {
  test('writes a report that states the override, gap count 0 by default', () => {
    const r = project();
    const out = cli.run(argvFor(r, '--override-incomplete'), deps);
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(reportFile(r), 'utf8');
    expect(text).toContain('## Close override');
    expect(text).toMatch(/gapCount: 0/);
  });

  test('--gap-count sets the gap count', () => {
    const r = project();
    expect(cli.run(argvFor(r, '--override-incomplete', '--gap-count', '3'), deps).ok).toBe(true);
    expect(fs.readFileSync(reportFile(r), 'utf8')).toMatch(/gapCount: 3/);
  });

  test('the flag position does not matter', () => {
    const r = project();
    const argv = argvFor(r);
    argv.splice(1, 0, '--override-incomplete');
    expect(cli.run(argv, deps).ok).toBe(true);
    expect(fs.readFileSync(reportFile(r), 'utf8')).toContain('## Close override');
  });

  test('without the flag there is no override statement', () => {
    const r = project();
    expect(cli.run(argvFor(r), deps).ok).toBe(true);
    expect(fs.readFileSync(reportFile(r), 'utf8')).not.toMatch(/override/i);
  });

  test.each(['abc', '-1', '1.5', '', '2x'])('--gap-count %j is INVALID_INPUT and writes nothing', bad => {
    const r = project();
    const out = cli.run(argvFor(r, '--override-incomplete', '--gap-count', bad), deps);
    expect(out).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(fs.existsSync(reportFile(r))).toBe(false);
  });

  test('--gap-count without --override-incomplete is refused, not silently dropped', () => {
    const r = project();
    expect(cli.run(argvFor(r, '--gap-count', '2'), deps)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(fs.existsSync(reportFile(r))).toBe(false);
  });

  test('a missing value on another flag is refused as before', () => {
    const r = project();
    expect(cli.run(['generate', '--override-incomplete', '--trd'], deps)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(fs.existsSync(reportFile(r))).toBe(false);
  });

  test('main returns 0 for a good override run and 1 for a bad gap count', () => {
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const r1 = project();
      expect(cli.main(argvFor(r1, '--override-incomplete'), deps)).toBe(0);
      const r2 = project();
      expect(cli.main(argvFor(r2, '--override-incomplete', '--gap-count', 'abc'), deps)).toBe(1);
    } finally { spy.mockRestore(); }
  });

  test('CLI and in-process generate with the same override give equal files', () => {
    const r = project();
    expect(cli.run(argvFor(r, '--override-incomplete', '--gap-count', '2'), deps).ok).toBe(true);
    const viaCli = fs.readFileSync(reportFile(r), 'utf8');
    fs.rmSync(path.join(r, 'docs', 'reports'), { recursive: true, force: true });
    const direct = cli.generate({
      prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions'),
      override: { verdict: 'INCOMPLETE', gapCount: 2 },
    }, deps);
    expect(direct.ok).toBe(true);
    expect(fs.readFileSync(reportFile(r), 'utf8')).toBe(viaCli);
  });
});
