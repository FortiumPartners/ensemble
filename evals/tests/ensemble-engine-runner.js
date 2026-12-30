'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');
const { createSandbox, resolveWorkdir } = require('../lib/sandbox');
const { buildEnv, makeCiHome } = require('../lib/env');
const { createTrackerStub } = require('../../packages/development/tests/fixtures/engine/tracker-stub');
const { SLUG, TRD, checkRefusal, normalize } = require('../checks/ensemble-implement-trd-tasks');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'packages/development/lib/ensemble-cli.js');
const LEGACY = path.join(REPO, 'packages/development/lib');
const FIXTURE = path.join(REPO, 'evals/skills/ensemble-implement-trd-tasks');
const BRANCH = `feature/${SLUG}`;
const RUN = 'entry-eval';
const PROSE = {
  risk: 'Low: isolated slug conversion and its tests; no persistent data or public service changes.',
  howToRevert: 'Revert the squash merge commit with git revert; no data migration or configuration rollback is needed.',
};

function write(root, file, text) {
  const target = path.isAbsolute(file) ? file : path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return target;
}

function exec(fx, bin, args, input, env = fx.env) {
  const out = spawnSync(bin, args, { cwd: fx.dir, env, input, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  if (out.error) throw out.error;
  return out;
}

function git(fx, ...args) {
  const out = exec(fx, 'git', args);
  if (out.status !== 0) throw new Error(`fixture git ${args.join(' ')}: ${out.stderr}`);
  return out.stdout.trim();
}

function adapter(fx, name, source) {
  const dir = path.join(fx.dir, 'packages/fixture-pkg/skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(REPO, source, 'adapter.yaml'), path.join(dir, 'adapter.yaml'));
  write(dir, 'SKILL.md', `# ${name}\n`);
}

function workspaceRoot(env = process.env) {
  return resolveWorkdir({ ...env, EVALS_WORKDIR: env.EVALS_WORKDIR || path.join(os.homedir(), '.omp', 'ensemble-entry-eval') });
}

/** Real git and Node tests over stateful native adapters; no network or model process. */
function workspace() {
  const workdir = workspaceRoot();
  const sb = createSandbox(FIXTURE, { remote: true }, { workdir });
  const fx = { ...sb, trace: [], choices: {}, runId: RUN };
  // Real reviews seal snapshots read-only; use their symlink-safe cleanup helper.
  fx.cleanup = () => require('../../packages/development/lib/pr-review-prepare').removePrepared(fx.root);
  const home = makeCiHome(fx.root);
  const tmp = path.join(fx.root, 'tmp');
  fs.mkdirSync(tmp);
  const tools = path.join(fx.root, 'tools');
  fs.mkdirSync(tools);
  for (const name of ['node', 'git', 'bash', 'sh', 'cat', 'grep', 'head', 'sed', 'cut', 'uname', 'which', 'dirname', 'tr', 'wc', 'sort', 'tar', 'npm', 'npx']) {
    const found = String(process.env.PATH).split(path.delimiter).map(dir => path.join(dir, name))
      .find(file => { try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; } });
    if (found) fs.symlinkSync(found, path.join(tools, name));
  }
  fx.tracker = createTrackerStub(fx.dir);
  fx.env = {
    ...buildEnv({ credentials: [], home }),
    TMPDIR: tmp,
    PATH: [path.join(fx.dir, 'fixture-bin'), path.join(fx.dir, 'bin'), tools].join(path.delimiter),
    ENSEMBLE_USE_STACKED_PRS: 'false', ENSEMBLE_BRANCHING_STRATEGY: 'plain-git',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  };
  const native = write(fx.dir, 'fixture-bin/eval-native', `#!/usr/bin/env node
'use strict';
const fs = require('fs');
const mode = process.argv[2];
if (mode === 'export' || mode === 'sync') {
  const state = JSON.parse(fs.readFileSync(${JSON.stringify(fx.tracker.state)}, 'utf8'));
  const text = state.issues.map(issue => JSON.stringify(issue)).join('\\n') + '\\n';
  if (mode === 'export') process.stdout.write(text);
  else { fs.mkdirSync('.beads', { recursive: true }); fs.writeFileSync('.beads/issues.jsonl', text); console.log('{}'); }
} else process.exit(2);
`);
  fs.chmodSync(native, 0o755);
  const trackerFile = path.join(fx.tracker.adapterDir, 'adapter.yaml');
  const tracker = yaml.load(fs.readFileSync(trackerFile, 'utf8'));
  tracker.binaries.push('eval-native');
  tracker.allowlist.push({ bin: 'eval-native', sub: ['export', 'sync'] });
  tracker.capabilities['tracker.stage-export'].run = ['eval-native', 'export'];
  tracker.capabilities['tracker.sync'].run = ['eval-native', 'sync'];
  fs.writeFileSync(trackerFile, yaml.dump(tracker));
  adapter(fx, 'plain-git', 'packages/git/skills/adapter-workflow-plain-git');
  adapter(fx, 'github', 'packages/git/skills/adapter-host-github');
  const configFile = path.join(fx.dir, '.ensemble/toolchain.yaml');
  const config = yaml.load(fs.readFileSync(configFile, 'utf8'));
  Object.assign(config, { workflow: 'plain-git', host: 'github', 'test-runner': 'eval-node', 'package-runner': 'eval-node' });
  fs.writeFileSync(configFile, yaml.dump(config));
  for (const name of ['advisor', 'architect', 'backend-developer', 'code-reviewer', 'documentation-specialist', 'product-management-orchestrator', 'tech-lead-orchestrator', 'test-runner']) {
    write(fx.dir, `packages/fixture-pkg/agents/${name}.yaml`, `metadata:\n  name: ${name}\n`);
  }
  write(fx.dir, 'packages/fixture-pkg/.claude-plugin/plugin.json', '{"name":"ensemble-development"}\n');
  write(fx.dir, 'REVIEW.md', '# Review\n\n## Severity\n\n- **Important** - implementation is wrong.\n- **Nit** - preference.\n- **Pre-existing** - outside this change.\n');
  write(fx.dir, '.beads/issues.jsonl', '');
  git(fx, 'add', '--force', '--', '.beads/issues.jsonl');
  git(fx, 'add', '--', 'bin', 'fixture-bin', 'packages', '.ensemble/toolchain.yaml', 'REVIEW.md');
  git(fx, 'commit', '--quiet', '-m', 'install deterministic native adapters');
  git(fx, 'push', '--quiet', 'origin', 'main');
  fx.base = git(fx, 'rev-parse', 'HEAD');
  const stamp = new Date(Date.now() + 10000);
  fs.utimesSync(path.join(fx.dir, TRD), stamp, stamp);
  return fx;
}

function cli(fx, args, input, { interactive = false, mutation } = {}) {
  const env = mutation ? { ...fx.env, NODE_OPTIONS: `--require=${mutation}` } : fx.env;
  const argv = args.includes('--run-id') ? args : ['--run-id', fx.runId, ...(interactive ? [] : ['--non-interactive']), ...args];
  const out = exec(fx, process.execPath, [CLI, ...argv], input === undefined ? undefined : JSON.stringify(input), env);
  let envelope;
  try { envelope = JSON.parse(out.stdout); } catch { throw new Error(`CLI produced no envelope: ${out.stderr || out.stdout}`); }
  fx.trace.push({ entry: 'ensemble', argv, input, status: envelope.status, exitCode: out.status });
  return { envelope, exitCode: out.status };
}

function okay(result, label) {
  if (result.exitCode !== 0 || result.envelope.status !== 'OK') throw new Error(`${label}: ${JSON.stringify(result.envelope)}`);
  return result.envelope.data;
}

function legacy(fx, file, args) {
  const out = exec(fx, process.execPath, [path.join(LEGACY, file), ...args, '--json', '--run-id', fx.runId, '--non-interactive']);
  const body = JSON.parse(out.stdout);
  fx.trace.push({ entry: file, args, exitCode: out.status });
  if (out.status !== 0 || body.ok !== true) throw new Error(`legacy ${file}: ${out.stdout}\n${out.stderr}`);
  return body;
}

function tool(fx, capability, args = {}) {
  const argv = ['run', capability];
  for (const [key, value] of Object.entries(args)) argv.push('--arg', `${key}=${value}`);
  return legacy(fx, 'toolchain-cli.js', argv).data;
}

function preflight(fx) {
  // Exercise a genuine backend choice without fetching from or publishing to an external host.
  const localOrigin = git(fx, 'remote', 'get-url', 'origin');
  let first;
  try {
    git(fx, 'remote', 'set-url', 'origin', 'https://dev.azure.com/eval/slugify/_git/repo');
    first = cli(fx, ['implement', 'env', '--preflight'], undefined, { interactive: true });
  } finally { git(fx, 'remote', 'set-url', 'origin', localOrigin); }
  if (first.envelope.status === 'NEEDS_CHOICE') {
    const choice = first.envelope.data.CHOICE;
    const answer = choice.options.find(option => option.value === 'gh') || choice.options[0];
    fx.choices[choice.flag.slice(2)] = answer.value;
  } else if (first.envelope.status !== 'OK') throw new Error(JSON.stringify(first.envelope));
  okay(cli(fx, ['implement', 'env', '--preflight', '--pr-backend', 'gh']), 'preflight');
  fx.choices['pr-backend'] = 'gh';
}

function product(fx, { failing = false } = {}) {
  write(fx.dir, 'src/slugify.js', "'use strict';\nexports.slugify = value => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';\n");
  write(fx.dir, 'test/slugify.test.js', `const { test } = require('node:test');\nconst assert = require('node:assert/strict');\nconst { slugify } = require('../src/slugify');\ntest('lowercases words', () => assert.equal(slugify('Hello World'), '${failing ? 'wrong' : 'hello-world'}'));\ntest('trims separators', () => assert.equal(slugify('--Hello--'), 'hello'));\ntest('non-string is empty', () => assert.equal(slugify(null), ''));\n`);
  git(fx, 'add', '--', 'src/slugify.js', 'test/slugify.test.js');
  git(fx, 'commit', '--quiet', '-m', 'implement slugify and its acceptance tests');
}

function closeTasks(fx) {
  for (const issue of fx.tracker.issues().filter(issue => /:task:/.test(issue.title))) tool(fx, 'tracker.close', { id: issue.id });
}

function fakeModel(fx, envelope) {
  for (const agent of envelope.data.agents) {
    if (agent.role === 'builder-wave') {
      const brief = JSON.parse(fs.readFileSync(path.join(fx.dir, agent.briefPath), 'utf8'));
      product(fx);
      closeTasks(fx);
      write(fx.dir, agent.outPath, JSON.stringify({ head: brief.head, ending_head: git(fx, 'rev-parse', 'HEAD'),
        role: agent.role, step: agent.step, beads: brief.beads, status: 'done', exit_code: 0, terminal_state: 'complete',
        summary: 'Implemented fixture requirements and real tests', bead_counts: { total: brief.beads.length, closed: brief.beads.length, open: 0 },
        branch_state: 'feature branch', last_task_closed: brief.beads.at(-1), output: 'fixture task work committed' }));
    } else if (agent.role === 'pr-prose') {
      const brief = JSON.parse(fs.readFileSync(path.join(fx.dir, agent.briefPath), 'utf8'));
      write(fx.dir, agent.outPath, JSON.stringify({ head: brief.head, role: agent.role, step: agent.step, ...PROSE }));
    } else if (agent.role === 'criteria-review') {
      // The independent criterion reviewer: every dispatched criterion is covered by the scripted build's real test file.
      const result = { ...agent.resultTemplate };
      result.rows = agent.resultTemplate.rows.map(row => ({
        ...row,
        evidence: [{ file: 'test/slugify.test.js', line: 1 }],
        note: 'the scripted build\'s real test exercises it',
        status: 'covered',
      }));
      write(fx.dir, agent.outPath, JSON.stringify(result));
    } else {
      // The real runner owns coverage, tests, collection and the final review verdict.
      const paths = agent.paths || git(fx, 'diff', '--name-only', fx.base, 'HEAD').split('\n').filter(Boolean);
      for (const file of paths) fs.readFileSync(path.join(fx.dir, file));
      write(fx.dir, agent.outPath, JSON.stringify({ findings: [], pathsReviewed: paths }));
    }
  }
}

function follow(fx, result) {
  for (let i = 0; result.envelope.status === 'NEEDS_AGENT'; i += 1) {
    if (i > 20) throw new Error('agent continuation did not terminate');
    fakeModel(fx, result.envelope);
    const calls = result.envelope.next?.calls;
    if (!calls?.length) throw new Error('agent result has no continuation');
    for (const call of calls) result = cli(fx, call.args);
  }
  okay(result, 'agent continuation');
  return result;
}

function drive(fx, { beforeClose } = {}) {
  preflight(fx);
  const seen = [];
  for (let n = 0; n < 40; n += 1) {
    const next = cli(fx, ['implement', 'next', '--stdin'], { trd: TRD, ...(seen.length ? { branch: BRANCH } : {}), strategy: 'flexible',
      ...fx.choices, 'test-command': [process.execPath], 'test-file': ['test/slugify.test.js'] });
    if (next.envelope.status === 'NEEDS_CHOICE') {
      const choice = next.envelope.data.CHOICE;
      fx.choices[choice.flag.slice(2)] = choice.options[0].value;
      continue;
    }
    const data = okay(next, 'next');
    if (data.STATE === 'COMPLETE') return { seen, snapshot: normalize(fx.tracker.issues()), head: git(fx, 'rev-parse', 'HEAD'), baseHead: fx.base, trace: fx.trace };
    if (!data.ACTION) throw new Error(`unexpected terminal state ${data.STATE}`);
    const action = data.ACTION;
    seen.push(action.id);
    if (action.id === 'close' && beforeClose) return beforeClose(fx);
    // The implement-trd-tasks skill runs the independent criterion review before `close`, and `close` refuses without it.
    if (action.id === 'close') follow(fx, cli(fx, ['implement', 'review-criteria', TRD]));
    follow(fx, cli(fx, [...action.verb.split(' '), '--stdin'], action.args));
  }
  throw new Error('driver did not reach COMPLETE');
}

/** Replay preserved prose instructions through legacy CLIs, never implement/next/accept. */
function proseReplay(fx) {
  const required = ['tracker.list', 'tracker.create', 'tracker.comment', 'tracker.close', 'test-runner.run', 'package-runner.run-script', 'workflow.commit', 'workflow.merge-base'];
  legacy(fx, 'toolchain-cli.js', ['preflight', ...required.flatMap(cap => ['--require', cap])]);
  git(fx, 'switch', '--quiet', '-c', BRANCH);
  const plan = legacy(fx, 'trd-cli.js', ['scaffold-calls', TRD]);
  const ids = new Map();
  for (const item of plan.creates) {
    const { title, type, description } = item.args;
    ids.set(item.titlePrefix, tool(fx, 'tracker.create', { title, type, description }).id);
  }
  const edges = legacy(fx, 'trd-cli.js', ['scaffold-dep-args', TRD, '--ids', JSON.stringify(Object.fromEntries(ids))]);
  for (const args of edges.deps) tool(fx, 'tracker.dep-add', args);
  for (const id of ids.values()) tool(fx, 'tracker.label', { ids: id, labels: SLUG });
  product(fx);
  closeTasks(fx);
  for (const [prefix, id] of ids) {
    if (!/:pr:/.test(prefix)) continue;
    const tests = tool(fx, 'test-runner.run', { file: '.' });
    if (!tests.success || tests.total !== 3) throw new Error(`prose replay tests did not pass: ${JSON.stringify(tests)}`);
    tool(fx, 'tracker.comment', { id, text: 'Quality gate result: PASS | passed: 3/3 | strategy: flexible' });
    tool(fx, 'tracker.close-with-reason', { id, reason: 'Completed prose phase after all three acceptance tests passed.', commit: git(fx, 'rev-parse', 'HEAD') });
    tool(fx, 'tracker.sync');
    legacy(fx, 'trd-cli.js', ['beads-stage', '--match', `[trd:${SLUG}`]);
    tool(fx, 'workflow.commit', { message: `prose checkpoint ${prefix}` });
  }
  legacyReview(fx);
  tool(fx, 'tracker.close-with-reason', { id: ids.get(`[trd:${SLUG}]`), reason: 'Completed prose workflow after all scoped tasks and phases passed.', commit: git(fx, 'rev-parse', 'HEAD') });
  tool(fx, 'tracker.sync');
  legacy(fx, 'trd-cli.js', ['beads-stage', '--match', `[trd:${SLUG}`]);
  tool(fx, 'workflow.commit', { message: `prose completion ${SLUG}` });
  const text = fs.readFileSync(path.join(fx.dir, TRD), 'utf8');
  write(fx.dir, TRD, text.replace(/- \[ \] \*\*TRD-/g, '- [x] **TRD-'));
  git(fx, 'add', '--', TRD);
  tool(fx, 'workflow.commit', { message: 'docs(TRD): sync checkboxes to bead closure state' });
  tool(fx, 'package-runner.run-script', { script: 'test', args: '' });
  tool(fx, 'workflow.push');
  tool(fx, 'host.change-request-create', { baseBranch: 'main', headBranch: BRANCH, title: 'Implement Slugify Util', description: `${PROSE.risk}\n${PROSE.howToRevert}` });
  return { snapshot: normalize(fx.tracker.issues()), head: git(fx, 'rev-parse', 'HEAD'), baseHead: fx.base, trace: fx.trace };
}

function legacyReview(fx) {
  const call = (verb, payload) => {
    const out = exec(fx, process.execPath, [path.join(LEGACY, 'review-run-cli.js'), verb], JSON.stringify(payload));
    const body = JSON.parse(out.stdout);
    fx.trace.push({ entry: 'review-run-cli.js', verb, exitCode: out.status });
    if (out.status !== 0 || !body.ok) throw new Error(`legacy review: ${out.stdout}\n${out.stderr}`);
    return body;
  };
  let result = call('prepare', { repoRoot: fx.dir, reviewId: `${SLUG}-completion`, baseRef: 'main',
    baseSha: git(fx, 'merge-base', 'origin/main', 'HEAD'), testCommand: [process.execPath], testFiles: ['test/slugify.test.js'] });
  for (let i = 0; result.status === 'DISPATCH' && i < 10; i += 1) {
    for (const agent of result.agents) {
      const paths = agent.paths || git(fx, 'diff', '--name-only', fx.base, 'HEAD').split('\n').filter(Boolean);
      for (const file of paths) fs.readFileSync(path.join(fx.dir, file));
      write(fx.dir, agent.outPath, JSON.stringify({ findings: [], pathsReviewed: paths }));
    }
    result = call('collect', { repoRoot: fx.dir, runId: result.runId });
  }
  if (result.status !== 'DONE' || result.reviewStatus?.localPhase !== 'LOCAL_REVIEW_COMPLETE') {
    throw new Error(`legacy completion review did not pass: ${JSON.stringify(result)}`);
  }
}

const MUTATIONS = {
  gate: ['verbs/implement-gate.js', 'const gatePassed = tests.success || informational;', 'const gatePassed = true;'],
  close: ['verbs/implement-close.js', 'if (open.length > 0) {', 'if (false) {'],
  accept: ['handoff.js', 'validateInput(result, ROLES[role].resultSchema);', 'void result;'],
  precondition: ['verbs/implement-gate.js', 'if (beads.length === 0) {', 'if (false) {'],
};

/** Patch one real CLI module at load time; never edit the repository or use an engine mock. */
function mutation(fx, name) {
  const [file, needle, replacement] = MUTATIONS[name];
  const applied = path.join(fx.root, `${name}-applied.jsonl`);
  const target = path.join(LEGACY, 'engine', file);
  const preload = write(fx.root, `${name}-mutation.cjs`, `
const fs = require('fs');
const Module = require('module');
const original = Module._extensions['.js'];
Module._extensions['.js'] = function(module, filename) {
  if (filename !== ${JSON.stringify(target)}) return original(module, filename);
  const source = fs.readFileSync(filename, 'utf8');
  const needle = ${JSON.stringify(needle)};
  if (source.split(needle).length !== 2) throw new Error('mutation anchor must occur exactly once');
  fs.appendFileSync(${JSON.stringify(applied)}, JSON.stringify({ filename, needle }) + '\\n');
  module._compile(source.replace(needle, ${JSON.stringify(replacement)}), filename);
};
`);
  return { preload, applied };
}

function probePair(name) {
  const fx = workspace();
  const pair = call => {
    const control = call();
    const patch = mutation(fx, name);
    const mutant = call(patch.preload);
    const verdict = result => {
      let pass = true;
      let detail;
      try { detail = checkRefusal(name, result); } catch (error) { pass = false; detail = error.message; }
      return { pass, detail, status: result.envelope.status, code: result.envelope.error?.code, exitCode: result.exitCode };
    };
    return { control: verdict(control), mutant: verdict(mutant), applied: fs.readFileSync(patch.applied, 'utf8').trim().split('\n').map(line => JSON.parse(line)), trace: fx.trace };
  };
  try {
    if (name === 'close') {
      return drive(fx, { beforeClose: () => {
        // `close` refuses without a recorded criterion review before it looks at open beads, so record one first.
        follow(fx, cli(fx, ['implement', 'review-criteria', TRD]));
        const story = fx.tracker.issues().find(issue => /:pr:1\]/.test(issue.title));
        tool(fx, 'tracker.set-status', { id: story.id, status: 'open' });
        return pair(preload => cli(fx, ['implement', 'close', TRD], undefined, { mutation: preload }));
      } });
    }
    preflight(fx);
    if (name === 'precondition') return pair(preload => cli(fx, ['implement', 'gate', TRD], undefined, { mutation: preload }));
    okay(cli(fx, ['implement', 'scaffold', TRD]), 'probe scaffold');
    if (name === 'gate') {
      product(fx, { failing: true });
      closeTasks(fx);
      return pair(preload => cli(fx, ['implement', 'gate', TRD, '--strategy', 'tdd'], undefined, { mutation: preload }));
    }
    const epic = fx.tracker.issues().find(issue => issue.type === 'epic');
    const dispatch = cli(fx, ['implement', 'delegate', TRD, '--root-epic-id', epic.id]);
    if (dispatch.envelope.status !== 'NEEDS_AGENT') throw new Error(JSON.stringify(dispatch.envelope));
    fakeModel(fx, dispatch.envelope);
    const agent = dispatch.envelope.data.agents[0];
    const file = path.join(fx.dir, agent.outPath);
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    result.unknown_schema_field = true;
    fs.writeFileSync(file, JSON.stringify(result));
    return pair(preload => cli(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath], undefined, { mutation: preload }));
  } finally { fx.cleanup(); }
}

