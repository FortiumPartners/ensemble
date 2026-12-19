'use strict';

/**
 * Removing a sandbox a run left read-only.
 *
 * The engine's review step freezes its snapshot (`dr-xr-xr-x` directories, `-r--r--r--` files) on purpose. `fs.rmSync(root, { recursive })`
 * cannot unlink entries from such a directory and fails as ENOTEMPTY, and called from a `finally` that exception replaced the return of a
 * run that had already finished: the harness recorded `runner error: ENOTEMPTY` and charged the $5 reservation instead of the run's
 * verdict (the dev side of the main-vs-dev eval comparison: 2 of 3 `fix-issue` and 4 of 5 `implement-trd-tasks` runs).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { removeTree, removeTreeQuietly } = require('../lib/sandbox');

const SCRATCH = path.join(os.homedir(), '.omp', 'trd-skills-eval', 'jest-cleanup');
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

let seq = 0;
const sub = (...parts) => path.join(SCRATCH, ...parts);

/** Opens every directory under `target` so the afterEach can delete what a failed assertion left frozen. */
function thaw(target) {
  let st;
  try { st = fs.lstatSync(target); } catch { return; }
  if (!st.isDirectory()) return;
  fs.chmodSync(target, 0o700);
  for (const name of fs.readdirSync(target)) thaw(path.join(target, name));
}

function frozenTree(root) {
  fs.mkdirSync(path.join(root, 'snapshot', 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'snapshot', 'test'), { recursive: true });
  fs.writeFileSync(path.join(root, 'snapshot', 'src', 'index.js'), 'x\n');
  fs.writeFileSync(path.join(root, 'snapshot', 'test', 'a.test.js'), 'y\n');
  fs.writeFileSync(path.join(root, 'live.txt'), 'z\n');
  for (const file of ['snapshot/src/index.js', 'snapshot/test/a.test.js']) fs.chmodSync(path.join(root, file), 0o444);
  for (const dir of ['snapshot/src', 'snapshot/test', 'snapshot']) fs.chmodSync(path.join(root, dir), 0o555);
}

beforeEach(() => { thaw(SCRATCH); fs.rmSync(SCRATCH, { recursive: true, force: true }); fs.mkdirSync(SCRATCH, { recursive: true }); seq += 1; });
afterAll(() => { thaw(SCRATCH); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

describe('removeTree', () => {
  test('removes a tree whose directories are read-only (what fs.rmSync alone cannot)', () => {
    const root = sub(`frozen-${seq}`);
    frozenTree(root);
    // the premise: the plain recursive removal does fail on this tree (skipped as root, who ignores the mode bits)
    if (!isRoot) expect(() => fs.rmSync(root, { recursive: true, force: true })).toThrow(/ENOTEMPTY|EACCES|EPERM/);

    removeTree(root);

    expect(fs.existsSync(root)).toBe(false);
  });

  test('removes an ordinary tree and a path that is already gone', () => {
    const root = sub(`plain-${seq}`);
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a', 'b', 'f'), 'x');

    removeTree(root);
    expect(fs.existsSync(root)).toBe(false);
    expect(() => removeTree(root)).not.toThrow();
  });

  test('does not follow a symlink out of the tree: the target keeps its mode and contents', () => {
    const outside = sub(`outside-${seq}`);
    fs.mkdirSync(path.join(outside, 'inner'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'inner', 'keep.txt'), 'keep');
    fs.chmodSync(path.join(outside, 'inner'), 0o555);
    const root = sub(`linked-${seq}`);
    frozenTree(root);
    try {
      fs.symlinkSync(outside, path.join(root, 'out-link'), 'dir');
    } catch {
      return; // a platform that refuses symlinks cannot build this layout
    }

    removeTree(root);

    expect(fs.existsSync(root)).toBe(false);
    expect(fs.readFileSync(path.join(outside, 'inner', 'keep.txt'), 'utf8')).toBe('keep');
    expect((fs.statSync(path.join(outside, 'inner')).mode & 0o777).toString(8)).toBe('555'); // never chmod'ed through the link
  });

  test.each([
    ['the filesystem root', '/'],
    ['a one-level path', '/tmp'],
    ['the home directory', os.homedir()],
    ['a relative path', 'relative/dir'],
    ['an empty string', ''],
  ])('refuses %s', (_label, target) => {
    expect(() => removeTree(target)).toThrow(/refusing to remove/);
  });
});

describe('removeTreeQuietly', () => {
  test('reports true and says nothing when the tree is removed', () => {
    const root = sub(`quiet-${seq}`);
    frozenTree(root);
    const warnings = [];

    expect(removeTreeQuietly(root, (m) => warnings.push(m))).toBe(true);
    expect(warnings).toEqual([]);
    expect(fs.existsSync(root)).toBe(false);
  });

  (isRoot ? test.skip : test)('never throws when it cannot remove: it warns, names the path and leaves it', () => {
    // B sits in a read-only parent A: unlinking B needs A's write bit, which nothing here restores
    const parent = sub(`parent-${seq}`);
    const child = path.join(parent, 'child');
    fs.mkdirSync(child, { recursive: true });
    fs.writeFileSync(path.join(child, 'f'), 'x');
    fs.chmodSync(parent, 0o555);
    const warnings = [];

    let result;
    expect(() => { result = removeTreeQuietly(child, (m) => warnings.push(m)); }).not.toThrow();

    expect(result).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(child);
    expect(warnings[0]).toMatch(/left in place/);
    expect(fs.existsSync(path.join(child, 'f'))).toBe(false); // the contents went; only the directory the parent guards stayed
  });

  test('refuses an unsafe target without throwing, so a finally block can call it blind', () => {
    const warnings = [];

    expect(removeTreeQuietly('/', (m) => warnings.push(m))).toBe(false);
    expect(warnings[0]).toMatch(/refusing to remove/);
  });
});
