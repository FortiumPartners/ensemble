'use strict';

/**
 * #658 (PRD-2026-7c3d91e5): `ensemble review snapshot` -- the commit the local review reads.
 *
 * Every scenario drives the real entry point against a real git repository. What the verb must
 * keep from the prose it replaced (`ensemble-fix-issue` Step 4.2): the real index, working tree
 * and branches are never touched, the synthetic commit has HEAD as its sole parent and a fixed
 * identity and date so the same tree gives the same SHA, and an unchanged tree reuses HEAD.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { spec, IDENTITY } = require('../lib/engine/verbs/review-snapshot');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./helpers/engine-run');
const { makeRepo } = require('./helpers/engine-repo');

jest.setTimeout(60000);

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();
}

const snapshot = fx => runMain(['review', 'snapshot'], makeCtx({ cwd: fx.root, env: fx.env }));

/** A repo whose default branch `main` exists locally and whose HEAD is one commit past it. */
function repo() {
  const fx = makeRepo({ files: { 'README.md': 'widget\n' } });
  git(fx, ['branch', '-M', 'main']);
  git(fx, ['switch', '--quiet', '-c', 'work']);
  fs.writeFileSync(path.join(fx.root, 'feature.js'), 'module.exports = 1;\n');
  git(fx, ['add', '--', 'feature.js']);
  git(fx, ['commit', '--quiet', '-m', 'feature']);
  return fx;
}