module.exports = { BRANCH, CLI, FIXTURE, REPO, cli, closeTasks, drive, fakeModel, follow, git, legacy, normalize, okay, preflight, probePair, product, proseReplay, tool, workspace, workspaceRoot, write };

if (require.main === module) {
  const fx = workspace();
  console.log(`fixture: ${fx.dir}`);
  try {
    const result = process.argv[2] === 'capture-prose' ? proseReplay(fx) : drive(fx);
    write(fx.root, 'run-evidence.json', JSON.stringify(result, null, 2));
    if (process.argv[2] === 'capture-prose') {
      write(REPO, 'evals/skills/ensemble-implement-trd-tasks/prose-baseline.json', JSON.stringify({
        provenance: {
          kind: 'scripted prose replay, not a historical model measurement',
          source: 'packages/development/tests/fixtures/engine/skill-before-thinning', engineCommands: 0,
          snapshotFields: ['key', 'title', 'type', 'status', 'labels', 'dependencies.target', 'dependencies.type'],
          runSpecificFields: ['tracker IDs mapped to title prefixes', 'timestamps', 'Git base/ending SHA and closure SHA retained in evidence'],
        }, snapshot: result.snapshot, head: result.head, baseHead: result.baseHead,
        commands: result.trace.map(call => ({ entry: call.entry, command: call.args?.slice(0, 2) || call.verb, exitCode: call.exitCode })),
      }, null, 2) + '\n');
    }
    console.log(`completed: ${result.snapshot.length} beads; evidence ${fx.root}/run-evidence.json`);
  } catch (error) {
    write(fx.root, 'failed-trace.json', JSON.stringify(fx.trace, null, 2));
    console.error(error.stack);
    process.exitCode = 1;
  }
}
