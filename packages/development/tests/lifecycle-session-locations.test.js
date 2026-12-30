'use strict';

/** TRD-003: worktree-aware session locations. Pure; git is injected, no real git or home directory is read. */

const fs = require('fs');
const path = require('path');
const loc = require('../lib/lifecycle-session-locations');

const HOME = '/home/u';
const ROOT = '/work/proj';
const enc = p => p.replace(/[^A-Za-z0-9]/g, '-');
const projects = path.join(HOME, '.claude', 'projects');
const porcelain = paths => paths.map(p => `worktree ${p}\nHEAD abc\nbranch refs/heads/x\n`).join('\n');
const execOk = paths => () => porcelain(paths);

describe('resolveSessionLocations', () => {
  test('own directory plus one per worktree, exact encoded names', () => {
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: execOk([ROOT, '/work/proj.wt-1', '/other/place/wt 2']) });
    expect(r.locations.map(l => l.dir)).toEqual([
      path.join(projects, enc(ROOT)),
      path.join(projects, enc('/work/proj.wt-1')),
      path.join(projects, enc('/other/place/wt 2'))
    ]);
    expect(r.locations[0].reason).toBe('project root');
    expect(r.locations[1].reason).toBe('git worktree');
    expect(r.notes).toEqual([]);
  });

  test('a lookalike directory is never a candidate', () => {
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: execOk([ROOT]) });
    expect(r.locations.map(l => l.dir)).toEqual([path.join(projects, enc(ROOT))]);
    expect(r.locations.some(l => l.dir === path.join(projects, enc(ROOT + '-2')))).toBe(false);
  });

  test('git failing or absent: only the own location, with a note', () => {
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: () => { throw new Error('ENOENT'); } });
    expect(r.locations).toHaveLength(1);
    expect(r.notes.join(' ')).toMatch(/git worktree list failed/);
    expect(r.notes.join(' ')).not.toMatch(/\/work\/proj/);
  });

  test('worktree path is only encoded: never executed, never read as a path', () => {
    const calls = [];
    const evil = '/x/$(touch pwned);rm -rf';
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: (cmd, args) => { calls.push([cmd, args]); return porcelain([ROOT, evil]); } });
    expect(calls).toEqual([['git', ['-C', ROOT, 'worktree', 'list', '--porcelain']]]);
    expect(r.locations[1].dir).toBe(path.join(projects, enc(evil)));
    expect(path.basename(r.locations[1].dir)).toMatch(/^[A-Za-z0-9-]+$/);
  });

  test('more than 20 worktrees: own + first 20, rest counted in a note', () => {
    const wts = Array.from({ length: 25 }, (_, i) => `/wt/${i}`);
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: execOk([ROOT, ...wts]) });
    expect(r.locations).toHaveLength(21);
    expect(r.notes.join(' ')).toMatch(/5 more worktrees/);
  });

  test('the root listed as a worktree is not duplicated', () => {
    const r = loc.resolveSessionLocations({ root: ROOT, home: HOME, exec: execOk([ROOT, '/wt/a', '/wt/a']) });
    expect(r.locations).toHaveLength(2);
  });
});

describe('existingLocations / noRecordsReason', () => {
  test('reason names the number of candidates', () => {
    expect(loc.noRecordsReason(3)).toBe('no session records found in 3 locations');
    expect(loc.noRecordsReason(1)).toBe('no session records found in 1 locations');
  });

  test('existingLocations keeps only directories that exist', () => {
    const base = fs.mkdtempSync(path.join(__dirname, 'fixtures', '.tmp-session-locations-'));
    try {
      const a = path.join(base, 'a'); fs.mkdirSync(a);
      const r = loc.existingLocations([{ dir: a }, { dir: path.join(base, 'missing') }]);
      expect(r.map(l => l.dir)).toEqual([a]);
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
  });
});

describe('readLocations', () => {
  const mk = () => fs.mkdtempSync(path.join(__dirname, 'fixtures', '.tmp-session-locations-'));

  test('reads only existing candidates, merges records, never opens a lookalike', () => {
    const base = mk();
    try {
      const own = path.join(base, enc(ROOT)); fs.mkdirSync(own);
      const wt = path.join(base, enc('/wt/a')); fs.mkdirSync(wt);
      const lookalike = path.join(base, enc(ROOT) + '-2'); fs.mkdirSync(lookalike);
      const opened = [];
      const readUsage = d => { opened.push(d); return { ok: true, records: [{ from: path.basename(d) }] }; };
      const r = loc.readLocations([{ dir: own }, { dir: wt }, { dir: path.join(base, 'gone') }], readUsage);
      expect(opened).toEqual([own, wt]);
      expect(opened).not.toContain(lookalike);
      expect(r.ok).toBe(true);
      expect(r.records).toHaveLength(2);
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
  });

  test('none exist: unknown with the candidate count, reader never called', () => {
    const base = mk();
    try {
      const readUsage = jest.fn();
      const r = loc.readLocations([{ dir: path.join(base, 'a') }, { dir: path.join(base, 'b') }, { dir: path.join(base, 'c') }], readUsage);
      expect(r).toMatchObject({ ok: false, reason: 'no session records found in 3 locations' });
      expect(readUsage).not.toHaveBeenCalled();
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
  });
});
