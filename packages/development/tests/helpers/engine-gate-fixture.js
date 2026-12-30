'use strict';

/**
 * Shared fixture for the engine-implement-gate*.test.js files (issue #650: one file split so jest runs
 * the groups in parallel; every scenario still builds its own real repository).
 *
 * TRD-013-TEST (TRD-2026-d571763f): phase gate decisions, `ensemble implement gate <trd>`.
 *
 * Every scenario drives the real entry point `main(argv, ctx)` from `lib/ensemble-cli.js`
 * through the real `buildRegistry()`, against a real git repository whose tracker is the
 * stateful stub of `tests/fixtures/engine/tracker-stub.js`, whose test runner is a second real
 * adapter, and whose `workflow` adapter really runs `git`. Nothing the verb decides -- which
 * phases are complete, what the tests said, whether a story closed, what the checkpoint commit
 * carries -- is stubbed out inside the engine.
 *
 * "The story was closed" is read off the stub's own state and mutation log; "a checkpoint was
 * made" is read off real `git` output. Never off the verb's own report.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const { buildRegistry } = require('../../lib/ensemble-cli');
const { makeCtx, runMain } = require('./engine-run');
const { initRepo, makeRepo, writeToolchainYaml } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

/** The file the gate's verbatim texts come from. */
// The skill was thinned to the engine loop (TRD-021); these texts were copied from the prose below, kept verbatim
// in tests/fixtures/engine/skill-before-thinning/, so the engine can still be held to what it replaced.
const REFERENCE = path.join(__dirname, '..', 'fixtures', 'engine', 'skill-before-thinning', 'phase-4-quality-gate.md.txt');

const TRD_PATH = 'docs/TRD/widget-engine.md';
const SLUG = 'widget-engine';
const BEADS_EXPORT = '.beads/issues.jsonl';
const PHASE_1 = `[trd:${SLUG}:phase:1]`;
const PHASE_2 = `[trd:${SLUG}:phase:2]`;
const TASK = id => `[trd:${SLUG}:task:${id}]`;
/** The four task beads of phase 1, as `scaffold-calls` names them. */
const PHASE_1_TASKS = ['TRD-001', 'TRD-001-TEST', 'TRD-002', 'TRD-002-TEST'];
/** The test files phase 1's TEST tasks declare, sorted, as the gate must pass them on. */
const PHASE_1_FILES = 'tests/widget-read.test.js tests/widget-store.test.js';

function gateSpec() {
  return buildRegistry().get('implement', 'gate');
}

/**
 * A `workflow` adapter that really runs `git`: a checkpoint commit the test can read back out
 * of the repository is the only evidence that proves the gate committed anything.
 *
 * @param {{binDir: string, root: string}} fx
 */
function writeWorkflowAdapter(fx) {
  const bin = path.join(fx.binDir, 'fixture-workflow');
  const source = [
    '#!/usr/bin/env node',
    "'use strict';",
    "const { execFileSync } = require('child_process');",
    'const argv = process.argv.slice(2);',
    "const git = args => execFileSync('git', args, { encoding: 'utf8' });",
    "if (argv[0] === 'status') { process.exit(0); }",
    "if (argv[0] === 'commit') {",
    "  process.stdout.write(git(['commit', '-m', argv[1]]));",
    '  process.exit(0);',
    '}',
    "if (argv[0] === 'merge-base') {",
    "  process.stdout.write(git(['merge-base', argv[1], argv[2]]).trim());",
    '  process.exit(0);',
    '}',
    "process.stderr.write('stub fixture-workflow: unexpected ' + JSON.stringify(argv) + '\\n');",
    'process.exit(1);',
  ].join('\n');
  fs.writeFileSync(bin, `${source}\n`, { mode: 0o755 });
  fs.chmodSync(bin, 0o755);

  const skillDir = path.join(fx.root, 'packages', 'fixture-pkg', 'skills', 'fixture-workflow');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'adapter.yaml'),
    yaml.dump({
      adapter: 'fixture-workflow',
      version: '1.0.0',
      categories: ['workflow'],
      contract: { workflow: '1.0' },
      binaries: ['fixture-workflow'],
      allowlist: [{ bin: 'fixture-workflow', sub: ['status', 'commit', 'merge-base'] }],
      env: [],
      health: [],
      detect: [],
      capabilities: {
        'workflow.status': { run: ['fixture-workflow', 'status'] },
        'workflow.commit': { run: ['fixture-workflow', 'commit', '${message}'] },
        'workflow.merge-base': {
          run: ['fixture-workflow', 'merge-base', '${refA}', '${refB}'],
          parse: { format: 'text', map: { sha: '$' } },
        },
      },
    })
  );
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# fixture-workflow\n');
}

