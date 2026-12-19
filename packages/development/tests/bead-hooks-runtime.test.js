'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const yaml = require('js-yaml');
const { spawn, spawnSync } = require('child_process');
const bridge = require('../lib/bead-hooks-bridge');
const { runCapability, runCapabilitySync } = require('../lib/toolchain/runner');

let base;
let root;
let storePath;
let adapter;
let opts;
const eventNames = ['bead.created', 'bead.started', 'bead.finished'];
const fixture = path.join(__dirname, 'fixtures/bead-events/tracker.js');

function config(extra = {}) {
  return { version: 1, hooks: { audit: { type: 'shell', command: 'node', args: ['./capture.js'], on_error: 'continue', timeout_ms: 1000 } },
    events: Object.fromEntries(eventNames.map(name => [name, ['audit']])), ...extra };
}
function writeConfig(doc = config(), trust = true) {
  fs.writeFileSync(path.join(root, '.ensemble/hooks.yaml'), yaml.dump(doc));
  if (trust) {
    const api = bridge.core();
    const loaded = api.loadHooksConfig(root);
    expect(loaded.status).toBe('valid');
    api.recordTrust(root, api.computeHooksDigest(root, loaded.config), { storePath });
  }
}
function records() {
  const file = path.join(root, 'observed.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
}

beforeEach(() => {
  const scratch = path.join(os.homedir(), '.omp/factory');
  fs.mkdirSync(scratch, { recursive: true });
  base = fs.mkdtempSync(path.join(scratch, 'bead-runtime-test-'));
  root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, '.ensemble'), { recursive: true });
  storePath = path.join(base, 'home/trusted-hooks.json');
  fs.writeFileSync(path.join(root, 'fake-tracker.json'), JSON.stringify({ a: { id: 'a', title: '[trd:demo:task:A] token=secret-body', status: 'open', description: 'NEVER DELIVER BODY' } }));
  fs.writeFileSync(path.join(root, 'capture.js'), "const fs=require('fs'); const path=require('path'); fs.appendFileSync(path.join(process.env.ENSEMBLE_PROJECT_ROOT,'observed.jsonl'),fs.readFileSync(0,'utf8')+'\\n');\n");
  const run = (op, ...args) => [process.execPath, fixture, root, op, ...args];
  adapter = { adapter: 'fake-events', binaries: [process.execPath], allowlist: [{ bin: process.execPath, sub: [fixture] }], capabilities: {
    'tracker.show': { run: run('show', '${id}') },
    'tracker.list': { run: run('list') },
    'tracker.set-status': { run: run('set', '${id}', '${status}') },
    'tracker.close': { run: run('close', '${id}') },
    'tracker.close-with-reason': { run: run('close', '${id}') },
    'tracker.create': { run: run('create', '${id}', '${title}') },
    'tracker.create-detailed': { run: run('create', '${id}', '${title}') },
    'tracker.update': { run: run('notes', '${id}') },
  } };
  opts = { projectRoot: root, runId: 'run-1', execFileOptions: { cwd: root },
    beadHooks: { trustOptions: { storePath }, warn: jest.fn() } };
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

test('real async and sync runner paths deliver trusted redacted events through the same core runtime', async () => {
  writeConfig();
  const first = await runCapability(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts);
  if (!first.ok) throw new Error(JSON.stringify(first));
  expect(runCapabilitySync(adapter, 'tracker.close-with-reason', { id: 'a' }, opts).ok).toBe(true);
  expect(runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, { ...opts, runId: 'different' }).ok).toBe(true);
  expect(records().map(e => e.event)).toEqual(['bead.started', 'bead.finished']);
  expect(JSON.stringify(records())).not.toContain('secret-body');
  expect(JSON.stringify(records())).not.toContain('NEVER DELIVER BODY');
  expect(opts.beadHooks.warn).not.toHaveBeenCalled();
});

