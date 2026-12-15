'use strict';

// Structural guard for the release spend workflow's cost wiring. The workflow cannot be executed offline, so this
// pins the parts a later edit could silently unwire: the cap defaults, the precheck choosing the effective cap,
// and the paid steps using it instead of the raw input.
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const file = path.join(__dirname, '..', '..', '.github', 'workflows', 'release-spend.yml');
const workflow = yaml.load(fs.readFileSync(file, 'utf8'));
const steps = workflow.jobs.compare.steps;
const byName = name => steps.find(s => s.name === name);

test('every caller of the reusable workflow grants it the token permissions it asks for', () => {
  // GitHub refuses to start a run (startup_failure, no job) when a called workflow requests more than its caller grants.
  const wanted = workflow.permissions;
  expect(wanted.actions).toBe('read');
  for (const name of ['release-gate.yml', 'release.yml']) {
    const caller = yaml.load(fs.readFileSync(path.join(path.dirname(file), name), 'utf8'));
    const jobs = Object.values(caller.jobs).filter(j => j.uses === './.github/workflows/release-spend.yml');
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      const granted = job.permissions || caller.permissions || {};
      for (const [scope, level] of Object.entries(wanted)) {
        expect(['read', 'write']).toContain(granted[scope]);
        if (level === 'write') expect(granted[scope]).toBe('write');
      }
    }
  }
});

test('the paid loop hands the harness an absolute claude path, because EVALS_CLAUDE_BIN is a file path and not a PATH lookup', () => {
  // The first live gate run set EVALS_CLAUDE_BIN=claude: existsSync('claude') is false in the workspace, so the harness
  // reported "claude CLI not found on PATH" although the pinned install had succeeded, and no eval ran.
  const { findClaude } = require('../../evals/lib/runners/claude');
  expect(findClaude({ EVALS_CLAUDE_BIN: 'claude', PATH: '' })).toBeNull();
  expect(findClaude({ EVALS_CLAUDE_BIN: process.execPath })).toBe(process.execPath);
  for (const step of steps) {
    const set = step.env && step.env.EVALS_CLAUDE_BIN;
    if (set !== undefined) expect(path.isAbsolute(String(set))).toBe(true);
  }
  const paid = byName('Run approved paid eval loop');
  expect(paid.env.EVALS_CLAUDE_BIN).toBeUndefined();
  expect(paid.run).toMatch(/EVALS_CLAUDE_BIN="\$\(command -v claude\)"/);
  expect(paid.run.indexOf('command -v claude')).toBeLessThan(paid.run.indexOf('node evals/run.js'));
});

test('br is installed from a pinned release whose SHA-256 is pinned in source, in a step with no secrets, before the paid loop', () => {
  // Evals whose fixture runs `br init` were INCOMPLETE on the first live run ("br was not found on the safe PATH").
  const installIndex = steps.findIndex(s => s.name === 'Install pinned beads CLI (br)');
  expect(installIndex).toBeGreaterThan(-1);
  const install = steps[installIndex];
  expect(install.if).toBe('inputs.run_paid_eval');
  expect(install.env.BR_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  expect(install.env.BR_SHA256).toMatch(/^[0-9a-f]{64}$/);
  expect(Object.keys(install.env).filter(k => /TOKEN|SECRET|KEY/i.test(k))).toEqual([]);
  expect(install.run).toContain('sha256sum -c -');
  expect(install.run.indexOf('sha256sum -c -')).toBeLessThan(install.run.indexOf('tar -xzf'));
  expect(install.run).toContain('>> "$GITHUB_PATH"');
  expect(installIndex).toBeLessThan(steps.findIndex(s => s.name === 'Run approved paid eval loop'));
});

test('a failing eval (harness exit 1) does not throw away a paid loop, and no other non-zero exit is tolerated', () => {
  const tolerate = /\|\| \{ rc=\$\?; test "\$rc" -eq 1 \|\| exit "\$rc";/;
  for (const name of ['Run approved paid eval loop', 'Bootstrap missing previous release baseline']) {
    const run = byName(name).run;
    const line = run.split('\n').find(l => l.includes('node evals/run.js'));
    expect(line).toMatch(tolerate);
    expect(run.indexOf('node evals/run.js')).toBeLessThan(run.indexOf('release-spend-report.js'));
  }
});

test('normal releases are capped at $30 and releases that must re-measure the baseline at $40', () => {
  const inputs = workflow.on.workflow_call.inputs;
  expect(inputs.max_usd.default).toBe(30);
  expect(inputs.bootstrap_max_usd.default).toBe(40);
});

test('the precheck is a step with an id, holds the per-loop cost, and publishes the cap it chose', () => {
  const precheck = byName('Precheck fixed release eval set');
  expect(precheck.id).toBe('precheck');
  expect(precheck.env.PER_LOOP_USD).toBe(18);
  expect(precheck.run).toContain('effective_cap=');
  expect(precheck.run).toMatch(/required=\$\(\(PER_LOOP_USD \* loops\)\)/);
  expect(precheck.run).toContain('refusing to start');
});

test('the paid loop and the historical bootstrap use the precheck cap, not the raw input', () => {
  for (const name of ['Run approved paid eval loop', 'Bootstrap missing previous release baseline']) {
    const step = byName(name);
    expect(step).toBeDefined();
    expect(step.env.EVAL_MAX_USD).toBe('${{ steps.precheck.outputs.effective_cap }}');
  }
});

test('the precheck runs before the first paid step', () => {
  const index = name => steps.findIndex(s => s.name === name);
  expect(index('Precheck fixed release eval set')).toBeLessThan(index('Run approved paid eval loop'));
});
