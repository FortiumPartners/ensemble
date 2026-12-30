'use strict';

/**
 * Lifecycle report session locations (TRD-003).
 *
 * resolveSessionLocations returns the Claude Code project directories that can hold a project's usage:
 * the project root's own directory plus one per git worktree of the same repository. Only exact encoded
 * names are returned, so a similarly named directory of another project is never a candidate.
 * Pure and injectable: `exec` runs git (fixed argument vector, never a shell), `home` is a parameter.
 * Worktree paths are only turned into directory names; they are never executed or read as paths.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MAX_WORKTREES = 20;
const GIT_TIMEOUT_MS = 3000;

/** Claude Code names a project's directory by replacing every non-alphanumeric character with '-'. */
function encodeProjectDir(p) {
  return path.resolve(p).replace(/[^A-Za-z0-9]/g, '-');
}

function defaultExec(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024 });
}

function parseWorktrees(out) {
  const paths = [];
  for (const line of String(out).split('\n')) {
    if (line.startsWith('worktree ')) {
      const p = line.slice('worktree '.length).replace(/\r$/, '');
      if (p) paths.push(p);
    }
  }
  return paths;
}

const CONFIG_ENV = 'CLAUDE_CONFIG_DIR';
const CONFIG_UNUSABLE = 'configuration directory not usable';

function defaultUsable(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.X_OK);
    return true;
  } catch (e) { return false; }
}

/**
 * The configuration directory setting: unset or empty means the default; otherwise it must be an absolute
 * path without NUL. Returns {ok:true, dir|null} or {ok:false, code:'INVALID_INPUT', message}. The value is
 * never echoed back (it is user input from outside the project).
 */
function parseConfigDir(env) {
  const v = (env || {})[CONFIG_ENV];
  if (v === undefined || v === null || v === '') return { ok: true, dir: null };
  if (typeof v !== 'string' || v.includes('\0') || !path.isAbsolute(v)) {
    return { ok: false, code: 'INVALID_INPUT', message: `${CONFIG_ENV} is invalid: it must be an absolute directory path` };
  }
  return { ok: true, dir: path.normalize(v) };
}

function resolveSessionLocations(opts) {
  const o = opts || {};
  const root = path.resolve(o.root || process.cwd());
  const home = o.home || require('os').homedir();
  const exec = o.exec || defaultExec;
  const cfg = parseConfigDir(o.env || process.env);
  if (!cfg.ok) {
    return { ok: false, code: cfg.code, message: cfg.message, setting: CONFIG_ENV, locations: [], notes: [] };
  }
  if (cfg.dir && !(o.usable || defaultUsable)(cfg.dir)) {
    // A mistyped setting stays visible: no fallback to the default location.
    return { ok: true, setting: CONFIG_ENV, unusable: CONFIG_UNUSABLE, locations: [], notes: [] };
  }
  const projectsDir = path.join(cfg.dir || path.join(home, '.claude'), 'projects');
  const locations = [{ dir: path.join(projectsDir, encodeProjectDir(root)), reason: 'project root' }];
  const notes = [];
  const base = cfg.dir ? { setting: CONFIG_ENV } : {};
  const seen = new Set([encodeProjectDir(root)]);

  let worktrees;
  try {
    worktrees = parseWorktrees(exec('git', ['-C', root, 'worktree', 'list', '--porcelain']));
  } catch (e) {
    notes.push('git worktree list failed; only the project root location was checked');
    return { ok: true, ...base, locations, notes };
  }
  let skipped = 0;
  let added = 0;
  for (const wt of worktrees) {
    const name = encodeProjectDir(wt);
    if (seen.has(name)) continue;
    if (added >= MAX_WORKTREES) { skipped += 1; continue; }
    seen.add(name);
    added += 1;
    locations.push({ dir: path.join(projectsDir, name), reason: 'git worktree' });
  }
  if (skipped > 0) notes.push(`${skipped} more worktrees were not checked (limit ${MAX_WORKTREES})`);
  return { ok: true, ...base, locations, notes };
}

/** The candidates whose directory exists. */
function existingLocations(locations) {
  return locations.filter(l => {
    try { return fs.statSync(l.dir).isDirectory(); } catch (e) { return false; }
  });
}

function noRecordsReason(n) {
  return `no session records found in ${n} locations`;
}

/**
 * Read every candidate that exists through the injected `readUsage(dir)` (returning {ok, records}) and merge
 * the records. Candidates that do not exist are never opened. When none exist, or none yield records,
 * the result is {ok:false, reason: 'no session records found in N locations'} with N the candidate count.
 */
function readLocations(locations, readUsage) {
  const records = [];
  const failures = [];
  for (const l of existingLocations(locations)) {
    const r = readUsage(l.dir);
    // A loop, not push(...r.records): a large session directory yields enough records to overflow the call stack
    // when spread into one call's arguments ("Maximum call stack size exceeded").
    if (r && r.ok && Array.isArray(r.records)) { for (const rec of r.records) records.push(rec); }
    else if (r && r.reason) failures.push(r.reason);
  }
  if (records.length === 0) {
    return { ok: false, reason: failures[0] || noRecordsReason(locations.length) };
  }
  return { ok: true, records };
}

/**
 * Read a resolveSessionLocations result. An invalid setting is {ok:false, code:'INVALID_INPUT'}; an unusable
 * configuration directory is not-read with its setting named; otherwise as readLocations.
 */
function readResolved(resolved, readUsage) {
  if (!resolved.ok) return { ok: false, status: 'invalid', code: resolved.code, setting: resolved.setting, reason: resolved.message };
  if (resolved.unusable) return { ok: false, status: 'not-read', setting: resolved.setting, reason: `${resolved.unusable} (${resolved.setting})` };
  return readLocations(resolved.locations, readUsage);
}

module.exports = { readResolved, parseConfigDir, CONFIG_ENV, CONFIG_UNUSABLE, readLocations, resolveSessionLocations, existingLocations, noRecordsReason, encodeProjectDir, MAX_WORKTREES };