test('create replay and notes update do not manufacture transitions', async () => {
  writeConfig();
  for (const cap of ['tracker.create', 'tracker.create-detailed']) {
    expect((await runCapability(adapter, cap, { id: 'new', title: 'New' }, opts)).ok).toBe(true);
  }
  runCapabilitySync(adapter, 'tracker.update', { id: 'a' }, opts);
  expect(records().map(e => e.event)).toEqual(['bead.created']);
});

test('absent config and command-only config perform only the original tracker call', () => {
  runCapabilitySync(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts);
  writeConfig({ version: 1, hooks: {}, commands: {} });
  runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, opts);
  const calls = fs.readFileSync(path.join(root, 'fake-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  expect(calls.map(c => c.operation)).toEqual(['set', 'close']);
  expect(records()).toEqual([]);
  expect(fs.existsSync(path.join(root, '.ensemble/state/bead-events'))).toBe(false);
});

test('untrusted or changed handler content never runs, and mutation still succeeds', () => {
  writeConfig(config(), false);
  expect(runCapabilitySync(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts).ok).toBe(true);
  writeConfig();
  fs.appendFileSync(path.join(root, 'capture.js'), '// changed\n');
  expect(runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, opts).ok).toBe(true);
  expect(records()).toEqual([]);
  expect(opts.beadHooks.warn).toHaveBeenCalledTimes(2);
});

test('prompt evaluator is mocked, receives the redacted event, and continue:false is only a warning', async () => {
  fs.writeFileSync(path.join(root, 'review.md'), 'Review this event');
  writeConfig(config({ hooks: { review: { type: 'prompt', prompt: './review.md', on_error: 'continue' } }, events: { 'bead.finished': ['review'] } }));
  const selection = bridge.gate(root, opts.beadHooks);
  const evaluator = jest.fn(async () => '{"continue":false,"message":"observation failed"}');
  await bridge.deliver(selection, bridge.core().buildBeadEvent({ event: 'bead.finished', bead_id: 'a', title: 'password=hide', from_status: 'open', to_status: 'closed' }),
    { ...opts.beadHooks, promptEvaluator: evaluator });
  expect(evaluator).toHaveBeenCalledTimes(1);
  expect(evaluator.mock.calls[0][0].eventJson).not.toContain('password=hide');
  expect(opts.beadHooks.warn).toHaveBeenCalledWith(expect.stringContaining('observation failed'));
});

test('failure/refusal and unavailable close fallback only emit for the successful real close', () => {
  writeConfig();
  delete adapter.capabilities['tracker.close-with-reason'];
  expect(runCapabilitySync(adapter, 'tracker.close-with-reason', { id: 'a' }, opts).ok).toBe(false);
  expect(runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, opts).ok).toBe(true);
  expect(records().map(e => e.event)).toEqual(['bead.finished']);
});

test.each([
  ['exit', 'process.exit(7)', 1000],
  ['timeout', 'setTimeout(() => {}, 2000)', 20],
])('a real shell handler %s cannot change the tracker result', async (_kind, source, timeout) => {
  writeConfig(config({ hooks: { audit: { type: 'shell', command: 'node', args: ['-e', source], on_error: 'continue', timeout_ms: timeout } } }));
  const result = await runCapability(adapter, 'tracker.close', { id: 'a' }, opts);
  expect(result.ok).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(root, 'fake-tracker.json'), 'utf8')).a.status).toBe('closed');
  expect(opts.beadHooks.warn).toHaveBeenCalled();
  runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, opts);
  expect(opts.beadHooks.warn).toHaveBeenCalledTimes(1);
});

test('trust is rechecked after mutation and before starting any handler', async () => {
  writeConfig();
  const selection = bridge.gate(root, opts.beadHooks);
  fs.appendFileSync(path.join(root, 'capture.js'), '// changed during mutation\n');
  const runners = { shell: jest.fn(), prompt: jest.fn() };
  await bridge.deliver(selection, { event: 'bead.finished' }, { ...opts.beadHooks, runners });
  expect(runners.shell).not.toHaveBeenCalled();
  expect(runners.prompt).not.toHaveBeenCalled();
});

