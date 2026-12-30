'use strict';

/**
 * Shared fixture for the engine-implement-delegate*.test.js files (issue #650). The suite was one
 * file whose scaffold and per-test delegate calls (child-process spawns) ran serially; it is split
 * so jest runs the groups in parallel. Each file still builds its own real repository, scaffolds it
 * with the real engine and CLIs, and restores the tracker snapshot before every test.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { execFileSync } = require('child_process');
const { buildRegistry } = require('../../lib/ensemble-cli');
const { makeCtx, runMain } = require('./engine-run');
const { initRepo, makeRepo } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

const TRD = 'docs/TRD/widget-engine.md';
const TASK = id => `[trd:widget-engine:task:${id}]`;

/** Stable objects, filled by beforeAll, so a test file can destructure them at load time. */
const fx = {};
const shared = {};

function run(argv) {
  return runMain(['--run-id', 'r1', '--non-interactive', ...argv],
    makeCtx({ cwd: fx.root, env: fx.env, registry: buildRegistry() }));
}

function delegate(flags = []) {
  return run(['implement', 'delegate', TRD, '--root-epic-id', shared.epic, ...flags]);
}

function task(id) {
  return fx.tracker.issues().find(issue => issue.title.startsWith(TASK(id))).id;
}

function git(args) {
  return execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();
}

function buildCommit() {
  fs.appendFileSync(path.join(fx.root, 'wave-work.txt'), 'built a task\n');
  git(['add', '--', 'wave-work.txt']);
  git(['commit', '--quiet', '-m', 'build wave']);
  return git(['rev-parse', 'HEAD']);
}

/** A native work-graph adapter: readiness is an independent tool response, not inferred by the test. */
function graphWithout(ids = []) {
  const items = fx.tracker.issues().filter(issue => !ids.includes(issue.id)).map(issue => ({ id: issue.id }));
  const dataFile = path.join(fx.binDir, 'graph-data.json');
  fs.writeFileSync(dataFile, JSON.stringify({ items }));
  const bin = path.join(fx.binDir, 'fixture-graph');
  fs.writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdout.write(require('fs').readFileSync(${JSON.stringify(dataFile)}, 'utf8'));\n`, { mode: 0o755 });
  const dir = path.join(fx.root, 'packages', 'fixture-pkg', 'skills', 'fixture-graph');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '# fixture graph\n');
  fs.writeFileSync(path.join(dir, 'adapter.yaml'), yaml.dump({
    adapter: 'fixture-graph', version: '1.0.0', categories: ['work-graph'], contract: { 'work-graph': '2.0' },
    binaries: ['fixture-graph'], allowlist: [{ bin: 'fixture-graph', sub: ['ready', 'plan'] }],
    env: [], health: [], detect: [], capabilities: {
      'work-graph.ready': { run: ['fixture-graph', 'ready'] },
      'work-graph.plan': { run: ['fixture-graph', 'plan'] },
    },
  }));
  fs.writeFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), `${shared.toolchain}\nwork-graph: fixture-graph\n`);
}

function manifest() {
  const out = delegate();
  expect(out.envelope.status).toBe('NEEDS_AGENT');
  const agent = out.envelope.data.agents[0];
  const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agent.briefPath), 'utf8'));
  return { agent, brief };
}

function accept({ agent, brief }, extra = {}) {
  const result = {
    beads: brief.beads,
    bead_counts: { closed: 0, open: brief.beads.length, total: brief.beads.length },
    branch_state: 'feature branch, clean',
    exit_code: 0,
    ending_head: git(['rev-parse', 'HEAD']),
    head: brief.head,
    last_task_closed: null,
    role: 'builder-wave',
    status: 'blocked',
    step: agent.step,
    summary: 'builder summary',
    terminal_state: 'blocked',
    ...extra,
  };
  fs.writeFileSync(path.join(fx.root, agent.outPath), JSON.stringify(result));
  return run(['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
}


function registerHooks() {
beforeAll(() => {
  Object.assign(fx, makeRepo({ files: {
    'README.md': 'widget\n',
    [TRD]: fixtureTrd({ synth: false }).replace('status: In Progress',
      'status: In Progress\nteam:\n  roles:\n    - name: builder\n      agents: [fixture-builder]\n      owns: [implementation]'),
    'packages/fixture/agents/fixture-builder.yaml': 'metadata:\n  name: fixture-builder\n',
  }, init: false }));
  fx.tracker = createTrackerStub(fx.root);
  initRepo(fx);
  expect(run(['tool', 'preflight', '--require', 'tracker.list', '--require', 'tracker.create', '--run-id', 'r1']).exitCode).toBe(0);
  const built = run(['implement', 'scaffold', TRD]);
  if (built.exitCode !== 0) throw new Error(JSON.stringify(built.envelope));
  shared.epic = fx.tracker.issues().find(issue => issue.title.startsWith('[trd:widget-engine]')).id;
  shared.snapshot = fx.tracker.snapshot();
  shared.toolchain = fs.readFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), 'utf8');
  shared.trackerAdapter = fs.readFileSync(path.join(fx.tracker.adapterDir, 'adapter.yaml'), 'utf8');
});

beforeEach(() => {
  fx.tracker.restore(shared.snapshot);
  fs.writeFileSync(path.join(fx.tracker.adapterDir, 'adapter.yaml'), shared.trackerAdapter);
  fs.writeFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), shared.toolchain);
  fs.rmSync(path.join(fx.root, '.ensemble', 'state', 'engine'), { recursive: true, force: true });
});
}

/** Registers the shared beforeAll/beforeEach for the calling test file. */
function useDelegateFixture() {
  jest.setTimeout(120000);
  registerHooks();
  return { TASK, TRD, accept, buildCommit, delegate, fx, git, graphWithout, manifest, run, shared, task };
}

module.exports = { useDelegateFixture };