describe('review snapshot', () => {
  test('a clean tree reuses HEAD and reports the merge base and default branch', () => {
    const fx = repo();
    const out = snapshot(fx);
    expect(out.exitCode).toBe(0);
    expectMatchesOutputSchema(spec, out.envelope);
    const data = out.envelope.data;
    expect(data.SYNTHETIC).toBe(false);
    expect(data.SNAPSHOT_HEAD).toBe(git(fx, ['rev-parse', 'HEAD']));
    expect(data.HEAD_SHA).toBe(data.SNAPSHOT_HEAD);
    expect(data.REVIEWED_TREE_SHA).toBe(git(fx, ['rev-parse', 'HEAD^{tree}']));
    expect(data.DEFAULT_BRANCH).toBe('main');
    expect(data.BASE_SHA).toBe(git(fx, ['rev-parse', 'main']));
  });

  test('a dirty tree with an untracked file gets a one-parent commit with the fixed identity', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, 'feature.js'), 'module.exports = 2;\n');
    fs.writeFileSync(path.join(fx.root, 'untracked.js'), 'module.exports = 3;\n');
    const head = git(fx, ['rev-parse', 'HEAD']);
    const data = snapshot(fx).envelope.data;
    expect(data.SYNTHETIC).toBe(true);
    expect(data.SNAPSHOT_HEAD).not.toBe(head);
    expect(git(fx, ['rev-list', '--parents', '-n', '1', data.SNAPSHOT_HEAD])).toBe(`${data.SNAPSHOT_HEAD} ${head}`);
    expect(git(fx, ['log', '-1', '--format=%an <%ae> %aI|%cn <%ce> %cI', data.SNAPSHOT_HEAD])).toBe(
      `${IDENTITY.name} <${IDENTITY.email}> 2000-01-01T00:00:00Z|${IDENTITY.name} <${IDENTITY.email}> 2000-01-01T00:00:00Z`
    );
    expect(git(fx, ['rev-parse', `${data.SNAPSHOT_HEAD}^{tree}`])).toBe(data.REVIEWED_TREE_SHA);
    expect(git(fx, ['show', `${data.SNAPSHOT_HEAD}:untracked.js`])).toBe('module.exports = 3;');
    expect(git(fx, ['show', `${data.SNAPSHOT_HEAD}:feature.js`])).toBe('module.exports = 2;');
  });

  test('the real index, working tree, branches and stash are left exactly as they were', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, 'feature.js'), 'changed\n');
    fs.writeFileSync(path.join(fx.root, 'untracked.js'), 'new\n');
    const before = {
      branches: git(fx, ['branch', '--format=%(refname) %(objectname)']),
      head: git(fx, ['rev-parse', 'HEAD']),
      stash: git(fx, ['stash', 'list']),
      status: git(fx, ['status', '--porcelain=v1']),
    };
    snapshot(fx);
    expect(git(fx, ['branch', '--format=%(refname) %(objectname)'])).toBe(before.branches);
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(before.head);
    expect(git(fx, ['stash', 'list'])).toBe(before.stash);
    expect(git(fx, ['status', '--porcelain=v1'])).toBe(before.status);
    expect(fs.readdirSync(path.join(fx.root, '.git')).filter(n => n.startsWith('ensemble-snapshot-index'))).toEqual([]);
  });

  test('a second run on the same tree returns the same answer (idempotent)', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, 'untracked.js'), 'new\n');
    const first = snapshot(fx).envelope.data;
    const second = snapshot(fx).envelope.data;
    expect(second).toEqual(first);
  });

  test('a change after the first snapshot gives a different snapshot (the post-fix re-resolve)', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, 'untracked.js'), 'one\n');
    const first = snapshot(fx).envelope.data;
    fs.writeFileSync(path.join(fx.root, 'untracked.js'), 'two\n');
    const second = snapshot(fx).envelope.data;
    expect(second.SNAPSHOT_HEAD).not.toBe(first.SNAPSHOT_HEAD);
    expect(second.REVIEWED_TREE_SHA).not.toBe(first.REVIEWED_TREE_SHA);
  });

  test('a file git ignores is not part of the snapshot', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, '.gitignore'), 'secret.txt\n');
    git(fx, ['add', '--', '.gitignore']);
    git(fx, ['commit', '--quiet', '-m', 'ignore']);
    fs.writeFileSync(path.join(fx.root, 'secret.txt'), 'x\n');
    const data = snapshot(fx).envelope.data;
    expect(data.SYNTHETIC).toBe(false);
  });

  test('run from a subdirectory the snapshot still holds the whole working tree', () => {
    const fx = repo();
    const sub = path.join(fx.root, 'pkg', 'inner');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(fx.root, 'feature.js'), 'module.exports = 2;\n');
    fs.writeFileSync(path.join(fx.root, 'top-untracked.js'), 'module.exports = 3;\n');
    fs.writeFileSync(path.join(sub, 'inner.js'), 'module.exports = 4;\n');
    const fromRoot = snapshot(fx).envelope.data;
    const fromSub = runMain(['review', 'snapshot'], makeCtx({ cwd: sub, env: fx.env })).envelope.data;
    expect(fromSub.SYNTHETIC).toBe(true);
    expect(fromSub.REVIEWED_TREE_SHA).toBe(fromRoot.REVIEWED_TREE_SHA);
    expect(fromSub.SNAPSHOT_HEAD).toBe(fromRoot.SNAPSHOT_HEAD);
    const files = git(fx, ['ls-tree', '-r', '--name-only', fromSub.SNAPSHOT_HEAD]).split('\n');
    expect(files).toEqual(expect.arrayContaining(['feature.js', 'top-untracked.js', 'pkg/inner/inner.js']));
  });

  test('no merge base with the default branch is a refusal, not an outage and not a guess', () => {
    const fx = makeRepo({ files: { 'a.txt': 'a\n' } });
    // The default branch must exist, or the verb fails on a missing ref and not on unrelated histories.
    git(fx, ['branch', '-M', 'main']);
    git(fx, ['switch', '--quiet', '--orphan', 'unrelated']);
    fs.writeFileSync(path.join(fx.root, 'b.txt'), 'b\n');
    git(fx, ['add', '--', 'b.txt']);
    git(fx, ['commit', '--quiet', '-m', 'b']);
    git(fx, ['branch', '-m', 'unrelated', 'feature']);
    const out = snapshot(fx);
    expect(out.envelope.status).toBe('REFUSED');
    expect(out.envelope.error.code).toBe('NO_MERGE_BASE');
    expect(out.exitCode).not.toBe(0);
  });

  test('a default branch that does not exist is an outage, not a claim about the history', () => {
    const fx = makeRepo({ files: { 'a.txt': 'a\n' } });
    git(fx, ['branch', '-m', 'master', 'feature']);
    const out = snapshot(fx);
    expect(out.envelope.status).toBe('UNAVAILABLE');
    expect(out.envelope.error.code).toBe('GIT_UNAVAILABLE');
    expect(out.exitCode).toBe(5);
  });
});
