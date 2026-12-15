'use strict';

/**
 * Issue 544: the default `test-runner` adapter ran `node packages/jest/skills/jest/run-test.js`, a path
 * that exists only in this repository. Run from a project, in an installed plugin, Node exited 1 with no
 * output and the gate reported a JSON parse failure. The adapter now runs the `run-framework.js` it ships
 * (`${ADAPTER_DIR}`), which finds the runner script for the framework in either layout.
 *
 * Layouts built here, under ~/.omp/ensemble-adapter-test-runner-test/ (never the system temp directory):
 *   installed  <root>/skills/adapter-test-runner-default and <root>/skills/<framework>/run-test.*
 *   repository <root>/development/skills/adapter-test-runner-default and <root>/<framework>/skills/<framework>/run-test.*
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { spawnSync } = require('child_process');

const { runCapabilitySync } = require('../lib/toolchain/runner');

const SHIPPED_DIR = path.join(__dirname, '..', 'skills', 'adapter-test-runner-default');
const SCRATCH_ROOT = path.join(os.homedir(), '.omp', 'ensemble-adapter-test-runner-test');
const manifest = yaml.load(fs.readFileSync(path.join(SHIPPED_DIR, 'adapter.yaml'), 'utf8'));

// Stands in for the shipped jest runner: reports where it ran and what it was given.
const STUB = `require('fs').writeFileSync('ran.json', JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2) }));\nconsole.log(JSON.stringify({ success: true, passed: 1, failed: 0, total: 1, duration: 1, failures: [] }));\n`;

function mkScratch(label) {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, `${label}-`));
}
afterAll(() => fs.rmSync(SCRATCH_ROOT, { recursive: true, force: true }));

function copyAdapter(to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(SHIPPED_DIR)) fs.copyFileSync(path.join(SHIPPED_DIR, name), path.join(to, name));
}

function layout(kind, spaces = false) {
  // Windows installs live under `C:\\Users\\Some One\\...`, and the plugin cache can sit under a directory with a space.
  const root = spaces ? path.join(mkScratch(kind), 'tool root with spaces') : mkScratch(kind);
  const adapterDir = kind === 'installed'
    ? path.join(root, 'skills', 'adapter-test-runner-default')
    : path.join(root, 'development', 'skills', 'adapter-test-runner-default');
  const jestDir = kind === 'installed' ? path.join(root, 'skills', 'jest') : path.join(root, 'jest', 'skills', 'jest');
  copyAdapter(adapterDir);
  fs.mkdirSync(jestDir, { recursive: true });
  fs.writeFileSync(path.join(jestDir, 'run-test.js'), STUB);
  const project = path.join(root, 'consumer-project');
  fs.mkdirSync(project);
  return { root, adapterDir, project };
}

const run = (adapterDir, project, args) => runCapabilitySync(manifest, 'test-runner.run', args, { adapterDir, execFileOptions: { cwd: project } });

describe.each([
  ['installed', false],
  ['repository', false],
  ['installed', true],
  ['repository', true]
])('the default test-runner adapter in the %s layout (path with spaces: %s)', (kind, spaces) => {
  test('runs the framework runner from the project directory, not from a project-relative packages/ path', () => {
    const { adapterDir, project } = layout(kind, spaces);
    expect(adapterDir.includes(' ')).toBe(spaces);
    expect(fs.existsSync(path.join(project, 'packages'))).toBe(false);
    const result = run(adapterDir, project, { file: '.', framework: 'jest' });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ success: true, passed: 1 });
    const ran = JSON.parse(fs.readFileSync(path.join(project, 'ran.json'), 'utf8'));
    expect(fs.realpathSync(ran.cwd)).toBe(fs.realpathSync(project));
    expect(ran.argv).toEqual(['--file', '.']);
  });

  test('the default (no framework given) is jest', () => {
    const { adapterDir, project } = layout(kind, spaces);
    const result = run(adapterDir, project, { file: '.' });
    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(project, 'ran.json'))).toBe(true);
  });
});

describe('the allowlist stays exact when the adapter path has spaces', () => {
  test('a different script in the same directory is still refused', () => {
    const { adapterDir, project } = layout('installed', true);
    const tampered = JSON.parse(JSON.stringify(manifest));
    tampered.capabilities['test-runner.run'].run = ['node', '${ADAPTER_DIR}/other.js', 'jest'];
    fs.writeFileSync(path.join(adapterDir, 'other.js'), 'process.exit(0);\n');
    const result = runCapabilitySync(tampered, 'test-runner.run', { file: '.' }, { adapterDir, execFileOptions: { cwd: project } });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('NOT_ALLOWED');
  });

  test('the first half of a spaced path, as two arguments, is not the allowed script', () => {
    const { adapterDir, project } = layout('installed', true);
    const [head, ...tail] = `${adapterDir.split(path.sep).join('/')}/run-framework.js`.split(' ');
    const tampered = JSON.parse(JSON.stringify(manifest));
    tampered.capabilities['test-runner.run'].run = ['node', head, tail.join(' '), 'jest'];
    const result = runCapabilitySync(tampered, 'test-runner.run', { file: '.' }, { adapterDir, execFileOptions: { cwd: project } });
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('NOT_ALLOWED');
  });
});

describe('a missing runner script', () => {
  test('is named in the error, not reported as a JSON parse failure', () => {
    const { adapterDir, project, root } = layout('installed');
    fs.rmSync(path.join(root, 'skills', 'jest'), { recursive: true });
    const direct = spawnSync(process.execPath, [path.join(adapterDir, 'run-framework.js'), 'jest', '--file', '.'], { cwd: project, encoding: 'utf8' });
    expect(direct.status).toBe(2);
    expect(direct.stderr).toMatch(/jest/);
    expect(direct.stderr).toMatch(/run-test\.js/);
    const result = run(adapterDir, project, { file: '.', framework: 'jest' });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/Unexpected end of JSON input/);
  });

  test('an unknown framework is refused by name', () => {
    const { adapterDir, project } = layout('installed');
    const direct = spawnSync(process.execPath, [path.join(adapterDir, 'run-framework.js'), 'mocha'], { cwd: project, encoding: 'utf8' });
    expect(direct.status).toBe(2);
    expect(direct.stderr).toMatch(/mocha/);
  });
});

describe('the shipped manifest', () => {
  test('names no project-relative packages/ script path', () => {
    expect(JSON.stringify(manifest)).not.toMatch(/"packages\/[a-z]+\/skills/);
  });
});
