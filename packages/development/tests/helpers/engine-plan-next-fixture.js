'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement.
 *
 * Every scenario drives the real entry point `main(argv, ctx)` through the real `buildRegistry()`
 * against a real git repository whose tracker is the stateful stub of
 * `tests/fixtures/engine/tracker-stub.js`. "The tracker advanced" is done by changing that stub's
 * own state between calls (close a bead, add a comment), never by feeding `next` a different
 * input: a `next` that read anything but live state would not follow.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const yaml = require('js-yaml');

const crypto = require('crypto');

const { buildRegistry } = require('../../lib/ensemble-cli');
const { sortKeys } = require('../../lib/engine/envelope');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./engine-run');
const { initRepo, makeRepo } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

const TRD_PATH = 'docs/TRD/widget-engine.md';
const SLUG = 'widget-engine';
const BRANCH = 'feature/widget-engine';
const REVIEW_POLICY = '# Review\n\n## Severity\n\n- **Important** \u2014 fixture-important: the change is wrong.\n- **Nit** \u2014 fixture-nit: a preference.\n- **Pre-existing** \u2014 fixture-pre: not this PR.\n\n```ensemble-review-policy\n{"sensitivePaths":["secure/**"],"highPaths":["wide/**"]}\n```\n';
const AZURE_REMOTE = 'https://dev.azure.com/org/project/_git/repo';
const STORY = n => `[trd:${SLUG}:phase:${n}]`;


/** The eight agents the default roster names, registered the way `engine-implement-team` does. */
const DEFAULT_AGENTS = [
  'advisor',
  'architect',
  'backend-developer',
  'code-reviewer',
  'documentation-specialist',
  'product-management-orchestrator',
  'tech-lead-orchestrator',
  'test-runner',
];

function registerAgents(root) {
  const pkg = path.join(root, 'packages', 'development');
  fs.mkdirSync(path.join(pkg, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ensemble-development' }));
  fs.mkdirSync(path.join(pkg, 'agents'), { recursive: true });
  for (const name of DEFAULT_AGENTS) {
    fs.writeFileSync(path.join(pkg, 'agents', `${name}.yaml`), `metadata:\n  name: ${name}\n  description: fixture agent\n`);
  }
}

/**
 * A `host` adapter whose `host.change-request-list` prints whatever the test last stored: the
 * pull requests the host "has". `failHost` makes it exit non-zero, as an unreachable host would.
 */
function writeHostAdapter(fx) {
  fx.hostFile = `${fx.root}-host.json`;
  fs.writeFileSync(fx.hostFile, '[]\n');
  const bin = path.join(fx.binDir, 'fixture-host');
  fs.writeFileSync(
    bin,
    [
      '#!/usr/bin/env node',
      "const fs = require('fs');",
      `const file = ${JSON.stringify(fx.hostFile)};`,
      "const text = fs.readFileSync(file, 'utf8');",
      "if (text.trim() === 'FAIL') { process.stderr.write('host unreachable\\n'); process.exit(1); }",
      'process.stdout.write(text);',
    ].join('\n') + '\n',
    { mode: 0o755 }
  );
  const skillDir = path.join(fx.root, 'packages', 'fixture-pkg', 'skills', 'fixture-host');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'adapter.yaml'),
    yaml.dump({
      adapter: 'fixture-host',
      version: '1.0.0',
      categories: ['host'],
      contract: { host: '1.0' },
      binaries: ['fixture-host'],
      allowlist: [{ bin: 'fixture-host', sub: ['list'] }],
      env: [],
      health: [],
      detect: [],
      capabilities: {
        'host.change-request-list': {
          run: ['fixture-host', 'list'],
          parse: {
            format: 'json',
            map: { items: '$' },
            arrayMap: {
              items: {
                source: '$',
                item: {
                  id: '$[0]',
                  url: '$[1]',
                  state: { path: '$[2]', statusMap: { OPEN: 'open', CLOSED: 'closed', MERGED: 'merged' } },
                  baseBranch: '$[3]',
                  headBranch: '$[4]',
                },
              },
            },
          },
        },
      },
    })
  );
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# fixture-host\n');
  const config = path.join(fx.root, '.ensemble', 'toolchain.yaml');
  fs.writeFileSync(config, `${fs.readFileSync(config, 'utf8')}host: fixture-host\n`);
}

