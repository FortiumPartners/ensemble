'use strict';

/**
 * TRD-004-TEST: the configuration directory setting end to end (AC-004-1..4).
 * Real temporary directories under tests/fixtures; resolve then read through the real Claude Code reader.
 */

const fs = require('fs');
const path = require('path');
const loc = require('../lib/lifecycle-session-locations');
const us = require('../lib/lifecycle-usage-sources');

const enc = p => p.replace(/[^A-Za-z0-9]/g, '-');
const noGit = () => { throw new Error('no git'); };

let base, root, home, cfg;

function writeSession(claudeDir, id, tokens) {
  const dir = path.join(claudeDir, 'projects', enc(root));
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({
    timestamp: '2026-01-01T00:00:00.000Z',
    requestId: `req-${id}`,
    message: { id: `msg-${id}`, model: 'claude-sonnet-4-5', usage: { input_tokens: tokens, output_tokens: 1 } }
  });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), line + '\n');
}

function generate(env) {
  const resolved = loc.resolveSessionLocations({ root, home, exec: noGit, env });
  return { resolved, read: loc.readResolved(resolved, dir => us.readUsage({ runtime: 'claude', sessionDir: dir })) };
}
const total = r => r.records.reduce((n, x) => n + x.inputTokens, 0);

beforeEach(() => {
  const fixtures = path.join(__dirname, 'fixtures');
  fs.mkdirSync(fixtures, { recursive: true });
  base = fs.realpathSync(fs.mkdtempSync(path.join(fixtures, '.tmp-session-configdir-')));
  root = path.join(base, 'proj');
  home = path.join(base, 'home');
  cfg = path.join(base, 'cfg');
  fs.mkdirSync(root);
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe('configuration directory setting', () => {
  test('override used: usage under the named directory is counted, the default is not read', () => {
    writeSession(cfg, 'a', 700);
    writeSession(path.join(home, '.claude'), 'd', 5);
    const { read } = generate({ CLAUDE_CONFIG_DIR: cfg });
    expect(read.ok).toBe(true);
    expect(total(read)).toBe(700);
  });

  test('default: with the setting unset or empty the default location is used', () => {
    writeSession(path.join(home, '.claude'), 'd', 300);
    for (const env of [{}, { CLAUDE_CONFIG_DIR: '' }]) {
      const { read } = generate(env);
      expect(read.ok).toBe(true);
      expect(total(read)).toBe(300);
    }
  });

  test('unusable no fallback: missing directory is not-read naming the setting; default records are not counted', () => {
    writeSession(path.join(home, '.claude'), 'd', 300);
    const { read } = generate({ CLAUDE_CONFIG_DIR: path.join(base, 'missing') });
    expect(read.ok).toBe(false);
    expect(read.status).toBe('not-read');
    expect(read.reason).toContain('configuration directory not usable');
    expect(read.reason).toContain('CLAUDE_CONFIG_DIR');
    expect(read.records).toBeUndefined();
  });

  test('unusable: a file named as the directory is also not-read, not a fallback', () => {
    writeSession(path.join(home, '.claude'), 'd', 300);
    fs.writeFileSync(cfg, 'x');
    const { read } = generate({ CLAUDE_CONFIG_DIR: cfg });
    expect(read).toMatchObject({ ok: false, status: 'not-read' });
  });

  test.each([['relative/path'], ['/abs\0nul']])('invalid %j: refused, no path built, value not echoed', v => {
    writeSession(path.join(home, '.claude'), 'd', 300);
    const { resolved, read } = generate({ CLAUDE_CONFIG_DIR: v });
    expect(resolved).toMatchObject({ ok: false, code: 'INVALID_INPUT', setting: 'CLAUDE_CONFIG_DIR' });
    expect(resolved.locations).toEqual([]);
    expect(resolved.message).not.toContain(v);
    expect(read).toMatchObject({ ok: false, status: 'invalid', code: 'INVALID_INPUT' });
    expect(read.reason).toContain('CLAUDE_CONFIG_DIR');
  });
});
