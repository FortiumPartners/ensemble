'use strict';

/**
 * TRD-008-TEST (#637, AC-006-1, AC-006-2): every runtime bundle can carry out the lifecycle
 * instructions it contains. Claude Code plugin, Pi and Codex are checked from the committed output;
 * OpenCode is generated into a temp directory. Failure cases use temp copies. No network.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkBundle, REQUIRED_TOOLING } = require('./helpers/lifecycle-bundle-check');

const ROOT = path.join(__dirname, '..', '..', '..');
const PACKAGES = path.join(ROOT, 'packages');
const dirs = [];
const tmp = prefix => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); dirs.push(d); return d; };
afterAll(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));

let opencodeOut;
beforeAll(() => {
  opencodeOut = tmp('lcr-bc-opencode-');
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-opencode', 'index.js'), '--output-dir', opencodeOut],
    { cwd: ROOT, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`generate-opencode failed: ${res.stderr || res.stdout}`);
}, 120000);

/** The Claude Code plugin tooling lives in the development package; instructions in its skills. */
function pluginCheck() {
  const dev = path.join(PACKAGES, 'development');
  const r = tmp('lcr-bc-plugin-');
  fs.cpSync(path.join(dev, 'skills'), path.join(r, 'packages', 'development', 'skills'), { recursive: true });
  fs.cpSync(path.join(dev, 'lib'), path.join(r, 'packages', 'development', 'lib'), { recursive: true });
  fs.cpSync(path.join(dev, 'config'), path.join(r, 'packages', 'development', 'config'), { recursive: true });
  return r;
}

describe('every bundle ships what its lifecycle instructions name', () => {
  test('Claude Code plugin passes', () => {
    const r = checkBundle('claude-code', pluginCheck(), { layouts: ['plugin'] });
    expect(r.instructions.length).toBeGreaterThan(0);
    expect(r.message).toBe('');
    expect(r.ok).toBe(true);
  });

  test('Pi passes', () => {
    const r = checkBundle('pi', path.join(PACKAGES, 'pi'), { layouts: ['vendor'] });
    expect(r.instructions.length).toBeGreaterThan(0);
    expect(r.message).toBe('');
    expect(r.ok).toBe(true);
  });

  test('Codex passes', () => {
    const r = checkBundle('codex', path.join(PACKAGES, 'codex', '.codex'), { layouts: ['vendor'] });
    expect(r.instructions.length).toBeGreaterThan(0);
    expect(r.message).toBe('');
    expect(r.ok).toBe(true);
  });

  test('OpenCode passes', () => {
    const r = checkBundle('opencode', opencodeOut, { layouts: ['vendor'] });
    // The OpenCode skills carry the mark text, so the check really had instructions to follow.
    expect(r.instructions.length).toBeGreaterThan(0);
    expect(r.message).toBe('');
    expect(r.ok).toBe(true);
  });
});

describe('a bundle missing something fails and names the bundle and the item', () => {
  const codexCopy = () => {
    const r = tmp('lcr-bc-codex-');
    fs.cpSync(path.join(PACKAGES, 'codex', '.codex'), r, { recursive: true });
    return r;
  };

  // Removes a file from a bundle copy under os.tmpdir() (never the real packages/ tree).
  const removeIn = (root, ...rel) => fs.rmSync(path.join(root, ...rel));

  test('missing tool', () => {
    const r = codexCopy();
    removeIn(r, 'skills', 'vendor', 'lib', 'lifecycle-report-cli.js');
    const res = checkBundle('codex', r);
    expect(res.ok).toBe(false);
    expect(res.missing).toContain('lib/lifecycle-report-cli.js');
    expect(res.message).toContain('codex');
    expect(res.message).toContain('lib/lifecycle-report-cli.js');
  });

  test('missing config', () => {
    const r = codexCopy();
    removeIn(r, 'skills', 'vendor', 'config', 'lifecycle-report.json');
    const res = checkBundle('codex', r);
    expect(res.ok).toBe(false);
    expect(res.missing).toEqual(['config/lifecycle-report.json']);
    expect(res.message).toMatch(/codex.*config\/lifecycle-report\.json/);
  });

  test('a plugin layout does not satisfy a vendor bundle (lookup uses the bundle\'s own order)', () => {
    const res = checkBundle('codex', pluginCheck(), { layouts: ['vendor'] });
    expect(res.ok).toBe(false);
    expect(res.missing).toEqual(REQUIRED_TOOLING);
  });
});
