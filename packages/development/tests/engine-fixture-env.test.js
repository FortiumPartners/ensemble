/**
 * The environment a fixture hands a child process: what the child may reach, and what it may not.
 * A fixture that opened up a whole host directory would let a real `git-town`, `br` or `kata` into
 * a scenario, and the scenario would then pass or fail on this host instead of on the code.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { initRepo, makeRepo } = require('./helpers/engine-repo');

describe('the fixture environment', () => {
  test('the PATH holds only the fixture bin directory and the allowed tools', () => {
    const fx = makeRepo({ files: { 'README.md': 'fixture\n' } });
    const entries = fx.env.PATH.split(path.delimiter);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toBe(fx.binDir);
    expect(entries).not.toContain(path.dirname(process.execPath));
  });

  test('the tools directory holds the allowed tools and no real tracker', () => {
    const fx = makeRepo({ files: { 'README.md': 'fixture\n' } });
    const toolsDir = fx.env.PATH.split(path.delimiter)[1];
    const names = fs.readdirSync(toolsDir);

    expect(names).toEqual(expect.arrayContaining(['git', 'node']));
    expect(names).not.toContain('git-town');
    expect(names).not.toContain('br');
    expect(names).not.toContain('kata');
  });

  test('node still resolves inside the fixture environment', () => {
    const fx = makeRepo({ files: { 'README.md': 'fixture\n' } });

    const out = execFileSync('node', ['--version'], { encoding: 'utf8', env: fx.env });

    expect(out.trim()).toMatch(/^v\d+/);
  });

  // Issue #590: the fixture's branch name followed the machine's `init.defaultBranch`, so a machine configured for
  // `main` started on `main` and a test that creates `main` to exercise the default-branch path failed.
  test.each(['main', 'trunk', 'master'])('the fixture starts on master whatever init.defaultBranch is (%s)', (configured) => {
    const fx = makeRepo({ files: { 'README.md': 'fixture\n' }, init: false });
    fs.writeFileSync(path.join(fx.env.HOME, '.gitconfig'), `[init]\n\tdefaultBranch = ${configured}\n`);

    initRepo(fx);

    const branch = execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: fx.root, env: fx.env, encoding: 'utf8' });
    expect(branch.trim()).toBe('master');
  });
});
