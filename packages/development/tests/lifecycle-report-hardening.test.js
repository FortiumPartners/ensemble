'use strict';

/** Review hardening for #630: quoting and path charset, bounded transcript reads, retried phases, wall-clock totals, ledger symlinks, model ids. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('../lib/lifecycle-report');
const us = require('../lib/lifecycle-usage-sources');
const cli = require('../lib/lifecycle-report-cli');

const SKILLS = path.join(__dirname, '..', 'skills');
const skill = n => fs.readFileSync(path.join(SKILLS, n, 'SKILL.md'), 'utf8');
const dirs = [];
afterAll(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
const hasBirthtime = (() => {
  const f = path.join(os.tmpdir(), `lcr-birth-${process.pid}`);
  fs.writeFileSync(f, 'x');
  const ok = fs.statSync(f).birthtimeMs > 0;
  fs.unlinkSync(f);
  if (!ok) process.stderr.write('born-after-window test skipped: this filesystem reports a birth time of 0\n');
  return ok;
})();
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-hard-')); dirs.push(d); return d; };

describe('shell safety', () => {
  test('every lifecycle CLI command line in the skills quotes every value', () => {
    for (const n of ['completion-verification', 'ensemble-beads-build', 'ensemble-beads-build-wave', 'ensemble-implement-bead']) {
      const t = skill(n);
      const cmds = t.match(/node ["']\$?<?[A-Z_]+>?["'] [^`]*/g) || [];
      if (n === 'ensemble-beads-build' || n === 'ensemble-implement-bead') continue; // these point at the wave skill's command
      expect(cmds.length).toBeGreaterThan(0);
      for (const c of cmds) {
        for (const m of c.matchAll(/--(prd|trd|tag|ref|root) ('[^']*'|\S+)/g)) expect(m[2]).toMatch(/^('[^']*'|[A-Za-z-]+|<[A-Za-z|]+>)$/); // a quoted value, or a fixed literal word
      }
      expect(t).toMatch(/[Ss]ingle-quote/);
    }
  });
  test.each(['docs/PRD/a;b.md', 'docs/$(x).md', 'docs/`id`.md', 'a|b', '--root', 'a&b', 'a>b', 'a"b', "a'b", 'a\nb'])('path %j is refused', p => {
    expect(lr.validatePathArg('PRD', p)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });
  test('a hostile prd_reference is refused with a clear error and yields no path', () => {
    for (const hostile of ['docs/PRD/x;touch', 'docs/$(id)', 'docs/`id`']) {
      const trd = `---\nprd_reference: ${hostile}\n---\n`;
      expect(lr.prdReferenceCheck(trd)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
      expect(lr.prdReferenceFromTrd(trd)).toBeNull();
    }
    expect(lr.prdReferenceCheck('---\nprd_reference: docs/PRD/PRD-2026-a3e62a03-x.md\n---\n')).toEqual({ ok: true, path: 'docs/PRD/PRD-2026-a3e62a03-x.md' });
  });
  test('generate refuses a path with shell metacharacters before touching the filesystem', () => {
    const r = tmp();
    for (const bad of ['a;b', '$(x)', '`x`']) {
      expect(cli.generate({ prd: bad, trd: 'docs/TRD/TRD-2026-a3e62a03-x.md', root: r })).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
      expect(cli.generate({ prd: 'docs/PRD/PRD-2026-a3e62a03-x.md', trd: bad, root: r })).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    }
  });
});

