'use strict';

/**
 * TRD-010: the mutation checks that prove the lifecycle report's acceptance checks can fail (REQ-015).
 * The acceptance suite is run against COPIES of the generator in a temp directory, once unmutated (must
 * pass) and once per deliberate break (must fail). The real source files are never written; a hash check
 * proves it. The scenarios that drive this live in tests/lifecycle-report-mutation.test.js (TRD-010-TEST).
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PKG = path.join(__dirname, '..', '..');
const GENERATOR_FILES = ['lib/lifecycle-report.js', 'lib/lifecycle-usage-sources.js', 'lib/lifecycle-session-locations.js', 'lib/lifecycle-report-cli.js', 'config/lifecycle-report.json'];
// The acceptance suite the mutations must trip. The mutation test and the skill-text tests are excluded: they do not exercise the generator.
const SUITE = [
  'lifecycle-report-attribution', 'lifecycle-report-cli', 'lifecycle-report-ledger', 'lifecycle-report-render',
  'lifecycle-report-tag', 'lifecycle-report-time', 'lifecycle-report-usage',
].map(n => `tests/${n}.test.js`);

const MUTATIONS = {
  'removes the Test phase': {
    file: 'lib/lifecycle-report.js',
    from: "const PHASES = ['Plan', 'Implement', 'Test', 'Verification'];",
    to: "const PHASES = ['Plan', 'Implement', 'Verification'];",
  },
  'writes the report under the wrong tag': {
    file: 'lib/lifecycle-report-cli.js',
    from: 'lr.writeReport(root, tag.tag, content)',
    to: "lr.writeReport(root, 'wrong-tag', content)",
  },
  // A measured cost carrying any label other than `measured` must be caught. (`estimated` is no longer a label: cost is measured or unknown.)
  'relabels measured as unmeasured': {
    file: ['lib/lifecycle-report.js', 'lib/lifecycle-usage-sources.js'],
    from: "'measured'",
    to: "'unmeasured'",
    all: true,
  },
  // The global relabel above shows the suite notices a wholesale change; these break ONE phase's figure (#639).
  'shows the Test phase with no usage as a measured zero': {
    file: 'lib/lifecycle-report.js',
    from: 'const cost = usage.ok ? priceFn(mine, input.priceList) : unavailableCost();',
    to: "const cost = usage.ok ? (ph === 'Test' && mine.length === 0 ? { label: 'measured', currency: 'USD', usd: 0 } : priceFn(mine, input.priceList)) : unavailableCost();",
  },
  'attributes Test usage to Implement': {
    file: 'lib/lifecycle-report.js',
    from: '(byPhase[span.phase] = byPhase[span.phase] || []).push(r);',
    to: "(byPhase[span.phase === 'Test' ? 'Implement' : span.phase] = byPhase[span.phase === 'Test' ? 'Implement' : span.phase] || []).push(r);",
  },
};

const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const realHashes = () => Object.fromEntries([...GENERATOR_FILES, ...SUITE].map(f => [f, sha(path.join(PKG, f))]));

const dirs = [];
const cleanup = () => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true }));

/** A temp copy of the generator and its suite; nothing in it is shared with the real tree. */
function makeCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-mutation-'));
  dirs.push(dir);
  for (const f of [...GENERATOR_FILES, ...SUITE]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(PKG, f), path.join(dir, f));
  }
  fs.cpSync(path.join(PKG, 'tests', 'fixtures', 'lifecycle-usage'), path.join(dir, 'tests', 'fixtures', 'lifecycle-usage'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"lcr-mutation-copy"}\n');
  // Resolve third-party modules (js-yaml) from the real install without copying them.
  fs.symlinkSync(path.dirname(path.dirname(require.resolve('js-yaml/package.json'))), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** Apply a mutation to the copy; returns how many files changed (0 means the target text was not found). */
function applyMutation(dir, m) {
  let changed = 0;
  for (const f of [].concat(m.file)) {
    const p = path.join(dir, f);
    const src = fs.readFileSync(p, 'utf8');
    if (!src.includes(m.from)) continue;
    fs.writeFileSync(p, m.all ? src.split(m.from).join(m.to) : src.replace(m.from, m.to));
    changed += 1;
  }
  return changed;
}

function runSuite(dir) {
  const jestBin = require.resolve('jest/bin/jest');
  const r = spawnSync(process.execPath, [jestBin, '--rootDir', dir, '--ci', '--testTimeout', '60000', ...SUITE], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1' },
    timeout: 150000, killSignal: 'SIGKILL', // a hung child must not outlive the test
  });
  if (r.status === null) throw new Error(`mutation suite run did not finish (${r.signal || 'no exit status'})`);
  return { status: r.status, output: `${r.stdout}\n${r.stderr}` };
}

module.exports = { MUTATIONS, realHashes, makeCopy, applyMutation, runSuite, cleanup };
