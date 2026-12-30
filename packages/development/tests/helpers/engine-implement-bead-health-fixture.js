'use strict';

/**
 * TRD-012-TEST (TRD-2026-d571763f): `ensemble implement bead-health <trd>`.
 *
 * Every scenario drives the real entry point `main(argv, ctx)` of `lib/ensemble-cli.js` through
 * the real `buildRegistry()`, against a real git repository whose tracker is the stateful stub
 * of `tests/fixtures/engine/tracker-stub.js`, and whose hierarchy was created by a real
 * `implement scaffold` run. Nothing the verb reports -- the edge diff, the work-graph findings,
 * the reference count, the label count -- is stubbed inside the engine.
 *
 * "The tracker is unchanged" is read off the stub's own state digest, its mutation log and
 * `git status`, never off the verb's own report.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { buildRegistry } = require('../../lib/ensemble-cli');
const MESSAGES = require('../../lib/engine/messages');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./engine-run');
const { initRepo, makeRepo } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

/** The file the verbatim texts come from, read the way `engine-implement-args.test.js` reads it. */
// The skill was thinned to the engine loop (TRD-021); these texts were copied from the prose below, kept verbatim
// in tests/fixtures/engine/skill-before-thinning/, so the engine can still be held to what it replaced.
const REFERENCE = path.join(__dirname, '..', 'fixtures', 'engine', 'skill-before-thinning', 'reference-SKILL.md.txt');
const FOREMAN_LABEL = 'foreman-exec';
const TRD_PATH = 'docs/TRD/widget-engine.md';
const SLUG = 'widget-engine';
const EPIC = `[trd:${SLUG}]`;
const PHASE_1 = `[trd:${SLUG}:phase:1]`;
const PHASE_2 = `[trd:${SLUG}:phase:2]`;
const TASK = id => `[trd:${SLUG}:task:${id}]`;


function healthSpec() {
  return buildRegistry().get('implement', 'bead-health');
}

/**
 * A repository whose TRD, tracker adapter and preflight record are real, and whose bead
 * hierarchy was created by a real `implement scaffold` run unless `scaffold: false`.
 *
 * @param {{scaffold?: boolean, trd?: object}} [options] everything else goes to the stub
 * @returns {{binDir: string, env: object, root: string, tracker: object}}
 */
function healthRepo(options = {}) {
  const { scaffold = true, trd = {}, ...stubOptions } = options;
  const fx = makeRepo({
    files: {
      'README.md': 'widget engine\n',
      'package.json': '{"name":"widget-engine","version":"1.0.0"}\n',
      [TRD_PATH]: fixtureTrd(trd),
    },
    init: false,
  });
  fx.tracker = createTrackerStub(fx.root, stubOptions);
  initRepo(fx, {});
  const preflight = runMain(
    ['tool', 'preflight', '--require', 'tracker.list', '--require', 'tracker.create', '--run-id', 'r1'],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
  expect(preflight.exitCode).toBe(0);
  if (scaffold) {
    const built = runMain(
      ['--run-id', 'r1', '--non-interactive', 'implement', 'scaffold', TRD_PATH],
      makeCtx({ cwd: fx.root, env: fx.env })
    );
    expect(built.exitCode).toBe(0);
  }
  return fx;
}

function run(fx, argv = [], globals = ['--run-id', 'r1', '--non-interactive']) {
  return runMain(
    [...globals, 'implement', 'bead-health', TRD_PATH, ...argv],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
}

/** The plan of record, read from the same `trd-cli` verb the verb itself drives. */
function scaffoldCalls(fx) {
  const out = execFileSync(
    process.execPath,
    [path.join(__dirname, '..', '..', 'lib', 'trd-cli.js'), 'scaffold-calls', TRD_PATH, '--json'],
    { cwd: fx.root, encoding: 'utf8', env: fx.env }
  );
  return JSON.parse(out);
}

/** Bead id by title prefix, as the stub holds them. */
function idsByPrefix(fx) {
  const map = new Map();
  for (const issue of fx.tracker.issues()) {
    const prefix = (String(issue.title).match(/^\s*(\[[^\]]+\])/) || [])[1];
    if (prefix && !map.has(prefix)) map.set(prefix, issue.id);
  }
  return map;
}

function porcelain(fx) {
  return execFileSync('git', ['status', '--porcelain'], {
    cwd: fx.root,
    encoding: 'utf8',
    env: fx.env,
  });
}


module.exports = {
  execFileSync,
  buildRegistry,
  expectMatchesOutputSchema,
  makeCtx,
  runMain,
  initRepo,
  makeRepo,
  createTrackerStub,
  fixtureTrd,
  fs,
  path,
  MESSAGES,
  REFERENCE,
  FOREMAN_LABEL,
  TRD_PATH,
  SLUG,
  EPIC,
  PHASE_1,
  PHASE_2,
  TASK,
  healthSpec,
  healthRepo,
  run,
  scaffoldCalls,
  idsByPrefix,
  porcelain,
};