describe('bounded transcript reads', () => {
  const line = (id, ts = '2026-12-22T10:00:00.000Z') => `${JSON.stringify({ timestamp: ts, requestId: id, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } })}\n`;
  function sessions(files) {
    const d = tmp();
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(d, name), text);
    return d;
  }
  test('an ordinary file is read in full across chunk boundaries', () => {
    const d = sessions({ 's.jsonl': Array.from({ length: 30000 }, (_, i) => line(`r${i}`)).join('') });
    const r = us.readUsage({ sessionDir: d });
    expect(r.ok).toBe(true);
    expect(r.records).toHaveLength(30000);
  });
  test('an over-cap file makes the source partial with a stated reason, never zero cost', () => {
    const d = sessions({ 's.jsonl': Array.from({ length: 200 }, (_, i) => line(`r${i}`)).join('') });
    const r = us.readUsage({ sessionDir: d, maxFileBytes: 1000 });
    expect(r).toMatchObject({ ok: false, status: 'partial' });
    expect(r.reason).toMatch(/s\.jsonl.*per-file limit/);
    expect(us.priceUsage(r, { ok: true, models: {} })).toMatchObject({ label: 'unknown', usd: null });
  });
  test('the total cap across files makes it partial', () => {
    const one = Array.from({ length: 20 }, (_, i) => line(`r${i}`)).join('');
    const d = sessions({ 'a.jsonl': one, 'b.jsonl': one });
    expect(us.readUsage({ sessionDir: d, maxTotalBytes: one.length + 10 })).toMatchObject({ ok: false, status: 'partial' });
  });
  test('the time cap makes it partial', () => {
    const d = sessions({ 's.jsonl': line('a') });
    let t = 0;
    expect(us.readUsage({ sessionDir: d, maxMs: 5, clock: () => (t += 10) })).toMatchObject({ ok: false, status: 'partial' });
  });
  test('an over-long line is skipped and counted without being buffered', () => {
    // A COMPLETE, valid usage line far over the cap inside one chunk: it must be skipped for its length, not parsed.
    const long = JSON.stringify({ timestamp: '2026-12-22T10:00:00.000Z', requestId: 'long', pad: 'x'.repeat(5000), message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } });
    const d = sessions({ 's.jsonl': `${long}\n${line('a')}${long}` }); // also a long last line with no newline
    const r = us.readUsage({ sessionDir: d, maxLineChars: 1000 });
    expect(r.ok).toBe(true);
    expect(r.records.map(x => x.requestId || x.id || 1)).toHaveLength(1);
    expect(r.skippedLines).toBe(2);
    expect(us.readUsage({ sessionDir: d }).records).toHaveLength(2); // under the default cap the same lines are read
  });
  test('the report states the partial reason in the usage source and keeps cost unknown', () => {
    const d = sessions({ 's.jsonl': Array.from({ length: 50 }, (_, i) => line(`r${i}`)).join('') });
    const usage = us.readUsage({ sessionDir: d, maxFileBytes: 100 });
    const rep = lr.buildPhaseReport({ entries: [{ phase: 'Implement', event: 'start', ref: null, ts: '2026-12-22T09:00:00.000Z' }, { phase: 'Implement', event: 'end', ref: null, ts: '2026-12-22T11:00:00.000Z' }], usage, priceList: { ok: true, models: {} } });
    expect(rep.usage).toMatchObject({ ok: false, status: 'partial' });
    expect(rep.phases.find(p => p.phase === 'Implement').cost).toMatchObject({ label: 'unknown', usd: null });
    expect(rep.phases.find(p => p.phase === 'Implement').cost.reason).toMatch(/partial/);
  });
});

describe('model id in the report', () => {
  test('a model id outside the conservative charset is dropped, not copied', () => {
    const d = tmp();
    const mk = model => JSON.stringify({ timestamp: '2026-12-22T10:00:00.000Z', requestId: String(model).length, message: { model, usage: { input_tokens: 1 } } });
    fs.writeFileSync(path.join(d, 's.jsonl'), [mk('claude-sonnet-5-5'), mk('bad model\u202e|<script>'), mk('x'.repeat(200))].join('\n'));
    const r = us.readUsage({ sessionDir: d });
    expect(r.records.map(x => x.model)).toEqual(['claude-sonnet-5-5', null, null]);
  });
});

describe('crash then retry (AC-004-2)', () => {
  const T = hm => `2026-12-22T${hm}:00.000Z`;
  const e = (phase, event, hm, ref) => ({ phase, event, ref, ts: T(hm) });
  test('a crashed attempt plus a completed retry is known, with the interruption in the notes', () => {
    const entries = [e('Implement', 'start', '09:00', 't1'), e('Implement', 'start', '10:00', 't1'), e('Implement', 'end', '10:30', 't1')];
    const rep = lr.buildPhaseReport({ entries, pair: {}, usage: { ok: false, reason: 'x' }, priceList: { ok: true, models: {} } });
    const p = rep.phases.find(x => x.phase === 'Implement');
    expect(p).toMatchObject({ status: 'recorded', elapsedSec: 5400, activeSec: 1800, interruptedAttempts: 1 });
    const body = lr.renderReport({ tag: '2026-a3e62a03-x', pair: { prdPath: 'PRD-2026-a3e62a03-x.md', trdPath: 'TRD-2026-a3e62a03-x.md' }, generatedAt: T('12:00'), priceListDate: '2026-12-22', report: rep });
    expect(body).toMatch(/Interrupted attempts: 1/);
    expect(body).toMatch(/Implement: 1 interrupted attempt/);
  });
  test('a trailing start with no later mark makes only that phase unknown', () => {
    const entries = [e('Implement', 'start', '09:00', 't1'), e('Implement', 'end', '10:00', 't1'), e('Test', 'start', '10:00', 't1')];
    const rep = lr.buildPhaseReport({ entries, pair: {}, usage: { ok: false, reason: 'x' }, priceList: { ok: true, models: {} } });
    expect(rep.phases.find(p => p.phase === 'Implement').elapsedSec).toBe(3600);
    expect(rep.phases.find(p => p.phase === 'Test')).toMatchObject({ elapsedSec: 'unknown', reason: 'Test has a start with no end' });
  });
});

