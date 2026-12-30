'use strict';

/**
 * Shared by engine-implement-pr*.test.js (split by describe block so jest runs the parts in parallel): the
 * real-repository fixture for `ensemble implement pr` (a repository on a phase branch with a bare `origin`,
 * stub backend binaries that log every call, a real TRD and tracker stub) and the helpers that read results
 * off git and the call log rather than off the verb's own report. See engine-implement-pr.test.js.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const { buildRegistry } = require('../../lib/ensemble-cli');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./engine-run');
const { fakeGitTown, initRepo, makeRepo, writeToolchainYaml } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

const TRD_PATH = 'docs/TRD/widget-engine.md';
const SLUG = 'widget-engine';
const RUN = 'r1';
const LOGIN = 'octocat';
const PHASE_1_BRANCH = `feature/${SLUG}-phase-1`;
const PHASE_2_BRANCH = `feature/${SLUG}-phase-2`;
const SINGLE_BRANCH = `feature/${SLUG}`;
const TASK = id => `[trd:${SLUG}:task:${id}]`;
const PHASE_1_TASKS = ['TRD-001', 'TRD-001-TEST', 'TRD-002', 'TRD-002-TEST'];
const PROSE = {
  howToRevert: 'Run `git revert` on the merge commit of this pull request; no data or config step is needed.',
  risk: 'Low: the change only adds a storage module that nothing else calls yet.',
};


/** The backend binaries: log every call, and really push when asked to. */
function writeBackendAdapters(fx) {
  const logFile = `${fx.root}-backend-calls.log`;
  const failFile = `${fx.root}-host-fails`;
  fx.backendLog = logFile;
  fx.hostFailFlag = failFile;

  const workflowBin = path.join(fx.binDir, 'fixture-workflow');
  fs.writeFileSync(
    workflowBin,
    [
      '#!/usr/bin/env node',
      "'use strict';",
      "const fs = require('fs');",
      "const { execFileSync } = require('child_process');",
      'const argv = process.argv.slice(2);',
      `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(['workflow', ...argv]) + '\\n');`,
      "const git = args => execFileSync('git', args, { encoding: 'utf8' });",
      "if (argv[0] === 'status') process.exit(0);",
      "if (argv[0] === 'commit') { process.stdout.write(git(['commit', '-m', argv[1]])); process.exit(0); }",
      "if (argv[0] === 'merge-base') { process.stdout.write(git(['merge-base', argv[1], argv[2]]).trim()); process.exit(0); }",
      "if (argv[0] === 'push') { process.stdout.write(git(['push', '-u', 'origin', argv[1]])); process.exit(0); }",
      "if (argv[0] === 'branch-create') { process.stdout.write(git(['switch', '-c', argv[1]])); process.exit(0); }",
      "if (argv[0] === 'propose') { process.stdout.write(JSON.stringify({ id: '11', url: 'https://example.invalid/pull/11' })); process.exit(0); }",
      "process.stderr.write('stub fixture-workflow: unexpected ' + JSON.stringify(argv) + '\\n');",
      'process.exit(1);',
    ].join('\n'),
    { mode: 0o755 }
  );
  fx.ghLoginFile = `${fx.root}-gh-login`;
  fs.writeFileSync(fx.ghLoginFile, `${LOGIN}\n`);
  fs.writeFileSync(
    path.join(fx.binDir, 'gh'),
    [
      '#!/usr/bin/env node',
      "'use strict';",
      "const fs = require('fs');",
      'const argv = process.argv.slice(2);',
      `const loginFile = ${JSON.stringify(fx.ghLoginFile)};`,
      "if (argv.join(' ') !== 'api user --jq .login') {",
      "  process.stderr.write('stub gh: unexpected ' + JSON.stringify(argv) + '\\n');",
      '  process.exit(1);',
      '}',
      "if (!fs.existsSync(loginFile)) { process.stderr.write('You are not logged into any GitHub hosts. Run gh auth login to authenticate.\\n'); process.exit(4); }",
      "process.stdout.write(fs.readFileSync(loginFile, 'utf8'));",
    ].join('\n'),
    { mode: 0o755 }
  );
  const hostBin = path.join(fx.binDir, 'fixture-host');
  fs.writeFileSync(
    hostBin,
    [
      '#!/usr/bin/env node',
      "'use strict';",
      "const fs = require('fs');",
      'const argv = process.argv.slice(2);',
      `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(['host', ...argv]) + '\\n');`,
      `if (fs.existsSync(${JSON.stringify(failFile)})) { process.stderr.write('host is down\\n'); process.exit(1); }`,
      "if (argv[0] === 'create') { process.stdout.write(JSON.stringify({ id: '7', url: 'https://example.invalid/pull/7' })); process.exit(0); }",
      "process.stderr.write('stub fixture-host: unexpected ' + JSON.stringify(argv) + '\\n');",
      'process.exit(1);',
    ].join('\n'),
    { mode: 0o755 }
  );

  const install = (name, category, subs, capabilities, parse) => {
    const dir = path.join(fx.root, 'packages', 'fixture-pkg', 'skills', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'adapter.yaml'),
      yaml.dump({
        adapter: name,
        allowlist: [{ bin: name, sub: subs }],
        binaries: [name],
        capabilities,
        categories: [category],
        contract: { [category]: '1.0' },
        detect: [],
        env: [],
        health: [],
        version: '1.0.0',
        ...(parse || {}),
      })
    );
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `# ${name}\n`);
  };
  const json = { format: 'json', map: { id: '$.id', url: '$.url' } };
  install('fixture-workflow', 'workflow', ['status', 'commit', 'merge-base', 'push', 'branch-create', 'propose'], {
    'workflow.branch-create': { run: ['fixture-workflow', 'branch-create', '${name}'] },
    'workflow.commit': { run: ['fixture-workflow', 'commit', '${message}'] },
    'workflow.merge-base': {
      parse: { format: 'text', map: { sha: '$' } },
      run: ['fixture-workflow', 'merge-base', '${refA}', '${refB}'],
    },
    'workflow.propose': {
      parse: json,
      run: ['fixture-workflow', 'propose', '${headBranch}', '${baseBranch}', '${title}'],
    },
    'workflow.push': { run: ['fixture-workflow', 'push', '${branch}'] },
    'workflow.status': { run: ['fixture-workflow', 'status'] },
  });
  install('fixture-host', 'host', ['create'], {
    'host.change-request-create': {
      parse: json,
      run: ['fixture-host', 'create', '${baseBranch}', '${headBranch}', '${title}', '${description}'],
    },
  });
}

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, encoding: 'utf8', env: fx.env }).trim();
}

