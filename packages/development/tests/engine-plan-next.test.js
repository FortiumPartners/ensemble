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

const { buildRegistry } = require('../lib/ensemble-cli');
const { sortKeys } = require('../lib/engine/envelope');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./helpers/engine-run');
const { initRepo, makeRepo } = require('./helpers/engine-repo');
const { createTrackerStub, fixtureTrd } = require('./fixtures/engine/tracker-stub');

const TRD_PATH = 'docs/TRD/widget-engine.md';
const SLUG = 'widget-engine';
const BRANCH = 'feature/widget-engine';
const REVIEW_POLICY = '# Review\n\n## Severity\n\n- **Important** \u2014 fixture-important: the change is wrong.\n- **Nit** \u2014 fixture-nit: a preference.\n- **Pre-existing** \u2014 fixture-pre: not this PR.\n\n```ensemble-review-policy\n{"sensitivePaths":["secure/**"],"highPaths":["wide/**"]}\n```\n';
const AZURE_REMOTE = 'https://dev.azure.com/org/project/_git/repo';
const STORY = n => `[trd:${SLUG}:phase:${n}]`;

jest.setTimeout(240000);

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
    [path.join(__dirname, '..', 'lib', 'trd-cli.js'), 'scaffold-calls', TRD_PATH, '--json'],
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


describe('plan is a pure function of the TRD and the flags', () => {
  test('two runs are byte-equal, and neither the tracker nor the working tree moves them', () => {
    const fx = repo();
    const first = run(fx, 'plan');
    const second = run(fx, 'plan');
    expect(first.exitCode).toBe(0);
    expect(JSON.stringify(first.envelope)).toBe(JSON.stringify(second.envelope));
    expectMatchesOutputSchema(buildRegistry().get('implement', 'plan'), first.envelope);

    // Seed the tracker and close everything: a plan that peeked at either would change.
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const third = run(fx, 'plan');
    expect(JSON.stringify(third.envelope)).toBe(JSON.stringify(first.envelope));
  });

  test('the graph lists id, verb, kind, preconditions and products, in run order', () => {
    const { envelope } = run(repo(), 'plan');
    const steps = envelope.data.STEPS;
    expect(steps.map(step => step.id)).toEqual([
      'checkout',
      'scaffold',
      'delegate',
      'gate-1',
      'gate-2',
      'review-completion',
      'close',
      'sync-checkboxes',
      'pr-completion',
    ]);
    expect(steps.find(step => step.id === 'delegate')).toMatchObject({
      kind: 'agent',
      preconditions: ['EPIC_OPEN'],
      verb: 'implement delegate',
    });
    for (const step of steps) {
      expect(['engine', 'agent', 'choice']).toContain(step.kind);
      expect(step.preconditions.length).toBeGreaterThan(0);
      expect(step.produces.length).toBeGreaterThan(0);
    }
    expect(steps.find(step => step.id === 'gate-2').preconditions).toContain('PHASE_2_TASKS_CLOSED');
  });

  test('--plan-only stops the plan at the scaffold, and conflicts with --execute', () => {
    const fx = repo();
    const planOnly = run(fx, 'plan', ['--plan-only']);
    expect(planOnly.envelope.data.STEPS.map(step => step.id)).toEqual(['checkout', 'scaffold']);
    expect(planOnly.envelope.data.STOP_AFTER).toBe('scaffold');
    const both = run(fx, 'plan', ['--plan-only', '--execute']);
    expect(both.envelope.status).toBe('REFUSED');
    expect(both.envelope.error.code).toBe('PLAN_EXECUTE_EXCLUSIVE');
  });
});

