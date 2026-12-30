'use strict';

/**
 * #658 (PRD-2026-7c3d91e5): `ensemble review snapshot` -- the commit the local review reads.
 *
 * `ensemble-fix-issue` Step 4.2 used to spell this out in prose: resolve the default branch and
 * the merge base, snapshot the working tree (untracked files included, never a stash) through a
 * TEMPORARY index, and use HEAD when the tree is unchanged or else a synthetic one-parent commit
 * with a fixed author, committer and date so the same tree always yields the same SHA. Every
 * step is exact, so the verb does it and the skill reads one JSON object.
 *
 * Nothing the working tree, the real index or any branch holds is touched: the verb writes git
 * objects only. A second run on the same tree returns the same answer and adds no object
 * (idempotent), so a resumed run re-resolves the snapshot after its batch fix by calling it
 * again.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { refused, unavailable } = require('../result');
const { remoteDefaultBranch } = require('../git');
const { MAX_OUTPUT_BYTES } = require('../cli-json');

/** The identity and instant every synthetic snapshot commit carries. */
const IDENTITY = Object.freeze({ date: '2000-01-01T00:00:00Z', email: 'ensemble@localhost', name: 'ensemble' });
const SNAPSHOT_MESSAGE = 'ensemble review snapshot';

class GitFailure extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** git ran and found no common ancestor: an answer the caller acts on. */
class NoMergeBase extends GitFailure {}

function run(call, args, extraEnv = {}) {
  try {
    return execFileSync('git', args, {
      cwd: call.projectRoot,
      encoding: 'utf8',
      env: { ...call.env, ...extraEnv },
      maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    const detail = err && err.stderr ? String(err.stderr).trim() : err && err.message ? err.message : String(err);
    throw new GitFailure(`git ${args.join(' ')} failed: ${detail}`, err && typeof err.status === 'number' ? err.status : null);
  }
}

/**
 * The merge base of HEAD and the default branch, trying the local branch then `origin/`.
 *
 * Only git's own "no common ancestor" answer (exit 1) is a refusal. A ref that does not exist, a
 * corrupt repository (exit 128) or a killed git is an outage, never an answer about the history.
 */
function mergeBase(call, defaultBranch) {
  let unrelated = false;
  for (const ref of [defaultBranch, `origin/${defaultBranch}`]) {
    try {
      run(call, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    } catch (err) {
      if (err instanceof GitFailure && err.status === 1) continue; // the ref is not there: try the next
      throw err;
    }
    try {
      return run(call, ['merge-base', 'HEAD', ref]);
    } catch (err) {
      if (err instanceof GitFailure && err.status === 1) {
        unrelated = true; // git found no common ancestor
        continue;
      }
      throw err;
    }
  }
  if (unrelated) throw new NoMergeBase(`no merge base between HEAD and ${defaultBranch} or origin/${defaultBranch}`);
  throw new GitFailure(`neither ${defaultBranch} nor origin/${defaultBranch} exists to take a merge base with`, null);
}

/**
 * The tree of the working tree including untracked files, built in an index file that does not
 * exist yet, so the real index is never read or written.
 */
function workingTree(call) {
  const gitDir = path.resolve(call.projectRoot, run(call, ['rev-parse', '--git-dir']));
  const indexFile = path.join(gitDir, `ensemble-snapshot-index-${process.pid}`);
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    run(call, ['read-tree', 'HEAD'], env);
    // `:/` is the repository top level: the project root may be a subdirectory, and `.` would leave the rest out.
    run(call, ['add', '-A', '--', ':/'], env);
    return run(call, ['write-tree'], env);
  } finally {
    fs.rmSync(indexFile, { force: true });
  }
}

function handler(call) {
  try {
    const head = run(call, ['rev-parse', 'HEAD']);
    const headTree = run(call, ['rev-parse', 'HEAD^{tree}']);
    const defaultBranch = remoteDefaultBranch(call);
    const baseSha = mergeBase(call, defaultBranch);
    const tree = workingTree(call);
    const synthetic = tree !== headTree;
    const commitEnv = {
      GIT_AUTHOR_DATE: IDENTITY.date,
      GIT_AUTHOR_EMAIL: IDENTITY.email,
      GIT_AUTHOR_NAME: IDENTITY.name,
      GIT_COMMITTER_DATE: IDENTITY.date,
      GIT_COMMITTER_EMAIL: IDENTITY.email,
      GIT_COMMITTER_NAME: IDENTITY.name,
    };
    const snapshotHead = synthetic
      ? run(call, ['commit-tree', tree, '-p', head, '-m', SNAPSHOT_MESSAGE], commitEnv)
      : head;
    return {
      BASE_SHA: baseSha,
      DEFAULT_BRANCH: defaultBranch,
      HEAD_SHA: head,
      REVIEWED_TREE_SHA: tree,
      SNAPSHOT_HEAD: snapshotHead,
      SYNTHETIC: synthetic,
    };
  } catch (err) {
    if (!(err instanceof GitFailure)) throw err;
    // An answer (git found no common ancestor) is the caller's to act on; an outage is not an answer.
    if (err instanceof NoMergeBase) return refused('NO_MERGE_BASE', err.message);
    return unavailable('GIT_UNAVAILABLE', err.message);
  }
}

const spec = {
  exitCodes: [0, 1, 2, 5],
  group: 'review',
  handler,
  inputSchema: { additionalProperties: false, properties: {}, type: 'object' },
  name: 'snapshot',
  outputSchema: {
    additionalProperties: false,
    properties: {
      BASE_SHA: { type: 'string' },
      DEFAULT_BRANCH: { type: 'string' },
      HEAD_SHA: { type: 'string' },
      REVIEWED_TREE_SHA: { type: 'string' },
      SNAPSHOT_HEAD: { type: 'string' },
      SYNTHETIC: { type: 'boolean' },
    },
    required: ['BASE_SHA', 'DEFAULT_BRANCH', 'HEAD_SHA', 'REVIEWED_TREE_SHA', 'SNAPSHOT_HEAD', 'SYNTHETIC'],
    type: 'object',
  },
  policyKeys: [],
  sideEffect: 'write',
  summary: 'snapshot the working tree as the commit a local review reads, with the merge base and default branch',
};

module.exports = { IDENTITY, SNAPSHOT_MESSAGE, handler, spec };