/** The argv of every call the tracker stub received, flat, so the test-runner's own calls show. */
function callLog(fx) {
  return fx.tracker.calls().map(argv => argv.join(' '));
}

/** The next stacked branch is only an instruction: not created, HEAD still on the phase branch. */
function expectAppendDeferred(fx, envelope) {
  expect(envelope.data.APPEND).toEqual({
    branch: PHASE_2_BRANCH,
    command: `git switch -c '${PHASE_2_BRANCH}'`,
    performed: false,
  });
  expect(backendCalls(fx).some(call => call[1] === 'branch-create')).toBe(false);
  expect(git(fx, ['branch', '--show-current'])).toBe(PHASE_1_BRANCH);
  expect(envelope.data.NEXT).toContain(`once it exists, run: git switch -c '${PHASE_2_BRANCH}'`);
}

/** Every call the backends received, in order, as `['workflow', 'push', ...]` argv. */
function backendCalls(fx) {
  if (!fs.existsSync(fx.backendLog)) return [];
  return fs
    .readFileSync(fx.backendLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

/** The backend calls that change something outside the repository: push, propose, create. */
function externalCalls(fx) {
  return backendCalls(fx).filter(call => ['push', 'propose', 'create'].includes(call[1]));
}

/** The branches the bare `origin` holds, read off git itself. */
function remoteBranches(fx) {
  const out = execFileSync('git', ['ls-remote', '--heads', fx.origin], { encoding: 'utf8', env: fx.env });
  return out
    .split('\n')
    .filter(Boolean)
    .map(line => line.split('\t')[1].replace('refs/heads/', ''));
}

/**
 * A repository on `branch` with a bare `origin`, a real TRD and tracker, every phase-1 task
 * closed, and the toolchain wired to the fixture adapters.
 */
function prRepo({ branch = PHASE_1_BRANCH, gitTown = false } = {}) {
  const fx = makeRepo({
    files: {
      '.beads/issues.jsonl': '',
      'README.md': 'widget engine\n',
      'package.json': '{"name":"widget-engine","version":"1.0.0"}\n',
      [TRD_PATH]: fixtureTrd({ targetFiles: true }),
    },
    init: false,
  });
  fx.origin = `${fx.root}-origin.git`;
  fs.mkdirSync(fx.origin);
  execFileSync('git', ['init', '--quiet', '--bare', fx.origin], { env: fx.env });
  fx.tracker = createTrackerStub(fx.root, {});
  writeBackendAdapters(fx);
  writeToolchainYaml(
    fx.root,
    `${fs.readFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), 'utf8')}workflow: fixture-workflow\nhost: fixture-host\n`
  );
  initRepo(fx, { gitTownConfigured: gitTown, remote: fx.origin });
  if (gitTown) fakeGitTown(fx.binDir, '14.2.0');
  git(fx, ['branch', '-M', 'main']);
  git(fx, ['push', '--quiet', '-u', 'origin', 'main']);
  git(fx, ['switch', '--quiet', '-c', branch]);
  fs.writeFileSync(path.join(fx.root, 'widget.js'), 'module.exports = {};\n');
  git(fx, ['add', '--', 'widget.js']);
  git(fx, ['commit', '--quiet', '-m', 'add widget']);

  const preflight = runMain(
    ['tool', 'preflight', '--require', 'tracker.list', '--run-id', RUN],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
  expect(preflight.exitCode).toBe(0);
  const plan = JSON.parse(
    execFileSync(
      process.execPath,
      [path.join(__dirname, '..', '..', 'lib', 'trd-cli.js'), 'scaffold-calls', TRD_PATH, '--json'],
      { cwd: fx.root, encoding: 'utf8', env: fx.env }
    )
  );
  fx.ids = fx.tracker.seedFromPlan(plan);
  for (const taskId of PHASE_1_TASKS) fx.tracker.setStatus(fx.ids[TASK(taskId)], 'closed');
  fx.tracker.setTestResult({ failed: 0, passed: 9, success: true, total: 9 });
  // TRD-020: a phase PR follows the phase's recorded gate.
  recordGate(fx, 1);
  return fx;
}

/** The gate's own recorded result on a phase story, as `implement gate` leaves it in stacked mode. */
function recordGate(fx, n) {
  fx.tracker.addComment(fx.ids[`[trd:${SLUG}:phase:${n}]`], 'Quality gate result: PASS | passed: 9/9 | strategy: tdd');
}

/** Run `implement pr`. `extraEnv` carries the backend, branching and stacking choices. */
function runPr(fx, argv, extraEnv = {}) {
  const spec = buildRegistry().get('implement', 'pr');
  const result = runMain(
    ['--run-id', RUN, '--non-interactive', 'implement', 'pr', TRD_PATH, ...argv],
    makeCtx({ cwd: fx.root, env: { ...fx.env, ...extraEnv } })
  );
  if (result.envelope) expectMatchesOutputSchema(spec, result.envelope);
  return result;
}

const STACKED = { ENSEMBLE_BRANCHING_STRATEGY: 'plain-git', ENSEMBLE_USE_STACKED_PRS: 'true' };
const phase1 = ['--phase', '1'];

/** Answer the `pr-prose` hand-off the way the model would, then record it with `implement accept`. */
function supplyProse(fx, handOff, prose = PROSE) {
  const agent = handOff.data.agents[0];
  const result = { head: handOff.data.baseHead, role: 'pr-prose', step: agent.step, ...prose };
  fs.mkdirSync(path.dirname(path.join(fx.root, agent.outPath)), { recursive: true });
  fs.writeFileSync(path.join(fx.root, agent.outPath), JSON.stringify(result));
  const accepted = runMain(
    ['--run-id', RUN, 'implement', 'accept', '--step', agent.step, '--result-file', agent.outPath],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
  expect(accepted.envelope.data.ACCEPTED).toBe(true);
}

/** First run (hand-off), the model's answer, second run: the verb's real outcome. */
function runWithProse(fx, argv, extraEnv, prose) {
  const first = runPr(fx, argv, extraEnv);
  expect(first.envelope.status).toBe('NEEDS_AGENT');
  supplyProse(fx, first.envelope, prose);
  return runPr(fx, argv, extraEnv);
}

module.exports = {
  PHASE_1_BRANCH,
  PHASE_2_BRANCH,
  PROSE,
  RUN,
  SINGLE_BRANCH,
  SLUG,
  STACKED,
  TASK,
  TRD_PATH,
  backendCalls,
  callLog,
  expectAppendDeferred,
  externalCalls,
  git,
  phase1,
  prRepo,
  recordGate,
  remoteBranches,
  runPr,
  runWithProse,
  supplyProse,
};
