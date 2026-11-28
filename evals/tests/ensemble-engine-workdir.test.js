'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const runner = require('./ensemble-engine-runner');

const originalWorkdir = process.env.EVALS_WORKDIR;
afterEach(() => {
  jest.restoreAllMocks();
  if (originalWorkdir === undefined) delete process.env.EVALS_WORKDIR;
  else process.env.EVALS_WORKDIR = originalWorkdir;
});

test.each([
  ['/private/tmp/engine-eval', /temp directory/],
  [runner.REPO, /outside the repository/],
  [path.join(runner.REPO, 'scratch'), /outside the repository/],
])('workspace refuses %s before any fixture mutation', (root, message) => {
  process.env.EVALS_WORKDIR = root;
  const mkdir = jest.spyOn(fs, 'mkdirSync').mockImplementation(() => { throw new Error('unexpected mutation'); });
  expect(() => runner.workspace()).toThrow(message);
  expect(mkdir).not.toHaveBeenCalled();
});

test('a persistent-looking symlink to temporary storage is refused before mutation', () => {
  const alias = path.join(os.homedir(), '.omp', 'virtual-engine-temp-link');
  const realpath = fs.realpathSync;
  jest.spyOn(fs, 'realpathSync').mockImplementation(file => file === alias ? '/private/tmp' : realpath(file));
  const mkdir = jest.spyOn(fs, 'mkdirSync').mockImplementation(() => { throw new Error('unexpected mutation'); });
  process.env.EVALS_WORKDIR = alias;
  expect(() => runner.workspace()).toThrow(/temp directory/);
  expect(mkdir).not.toHaveBeenCalled();
});

test('the task default and an explicit persistent root pass read-only validation', () => {
  const root = path.join(os.homedir(), '.omp', 'engine-safe-fixtures');
  expect(runner.workspaceRoot({ EVALS_WORKDIR: root })).toBe(root);
  expect(runner.workspaceRoot({})).toBe(path.join(os.homedir(), '.omp', 'ensemble-entry-eval'));
});

test.each([false, true])('fixture runs all three real tests (failing=%s)', failing => {
  const fx = runner.workspace();
  try {
    runner.product(fx, { failing });
    expect(runner.tool(fx, 'test-runner.run', { file: '.' })).toMatchObject({
      success: !failing, total: 3, passed: failing ? 2 : 3, failed: failing ? 1 : 0,
    });
    const script = spawnSync('sh', ['scripts/test.sh'], { cwd: fx.dir, env: fx.env, encoding: 'utf8' });
    expect(script.status).toBe(failing ? 1 : 0);
    expect(script.stdout).toMatch(/^# tests 3$/m);
    expect(script.stdout).toMatch(new RegExp(`^# fail ${failing ? 1 : 0}$`, 'm'));
  } finally { fx.cleanup(); }
});