describe('next follows live state, one step at a time', () => {
  test('from a fresh TRD to COMPLETE, each answer follows what the tracker, git and the TRD file now say', () => {
    const fx = repo({ bareOrigin: true });
    // The origin is a plain path, so the PR backend is the caller's to name, on every call.
    const A = ['--pr-backend', 'gh', ...WITH_NODE];
    expect(nextId(fx, A)).toBe('checkout');

    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    expect(nextId(fx, A)).toBe('scaffold');

    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    // The branch's own work lands after the scaffold (a fresh run would call newer sources stale).
    commitBranchWork(fx);
    let answer = next(fx, A).envelope.data;
    expect(answer.ACTION).toMatchObject({ id: 'delegate', kind: 'agent', verb: 'implement delegate' });
    expect(answer.ACTION.args['root-epic-id']).toBe(epicId(fx));
    expect(answer.ACTION.args['max-parallel']).toBe(3);
    expect(answer.COMPLETED).toEqual(['checkout', 'scaffold']);

    // One task left open: the build is not finished.
    const [last, ...rest] = taskIds(fx);
    for (const id of rest) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx, A)).toBe('delegate');

    fx.tracker.setStatus(last, 'closed');
    expect(nextId(fx, A)).toBe('gate-1');

    fx.tracker.setStatus(fx.ids[STORY(1)], 'closed');
    expect(nextId(fx, A)).toBe('gate-2');

    fx.tracker.setStatus(fx.ids[STORY(2)], 'closed');
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION).toMatchObject({ id: 'review-completion', kind: 'agent', verb: 'review run' });
    // The action carries every argument it needs: nothing is left for the caller to invent.
    const head = git(fx, ['rev-parse', 'HEAD']);
    expect(answer.ACTION.args).toMatchObject({
      base: git(fx, ['merge-base', 'refs/remotes/origin/main', 'HEAD']),
      'base-ref': 'main',
      head,
      'review-id': `${SLUG}-completion`,
    });

    // Run THAT action through the real entry point and the real runner; the reviewers answer.
    const started = runAction(fx, answer.ACTION);
    expect(started.envelope.status).toBe('NEEDS_AGENT');
    expect(started.exitCode).toBe(3);
    expect(started.envelope.data.agents.length).toBeGreaterThan(0);
    answerReviewers(started.envelope.data, REVIEW_PATHS);
    const finished = runMain(started.envelope.next.calls[0].args, makeCtx({ cwd: fx.root, env: fx.env }));
    expect(finished.envelope.status).toBe('OK');
    expect(finished.envelope.data).toMatchObject({
      REPORT_PATH: `.ensemble/pr-review/pr-${SLUG}-completion.json`,
      VERDICT: 'PASS',
    });

    // The report `implement close` reads is the one the runner wrote, and `next` advances on it.
    const read = run(fx, 'pr-review');
    expect(read.envelope.data).toMatchObject({ HEAD_SHA: head, LOCAL_PHASE: 'LOCAL_REVIEW_COMPLETE', STATE: 'complete' });
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION.id).toBe('close');
    expect(answer.COMPLETED).toEqual(['checkout', 'scaffold', 'delegate', 'gate-1', 'gate-2', 'review-completion']);

    // The review belongs to the head it read: a later commit makes it due again, with the new head.
    write(fx, 'src/extra.js', 'module.exports = 2;\n');
    git(fx, ['add', '--', 'src/extra.js']);
    git(fx, ['commit', '--quiet', '-m', 'a later commit']);
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION.id).toBe('review-completion');
    expect(answer.ACTION.args.head).toBe(git(fx, ['rev-parse', 'HEAD']));
    expect(answer.ACTION.args.head).not.toBe(head);
    git(fx, ['reset', '--quiet', '--hard', head]);
    expect(nextId(fx, A)).toBe('close');

    fx.tracker.setStatus(epicId(fx), 'closed');
    expect(nextId(fx, A)).toBe('sync-checkboxes');

    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    expect(nextId(fx, A)).toBe('pr-completion');

    // A pushed branch is not a pull request: origin carrying it changes nothing.
    git(fx, ['push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH}`]);
    expect(nextId(fx, A)).toBe('pr-completion');

    // The host reporting an open pull request from the branch is what says the step happened.
    setPrs(fx, [BRANCH]);
    answer = next(fx, A).envelope.data;
    expect(answer.STATE).toBe('COMPLETE');
    expect(answer.ACTION).toBeNull();
  });

  test('a closed epic is COMPLETE, whatever stale evidence the earlier steps left behind', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    // Nothing else is finished: open stories, open tasks, no review. The epic itself is closed.
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    setPrs(fx, [BRANCH]);

    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.STATE).toBe('COMPLETE');
    expect(envelope.next).toBeNull();
  });

  test('a closed epic whose checkboxes are still unchecked is not COMPLETE', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx)).toBe('sync-checkboxes');
  });

  describe('the checkout step runs as returned, and the next call is not refused for the change it made', () => {
    /** A fresh repo whose `next` has returned checkout and whose action has been RUN. */
    function checkedOut() {
      const fx = repo();
      const first = next(fx);
      expect({ error: first.envelope.error, status: first.envelope.status }).toEqual({ error: undefined, status: 'OK' });
      expect(first.envelope.data.ACTION).toMatchObject({ id: 'checkout', verb: 'implement branch' });
      const preflight = runMain(['implement', 'env', '--preflight', '--run-id', 'r1'], makeCtx({ cwd: fx.root, env: fx.env }));
      expect(preflight.exitCode).toBe(0);
      // Run THAT action through the real entry point, not a hand-made `git switch`.
      const applied = runAction(fx, first.envelope.data.ACTION);
      expect(applied.exitCode).toBe(0);
      expect(applied.envelope.data.APPLIED).toBe(true);
      return fx;
    }

    test('the branch choices the action wrote into the TRD are the engine\'s own change, not dirt', () => {
      const fx = checkedOut();
      // The producer really changed the TRD (it is the saved choices), and nothing else.
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);
      expect(git(fx, ['diff', '--', TRD_PATH])).toContain('ensemble_implement_trd_beads');

      const { envelope, exitCode } = next(fx);
      expect(exitCode).toBe(0);
      expect(envelope.data.ACTION).toMatchObject({ id: 'scaffold' });
      expect(envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('stay');
      // The gate still saw the file: it reports it as the engine's, not by hiding the tree.
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);
    });

    test('the scaffold commits the saved choices, so the next wave\'s preflight finds nothing outside .beads/', () => {
      const fx = checkedOut();
      const action = next(fx).envelope.data.ACTION;
      expect(action).toMatchObject({ id: 'scaffold' });
      expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH);
      const before = git(fx, ['rev-parse', 'HEAD']);
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);

      const out = runAction(fx, action);
      expect(out.exitCode).toBe(0);

      const dirt = git(fx, ['status', '--porcelain']).split('\n').filter(line => line !== '' && !line.slice(3).startsWith('.beads/'));
      expect(dirt).toEqual([]);
      expect(git(fx, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
      expect(git(fx, ['show', '--name-only', '--format=%s', 'HEAD'])).toBe(`chore(trd): record implement-trd-tasks choices\n\n${TRD_PATH}`);
    });

    test('the scaffold leaves the TRD alone when the owner also edited it, or when the branch is the default', () => {
      const edited = checkedOut();
      const editedAction = next(edited).envelope.data.ACTION;
      write(edited, TRD_PATH, `${fs.readFileSync(path.join(edited.root, TRD_PATH), 'utf8')}\nowner note\n`);
      const headBefore = git(edited, ['rev-parse', 'HEAD']);
      expect(runAction(edited, editedAction).exitCode).toBe(0);
      expect(git(edited, ['rev-parse', 'HEAD'])).toBe(headBefore);
      expect(git(edited, ['status', '--porcelain'])).toContain(TRD_PATH);

      const onMain = checkedOut();
      const mainAction = next(onMain).envelope.data.ACTION;
      git(onMain, ['switch', '--quiet', '-c', 'main']);
      const mainHead = git(onMain, ['rev-parse', 'HEAD']);
      expect(runAction(onMain, mainAction).exitCode).toBe(0);
      expect(git(onMain, ['rev-parse', 'HEAD'])).toBe(mainHead);
    });

    test('a scaffold that crashed partway (an epic and some beads) is not reported done: next resumes it', () => {
      const fx = checkedOut();
      const calls = scaffoldCalls(fx);
      fx.ids = fx.tracker.seedFromPlan({ ...calls, creates: calls.creates.slice(0, calls.creates.length - 3) });
      expect(Object.keys(fx.ids)).toHaveLength(calls.creates.length - 3);
      expect(fx.ids[`[trd:${SLUG}]`]).toBeDefined();

      const answer = next(fx).envelope.data;
      expect(answer.ACTION).toMatchObject({ id: 'scaffold', verb: 'implement scaffold' });
      expect(answer.COMPLETED).not.toContain('scaffold');

      // The resumed scaffold creates only what is missing, after which the plan moves on.
      expect(runAction(fx, answer.ACTION).exitCode).toBe(0);
      expect(next(fx).envelope.data.COMPLETED).toContain('scaffold');
    });

    test('a scaffold that crashed before its last synthesized test bead is not done: it resumes and creates only that bead', () => {
      const fx = checkedOut();
      const calls = scaffoldCalls(fx);
      // The plan creates epic, stories, tasks, then synthesized tests: the fixture TRD has one, and it is the last create.
      const last = calls.creates[calls.creates.length - 1];
      expect(last.titlePrefix).toMatch(/:task:TRD-001-TEST-S1\]$/);
      fx.ids = fx.tracker.seedFromPlan({ ...calls, creates: calls.creates.slice(0, -1) });
      const before = fx.tracker.mutations().length;

      const answer = next(fx).envelope.data;
      expect(answer.ACTION).toMatchObject({ id: 'scaffold', verb: 'implement scaffold' });

      const out = runAction(fx, answer.ACTION);
      expect(out.exitCode).toBe(0);
      expect(out.envelope.data.BEADS).toMatchObject({ created: 1, reused: calls.creates.length - 1 });
      const creates = fx.tracker.mutations().slice(before).filter(argv => argv[0] === 'create' || argv[0] === 'create-detailed');
      expect(creates).toHaveLength(1);
      expect(next(fx).envelope.data.COMPLETED).toContain('scaffold');
    });

    test('with no branch intent the action carries none: the proposed branch is still the default', () => {
      const fx = repo();
      const { envelope } = next(fx);
      expect(envelope.data.ACTION.args).toEqual({ apply: true, trd: TRD_PATH });
    });

    test('--branch names an existing branch: the returned action, run from exactly its own stdin, checks THAT branch out', () => {
      const fx = repo();
      git(fx, ['branch', 'feature/custom-name']);
      const first = next(fx, ['--branch', 'feature/custom-name']);
      expect(first.envelope.data.ACTION).toMatchObject({
        args: { apply: true, branch: 'feature/custom-name', trd: TRD_PATH },
        id: 'checkout',
      });
      expect(runMain(['implement', 'env', '--preflight', '--run-id', 'r1'], makeCtx({ cwd: fx.root, env: fx.env })).exitCode).toBe(0);

      const applied = runActionStdin(fx, first.envelope.data.ACTION);
      expect({ error: applied.envelope.error, exitCode: applied.exitCode }).toEqual({ error: undefined, exitCode: 0 });
      expect(git(fx, ['branch', '--show-current'])).toBe('feature/custom-name');
      // The branch the engine would have proposed was never created.
      expect(git(fx, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).not.toContain(BRANCH);

      const after = next(fx, ['--branch', 'feature/custom-name']);
      expect(after.exitCode).toBe(0);
      expect(after.envelope.data.ACTION.id).toBe('scaffold');
      expect(after.envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('stay');
    });

    test('--use-current-branch keeps the work where it is: there is nothing to check out, and no second branch appears', () => {
      const fx = repo();
      git(fx, ['switch', '--quiet', '-c', 'mine']);
      const before = git(fx, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);

      // Without the intent the engine would propose its own branch...
      expect(next(fx).envelope.data.ACTION).toMatchObject({ id: 'checkout' });
      // ...with it, the branch the caller is on IS the target: the step is already done.
      const { envelope, exitCode } = next(fx, ['--use-current-branch']);
      expect(exitCode).toBe(0);
      expect(envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('stay');
      expect(envelope.data.CONTEXT.branch.BRANCH_NAME).toBe('mine');
      expect(envelope.data.COMPLETED).toEqual(['checkout']);
      expect(envelope.data.ACTION.id).toBe('scaffold');
      expect(git(fx, ['branch', '--show-current'])).toBe('mine');
      expect(git(fx, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).toBe(before);
    });

    test('--use-current-branch with a named branch is the caller\'s contradiction, refused by the branch verb, not resolved by the planner', () => {
      const fx = repo();
      const { envelope } = next(fx, ['--branch', 'x', '--use-current-branch']);
      expect(envelope.status).toBe('REFUSED');
      expect(envelope.error.code).toBe('BRANCH_FLAGS_EXCLUSIVE');
    });

    test('the intent is forwarded to the checkout step only: no other step is handed a flag it does not declare', () => {
      const fx = repo({ scaffolded: true });
      git(fx, ['switch', '--quiet', '-c', 'mine']);
      const { envelope } = next(fx, ['--use-current-branch']);
      expect(envelope.data.ACTION.id).toBe('delegate');
      expect(Object.keys(envelope.data.ACTION.args).sort()).toEqual(['max-parallel', 'root-epic-id', 'trd']);
    });

    test('the owner\'s own changes are still dirt, whether or not the saved choices are there too', () => {
      const trd = fx => path.join(fx.root, TRD_PATH);
      const edit = (fx, change) => fs.writeFileSync(trd(fx), change(fs.readFileSync(trd(fx), 'utf8')));
      const BLOCK_END = '  stacked_prs: false';
      const fx = checkedOut();
      const afterCheckout = fs.readFileSync(trd(fx), 'utf8');
      for (const [label, damage] of [
        ['a line in the body', fx => fs.appendFileSync(trd(fx), '\nA line the owner added.\n')],
        ['an untracked file', fx => write(fx, 'notes.txt', 'untracked work\n')],
        ['another frontmatter key', fx => edit(fx, text => text.replace('status: In Progress', 'status: Draft'))],
        // The block's own indented lines are NOT a place to hide a sibling edit.
        ['an extra child under the block', fx => edit(fx, text => text.replace(BLOCK_END, `${BLOCK_END}\n  owner_note: kept`))],
        ['a nested copy of the key', fx => edit(fx, text => text.replace('---\n\n#', '  nested:\n    ensemble_implement_trd_beads:\n      owner: 1\n---\n\n#'))],
        ['a second block', fx => edit(fx, text => text.replace(BLOCK_END, `${BLOCK_END}\nensemble_implement_trd_beads:\n  branch_name: x\n  use_proposed: false\n  stacked_prs: false`))],
        // A `---` and the key in the BODY are not frontmatter, however they look.
        ['a delimiter and the key in the body', fx => fs.appendFileSync(trd(fx), '\n---\nensemble_implement_trd_beads:\n  owner: edited\n')],
        ['a branch name that is not the one checked out', fx => edit(fx, text => text.replace(/branch_name: .*/, 'branch_name: somebody/elses-branch'))],
        ['the block pointing at a quoted value', fx => edit(fx, text => text.replace(/branch_name: .*/, "branch_name: 'x y'"))],
      ]) {
        damage(fx);
        const { envelope, exitCode } = next(fx);
        expect({ label, code: envelope.error && envelope.error.code, exitCode }).toEqual({ code: 'WORKTREE_DIRTY', exitCode: 1, label });
        // Put the tree back as the checkout left it, for the next case.
        fs.writeFileSync(trd(fx), afterCheckout);
        fs.rmSync(path.join(fx.root, 'notes.txt'), { force: true });
        expect(next(fx).exitCode).toBe(0);
      }
    });

    test('the exemption is the TRD being processed: another Markdown file, or another TRD, with the same block is dirt', () => {
      const fx = repo();
      // A second tracked TRD, committed with leading frontmatter.
      write(fx, 'docs/TRD/other.md', '---\nstatus: Draft\n---\n\n# Other\n');
      git(fx, ['add', '--', 'docs/TRD/other.md']);
      git(fx, ['commit', '--quiet', '-m', 'another TRD']);
      write(fx, 'docs/TRD/other.md', '---\nstatus: Draft\nensemble_implement_trd_beads:\n  branch_name: \n  use_proposed: false\n  stacked_prs: false\n---\n\n# Other\n');
      const { envelope, exitCode } = next(fx);
      expect(exitCode).toBe(1);
      expect(envelope.error.code).toBe('WORKTREE_DIRTY');
      expect(envelope.error.details.WORKTREE_STATUS).toEqual(['docs/TRD/other.md']);
    });

    test('a saved-choices block the owner wrote before any checkout is dirt: it follows no checkout', () => {
      const fx = repo();
      const file = path.join(fx.root, TRD_PATH);
      fs.writeFileSync(
        file,
        fs.readFileSync(file, 'utf8').replace('---\n\n#', 'ensemble_implement_trd_beads:\n  branch_name: feature/widget-engine\n  use_proposed: true\n  stacked_prs: false\n---\n\n#')
      );
      const { envelope } = next(fx);
      expect(envelope.error.code).toBe('WORKTREE_DIRTY');
    });

    test('a TRD edited by the owner and never touched by the engine is dirt, as before', () => {
      const fx = repo();
      fs.appendFileSync(path.join(fx.root, TRD_PATH), '\nAn edit.\n');
      const { envelope } = next(fx);
      expect(envelope.error.code).toBe('WORKTREE_DIRTY');
    });
  });

  test('--plan-only ends at EXIT once the scaffold exists', () => {
    const fx = repo();
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    expect(nextId(fx, ['--plan-only'])).toBe('scaffold');
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    const { envelope, exitCode } = next(fx, ['--plan-only']);
    expect(exitCode).toBe(0);
    expect(envelope.data.STATE).toBe('EXIT');
    expect(envelope.data.ACTION).toBeNull();
  });
});

