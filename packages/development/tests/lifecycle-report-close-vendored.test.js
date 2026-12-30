'use strict';
// TRD-008-TEST: the vendored and skills copies of the lifecycle report close
// path equal their sources (compared by sha256), and the versions agree.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const repo = path.resolve(__dirname, '..', '..', '..');
const devLib = path.join(repo, 'packages', 'development', 'lib');
const piLib = path.join(repo, 'packages', 'pi', 'vendor', 'lib');
const skillsLib = path.join(repo, 'packages', 'skills', 'ensemble', 'packages', 'development', 'lib');

const FILES = [
  'lifecycle-report.js',
  'lifecycle-report-cli.js',
  'engine/lifecycle-report-step.js',
  'engine/verbs/implement-close.js',
  'engine/messages.js',
];

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

describe('lifecycle report close path: generated copies match sources', () => {
  test.each(FILES)('source exists: %s', (rel) => {
    expect(fs.existsSync(path.join(devLib, rel))).toBe(true);
  });

  test.each(FILES)('vendored Pi copy equals source: %s', (rel) => {
    expect(sha(path.join(piLib, rel))).toBe(sha(path.join(devLib, rel)));
  });

  test.each(FILES)('skills copy equals source: %s', (rel) => {
    expect(sha(path.join(skillsLib, rel))).toBe(sha(path.join(devLib, rel)));
  });

  test('development package.json, plugin.json and marketplace entries agree', () => {
    const read = (rel) => JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
    const v = read('packages/development/package.json').version;
    expect(read('packages/development/.claude-plugin/plugin.json').version).toBe(v);
    for (const m of ['marketplace.json', '.claude-plugin/marketplace.json']) {
      const entry = read(m).plugins.find((p) => p.name === 'ensemble-development');
      expect(entry && entry.version).toBe(v);
    }
  });
});