test.each([false, true])('piped yes is refused without creating or altering the trust store (existing=%s)', existing => {
  writeConfig(config(), false);
  const home = path.join(base, 'isolated-home');
  fs.mkdirSync(home);
  const cli = path.join(__dirname, '../lib/bead-hooks-dispatch-cli.js');
  const command = input => spawnSync(process.execPath, [cli, 'trust', root], {
    input, env: { ...process.env, HOME: home }, encoding: 'utf8', timeout: 3000,
  });
  const target = path.join(home, '.ensemble/trusted-hooks.json');
  const original = JSON.stringify({ version: 1, projects: { unrelated: { digest: 'sha256:unchanged', trusted_at: '2026-12-15T00:00:00.000Z' } } });
  if (existing) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, original);
  }
  const refused = command('yes\n');
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('Trust needs an interactive terminal to confirm; nothing was recorded.');
  if (existing) expect(fs.readFileSync(target, 'utf8')).toBe(original);
  else expect(fs.existsSync(target)).toBe(false);
  expect(fs.existsSync(path.join(root, '.ensemble/trusted-hooks.json'))).toBe(false);
});

test.each(['yes', 'no', 'YES', ''])('terminal confirmation %j records trust only for literal yes', async answer => {
  writeConfig(config(), false);
  const confirm = jest.fn(async () => answer);
  const stdout = { write: jest.fn() };
  const stderr = { write: jest.fn() };
  const { trust } = require('../lib/bead-hooks-dispatch-cli');
  const status = await trust(root, { stdin: { isTTY: true }, stdout, stderr, confirm, trustOptions: { storePath } });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(status).toBe(answer === 'yes' ? 0 : 1);
  expect(fs.existsSync(storePath)).toBe(answer === 'yes');
  expect(bridge.gate(root, opts.beadHooks) !== null).toBe(answer === 'yes');
  expect(fs.existsSync(path.join(root, '.ensemble/trusted-hooks.json'))).toBe(false);
});

test('a non-terminal cannot reach an injected confirmation callback', async () => {
  writeConfig(config(), false);
  const confirm = jest.fn(async () => 'yes');
  const { trust } = require('../lib/bead-hooks-dispatch-cli');
  const status = await trust(root, { stdin: { isTTY: false }, stdout: { write: jest.fn() }, stderr: { write: jest.fn() }, confirm, trustOptions: { storePath } });
  expect(status).toBe(1);
  expect(confirm).not.toHaveBeenCalled();
  expect(fs.existsSync(storePath)).toBe(false);
});

test('terminal trust is invalidated when referenced content changes during confirmation', async () => {
  writeConfig(config(), false);
  const { trust } = require('../lib/bead-hooks-dispatch-cli');
  const confirm = async () => {
    fs.appendFileSync(path.join(root, 'capture.js'), '// changed while confirmation was open\n');
    return 'yes';
  };
  expect(await trust(root, { stdin: { isTTY: true }, stdout: { write: jest.fn() }, stderr: { write: jest.fn() }, confirm, trustOptions: { storePath } })).toBe(0);
  expect(bridge.gate(root, opts.beadHooks)).toBeNull();
});

test.each(['absent', 'invalid'])('terminal trust refuses %s configuration before confirmation', async kind => {
  if (kind === 'invalid') writeConfig({ version: 99, hooks: {}, events: {} }, false);
  const confirm = jest.fn(async () => 'yes');
  const { trust } = require('../lib/bead-hooks-dispatch-cli');
  const stderr = { write: jest.fn() };
  expect(await trust(root, { stdin: { isTTY: true }, stdout: { write: jest.fn() }, stderr, confirm, trustOptions: { storePath } })).toBe(1);
  expect(stderr.write).toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  expect(fs.existsSync(storePath)).toBe(false);
});

