'use strict';

/** TRD-004: CLAUDE_CONFIG_DIR is honoured and validated. Pure; usability is injected. */

const path = require('path');
const loc = require('../lib/lifecycle-session-locations');

const HOME = '/home/u';
const ROOT = '/work/proj';
const enc = p => p.replace(/[^A-Za-z0-9]/g, '-');
const noGit = () => { throw new Error('no git'); };
const run = (env, usable) => loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: noGit, env, usable });

test('absolute existing directory: records read under its projects/', () => {
  const r = run({ CLAUDE_CONFIG_DIR: '/cfg/claude' }, () => true);
  expect(r.ok).toBe(true);
  expect(r.locations[0].dir).toBe(path.join('/cfg/claude', 'projects', enc(ROOT)));
});

test.each([[{}], [{ CLAUDE_CONFIG_DIR: '' }]])('unset or empty uses ~/.claude/projects', env => {
  const r = run(env, () => { throw new Error('must not be probed'); });
  expect(r.locations[0].dir).toBe(path.join(HOME, '.claude', 'projects', enc(ROOT)));
});

test('missing or unreadable directory: not-read, names the setting, no default fallback', () => {
  const r = run({ CLAUDE_CONFIG_DIR: '/cfg/missing' }, () => false);
  expect(r.locations).toEqual([]);
  const read = loc.readResolved(r, () => { throw new Error('must not read'); });
  expect(read).toMatchObject({ ok: false, status: 'not-read' });
  expect(read.reason).toBe('configuration directory not usable (CLAUDE_CONFIG_DIR)');
});

test.each([['relative/dir'], ['./x'], ['/abs\0nul']])('invalid value %j is refused as INVALID_INPUT', v => {
  const r = run({ CLAUDE_CONFIG_DIR: v }, () => true);
  expect(r).toMatchObject({ ok: false, code: 'INVALID_INPUT', setting: 'CLAUDE_CONFIG_DIR' });
  expect(r.message).toMatch(/CLAUDE_CONFIG_DIR is invalid/);
  expect(r.message).not.toContain(v);
  expect(loc.readResolved(r, () => ({ ok: true, records: [] }))).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
});

test('default usable check: real directory passes, missing and file fail', () => {
  const os = require('os');
  const fs = require('fs');
  const d = fs.mkdtempSync(path.join(os.homedir(), '.omp-cfgtest-'));
  try {
    expect(loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: noGit, env: { CLAUDE_CONFIG_DIR: d } }).unusable).toBeUndefined();
    expect(loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: noGit, env: { CLAUDE_CONFIG_DIR: path.join(d, 'nope') } }).unusable).toBe(loc.CONFIG_UNUSABLE);
  } finally { fs.rmdirSync(d); }
});
