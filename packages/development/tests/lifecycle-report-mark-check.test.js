'use strict';

/**
 * Issue #633: `generate` checks the marks it expects against the marks recorded, so a run that skipped them is
 * named in the report instead of showing only "no recorded activity". Synthetic fixtures in a temp project.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-demo-feature';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
const FULL = [
  L('Plan', 'start', '08:00'), L('Plan', 'end', '09:00'),
  L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00'),
  L('Test', 'start', '10:00'), L('Test', 'end', '10:30'),
  L('Verification', 'start', '10:30'), L('Verification', 'end', '11:00'),
];

function project(lines) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-mc-'));
  roots.push(r);
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
  if (lines) {
    const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), `${lines.join('\n')}\n`);
  }
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}
const gen = r => cli.generate({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions') }, { runReader: () => ({ ok: true, run: null }) });

describe('generate reports expected versus recorded marks', () => {
  test('every phase marked: nothing missing and no mark-check line', () => {
    const out = gen(project(FULL));
    expect(out.ok).toBe(true);
    expect(out.missingMarks).toEqual([]);
    expect(fs.readFileSync(out.reportPath, 'utf8')).not.toMatch(/Mark check/);
  });

  test('a phase with no mark at all is named, in the result and in the report', () => {
    const out = gen(project(FULL.filter(l => !l.includes('"Implement"'))));
    expect(out.ok).toBe(true);
    expect(out.missingMarks).toEqual(['Implement']);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toMatch(/- Mark check: Implement has no recorded marks although the pair completed/);
  });

  test('no ledger at all names all three work phases and still writes the report', () => {
    const out = gen(project(null));
    expect(out.ok).toBe(true);
    expect(out.missingMarks).toEqual(['Implement', 'Test', 'Verification']);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toMatch(/- Mark check: Implement, Test, Verification have no recorded marks/);
  });

  test('Plan is not checked: its time can come from the run index, not from marks', () => {
    const out = gen(project(FULL.filter(l => !l.includes('"Plan"'))));
    expect(out.missingMarks).toEqual([]);
  });

  test('the frontmatter is unchanged by the check (the note is body-only)', () => {
    const withMissing = gen(project(FULL.filter(l => !l.includes('"Test"'))));
    const fm = fs.readFileSync(withMissing.reportPath, 'utf8').split('\n---\n')[0];
    expect(fm).not.toMatch(/missingMarks|markCheck/);
  });

  test('--expect names a dispatch with no completed span even when another one in the phase has marks', () => {
    const lines = [
      ...FULL.filter(l => !l.includes('"Implement"')),
      JSON.stringify({ phase: 'Implement', event: 'start', ref: 'bd-1', ts: '2026-12-22T09:00:00.000Z' }),
      JSON.stringify({ phase: 'Implement', event: 'end', ref: 'bd-1', ts: '2026-12-22T09:30:00.000Z' }),
      JSON.stringify({ phase: 'Implement', event: 'start', ref: 'bd-3', ts: '2026-12-22T09:30:00.000Z' }),
    ];
    const r = project(lines);
    const out = cli.generate({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions'), expect: 'Implement=bd-1,bd-2,bd-3' }, { runReader: () => ({ ok: true, run: null }) });
    expect(out.ok).toBe(true);
    expect(out.missingMarks).toEqual([]);
    expect(out.missingRefMarks).toEqual([{ phase: 'Implement', ref: 'bd-2' }, { phase: 'Implement', ref: 'bd-3' }]);
    expect(fs.readFileSync(out.reportPath, 'utf8')).toMatch(/Implement bd-2, Implement bd-3/);
  });

  test('without --expect no per-ref check runs', () => {
    expect(gen(project(FULL)).missingRefMarks).toEqual([]);
  });
});