describe('stacked mode: the story stays open, so the gate leaves its own evidence', () => {
  const STACKED = { ENSEMBLE_USE_STACKED_PRS: 'true' };

  test('pr steps follow their gate, and the gate is done when its PASS comment is recorded', () => {
    const fx = repo({ scaffolded: true });
    const plan = run(fx, 'plan', [], { env: STACKED }).envelope.data.STEPS.map(step => step.id);
    expect(plan.slice(plan.indexOf('gate-1'), plan.indexOf('gate-1') + 4)).toEqual(['gate-1', 'pr-1', 'gate-2', 'pr-2']);

    // The branch `implement pr` will push for phase 1 is the saved plan's, from the one CLI that owns it.
    const phaseBranch = JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(__dirname, '..', 'lib', 'trd-cli.js'), 'pr-plan', TRD_PATH, '--stacked', '--json'],
        { cwd: fx.root, encoding: 'utf8', env: fx.env }
      )
    ).actions.find(action => action.kind === 'phase-gate' && action.phaseN === 1).branch;
    const options = { env: STACKED };
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx, [], options)).toBe('gate-1');

    // A FAIL is a recorded result but not a passed gate under a blocking strategy.
    fx.tracker.addComment(fx.ids[STORY(1)], 'Quality gate result: FAIL | passed: 1/2 | strategy: tdd');
    expect(nextId(fx, [], options)).toBe('gate-1');

    fx.tracker.addComment(fx.ids[STORY(1)], 'Quality gate result: PASS | passed: 2/2 | strategy: tdd');
    const answer = next(fx, [], options).envelope.data;
    expect(answer.ACTION).toMatchObject({ args: { phase: 1 }, id: 'pr-1', kind: 'agent', verb: 'implement pr' });

    // The branch exists locally and then on origin: still no pull request.
    git(fx, ['branch', '-f', phaseBranch, 'HEAD']);
    expect(nextId(fx, [], options)).toBe('pr-1');
    git(fx, ['update-ref', `refs/remotes/origin/${phaseBranch}`, phaseBranch]);
    expect(nextId(fx, [], options)).toBe('pr-1');

    // A pull request from some other branch is not this one's either.
    setPrs(fx, ['somebody/else']);
    expect(nextId(fx, [], options)).toBe('pr-1');

    setPrs(fx, [phaseBranch]);
    expect(nextId(fx, [], options)).toBe('gate-2');
  });
});

