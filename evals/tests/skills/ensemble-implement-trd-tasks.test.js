'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const runner = require('../ensemble-engine-runner');
const { BASELINE, SLUG, compare, normalize } = require('../../checks/ensemble-implement-trd-tasks');
const { loadEvalDefs } = require('../../lib/eval-def');

jest.setTimeout(600000);
let fx;
let engine;
let prose;

beforeAll(() => {
  const baselineWorkspace = runner.workspace();
  try { prose = runner.proseReplay(baselineWorkspace); }
  finally { baselineWorkspace.cleanup(); }
  fx = runner.workspace();
  engine = runner.drive(fx);
});
afterAll(() => { if (fx) fx.cleanup(); });

test('the eval defines completed execution and the existing six-task fixture', () => {
  const { evals, rejected } = loadEvalDefs();
  expect(rejected.filter(item => item.id?.includes('implement-trd-tasks'))).toEqual([]);
  const definition = evals.find(item => item.id === 'ensemble-implement-trd-tasks-engine');
  expect(definition).toBeDefined();
  expect(definition.prompt).not.toContain('--plan');
  expect(definition.description).toContain('scripted');
  expect(definition.checks.some(check => check.command?.includes('tracker-snapshot'))).toBe(true);
});

test('the frozen reference comes from an independently executed legacy prose replay', () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  expect(baseline.provenance.engineCommands).toBe(0);
  expect(prose.trace.some(call => call.entry === 'ensemble')).toBe(false);
  expect(prose.trace.some(call => call.entry === 'review-run-cli.js')).toBe(true);
  expect(compare(prose.snapshot, baseline.snapshot)).toContain('9 beads');
  expect(prose.head).not.toBe(prose.baseHead);
});

test('the real CLI completes every lifecycle stage and matches the prose tracker state', () => {
  expect(compare(engine.snapshot)).toContain('9 beads');
  expect(engine.snapshot).toEqual(prose.snapshot);
  expect(engine.snapshot.filter(issue => issue.type === 'epic')).toHaveLength(1);
  expect(engine.snapshot.filter(issue => issue.type === 'feature')).toHaveLength(2);
  expect(engine.snapshot.filter(issue => issue.type === 'task')).toHaveLength(6);
  expect(engine.snapshot.every(issue => issue.status === 'closed')).toBe(true);
  expect(engine.snapshot.every(issue => issue.labels.includes(SLUG))).toBe(true);
  expect(engine.snapshot.reduce((n, issue) => n + issue.dependencies.length, 0)).toBe(13);
  expect(engine.seen).toEqual(expect.arrayContaining(['checkout', 'scaffold', 'delegate', 'review-completion', 'close', 'sync-checkboxes', 'pr-completion']));
  expect(engine.seen.some(id => id.startsWith('gate-'))).toBe(true);
  expect(runner.git(fx, 'rev-parse', 'main')).toBe(fx.base);
  expect(runner.git(fx, 'branch', '--show-current')).toBe(runner.BRANCH);
  expect(runner.git(fx, 'merge-base', fx.base, engine.head)).toBe(fx.base);
  expect(engine.head).not.toBe(engine.baseHead);
});

test('the scripted model answers actual choice, builder, review and PR continuations', () => {
  const commands = engine.trace.filter(call => call.entry === 'ensemble');
  expect(commands.some(call => call.status === 'NEEDS_CHOICE')).toBe(true);
  expect(commands.filter(call => call.status === 'NEEDS_AGENT').length).toBeGreaterThanOrEqual(3);
  expect(commands.some(call => call.argv.includes('accept'))).toBe(true);
  expect(commands.some(call => call.argv.includes('--collect'))).toBe(true);
  const exits = { OK: 0, NEEDS_AGENT: 3, NEEDS_CHOICE: 4 };
  expect(commands.every(call => exits[call.status] === call.exitCode)).toBe(true);
  const actions = commands.filter(call => call.argv.includes('--stdin') && !call.argv.includes('next'));
  expect(actions.length).toBeGreaterThan(5);
  expect(actions.every(call => call.input && typeof call.input === 'object')).toBe(true);
});

test.each(['tracker-snapshot', 'checkboxes-synced', 'completion-review'])('the normal grader passes %s against command output artifacts', check => {
  const out = spawnSync(process.execPath, [path.join(runner.REPO, 'evals/checks/ensemble-implement-trd-tasks.js'), check], {
    cwd: fx.dir, env: fx.env, encoding: 'utf8', timeout: 30000,
  });
  expect({ exit: out.status, output: out.stdout + out.stderr }).toEqual({ exit: 0, output: expect.stringMatching(/^PASS:/) });
});

test('snapshot comparison detects label, edge and closed-state regressions without hiding identities', () => {
  for (const mutate of [
    issues => { issues[0].labels = []; },
    issues => { issues.find(issue => issue.dependencies.length).dependencies.pop(); },
    issues => { issues[0].status = 'open'; },
  ]) {
    const altered = JSON.parse(JSON.stringify(engine.snapshot));
    mutate(altered);
    expect(() => compare(altered)).toThrow(/differs/);
  }
  expect(() => normalize([])).toThrow(/empty/);
});
