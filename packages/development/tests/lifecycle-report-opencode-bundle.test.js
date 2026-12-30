'use strict';

/**
 * TRD-007-TEST (#637, AC-005-3): the generated OpenCode bundle is consistent about the lifecycle
 * report. Either it carries no lifecycle instructions, or every command they name is shipped
 * beside them; and no instruction promises a report or mark whose tool is absent.
 * Generates into a temp directory; no network.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkBundle, findLifecycleInstructions, findShippedTooling, REQUIRED_TOOLING } = require('./helpers/lifecycle-bundle-check');

const ROOT = path.join(__dirname, '..', '..', '..');
let outDir;

beforeAll(() => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-opencode-'));
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-opencode', 'index.js'), '--output-dir', outDir],
    { cwd: ROOT, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`generate-opencode failed: ${res.stderr || res.stdout}`);
}, 120000);
afterAll(() => outDir && fs.rmSync(outDir, { recursive: true, force: true }));

describe('OpenCode bundle lifecycle consistency', () => {
  test('consistent: instructions are absent, or every tool they name is shipped beside them', () => {
    const r = checkBundle('opencode', outDir);
    expect(r.missing).toEqual([]);
    expect(r.ok).toBe(true);
    if (r.instructions.length) {
      const shipped = findShippedTooling(outDir).sort();
      expect(shipped).toEqual([...REQUIRED_TOOLING].sort());
    }
  });

  test('no stray failure text: no instruction promises a report or mark when the tool is absent', () => {
    const instructions = findLifecycleInstructions(outDir);
    const shipped = new Set(findShippedTooling(outDir));
    const cliShipped = shipped.has('lib/lifecycle-report-cli.js');
    for (const rel of instructions) {
      const text = fs.readFileSync(path.join(outDir, rel), 'utf8');
      const names = /lifecycle-report-cli\.js|LIFECYCLE_CLI|LIFECYCLE MARK FAILED/.test(text);
      if (names) expect({ file: rel, cliShipped }).toEqual({ file: rel, cliShipped: true });
    }
  });

  test('the check is not vacuous: it flags an instruction with no tooling beside it', () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-opencode-bare-'));
    try {
      fs.writeFileSync(path.join(bare, 'SKILL.md'), 'Run `node $LIFECYCLE_CLI mark` then Step 5b.\n');
      const r = checkBundle('bare', bare);
      expect(r.ok).toBe(false);
      expect(r.missing.length).toBeGreaterThan(0);
    } finally { fs.rmSync(bare, { recursive: true, force: true }); }
  });

  test('the resolution skill has a tier naming where the OpenCode bundle vendors the lifecycle CLI (#686)', () => {
    const shipped = findShippedTooling(outDir);
    expect(shipped).toContain('lib/lifecycle-report-cli.js');
    const skill = fs.readFileSync(path.join(ROOT, 'packages', 'development', 'skills', 'tool-path-resolution', 'SKILL.md'), 'utf8');
    expect(skill).toContain('.opencode/skill/vendor/lib/<file>');
    // The vendor root the generator writes is the one the tier names.
    expect(fs.existsSync(path.join(outDir, '.opencode', 'skill', 'vendor', 'lib', 'lifecycle-report-cli.js'))).toBe(true);
    const copied = path.join(outDir, '.opencode', 'skill', 'tool-path-resolution', 'SKILL.md');
    if (fs.existsSync(copied)) expect(fs.readFileSync(copied, 'utf8')).toContain('.opencode/skill/vendor/lib/<file>');
  });
});