test.each([
  ['Pi', '../../pi/vendor/lib/toolchain/runner'],
  ['Codex', '../../codex/.codex/skills/vendor/lib/toolchain/runner'],
  ['OpenCode', 'generate'],
  ['full skills', '../../skills/ensemble/packages/development/lib/toolchain/runner'],
  ['full plugin', '../../full/lib/toolchain/runner'],
])('%s generated install has a runnable observer, core runtime, and synchronous dispatch bridge', (_name, runnerPath) => {
  writeConfig();
  if (runnerPath === 'generate') {
    const { vendorToolchainLibrary } = require('../../../scripts/lib/toolchain-vendor');
    const vendorRoot = path.join(base, 'opencode/.opencode/skill/vendor');
    vendorToolchainLibrary({ sourceRoot: path.join(__dirname, '../../..'), vendorRoot, packageName: 'fake-opencode-vendor' });
    expect(JSON.parse(fs.readFileSync(path.join(vendorRoot, 'package.json'), 'utf8')).dependencies).toMatchObject({ 'js-yaml': '^4.1.0', ajv: '^8.12.0' });
    // Resolve the declared dependencies from the local install, without a network/npm installation in this fixture.
    fs.symlinkSync(path.join(__dirname, '../../../node_modules'), path.join(vendorRoot, 'node_modules'));
    runnerPath = path.join(vendorRoot, 'lib/toolchain/runner');
  }
  const installed = require(runnerPath);
  expect(installed.runCapabilitySync(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts).ok).toBe(true);
  expect(records().map(e => e.event)).toEqual(['bead.started']);
  expect(opts.beadHooks.warn).not.toHaveBeenCalled();
  const home = path.join(base, 'installed-cli-home');
  fs.mkdirSync(home);
  const cli = path.join(path.dirname(require.resolve(runnerPath)), '../bead-hooks-dispatch-cli.js');
  const refused = spawnSync(process.execPath, [cli, 'trust', root], {
    input: 'yes\n', env: { ...process.env, HOME: home }, encoding: 'utf8', timeout: 3000,
  });
  expect({ status: refused.status, error: refused.error }).toEqual({ status: 1, error: undefined });
  expect(refused.stderr).toContain('Trust needs an interactive terminal to confirm; nothing was recorded.');
  expect(fs.existsSync(path.join(home, '.ensemble/trusted-hooks.json'))).toBe(false);
});

test('a damaged optional runtime warns and preserves the original mutation result', () => {
  writeConfig();
  const { vendorToolchainLibrary } = require('../../../scripts/lib/toolchain-vendor');
  const vendorRoot = path.join(base, 'damaged-install');
  vendorToolchainLibrary({ sourceRoot: path.join(__dirname, '../../..'), vendorRoot, packageName: 'fake-damaged-vendor' });
  fs.symlinkSync(path.join(__dirname, '../../../node_modules'), path.join(vendorRoot, 'node_modules'));
  fs.rmSync(path.join(vendorRoot, 'lib/bead-hooks-runtime/agent-core/src/lifecycle-hooks/index.js'));
  const installed = require(path.join(vendorRoot, 'lib/toolchain/runner'));
  expect(installed.runCapabilitySync(adapter, 'tracker.close', { id: 'a' }, opts).ok).toBe(true);
  expect(records()).toEqual([]);
  expect(opts.beadHooks.warn).toHaveBeenCalledWith(expect.stringContaining('observation runtime unavailable'));
});

test('independent processes coordinate a concurrent claim and deliver once', async () => {
  writeConfig();
  const file = path.join(root, 'worker.json');
  fs.writeFileSync(file, JSON.stringify({ adapter, opts }));
  const worker = path.join(__dirname, 'fixtures/bead-events/worker.js');
  await Promise.all([1, 2].map(() => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0 || !JSON.parse(stdout).ok || stderr) reject(new Error(stderr || stdout));
      else resolve();
    });
  })));
  expect(records().map(e => e.event)).toEqual(['bead.started']);
}, 15000);