/** The pull requests the host reports as open, by head branch. */
function setPrs(fx, heads, base = 'main') {
  fs.writeFileSync(
    fx.hostFile,
    `${JSON.stringify(heads.map((head, index) => [String(index + 1), `https://host.invalid/pr/${index + 1}`, 'OPEN', base, head]))}\n`
  );
}

function failHost(fx) {
  fs.writeFileSync(fx.hostFile, 'FAIL\n');
}

function scaffoldCalls(fx) {
  const out = execFileSync(
    process.execPath,
    [path.join(__dirname, '..', '..', 'lib', 'trd-cli.js'), 'scaffold-calls', TRD_PATH, '--json'],
    { cwd: fx.root, encoding: 'utf8', env: fx.env }
  );
  return JSON.parse(out);
}

function repo({ scaffolded = false, remote = null, bareOrigin = false } = {}) {
  const fx = makeRepo({
    files: {
      'README.md': 'widget engine\n',
      'package.json': '{"name":"widget-engine","version":"1.0.0"}\n',
      // Written before the TRD: a source file newer than the TRD is what the staleness gate calls drift.
      'REVIEW.md': REVIEW_POLICY,
      [TRD_PATH]: fixtureTrd({ targetFiles: true }),
      '.beads/issues.jsonl': '',
    },
    init: false,
    remote,
  });
  if (bareOrigin) {
    // A real origin: the whole-branch review compares against `origin/main` and fetches nothing.
    fx.origin = `${fx.root}-origin.git`;
    fs.mkdirSync(fx.origin);
    execFileSync('git', ['init', '--quiet', '--bare', fx.origin], { env: fx.env });
    remote = fx.origin;
  }
  registerAgents(fx.root);
  fx.tracker = createTrackerStub(fx.root, {});
  writeHostAdapter(fx);
  initRepo(fx, { remote });
  if (bareOrigin) {
    execFileSync('git', ['branch', '-M', 'main'], { cwd: fx.root, env: fx.env });
    execFileSync('git', ['push', '--quiet', '-u', 'origin', 'main'], { cwd: fx.root, env: fx.env });
    // The review state is gitignored in real repositories.
    fs.appendFileSync(path.join(fx.root, '.git', 'info', 'exclude'), '.ensemble/\n');
  }
  if (scaffolded) fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
  // The staleness gate compares whole-second mtimes of the tracked files with the TRD's. This fixture writes the TRD
  // first and its adapters, agents and tracker stub after it, so a fixture that takes longer than a second to build
  // (a loaded CI runner) leaves files "newer than the TRD" and the first `next` answers TRD_STALE. The TRD is the
  // last thing written: stamp it after everything else, a moment ahead so the tracked-file clock cannot overtake it.
  const stamp = new Date(Date.now() + 10000);
  fs.utimesSync(path.join(fx.root, TRD_PATH), stamp, stamp);
  return fx;
}

const NON_INTERACTIVE = ['--run-id', 'r1', '--non-interactive'];

function run(fx, verb, argv = [], { globals = NON_INTERACTIVE, env = {} } = {}) {
  return runMain(
    [...globals, 'implement', verb, TRD_PATH, ...argv],
    makeCtx({ cwd: fx.root, env: { ...fx.env, ...env } })
  );
}

/** `next`'s answer, with the envelope checked against the verb's own output schema. */
function next(fx, argv = [], options = {}) {
  const result = run(fx, 'next', argv, options);
  if (result.envelope.status === 'OK') expectMatchesOutputSchema(buildRegistry().get('implement', 'next'), result.envelope);
  return result;
}

function write(fx, relative, text) {
  fs.mkdirSync(path.dirname(path.join(fx.root, relative)), { recursive: true });
  fs.writeFileSync(path.join(fx.root, relative), text);
}

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, encoding: 'utf8', env: fx.env }).trim();
}