describe('pull request evidence is a pull request, and an outage is not "none yet"', () => {
  /** A finished build whose only outstanding step is the completion pull request. */
  function atCompletionPr() {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    return fx;
  }

  test('a host that cannot answer is UNAVAILABLE, not a reason to ask for the step again or to skip it', () => {
    const fx = atCompletionPr();
    expect(nextId(fx)).toBe('pr-completion');
    failHost(fx);
    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(5);
    expect(envelope.status).toBe('UNAVAILABLE');
    expect(envelope.error.code).toBe('PR_EVIDENCE_UNAVAILABLE');
  });

  test('the manual backend still observes the host: the step is due until a matching pull request exists, then it is done', () => {
    const fx = atCompletionPr();
    git(fx, ['update-ref', `refs/remotes/origin/${BRANCH}`, 'HEAD']);
    const manual = ['--pr-backend', 'manual'];

    const due = next(fx, manual);
    expect(due.exitCode).toBe(0);
    expect(due.envelope.data.ACTION).toMatchObject({
      args: { completion: true, 'pr-backend': 'manual' },
      id: 'pr-completion',
      verb: 'implement pr',
    });

    // The person opens it by hand; the host now says so.
    setPrs(fx, [BRANCH]);
    expect(next(fx, manual).envelope.data.STATE).toBe('COMPLETE');

    // A host that cannot be read is still an outage under the manual backend.
    failHost(fx);
    const outage = next(fx, manual);
    expect(outage.envelope.status).toBe('UNAVAILABLE');
    expect(outage.envelope.error.code).toBe('PR_EVIDENCE_UNAVAILABLE');
  });

  test('a pull request into the wrong base does not satisfy the step', () => {
    const fx = atCompletionPr();
    setPrs(fx, [BRANCH], 'release/9');
    expect(nextId(fx)).toBe('pr-completion');
    setPrs(fx, [BRANCH], 'main');
    expect(nextId(fx)).toBe('COMPLETE');
  });
});

