'use strict';

/**
 * The Pi bundle must ship the lifecycle report CLI, its lib deps and its config. This is plain JS so
 * the quality gate (root jest, no TypeScript transform) can run it. It checks the committed generated
 * output under packages/pi/vendor and the bundler source list that produces it.
 */

const fs = require('fs');
const path = require('path');

const PACKAGES = path.join(__dirname, '..', '..');
const VENDOR = path.join(PACKAGES, 'pi', 'vendor');
const BUNDLER = path.join(PACKAGES, 'pi', 'src', 'transformers', 'lib-bundler.ts');

const REQUIRED = [
  'lib/lifecycle-report-cli.js',
  'lib/lifecycle-report.js',
  'lib/lifecycle-usage-sources.js',
  'config/lifecycle-report.json',
];

/** Required bundle files that `exists` reports absent under `vendorDir`. */
function missingFromBundle(vendorDir, exists = fs.existsSync) {
  return REQUIRED.filter(f => !exists(path.join(vendorDir, f)));
}

describe('Pi bundle ships the lifecycle report', () => {
  test('the committed vendor output has the CLI, its libs and its config', () => {
    expect(missingFromBundle(VENDOR)).toEqual([]);
  });

  test('the check fails when the bundle omits a file', () => {
    for (const omitted of REQUIRED) {
      const exists = p => p !== path.join('/fake-vendor', omitted);
      expect(missingFromBundle('/fake-vendor', exists)).toEqual([omitted]);
    }
  });

  test('the vendored library loads its phase definitions from vendor/config', () => {
    const lib = require(path.join(VENDOR, 'lib', 'lifecycle-report.js'));
    const r = lib.readPhaseDefinitions();
    expect(r.ok).toBe(true);
    expect(r.phases).toHaveLength(4);
  });

  test('the bundler source seeds the CLI and copies the config to vendor/config', () => {
    const src = fs.readFileSync(BUNDLER, 'utf8');
    const entry = src.match(/const ENTRY_FILES = \[([^\]]*)\]/);
    expect(entry).not.toBeNull();
    expect(entry[1]).toContain("'lifecycle-report-cli.js'");
    expect(src).toContain("src: 'packages/development/config/lifecycle-report.json'");
    expect(src).toContain("dest: 'vendor/config/lifecycle-report.json'");
  });
});
