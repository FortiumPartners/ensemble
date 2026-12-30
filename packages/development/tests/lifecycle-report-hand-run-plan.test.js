'use strict';

/**
 * Issue #636: a pair authored by hand (create-prd, create-trd, implement-trd-tasks) has no /new-feature run and no
 * skill writes Plan marks, so its Plan time is unknown. The report says why and what to do instead of a bare
 * "no Plan start or end record", and the guide no longer implies a writer exists. A hand-run pair end to end.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-hand-run';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
const WORK = [
  L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00'),
  L('Test', 'start', '10:00'), L('Test', 'end', '10:30'),
  L('Verification', 'start', '10:30'), L('Verification', 'end', '11:00'),
];

function project(lines) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-hand-'));
  roots.push(r);
  for (const d of ['PRD', 'TRD']) {
    fs.mkdirSync(path.join(r, 'docs', d), { recursive: true });
    fs.writeFileSync(path.join(r, 'docs', d, `${d}-${TAG}.md`), `# ${d}\n`);
  }
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), `${lines.join('\n')}\n`);
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}
const args = r => ({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions') });
const noRun = { runReader: () => ({ ok: true, run: null }) };
const planSection = text => text.split('## Plan\n')[1].split('\n## ')[0];

describe('a pair authored by hand', () => {
  test('Plan is unknown and the report says why and what to do, not just that a record is missing', () => {
    const out = cli.generate(args(project(WORK)), noRun);
    expect(out.ok).toBe(true);
    expect(out.unknownPhases).toEqual(['Plan']);
    const plan = planSection(fs.readFileSync(out.reportPath, 'utf8'));
    expect(plan).toMatch(/- Reason: no new-feature run records this pair and no Plan marks were written/);
    expect(plan).toMatch(/a pair authored by hand has neither/);
    expect(plan).not.toMatch(/no Plan start or end record/);
  });

  test('the other phases are measured as usual', () => {
    const out = cli.generate(args(project(WORK)), noRun);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    for (const ph of ['Implement', 'Test', 'Verification']) expect(text.split(`## ${ph}\n`)[1].split('\n## ')[0]).not.toMatch(/- Reason:/);
  });

  test('Plan marks written by hand with the mark command make Plan known', () => {
    const r = project(WORK);
    const t = (event, hm) => cli.mark({ tag: TAG, phase: 'Plan', event, root: r }, { now: () => new Date(`2026-12-22T${hm}:00.000Z`) });
    expect(t('start', '07:00').ok).toBe(true);
    expect(t('end', '08:30').ok).toBe(true);
    const out = cli.generate(args(r), noRun);
    expect(out.unknownPhases).toEqual([]);
    const plan = planSection(fs.readFileSync(out.reportPath, 'utf8'));
    expect(plan).toMatch(/5400/);
    expect(plan).not.toMatch(/- Reason:/);
  });

  test('a failed run lookup keeps its own explanation and is not blamed on hand authoring', () => {
    const out = cli.generate(args(project(WORK)), { runReader: () => { throw new Error('run index unreadable'); } });
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).toMatch(/Plan run lookup failed \(.*run index unreadable\)/);
    expect(planSection(text)).not.toMatch(/authored by hand/);
  });

  test('a Plan start that never ended keeps its specific reason', () => {
    const out = cli.generate(args(project([...WORK, L('Plan', 'start', '07:00')])), noRun);
    expect(planSection(fs.readFileSync(out.reportPath, 'utf8'))).toMatch(/- Reason: Plan has a start with no end/);
  });
});

describe('the guide', () => {
  const guide = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'guides', 'lifecycle-report.md'), 'utf8');
  test('says that nothing writes Plan marks automatically and what to do for a hand-authored pair', () => {
    expect(guide).toMatch(/No skill or command writes `Plan` marks/);
    expect(guide).toMatch(/## Pairs authored by hand/);
    expect(guide).toMatch(/mark --tag '<tag>' --phase Plan --event start/);
  });
});
