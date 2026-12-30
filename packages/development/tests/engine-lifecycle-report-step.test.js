'use strict';

/** TRD-003-TEST: the close-time lifecycle report step. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cli = require('../lib/lifecycle-report-cli');
const { generateForClose } = require('../lib/engine/lifecycle-report-step');

const TAG = '2026-a3e62a03-demo-feature';
const TRD = `docs/TRD/TRD-${TAG}.md`;
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function project({ prdRef = `docs/PRD/PRD-${TAG}.md`, prdStem = TAG } = {}) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-step-')));
  roots.push(r);
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${prdStem}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, TRD), `---\n${prdRef ? `prd_reference: ${prdRef}\n` : ''}---\n# trd\n`);
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}

// The real generator, with its run lookup stubbed so no process is started.
const realGenerate = r => (args, d) => cli.generate(
  { ...args, 'session-dir': path.join(r, 'sessions') },
  { ...d, runReader: () => ({ ok: true, run: null }), now: () => new Date('2026-12-23T00:00:00.000Z') },
);
const reports = r => { try { return fs.readdirSync(path.join(r, 'docs', 'reports')).sort(); } catch (_e) { return []; } };
const ticker = (...steps) => { let i = 0; let t = 1000; return () => { const v = t; t += steps[Math.min(i, steps.length - 1)]; i += 1; return v; }; };

describe('generateForClose', () => {
  test('ordinary pair within budget: ok, relative path, file under the tag', () => {
    const r = project();
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: realGenerate(r), clock: ticker(50) });
    expect(out).toEqual({ ok: true, reportPath: `docs/reports/${TAG}-lifecycle-report.md` });
    expect(fs.existsSync(path.join(r, out.reportPath))).toBe(true);
  });

  test('budget overrun: ok false, names the time budget, no path, nothing deleted', () => {
    const r = project();
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: realGenerate(r), clock: ticker(11000, 11000) });
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/time budget/);
    expect(out.reportPath).toBeUndefined();
    expect(reports(r)).toEqual([`${TAG}-lifecycle-report.md`]); // finished whole but late: left in place, not claimed
  });

  test('generate throws, returns garbage, or fails: ok false, one line, nothing propagates', () => {
    const r = project();
    const cases = [
      () => { throw new Error(`boom\nat ${r}/x.js`); },
      () => undefined,
      () => 'text',
      () => ({ ok: true }),
      () => ({ ok: false, message: `bad\nthing in ${r}/docs` }),
    ];
    for (const g of cases) {
      const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: g });
      expect(out.ok).toBe(false);
      expect(typeof out.message).toBe('string');
      expect(out.message).not.toMatch(/\n/);
      expect(out.message).not.toContain(r);
      expect(out.reportPath).toBeUndefined();
    }
  });

  test('no PRD named: ok false with the cause, docs/reports unchanged', () => {
    const r = project({ prdRef: null });
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: realGenerate(r) });
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/prd_reference/);
    expect(reports(r)).toEqual([]);
  });

  test('tag mismatch: ok false, no report under either stem', () => {
    const other = '2026-b4b4b4b4-other-feature';
    const r = project({ prdRef: `docs/PRD/PRD-${other}.md`, prdStem: other });
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: realGenerate(r) });
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/differ/);
    expect(reports(r)).toEqual([]);
  });

  test('symlink at the report path: ok false, no temp or truncated file remains', () => {
    const r = project();
    fs.mkdirSync(path.join(r, 'docs', 'reports'));
    const victim = path.join(r, 'victim.txt');
    fs.writeFileSync(victim, 'keep');
    fs.symlinkSync(victim, path.join(r, 'docs', 'reports', `${TAG}-lifecycle-report.md`));
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: realGenerate(r) });
    expect(out.ok).toBe(false);
    expect(reports(r)).toEqual([`${TAG}-lifecycle-report.md`]);
    expect(reports(r).some(n => n.endsWith('.tmp'))).toBe(false);
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep');
  });

  test('override is passed through unchanged and nothing else is added', () => {
    const r = project();
    const seen = [];
    const override = { verdict: 'INCOMPLETE', gapCount: 3 };
    generateForClose({ projectRoot: r }, { trdPath: TRD, override }, { generate: (a, d) => { seen.push([a, d]); return { ok: false, message: 'x' }; }, budgetMs: 4000 });
    expect(seen[0][0]).toEqual({ trd: TRD, root: r, override });
    expect(seen[0][0].override).toBe(override);
    expect(Object.keys(seen[0][1]).sort()).toEqual(['budgetMs', 'clock']);
    expect(seen[0][1].budgetMs).toBe(4000);
    generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: (a) => { seen.push(a); return { ok: false, message: 'x' }; } });
    expect(Object.keys(seen[1]).sort()).toEqual(['root', 'trd']);
  });

  test('real override reaches the report through the real generator', () => {
    const r = project();
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD, override: { verdict: 'INCOMPLETE', gapCount: 2 } }, { generate: realGenerate(r), clock: ticker(50) });
    expect(out.ok).toBe(true);
    expect(fs.readFileSync(path.join(r, out.reportPath), 'utf8')).toContain('## Close override');
  });

  test('same verdict either way: success and failure differ only in ok, reportPath and message', () => {
    const r = project();
    const call = { projectRoot: r };
    const good = generateForClose(call, { trdPath: TRD }, { generate: () => ({ ok: true, reportPath: path.join(r, 'docs/reports/a.md') }) });
    const bad = generateForClose(call, { trdPath: TRD }, { generate: () => ({ ok: false, message: 'nope' }) });
    expect(Object.keys(good).sort()).toEqual(['ok', 'reportPath']);
    expect(Object.keys(bad).sort()).toEqual(['message', 'ok']);
    expect(good.reportPath).toBe('docs/reports/a.md');
    expect(call).toEqual({ projectRoot: r });
  });

  test('no absolute path in a generator error reaches the close output, inside the root or not', () => {
    const r = project();
    const msg = `cannot read ${r}/docs/TRD/x.md and /Users/someone/.ssh/config or "/etc/hosts" (C:\\Users\\x\\y.txt)`;
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: () => ({ ok: false, message: msg }) });
    expect(out.ok).toBe(false);
    expect(out.message).not.toContain(r);
    expect(out.message).not.toMatch(/\/Users\/|\/etc\/|C:\\/);
    expect(out.message).toContain('<project>/docs/TRD/x.md');
    expect(out.message).toContain('cannot read');
  });

  test('a path outside the project root is not claimed', () => {
    const r = project();
    const out = generateForClose({ projectRoot: r }, { trdPath: TRD }, { generate: () => ({ ok: true, reportPath: '/etc/passwd' }) });
    expect(out.ok).toBe(false);
  });
});
