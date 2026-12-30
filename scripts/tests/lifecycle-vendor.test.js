'use strict';
/** Lifecycle tooling vendoring (#637, TRD-006): unit tests plus the real Codex bundle and skill tier. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { vendorLifecycleTooling } = require('../lib/lifecycle-vendor');

const ROOT = path.resolve(__dirname, '..', '..');

describe('vendorLifecycleTooling', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-vendor-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('vendors the three libs and the config beside them', () => {
    const vendorRoot = path.join(tmp, 'vendor');
    const { files } = vendorLifecycleTooling({ sourceRoot: ROOT, vendorRoot });
    for (const f of ['lib/lifecycle-report-cli.js', 'lib/lifecycle-report.js', 'lib/lifecycle-usage-sources.js', 'lib/lifecycle-session-locations.js', 'config/lifecycle-report.json']) {
      expect(fs.existsSync(path.join(vendorRoot, f))).toBe(true);
    }
    expect(files).toHaveLength(9);
  });

  test('dry run writes nothing', () => {
    const vendorRoot = path.join(tmp, 'vendor');
    const { files } = vendorLifecycleTooling({ sourceRoot: ROOT, vendorRoot, dryRun: true });
    expect(files).toHaveLength(9);
    expect(fs.existsSync(vendorRoot)).toBe(false);
  });

  test('a missing source throws instead of shipping a partial bundle', () => {
    expect(() => vendorLifecycleTooling({ sourceRoot: tmp, vendorRoot: path.join(tmp, 'v') })).toThrow(/missing source/);
  });

  test('the vendored CLI runs from the vendor tree (config resolves beside lib/)', () => {
    const vendorRoot = path.join(tmp, 'vendor');
    vendorLifecycleTooling({ sourceRoot: ROOT, vendorRoot });
    const { execFileSync } = require('child_process');
    const out = (() => { try { return execFileSync('node', [path.join(vendorRoot, 'lib', 'lifecycle-report-cli.js'), '--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return String(e.stdout) + String(e.stderr); } })();
    expect(out).not.toMatch(/Cannot find module/);
  });

  test('every file the vendored CLI and report require or spawn is vendored, and the config is the one beside lib/', () => {
    const vendorRoot = path.join(tmp, 'vendor');
    vendorLifecycleTooling({ sourceRoot: ROOT, vendorRoot });
    const lib = path.join(vendorRoot, 'lib');
    const required = new Set();
    for (const f of ['lifecycle-report-cli.js', 'lifecycle-report.js', 'lifecycle-usage-sources.js', 'lifecycle-session-locations.js', 'run-index-cli.js']) {
      const text = fs.readFileSync(path.join(lib, f), 'utf8');
      for (const m of text.matchAll(/require\('(\.[^']+)'\)/g)) required.add(path.join(lib, m[1]));
    }
    for (const base of required) {
      expect([base, `${base}.js`, path.join(base, 'index.js')].some(c => fs.existsSync(c))).toBe(true);
    }
    // The CLI reads the price list and phase definitions from config/ beside lib/: the file is there and parses.
    expect(() => JSON.parse(fs.readFileSync(path.join(vendorRoot, 'config', 'lifecycle-report.json'), 'utf8'))).not.toThrow();
    // The run lookup spawns run-index-cli.js next to lifecycle-report.js, so it is in the same directory.
    expect(fs.existsSync(path.join(lib, 'run-index-cli.js'))).toBe(true);
  });
});

describe('generated Codex bundle and tool-path-resolution tier', () => {
  test('.codex vendor tree holds the lifecycle tooling', () => {
    const v = path.join(ROOT, 'packages', 'codex', '.codex', 'skills', 'vendor');
    for (const f of ['lib/lifecycle-report-cli.js', 'lib/lifecycle-report.js', 'lib/lifecycle-usage-sources.js', 'lib/lifecycle-session-locations.js', 'config/lifecycle-report.json']) {
      expect(fs.existsSync(path.join(v, f))).toBe(true);
    }
  });

  test('tool-path-resolution names a Codex vendor tier after the Pi tier', () => {
    const md = fs.readFileSync(path.join(ROOT, 'packages', 'development', 'skills', 'tool-path-resolution', 'SKILL.md'), 'utf8');
    const pi = md.indexOf('Pi/OMP vendor bundle');
    const codex = md.indexOf('Codex vendor');
    expect(codex).toBeGreaterThan(pi);
    expect(md).toMatch(/\.codex\/skills\/vendor\/lib\/<file>/);
    expect(md).toMatch(/\$\{CODEX_HOME:-~\/\.codex\}\/skills\/vendor\/lib\/<file>/);
    expect(md).toMatch(/`LIFECYCLE_CLI`.*vendor\/lib\/lifecycle-report-cli\.js/);
  });
});