describe('totals are wall-clock and shares use active time', () => {
  const T = hm => `2026-12-22T${hm}:00.000Z`;
  const e = (phase, event, hm, ref) => ({ phase, event, ref, ts: T(hm) });
  const alternating = [
    e('Implement', 'start', '09:00', 'a'), e('Implement', 'end', '09:30', 'a'),
    e('Test', 'start', '09:30', 'a-T'), e('Test', 'end', '10:00', 'a-T'),
    e('Implement', 'start', '10:00', 'b'), e('Implement', 'end', '10:30', 'b'),
    e('Test', 'start', '10:30', 'b-T'), e('Test', 'end', '11:00', 'b-T'),
  ];
  const rep = lr.buildPhaseReport({ entries: alternating, pair: {}, usage: { ok: false, reason: 'x' }, priceList: { ok: true, models: {} } });
  test('phase spans overlap but the total is the 2 h wall-clock window', () => {
    const imp = rep.phases.find(p => p.phase === 'Implement');
    const test = rep.phases.find(p => p.phase === 'Test');
    expect(imp.elapsedSec + test.elapsedSec).toBeGreaterThan(7200);
    expect(rep.totals.elapsedSec).toBe(7200);
    expect(rep.totals.activeSec).toBeLessThanOrEqual(rep.totals.elapsedSec);
    expect(imp.activeSec + test.activeSec).toBe(rep.totals.activeSec);
  });
  test('shares are of active time and add to one', () => {
    const sum = rep.phases.reduce((a, p) => a + (p.share.active || 0), 0);
    expect(sum).toBeCloseTo(1, 9);
    expect(rep.phases.find(p => p.phase === 'Implement').share.active).toBeCloseTo(0.5, 9);
  });
  test('the body and frontmatter agree and say spans can overlap', () => {
    const text = lr.renderReport({ tag: '2026-a3e62a03-x', pair: { prdPath: 'PRD-2026-a3e62a03-x.md', trdPath: 'TRD-2026-a3e62a03-x.md' }, generatedAt: T('12:00'), priceListDate: '2026-12-22', report: rep });
    const fm = require('js-yaml').load(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
    expect(fm.totals.elapsedSec).toBe(7200);
    expect(text).toMatch(/Elapsed: 7200 s \(2h 00m 00s\) \(wall-clock/);
    expect(text).toMatch(/Share of active time: 50 %/);
    expect(text).toMatch(/spans of different phases can overlap/);
    expect(fm.phases.find(p => p.phase === 'Implement').activeSharePct).toBe(50);
  });
});

describe('mark refuses symlinks', () => {
  const NOW = { now: () => new Date('2026-12-22T10:00:00.000Z') };
  const markArgs = r => ({ tag: '2026-a3e62a03-x', phase: 'Plan', event: 'start', root: r });
  test('a symlinked state directory is refused and nothing lands outside', () => {
    const r = tmp(); const out = tmp();
    fs.mkdirSync(path.join(r, '.ensemble'));
    fs.symlinkSync(out, path.join(r, '.ensemble', 'state'));
    expect(cli.mark(markArgs(r), NOW)).toMatchObject({ ok: false, code: 'PATH_ESCAPE' });
    expect(fs.readdirSync(out)).toEqual([]);
  });
  test('a symlinked ledger file is refused and its target is untouched', () => {
    const r = tmp(); const out = tmp();
    fs.mkdirSync(path.join(r, '.ensemble', 'state', 'lifecycle'), { recursive: true });
    const victim = path.join(out, 'victim');
    fs.writeFileSync(victim, 'keep\n');
    fs.symlinkSync(victim, path.join(r, '.ensemble', 'state', 'lifecycle', '2026-a3e62a03-x.jsonl'));
    expect(cli.mark(markArgs(r), NOW)).toMatchObject({ ok: false, code: 'PATH_ESCAPE' });
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep\n');
  });
  test('an ordinary mark still appends', () => {
    const r = tmp();
    expect(cli.mark(markArgs(r), NOW).ok).toBe(true);
    expect(cli.mark(markArgs(r), NOW).ok).toBe(true);
  });
});

describe('usage window: only transcripts that can overlap the work are read', () => {
  const at = iso => Date.parse(iso);
  const line = (id, ts) => `${JSON.stringify({ timestamp: ts, requestId: id, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } })}\n`;
  const WIN = { windowStartMs: at('2020-06-01T10:00:00.000Z'), windowEndMs: at('2020-06-01T12:00:00.000Z') };
  function put(d, name, text, mtimeIso) {
    const f = path.join(d, name);
    fs.writeFileSync(f, text);
    if (mtimeIso) fs.utimesSync(f, new Date(mtimeIso), new Date(mtimeIso));
    return f;
  }
  const inWin = n => Array.from({ length: n }, (_, i) => line(`w${i}`, '2020-06-01T10:30:00.000Z')).join('');

  test('an old file outside the window is not read and does not trip the cap; the in-window file is read', () => {
    const d = tmp();
    const big = Array.from({ length: 2000 }, (_, i) => line(`o${i}`, '2019-01-01T00:00:00.000Z')).join('');
    put(d, 'old.jsonl', big, '2019-01-02T00:00:00.000Z');
    const mine = inWin(5);
    put(d, 'mine.jsonl', mine, '2020-06-01T11:00:00.000Z');
    const cap = Buffer.byteLength(mine) + 10;
    const r = us.readUsage({ sessionDir: d, maxFileBytes: cap, maxTotalBytes: cap, ...WIN });
    expect(r).toMatchObject({ ok: true, filteredFiles: 1, skippedFiles: 0 });
    expect(r.records).toHaveLength(5);
    // control: without the window the old file is read and the cap trips
    expect(us.readUsage({ sessionDir: d, maxFileBytes: cap, maxTotalBytes: cap })).toMatchObject({ ok: false, status: 'partial' });
  });
  test('subagent transcripts are filtered by the same rule', () => {
    const d = tmp();
    put(d, 'mine.jsonl', inWin(2), '2020-06-01T11:00:00.000Z');
    fs.mkdirSync(path.join(d, 'mine', 'subagents'), { recursive: true });
    put(path.join(d, 'mine', 'subagents'), 'a.jsonl', inWin(100), '2018-01-01T00:00:00.000Z');
    const r = us.readUsage({ sessionDir: d, maxTotalBytes: 400, ...WIN });
    expect(r).toMatchObject({ ok: true, filteredFiles: 1 });
    expect(r.records).toHaveLength(2);
  });
  (hasBirthtime ? test : test.skip)('a file born after the window is skipped on its first record; a copied file with in-window records is read', () => {
    const d = tmp();
    // birth time is "now", far after the 2020 window (a later mtime keeps the birth time from being pulled back), so the first record decides
    put(d, 'late.jsonl', line('l', '2031-01-01T00:00:00.000Z'), '2031-01-01T00:00:00.000Z');
    put(d, 'copied.jsonl', inWin(3), '2031-01-01T00:00:00.000Z');
    const r = us.readUsage({ sessionDir: d, ...WIN });
    expect(r).toMatchObject({ ok: true, filteredFiles: 1 });
    expect(r.records).toHaveLength(3);
  });
  test('a genuine over-cap set of in-window files is still partial with its reason', () => {
    const d = tmp();
    put(d, 'a.jsonl', inWin(50), '2020-06-01T11:00:00.000Z');
    put(d, 'b.jsonl', inWin(50), '2020-06-01T11:00:00.000Z');
    const r = us.readUsage({ sessionDir: d, maxTotalBytes: 3000, ...WIN });
    expect(r).toMatchObject({ ok: false, status: 'partial' });
    expect(r.reason).toMatch(/\.jsonl pushes the total past/);
  });
  test('an unreadable in-window transcript makes the source partial, counted and named', () => {
    const d = tmp();
    put(d, 'good.jsonl', inWin(2), '2020-06-01T11:00:00.000Z');
    fs.mkdirSync(path.join(d, 'broken.jsonl')); // opens, cannot be read
    fs.utimesSync(path.join(d, 'broken.jsonl'), new Date('2020-06-01T11:00:00.000Z'), new Date('2020-06-01T11:00:00.000Z'));
    const r = us.readUsage({ sessionDir: d, ...WIN });
    expect(r).toMatchObject({ ok: false, status: 'partial', skippedFiles: 1 });
    expect(r.reason).toMatch(/1 transcript file\(s\).*broken\.jsonl/);
    expect(us.priceUsage(r, { ok: true, models: { 'claude-sonnet-5-5': { input: 3, output: 15 } } })).toMatchObject({ label: 'unknown', usd: null });
    // an unreadable file outside the window is not counted against the report
    fs.utimesSync(path.join(d, 'broken.jsonl'), new Date('2018-01-01T00:00:00.000Z'), new Date('2018-01-01T00:00:00.000Z'));
    expect(us.readUsage({ sessionDir: d, ...WIN })).toMatchObject({ ok: true, skippedFiles: 0, filteredFiles: 1 });
  });

  describe('through generate', () => {
    const TAG = '2026-a3e62a03-demo-feature';
    function project() {
      const r = tmp();
      fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
      fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
      fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
      fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
      const ld = path.join(r, '.ensemble', 'state', 'lifecycle');
      fs.mkdirSync(ld, { recursive: true });
      const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2020-06-01T${hm}:00.000Z` });
      fs.writeFileSync(path.join(ld, `${TAG}.jsonl`), [L('Implement', 'start', '10:00'), L('Implement', 'end', '11:00')].join('\n') + '\n');
      fs.mkdirSync(path.join(r, 'sessions'));
      return r;
    }
    const gen = r => cli.generate({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions') }, { runReader: () => ({ ok: true, run: null }) });

    test('a huge old transcript outside the window no longer makes cost unknown', () => {
      const r = project();
      const huge = path.join(r, 'sessions', 'old.jsonl');
      fs.writeFileSync(huge, '');
      fs.truncateSync(huge, 300 * 1024 * 1024); // sparse: reading it would trip the 64 MiB and 256 MiB caps
      fs.utimesSync(huge, new Date('2019-01-01T00:00:00Z'), new Date('2019-01-01T00:00:00Z'));
      put(path.join(r, 'sessions'), 'mine.jsonl', line('a', '2020-06-01T10:30:00.000Z').replace('"input_tokens":10', '"input_tokens":1000000'), '2020-06-01T10:45:00.000Z');
      const out = gen(r);
      expect(out.ok).toBe(true);
      const md = fs.readFileSync(out.reportPath, 'utf8');
      expect(md).toMatch(/Status: available/);
      expect(md).not.toMatch(/usage source partial/);
      expect(md).toMatch(/Cost: [0-9.]+ USD \(measured\)/);
    });
    test('an unreadable in-window transcript is a partial usage source and the notes carry the skipped counts', () => {
      const r = project();
      put(path.join(r, 'sessions'), 'mine.jsonl', `${line('a', '2020-06-01T10:30:00.000Z')}not json\n`, '2020-06-01T10:45:00.000Z');
      const broken = path.join(r, 'sessions', 'broken.jsonl');
      fs.mkdirSync(broken);
      fs.utimesSync(broken, new Date('2020-06-01T10:45:00Z'), new Date('2020-06-01T10:45:00Z'));
      const out = gen(r);
      expect(out.ok).toBe(true);
      const md = fs.readFileSync(out.reportPath, 'utf8');
      expect(md).toMatch(/Status: partial \(usage source partial: 1 transcript file\(s\)/);
      expect(md).toMatch(/Transcript files skipped: 1/);
      expect(md).toMatch(/1 transcript file\(s\) that can overlap the work could not be read/);
      expect(md).toMatch(/Cost: unknown/);
    });
  });
});

describe('lifecycle CLI path is checked before it is single-quoted', () => {
  const wave = skill('ensemble-beads-build-wave');
  const refs = [
    fs.readFileSync(path.join(SKILLS, 'ensemble-beads-build-wave', 'references', 'phase-2-execute.md'), 'utf8'),
    fs.readFileSync(path.join(SKILLS, 'ensemble-implement-bead', 'references', 'phase-2-execute.md'), 'utf8'),
  ];
  const rule = /`(\^\/\[A-Za-z0-9\._\/~@\+=,-\]\+\$)`/.exec(wave);
  test('the skill states the path rule and the null rule', () => {
    expect(rule).not.toBeNull();
    expect(wave).toMatch(/or no marks \(null lifecycle_marks\)/);
    for (const r of refs) expect(r).toMatch(/null without TRD_PATH or when the tag or CLI path fails SKILL\.md "Lifecycle marks" checks|when BEAD_CONTEXT\.references\.trd names a TRD, else null/);
  });
  test('the stated rule accepts an ordinary checkout and refuses a quote, space, newline or metacharacter', () => {
    const re = new RegExp(rule[1]);
    expect(re.test('/Users/me/dev/ensemble.factory/packages/development/lib/lifecycle-report-cli.js')).toBe(true);
    for (const bad of ["/Users/o'brien/x.js", '/Users/a b/x.js', '/x/$(id).js', '/x/`id`.js', '/x;y.js', '/x\n/y.js', 'relative/x.js', '/x"y.js']) expect(re.test(bad)).toBe(false);
  });
});
