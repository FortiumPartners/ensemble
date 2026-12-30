'use strict';

/**
 * A lib that reads `<__dirname>/../config/<file>` only works from a bundle if that file sits at
 * `<bundle>/config/<file>` beside the bundled lib. This checks every such lib in this package
 * against each generated bundle that carries it: the skills install bundle and the Pi vendor bundle.
 */

const fs = require('fs');
const path = require('path');

const PKG = path.join(__dirname, '..');
const PACKAGES = path.join(PKG, '..');
const LIB = path.join(PKG, 'lib');
const CONFIG_REF = /path\.join\(__dirname,\s*'\.\.',\s*'config',\s*'([^']+)'\)/g;

const needs = [];
for (const f of fs.readdirSync(LIB).filter(x => x.endsWith('.js'))) {
  const text = fs.readFileSync(path.join(LIB, f), 'utf8');
  for (const m of text.matchAll(CONFIG_REF)) needs.push({ lib: f, config: m[1] });
}

const BUNDLES = [
  { name: 'skills install bundle', libDir: path.join(PACKAGES, 'skills', 'ensemble', 'packages', 'development', 'lib') },
  { name: 'Pi vendor bundle', libDir: path.join(PACKAGES, 'pi', 'vendor', 'lib') },
];

test('the package has libs that read a config file (so this check is not vacuous)', () => {
  expect(needs.map(n => n.lib)).toEqual(expect.arrayContaining(['lifecycle-report.js', 'lifecycle-usage-sources.js']));
});

describe.each(BUNDLES)('$name', ({ libDir }) => {
  test.each(needs)('carries $config beside $lib', ({ lib, config }) => {
    expect(fs.existsSync(path.join(libDir, lib))).toBe(true);
    const bundled = path.join(libDir, '..', 'config', config);
    expect(fs.existsSync(bundled)).toBe(true);
    expect(fs.readFileSync(bundled)).toEqual(fs.readFileSync(path.join(PKG, 'config', config)));
  });
});