describe('a verb called out of order refuses, whatever the plan said', () => {
  test('gate, close and the completion PR on an unscaffolded TRD each name what is missing', () => {
    const fx = repo();
    // The plan says "checkout" is next; the verbs do not take the plan's word for anything.
    expect(nextId(fx)).toBe('checkout');

    const gate = run(fx, 'gate');
    expect(gate.exitCode).toBe(1);
    expect(gate.envelope.status).toBe('REFUSED');
    expect(gate.envelope.error.code).toBe('NOT_SCAFFOLDED');
    expect(gate.envelope.error.message).toContain(SLUG);

    const close = run(fx, 'close');
    expect(close.envelope.status).toBe('REFUSED');
    expect(close.envelope.error.code).toBe('COMPLETION_INCOMPLETE');

    const delegate = run(fx, 'delegate', ['--root-epic-id', 'st-404']);
    expect(delegate.envelope.status).toBe('REFUSED');
    expect(delegate.envelope.error.code).toBe('ROOT_EPIC_NOT_SCOPED');

    expect(fx.tracker.mutations()).toEqual([]);
  });
});

describe('the fixture does not make a TRD stale, and the staleness gate still can', () => {
  /** Every file under the repository outside .git, with its whole-second mtime. */
  const mtimes = root => {
    const out = [];
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push({ file: path.relative(root, full), mtimeSec: Math.floor(fs.statSync(full).mtimeMs / 1000) });
      }
    };
    walk(root);
    return out;
  };

  test('the TRD is the last thing the fixture writes: no file is newer than it, whatever second the build crossed', () => {
    const fx = repo();
    const all = mtimes(fx.root);
    const trd = all.find(entry => entry.file === TRD_PATH).mtimeSec;
    expect(all.filter(entry => entry.mtimeSec > trd).map(entry => entry.file)).toEqual([]);
    // A build that took seconds: every other file lands later than it was written, and the answer is unchanged.
    for (const entry of all) {
      if (entry.file !== TRD_PATH) fs.utimesSync(path.join(fx.root, entry.file), new Date(Date.now() + 3000), new Date(Date.now() + 3000));
    }
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    const answer = next(fx, ['--plan-only']);
    expect({ error: answer.envelope.error, status: answer.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(answer.envelope.data.ACTION.id).toBe('scaffold');
  });

  test('a tracked file changed after the TRD is still reported as drift, by the real gate', () => {
    const fx = repo();
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    // Drift is created with a COMMIT dated after the TRD's, because the gate compares commit
    // times. An `fs.utimesSync` here used to make this drift and no longer does: a checkout
    // rewrites mtimes, so mtime ordering never meant the content had moved (#168). The file must
    // also be COMMITTED, or the change is refused earlier as a dirty worktree instead.
    fs.writeFileSync(path.join(fx.root, 'README.md'), 'changed after the TRD\n');
    // A day ahead of the real clock rather than a fixed year: the fixture commits at host time,
    // so a hard-coded year stops being in the future once it arrives.
    const later = new Date(Date.now() + 86400000).toISOString();
    execFileSync('git', ['add', '--', 'README.md'], { cwd: fx.root, env: fx.env });
    execFileSync('git', ['commit', '--quiet', '--message', 'change README after the TRD'], {
      cwd: fx.root,
      env: { ...fx.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later },
    });

    const { envelope, exitCode } = next(fx, ['--plan-only']);
    expect(exitCode).not.toBe(0);
    expect(envelope.error.code).toBe('TRD_STALE');
    expect(envelope.error.details.STALE_DRIFT).toBe(true);
  });
});

