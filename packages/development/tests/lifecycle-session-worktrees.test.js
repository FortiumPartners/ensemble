'use strict';

/**
 * TRD-003-TEST: worktree locations end to end (AC-003-1..3).
 * Uses a real temporary git repository with a linked worktree and a temporary home, both under tests/fixtures.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const loc = require('../lib/lifecycle-session-locations');
const us = require('../lib/lifecycle-usage-sources');

const enc = p => p.replace(/[^A-Za-z0-9]/g, '-');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let base, repo, wt, home, projects;

function writeSession(dirName, id, tokens) {
  const dir = path.join(projects, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({
    timestamp: '2026-01-01T00:00:00.000Z',
    requestId: `req-${id}`,
    message: { id: `msg-${id}`, model: 'claude-sonnet-4-5', usage: { input_tokens: tokens, output_tokens: 1 } }
  });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), line + '\n');
}

function generate(opts) {
  const { locations, notes } = loc.resolveSessionLocations({ root: repo, home, ...opts });
  const result = loc.readLocations(locations, dir => us.readUsage({ runtime: 'claude', sessionDir: dir }));
  return { locations, notes, result };
}

beforeAll(() => {
  const fixtures = path.join(__dirname, 'fixtures');
  fs.mkdirSync(fixtures, { recursive: true });
  base = fs.realpathSync(fs.mkdtempSync(path.join(fixtures, '.tmp-session-worktrees-')));
  repo = path.join(base, 'proj');
  wt = path.join(base, 'proj.wt-1');
  home = path.join(base, 'home');
  projects = path.join(home, '.claude', 'projects');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'wt-branch', wt);
  fs.mkdirSync(projects, { recursive: true });
});

afterAll(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe('worktree locations with a real repository', () => {
  test('worktree counted: usage recorded for the worktree directory is found from the main root', () => {
    writeSession(enc(wt), 'wtsession', 1000);
    const { locations, result } = generate();
    expect(locations.map(l => l.dir)).toEqual([path.join(projects, enc(repo)), path.join(projects, enc(wt))]);
    expect(result.ok).toBe(true);
    expect(result.records.reduce((n, r) => n + r.inputTokens, 0)).toBe(1000);
  });

  test('lookalike ignored: another project with a similar name is never counted', () => {
    writeSession(enc(repo) + '-2', 'other', 555555);
    writeSession(enc(wt) + '-copy', 'other2', 777777);
    const { result } = generate();
    expect(result.ok).toBe(true);
    expect(result.records.map(r => r.inputTokens)).toEqual([1000]);
  });

  test('none found: unknown, and the reason names the number of locations checked', () => {
    const emptyHome = path.join(base, 'empty-home');
    fs.mkdirSync(emptyHome);
    const { locations, result } = generate({ home: emptyHome });
    expect(locations).toHaveLength(2);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('no session records found in 2 locations');
    expect(us.priceUsage(result, { ok: true, models: {} }).label).toBe('unknown');
  });
});

describe('resolution limits', () => {
  test('git failing: only the own location is returned and a note says so', () => {
    const { locations, notes } = loc.resolveSessionLocations({ root: repo, home, exec: () => { throw new Error('git missing'); } });
    expect(locations.map(l => l.dir)).toEqual([path.join(projects, enc(repo))]);
    expect(notes.join(' ')).toMatch(/git worktree list failed/);
  });

  test('many worktrees: 25 entries give 21 locations and a note counting the 5 skipped', () => {
    const out = Array.from({ length: 26 }, (_, i) => `worktree ${i === 0 ? repo : `/wt/${i}`}\nHEAD abc\n`).join('\n');
    const { locations, notes } = loc.resolveSessionLocations({ root: repo, home, exec: () => out });
    expect(locations).toHaveLength(21);
    expect(notes.join(' ')).toMatch(/5 more worktrees/);
  });
});
