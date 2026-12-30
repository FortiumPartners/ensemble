'use strict';

/**
 * TRD-009-TEST: what the completion-verification skill's Step 5b WORDS works. The command the skill text specifies is
 * extracted and run against the real CLI on a synthetic pair, and the text's gating sentences are checked.
 *
 * What this does not prove: that anything calls the skill. No command or skill source in this package names
 * `completion-verification`, and a skill is prose an agent chooses to follow, so these tests would pass if the skill were
 * never run. The path that is reached in code is `ensemble implement close`, proven in
 * engine-implement-close-report.test.js (a real close in a real repository writes the report).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL = fs.readFileSync(path.join(__dirname, '..', 'skills', 'completion-verification', 'SKILL.md'), 'utf8');
const CLI_PATH = path.join(__dirname, '..', 'lib', 'lifecycle-report-cli.js');
const TAG = '2026-a3e62a03-demo-feature';

const step5b = SKILL.slice(SKILL.indexOf('### Step 5b'), SKILL.indexOf('### Step 6'));

let root;
let sessionDir;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-5b-'));
  sessionDir = path.join(root, 'sessions');
  fs.mkdirSync(sessionDir);
  for (const [dir, kind] of [['PRD', 'PRD'], ['TRD', 'TRD']]) {
    fs.mkdirSync(path.join(root, 'docs', dir), { recursive: true });
    const fm = kind === 'TRD' ? `---\nprd_reference: docs/PRD/PRD-${TAG}.md\n---\n` : '';
    fs.writeFileSync(path.join(root, 'docs', dir, `${kind}-${TAG}.md`), `${fm}# ${kind}\n`);
  }
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** Run the generate command exactly as Step 5b words it, with the TRD placeholder filled in. */
function runStep5b(trd) {
  const m = step5b.match(/`node "\$LIFECYCLE_CLI" (generate [^`]*)`/);
  expect(m).not.toBeNull(); // Step 5b must word a generate command
  // Execute the command the skill words: substitute the placeholder and split on the single quotes it uses.
  const words = m[1].replace('<TRD_FILE_PATH>', trd).match(/'[^']*'|\S+/g).map(w => w.replace(/^'|'$/g, ''));
  expect(words[0]).toBe('generate');
  expect(words.join(' ')).not.toMatch(/<[A-Z_]+>/); // every placeholder was filled
  const args = words.slice(1);
  const r = spawnSync(process.execPath, [CLI_PATH, 'generate', ...args, '--root', root, '--session-dir', sessionDir], { encoding: 'utf8' });
  return { status: r.status, out: JSON.parse(r.stdout.trim().split('\n').pop()) };
}

describe('TRD-009-TEST: the command Step 5b words runs against the real CLI (not that the skill is invoked)', () => {
  test('COMPLETE path: the command Step 5b words, run against the CLI, writes the report', () => {
    expect(step5b).toMatch(/only when the verdict is COMPLETE/);
    const { status, out } = runStep5b(`docs/TRD/TRD-${TAG}.md`);
    expect(status).toBe(0);
    expect(out.ok).toBe(true);
    expect(fs.existsSync(out.reportPath)).toBe(true);
    expect(path.basename(out.reportPath)).toBe(`${TAG}-lifecycle-report.md`);
    expect(step5b).toMatch(/set `lifecycleReportPath` to `reportPath`/);
  });

  test('INCOMPLETE path: Step 5b is gated on COMPLETE and writes nothing', () => {
    expect(step5b).toMatch(/Runs only when the verdict is COMPLETE; INCOMPLETE writes no lifecycle report/);
    // Step 5 precedes 5b, and 5b precedes the verdict gate of Step 6.
    expect(SKILL.indexOf('### Step 5 ')).toBeLessThan(SKILL.indexOf('### Step 5b'));
    expect(SKILL.indexOf('### Step 5b')).toBeLessThan(SKILL.indexOf('### Step 6'));
    // No sentence says the report is generated or runs on INCOMPLETE, except the one saying it does not.
    const sentences = step5b.split(/(?<=[.!?])\s+|\n+/);
    for (const sentence of sentences.filter(x => /INCOMPLETE/.test(x))) {
      expect(sentence).toMatch(/\b(writes no|no lifecycle report|not)\b/i);
    }
  });

  test('Step 5b puts no value taken from TRD or PRD content on the command line', () => {
    expect(step5b).not.toMatch(/--prd\s*["'<]/);
    expect(step5b).toMatch(/never pass `--prd` or put/);
    expect(step5b).toMatch(/put TRD or PRD text on a command line/);
  });

  test('Verification end mark precedes Step 5b', () => {
    expect(SKILL).toMatch(/--event end` after Step 5, before Step 5b/);
  });

  test('failure text: the failure line and the unchanged verdict are specified, and a failing CLI says so', () => {
    expect(step5b).toMatch(/LIFECYCLE REPORT FAILED: <message>/);
    expect(step5b).toMatch(/verdict is unchanged/);
    expect(step5b).toMatch(/never claims the report\s+exists/);
    expect(step5b).toMatch(/`lifecycleReportPath` is omitted/);
    const { status, out } = runStep5b('docs/TRD/TRD-missing-pair.md');
    expect(status).not.toBe(0);
    expect(out.ok).toBe(false);
    expect(`LIFECYCLE REPORT FAILED: ${out.message}`).toMatch(/^LIFECYCLE REPORT FAILED: \S/);
    expect(fs.existsSync(path.join(root, 'docs', 'reports'))).toBe(false);
  });

  test('return contract carries lifecycleReportPath only when written', () => {
    expect(SKILL).toMatch(/`lifecycleReportPath` only when Step 5b wrote the report/);
    expect(SKILL).toMatch(/<lifecycleReportPath> when present/);
  });
});