describe('next --advance runs the mechanical steps itself and stops where the model is needed', () => {
  // Without it every step costs the model two turns (ask, then run the action), each re-reading the whole context: a model that
  // wrote itself a shell loop finished the same fixture in a quarter of the turns of the skill's one-step-per-turn protocol.
  const ledger = fx => {
    const dir = path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'ledger');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
  };
  const A = ['--pr-backend', 'gh', ...WITH_NODE];
  /** The skill records the run's preflight before it first asks `next`; `workflow.branch-create` is checked against it. */
  const preflight = fx => {
    const done = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'env', '--preflight', '--pr-backend', 'gh'], makeCtx({ cwd: fx.root, env: fx.env }));
    expect(done.exitCode).toBe(0);
  };
  const advance = (fx, extra = [], options = {}) => next(fx, ['--advance', ...extra, ...A], options);

  test('from a fresh TRD it checks out and scaffolds, then hands the builder wave to the model in one call', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = advance(fx);

    expect({ exit: out.exitCode, status: out.envelope.status, error: out.envelope.error }).toEqual({ error: undefined, exit: 3, status: 'NEEDS_AGENT' });
    expect(out.envelope.data.agents.map(agent => agent.name)).toEqual(['wave']);
    expect(out.envelope.data.advanced.map(step => step.id)).toEqual(['checkout', 'scaffold', 'delegate']);
    expect(out.envelope.data.advanced[2]).toMatchObject({ status: 'NEEDS_AGENT', verb: 'implement delegate' });
    // what the steps did is real: the branch exists and the tracker holds the scaffolded beads
    expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH);
    expect(fx.tracker.issues().length).toBeGreaterThan(0);
    // and the hand-off is the same one the model would have been given by running `implement delegate` itself
    expect(out.envelope.next.verb).toBe('implement accept');
  });

  test('without --advance nothing runs: the same call only names the step', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = next(fx, A);

    expect(out.envelope.data).toMatchObject({ STATE: 'STEP', ACTION: { id: 'checkout' } });
    expect(out.envelope.data.ADVANCED).toBeUndefined();
    expect(git(fx, ['branch', '--show-current'])).toBe('main');
    expect(fx.tracker.issues()).toEqual([]);
  });

  test('--plan-only --advance does the whole plan and stops at EXIT, listing what ran', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = advance(fx, ['--plan-only']);

    expect(out.exitCode).toBe(0);
    expect(out.envelope.data).toMatchObject({ ACTION: null, STATE: 'EXIT' });
    expect(out.envelope.data.ADVANCED.map(step => step.id)).toEqual(['checkout', 'scaffold']);
    expect(out.envelope.data.ADVANCED.every(step => step.status === 'OK')).toBe(true);
  });

  test('the steps it runs leave the audit record a call under --run-id leaves, each under its own verb', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    advance(fx, ['--plan-only']);

    const records = ledger(fx);
    expect(records.map(record => record.step)).toEqual(expect.arrayContaining(['implement branch', 'implement scaffold']));
    expect(records.every(record => /^[0-9a-f]{64}$/.test(record.input_sha256) && /^[0-9a-f]{64}$/.test(record.output_sha256))).toBe(true);
  });

  test('a step that refuses comes back as its own refusal, with the steps before it already done', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);
    fx.tracker.failCreateAt(10);

    const refused = advance(fx, ['--plan-only']);

    // exactly what `implement scaffold` answers when a create fails: its own code, naming the bead
    expect(refused.exitCode).toBe(1);
    expect(refused.envelope.status).toBe('REFUSED');
    expect(refused.envelope.error.code).toBe('CREATE_FAILED');
    expect(refused.envelope.error.message).toMatch(/could not create bead/);
    expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH); // the checkout before it already ran
    expect(fx.tracker.issues()).toHaveLength(9); // and nothing further was created
    expect(refused.envelope.ok).toBe(false); // a refusal is the step's own answer, not a list of steps
  });


  test('a choice the model must make is returned as it is, before any step runs', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    // an origin that is a plain path names no host: without --pr-backend, `next` asks for it, interactive or not
    const out = next(fx, ['--advance', ...WITH_NODE], { globals: ['--run-id', 'r1'] });

    expect(out.envelope.status === 'NEEDS_CHOICE' || out.envelope.status === 'REFUSED').toBe(true);
    expect(git(fx, ['branch', '--show-current'])).toBe('main'); // nothing ran
    expect(fx.tracker.issues()).toEqual([]);
  });

  test('a COMPLETE run passes through unchanged and ran nothing', () => {
    const fx = repo({ bareOrigin: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    git(fx, ['push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH}`]);
    setPrs(fx, [BRANCH]);

    const out = advance(fx);

    expect(out.envelope.data).toMatchObject({ STATE: 'COMPLETE', ACTION: null, ADVANCED: [] });
  });

  test('a step that ran and is still the next one is handed back, never run twice', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);
    const registry = buildRegistry();
    // The registry's specs are shared module objects: put the real handler back, or every later test sees the stub.
    const spec = registry.get('implement', 'branch');
    const real = spec.handler;
    spec.handler = () => ({ ran: true }); // reports success and changes nothing
    let out;
    try {
      out = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'next', TRD_PATH, '--advance', ...A], makeCtx({ cwd: fx.root, env: fx.env, registry }));
    } finally {
      spec.handler = real;
    }

    expect(out.envelope.data).toMatchObject({ STATE: 'STEP', ACTION: { id: 'checkout' } });
    // one step run, not a loop: `next` also reads `branch` as a derivation, which is why the handler itself is called more than once
    expect(out.envelope.data.ADVANCED).toEqual([{ id: 'checkout', status: 'OK', verb: 'implement branch' }]);
  });

  test('next now declares that it can write, and --advance is a flag it publishes', () => {
    const spec = buildRegistry().get('implement', 'next');

    expect(spec.sideEffect).toBe('write');
    expect(spec.inputSchema.properties.advance).toEqual({ type: 'boolean' });
    expect(spec.outputSchema.properties.ADVANCED).toBeDefined();
  });
});

