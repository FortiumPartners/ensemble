'use strict';

/**
 * TRD-012-TEST (#637, AC-012-1, AC-012-2): repository gates pass.
 * The generated Pi and Codex vendor trees (and the skills bundle) carry byte-identical copies of the
 * lifecycle tooling, and the changed packages' versions agree across package.json,
 * .claude-plugin/plugin.json and the marketplace.json entry. Reads committed files only; no network.
 */

const fs = require('fs');
const path = require('path');
const { LIFECYCLE_LIB_FILES, LIFECYCLE_RUN_INDEX_FILES, LIFECYCLE_CONFIG_FILE } = require('../../../scripts/lib/lifecycle-vendor');

const ROOT = path.join(__dirname, '..', '..', '..');
const PACKAGES = path.join(ROOT, 'packages');
const DEV = path.join(PACKAGES, 'development');

const TARGETS = {
  pi: path.join(PACKAGES, 'pi', 'vendor'),
  codex: path.join(PACKAGES, 'codex', '.codex', 'skills', 'vendor'),
  'skills-bundle': path.join(PACKAGES, 'skills', 'ensemble', 'packages', 'development'),
};

const lifecycleFiles = [
  ...LIFECYCLE_LIB_FILES.map(n => ['lib', n]),
  ['config', LIFECYCLE_CONFIG_FILE],
];

describe('AC-012-1: vendored lifecycle copies match their sources', () => {
  test('the file list covers the CLI and the session-location module', () => {
    const names = lifecycleFiles.map(([, n]) => n);
    expect(names).toEqual(expect.arrayContaining(['lifecycle-report-cli.js', 'lifecycle-session-locations.js', LIFECYCLE_CONFIG_FILE]));
  });

  for (const [runtime, root] of Object.entries(TARGETS)) {
    describe(runtime, () => {
      test.each(lifecycleFiles)('%s/%s is byte-identical to its source', (dir, name) => {
        const src = path.join(DEV, dir, name);
        const copy = path.join(root, dir, name);
        expect(fs.existsSync(src)).toBe(true);
        expect(fs.existsSync(copy)).toBe(true);
        expect(fs.readFileSync(copy).equals(fs.readFileSync(src))).toBe(true);
      });
    });
  }

  describe('codex run-index files the report spawns for Plan time', () => {
    test.each(LIFECYCLE_RUN_INDEX_FILES)('lib/%s is byte-identical to its source', rel => {
      const src = path.join(DEV, 'lib', ...rel.split('/'));
      const copy = path.join(TARGETS.codex, 'lib', ...rel.split('/'));
      expect(fs.existsSync(copy)).toBe(true);
      expect(fs.readFileSync(copy).equals(fs.readFileSync(src))).toBe(true);
    });
  });

  test('a differing copy is detected (the comparison can fail)', () => {
    const os = require('os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-sync-'));
    try {
      // Two files in the temp directory differ by one line: the comparison used above reports them as different.
      const one = path.join(tmp, 'one.js');
      const two = path.join(tmp, 'two.js');
      fs.writeFileSync(one, 'module.exports = 1;\n');
      fs.writeFileSync(two, 'module.exports = 1;\n// drift\n');
      const same = (x, y) => fs.readFileSync(x).equals(fs.readFileSync(y));
      expect(same(one, one)).toBe(true);
      expect(same(one, two)).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('AC-012-2: versions agree across the changed packages', () => {
  const marketplace = JSON.parse(fs.readFileSync(path.join(ROOT, 'marketplace.json'), 'utf8'));
  const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

  test.each(['development', 'full', 'pi', 'codex'])('%s package.json, plugin.json and marketplace entry agree', name => {
    const pkg = readJson(path.join(PACKAGES, name, 'package.json'));
    const plugin = readJson(path.join(PACKAGES, name, '.claude-plugin', 'plugin.json'));
    const entry = marketplace.plugins.find(p => p.name === plugin.name);
    expect(entry).toBeDefined();
    expect(new Set([pkg.version, plugin.version, entry.version]).size).toBe(1);
  });
});