const taskIds = fx => Object.entries(fx.ids).filter(([prefix]) => prefix.includes(':task:')).map(([, id]) => id);
const epicId = fx => fx.ids[`[trd:${SLUG}]`];

/**
 * The argv of a returned action, as a caller types it: the verb's operand positionally, every
 * other argument as a flag (an array as a repeated flag, `true` as a bare flag).
 */
function argvOf(action) {
  const [group, verb] = action.verb.split(' ');
  const properties = buildRegistry().get(group, verb).inputSchema.properties;
  const operands = [];
  const flags = [];
  for (const [key, value] of Object.entries(action.args)) {
    if (properties[key] && properties[key]['x-operand']) operands.push(String(value));
    else if (value === true) flags.push(`--${key}`);
    else if (Array.isArray(value)) for (const item of value) flags.push(`--${key}`, String(item));
    else flags.push(`--${key}`, String(value));
  }
  return [group, verb, ...operands, ...flags];
}

/** Run a returned action through the real entry point, as the model would. */
function runAction(fx, action, globals = NON_INTERACTIVE) {
  return runMain([...globals, ...argvOf(action)], makeCtx({ cwd: fx.root, env: fx.env }));
}

/** The same action, run from exactly its own arguments as one JSON object on stdin (nothing else is added). */
function runActionStdin(fx, action, globals = NON_INTERACTIVE) {
  const [group, verb] = action.verb.split(' ');
  return runMain([...globals, group, verb, '--stdin'], makeCtx({ cwd: fx.root, env: fx.env, stdin: JSON.stringify(action.args) }));
}

/** The reviewers answering a dispatch, as dispatched agents write `out-<name>.json`: every path read, no findings. */
function answerReviewers(manifest, paths) {
  for (const agent of manifest.agents) {
    fs.mkdirSync(path.dirname(agent.outPath), { recursive: true });
    fs.writeFileSync(agent.outPath, JSON.stringify({ findings: [], pathsReviewed: agent.paths || paths }));
  }
}

const REVIEW_PATHS = ['src/widget.js', 'src/widget.test.js'];
const WITH_NODE = ['--test-command', process.execPath, '--test-file', 'src/widget.test.js'];

/** The branch's own work, committed, so the whole-branch review has a diff to read. */
function commitBranchWork(fx) {
  fs.mkdirSync(path.join(fx.root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(fx.root, 'src', 'widget.js'), 'module.exports = () => 1;\n');
  fs.writeFileSync(path.join(fx.root, 'src', 'widget.test.js'), "if (require('./widget')() !== 1) process.exit(1);\n");
  git(fx, ['add', '--', 'src']);
  git(fx, ['commit', '--quiet', '-m', 'the widget and its test']);
}

/** The next action's id, asserting the call itself succeeded. */
function nextId(fx, argv, options) {
  const { envelope, exitCode } = next(fx, argv, options);
  expect({ error: envelope.error, exitCode, status: envelope.status }).toEqual({
    error: undefined,
    exitCode: 0,
    status: 'OK',
  });
  return envelope.data.ACTION ? envelope.data.ACTION.id : envelope.data.STATE;
}



module.exports = {
  execFileSync,
  spawn,
  buildRegistry,
  sortKeys,
  expectMatchesOutputSchema,
  makeCtx,
  runMain,
  initRepo,
  makeRepo,
  createTrackerStub,
  fixtureTrd,
  fs,
  path,
  yaml,
  crypto,
  TRD_PATH,
  SLUG,
  BRANCH,
  REVIEW_POLICY,
  AZURE_REMOTE,
  STORY,
  DEFAULT_AGENTS,
  NON_INTERACTIVE,
  taskIds,
  epicId,
  REVIEW_PATHS,
  WITH_NODE,
  registerAgents,
  writeHostAdapter,
  setPrs,
  failHost,
  scaffoldCalls,
  repo,
  run,
  next,
  write,
  git,
  argvOf,
  runAction,
  runActionStdin,
  answerReviewers,
  commitBranchWork,
  nextId,
};