describe('derivation steps are folded into next', () => {
  test('a fresh TRD returns args, env, team, branch and resume as context and the first mutating step as the action', () => {
    const fx = repo();
    const before = { head: git(fx, ['rev-parse', 'HEAD']), status: git(fx, ['status', '--porcelain']) };
    const { envelope } = next(fx);
    expect(Object.keys(envelope.data.CONTEXT).sort()).toEqual(['args', 'branch', 'env', 'resume', 'team']);
    expect(envelope.data.CONTEXT.resume.IS_RESUME).toBe(false);
    expect(envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('create');
    expect(envelope.data.CONTEXT.team.TEAM_ROLES).toBeDefined();
    expect(envelope.data.CONTEXT.env.PR_BACKEND).toBe('gh');
    expect(envelope.data.CONTEXT.args.MAX_PARALLEL).toBe(3);

    // The action is the first step that CHANGES something, never a derivation.
    expect(envelope.data.ACTION).toMatchObject({ id: 'checkout', verb: 'implement branch' });
    expect(['args', 'env', 'team', 'branch', 'resume']).not.toContain(envelope.data.ACTION.id);

    // Reading is all it did: nothing written, nothing created, nothing checked out.
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(before.head);
    expect(git(fx, ['status', '--porcelain'])).toBe(before.status);
    expect(git(fx, ['branch', '--show-current'])).not.toBe(BRANCH);
    expect(fx.tracker.mutations()).toEqual([]);
  });

  test('a derivation that needs the user is returned as it is, and asked again on the next call', () => {
    const fx = repo({ remote: AZURE_REMOTE });
    const interactive = { globals: ['--run-id', 'r1'] };
    const trdBefore = fs.readFileSync(path.join(fx.root, TRD_PATH), 'utf8');

    const first = next(fx, [], interactive);
    const second = next(fx, [], interactive);
    for (const { envelope, exitCode } of [first, second]) {
      expect(exitCode).toBe(4);
      expect(envelope.status).toBe('NEEDS_CHOICE');
      expect(envelope.data.CHOICE.id).toBe('pr_backend');
      expect(envelope.data.CHOICE.flag).toBe('--pr-backend');
      expect(envelope.next).toBeNull();
    }
    expect(JSON.stringify(second.envelope)).toBe(JSON.stringify(first.envelope));

    // Nothing was remembered: the TRD is untouched, and answering the flag moves the run on.
    expect(fs.readFileSync(path.join(fx.root, TRD_PATH), 'utf8')).toBe(trdBefore);
    const answered = next(fx, ['--pr-backend', 'manual'], interactive);
    expect(answered.envelope.data.CHOICE.id).not.toBe('pr_backend');
  });

  test('non-interactive, the same gap is a refusal that names the value to pass', () => {
    const fx = repo({ remote: AZURE_REMOTE });
    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('PR_BACKEND_UNRESOLVED');
  });
});

describe('the audit ledger never loses a record to a concurrent writer', () => {
  const ledgerDir = fx => path.join(fx.root, '.ensemble', 'state', 'engine', 'rc', 'ledger');

  test('eight processes finishing the same verb under one run id leave eight records, and an existing record survives', async () => {
    const fx = repo();
    const dir = ledgerDir(fx);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '0001.json'), 'earlier record\n');

    const script = [
      "const { recordCall } = require(process.argv[1]);",
      'const n = Number(process.argv[3]);',
      "const call = { globals: { runId: 'rc' }, input: { trd: 'same', writer: n }, projectRoot: process.argv[2] };",
      "const wrote = recordCall(call, { status: 'OK', verb: 'implement plan', writer: n });",
      'process.exit(wrote ? 0 : 3);',
    ].join('\n');
    const ledger = path.join(__dirname, '..', 'lib', 'engine', 'ledger.js');
    const exits = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map(
        n =>
          new Promise(resolve => {
            const child = spawn(process.execPath, ['-e', script, ledger, fx.root, String(n)], { stdio: 'ignore' });
            child.on('close', resolve);
          })
      )
    );
    expect(exits).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    const names = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort();
    expect(names).toHaveLength(9);
    expect(fs.readFileSync(path.join(dir, '0001.json'), 'utf8')).toBe('earlier record\n');
    const records = names.slice(1).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    expect(new Set(records.map(record => record.seq)).size).toBe(8);
    expect(new Set(records.map(record => record.output_sha256)).size).toBe(8);
    expect(fs.readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('the audit ledger records, is ignored by git and is never consulted', () => {
  const ledgerDir = fx => path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'ledger');

  test('a verb under --run-id records its step, input hash, output hash and status, and git does not list it', () => {
    const fx = repo();
    const result = run(fx, 'plan');
    const files = fs.readdirSync(ledgerDir(fx));
    expect(files).toHaveLength(1);
    const record = JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), files[0]), 'utf8'));
    const sha = value => crypto.createHash('sha256').update(JSON.stringify(sortKeys(value))).digest('hex');
    expect(record).toMatchObject({
      input_sha256: sha({ trd: TRD_PATH }),
      output_sha256: sha(result.envelope),
      status: 'OK',
      step: 'implement plan',
    });

    // A different call is a different record, with different hashes.
    run(fx, 'plan', ['--plan-only']);
    const records = fs.readdirSync(ledgerDir(fx)).map(name => JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')));
    expect(records).toHaveLength(2);
    expect(records[1].input_sha256).not.toBe(records[0].input_sha256);
    expect(records[1].output_sha256).not.toBe(records[0].output_sha256);

    expect(git(fx, ['status', '--porcelain', '--untracked-files=all'])).not.toContain('.ensemble');
  });

  test('every way a registered verb can end leaves a record: a refused flag, a refused input, a mounted legacy verb', () => {
    const fx = repo();
    const read = () =>
      fs
        .readdirSync(ledgerDir(fx))
        .filter(name => name.endsWith('.json'))
        .sort()
        .map(name => JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')));

    // The parser refuses the flag before any input exists.
    const flag = run(fx, 'plan', ['--no-such-flag']);
    expect(flag.envelope.status).toBe('INVALID_INPUT');
    // The schema refuses the value after the flags were read.
    const value = run(fx, 'plan', ['--max-parallel', '0']);
    expect(value.envelope.status).toBe('INVALID_INPUT');
    // A mounted legacy verb prints its own bytes and reports only an exit code.
    const legacy = runMain(['--run-id', 'r1', 'trd', 'parse', TRD_PATH], makeCtx({ cwd: fx.root, env: fx.env }));
    expect(legacy.exitCode).toBe(0);

    expect(read().map(record => [record.step, record.status])).toEqual([
      ['implement plan', 'INVALID_INPUT'],
      ['implement plan', 'INVALID_INPUT'],
      ['trd parse', 'LEGACY_EXIT_0'],
    ]);
    // The refusal the caller saw is unchanged by having been recorded.
    expect(flag.envelope.error.code).toBeDefined();
    expect(new Set(read().map(record => record.input_sha256)).size).toBe(3);
  });

  test('a refused call is recorded with its status; a call without --run-id records nothing', () => {
    const fx = repo();
    run(fx, 'gate');
    const [name] = fs.readdirSync(ledgerDir(fx));
    expect(JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')).status).toBe('REFUSED');

    const bare = repo();
    run(bare, 'plan', [], { globals: ['--non-interactive'] });
    expect(fs.existsSync(path.join(bare.root, '.ensemble', 'state', 'engine'))).toBe(false);
  });

  test('deleting the ledger does not change next, and a ledger that lies does not either', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');

    const withLedger = next(fx);
    expect(withLedger.envelope.data.ACTION.id).toBe('gate-1');
    expect(fs.readdirSync(ledgerDir(fx)).length).toBeGreaterThan(0);

    // Falsify every record: say each step finished with an unrelated output.
    for (const name of fs.readdirSync(ledgerDir(fx))) {
      fs.writeFileSync(path.join(ledgerDir(fx), name), JSON.stringify({ status: 'OK', step: 'implement close' }));
    }
    const lying = next(fx);
    // `next` writes its own record, so compare what it SAID, which carries no ledger content.
    expect(JSON.stringify(lying.envelope)).toBe(JSON.stringify(withLedger.envelope));

    fs.rmSync(path.join(fx.root, '.ensemble', 'state', 'engine'), { force: true, recursive: true });
    const deleted = next(fx, [], { globals: ['--non-interactive'] });
    expect(JSON.stringify(deleted.envelope)).toBe(JSON.stringify(withLedger.envelope));
  });
});