/** The scaffold plan, from the same `trd-cli` verb the real scaffold drives. */
function scaffoldCalls(fx) {
  const out = execFileSync(
    process.execPath,
    [path.join(__dirname, '..', '..', 'lib', 'trd-cli.js'), 'scaffold-calls', TRD_PATH, '--json'],
    { cwd: fx.root, encoding: 'utf8', env: fx.env }
  );
  return JSON.parse(out);
}

/**
 * A repository whose TRD, tracker, test runner, `workflow` adapter and preflight record are
 * real, and whose beads are seeded straight from the scaffold plan.
 *
 * Seeding from the plan rather than running `implement scaffold` keeps each scenario to a few
 * dozen child processes; the bead titles, types and labels are the same ones the scaffold
 * would have created, because they come from the same `trd-cli scaffold-calls` record.
 *
 * @param {{preflight?: boolean}} [options] everything else goes to the tracker stub
 * @returns {{binDir: string, env: object, ids: object, root: string, tracker: object}}
 */
function gateRepo(options = {}) {
  const { preflight = true, ...stubOptions } = options;
  const fx = makeRepo({
    files: {
      'README.md': 'widget engine\n',
      'package.json': '{"name":"widget-engine","version":"1.0.0"}\n',
      [TRD_PATH]: fixtureTrd({ targetFiles: true }),
      // Tracked and empty: `beads-stage` stages this TRD's beads into a file git already
      // follows, so the checkpoint commit has something real to carry.
      [BEADS_EXPORT]: '',
    },
    init: false,
  });
  fx.tracker = createTrackerStub(fx.root, stubOptions);
  writeWorkflowAdapter(fx);
  writeToolchainYaml(
    fx.root,
    `${fs.readFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), 'utf8')}workflow: fixture-workflow\n`
  );
  initRepo(fx, {});
  if (preflight) {
    const result = runMain(
      ['tool', 'preflight', '--require', 'tracker.list', '--run-id', 'r1'],
      makeCtx({ cwd: fx.root, env: fx.env })
    );
    expect(result.exitCode).toBe(0);
  }
  fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
  return fx;
}

function run(fx, argv = [], globals = ['--run-id', 'r1', '--non-interactive']) {
  return runMain(
    [...globals, 'implement', 'gate', TRD_PATH, ...argv],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
}

/** Record an operator confirmation, as an interactive run of a write verb needs. */
function confirm(fx, capability) {
  const result = runMain(
    ['tool', 'confirm-record', capability, '--run-id', 'r1'],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
  expect(result.exitCode).toBe(0);
}

/** Close every task bead of phase 1, so `phase-status` reports the phase complete. */
function finishPhase1(fx) {
  for (const taskId of PHASE_1_TASKS) fx.tracker.setStatus(fx.ids[TASK(taskId)], 'closed');
}

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, encoding: 'utf8', env: fx.env }).trim();
}

/** The argv of every stub call, as flat strings, so order between calls is assertable. */
function callLog(fx) {
  return fx.tracker.calls().map(argv => argv.join(' '));
}

module.exports = {
  REFERENCE,
  TRD_PATH,
  SLUG,
  BEADS_EXPORT,
  PHASE_1,
  PHASE_2,
  TASK,
  PHASE_1_TASKS,
  PHASE_1_FILES,
  gateSpec,
  gateRepo,
  run,
  confirm,
  finishPhase1,
  git,
  callLog,
};
