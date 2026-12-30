'use strict';

/**
 * TRD-009-TEST (#637, REQ-011; AC-011-1, AC-011-2): the Codex completion and dispatch paths are
 * checked by following the bundle's own instruction text through the entry-point harness, not by
 * calling the lifecycle tool directly. Temp projects only; no network.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  extractLifecycleCommands, lifecycleCliCandidates, followCompletion, createFixtureProject,
  installCodexBundle, runCommand, FAILURE_RE,
} = require('./helpers/lifecycle-bundle-entry');

const CODEX_OUT = path.join(__dirname, '..', '..', 'codex', '.codex');
const TAG = '2026-a3e62a03-demo-feature';
const homes = [];
const runs = [];

function emptyHome() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-entry-home-'));
  homes.push(h);
  return h;
}

afterAll(() => {
  homes.forEach(h => fs.rmSync(h, { recursive: true, force: true }));
  runs.forEach(r => fs.rmSync(r.base, { recursive: true, force: true }));
});

function follow(tag = TAG) {
  const r = followCompletion(CODEX_OUT, { tag, home: emptyHome() });
  runs.push(r);
  return r;
}

describe('Codex entry point (AC-011-1)', () => {
  test('completion: following Step 5b from the bundle produces a report and no failure line', () => {
    const r = follow();
    expect(r.cli).not.toBeNull();
    expect(r.generate.toolingMissing).toBe(false);
    expect(r.generate.failureLine).toBeNull();
    expect(`${r.generate.stdout}${r.generate.stderr}`).not.toMatch(FAILURE_RE);
    expect(r.generate.json && r.generate.json.ok).toBe(true);
    expect(fs.existsSync(r.generate.json.reportPath)).toBe(true);
  });

  test('dispatch: following the bundle mark commands appends ledger lines and no failure line', () => {
    const r = follow();
    expect(r.marks.length).toBeGreaterThan(0);
    const before = 2; // fixture ledger starts with a Implement start/end pair
    for (const m of r.marks) {
      expect(m.toolingMissing).toBe(false);
      expect(m.failureLine).toBeNull();
      expect(m.json && m.json.ok).toBe(true);
    }
    const lines = fs.readFileSync(r.ledger, 'utf8').trim().split('\n');
    expect(lines.length).toBe(before + r.marks.length);
  });
});

describe('reads the bundle text, not a hardcoded command (AC-011-2)', () => {
  test('the commands run are the ones written in the bundle completion-verification skill', () => {
    const r = follow();
    const text = fs.readFileSync(path.join(r.project, '.codex', 'skills', 'completion-verification', 'SKILL.md'), 'utf8');
    const { generate, marks } = extractLifecycleCommands(path.join(r.project, '.codex'));
    expect(text).toContain(generate);
    marks.forEach(m => expect(text).toContain(m));
    expect(r.generate.command).toBe(generate.replace(/<tag>/g, TAG).replace(/<TRD_FILE_PATH>/g, `docs/TRD/TRD-${TAG}.md`));
    expect(r.generate.command).toMatch(/\$LIFECYCLE_CLI/);
  });

  test('LIFECYCLE_CLI is resolved from the bundle tool-path-resolution tier', () => {
    const r = follow();
    const text = fs.readFileSync(path.join(r.project, '.codex', 'skills', 'tool-path-resolution', 'SKILL.md'), 'utf8');
    expect(text).toMatch(/Codex vendor bundle/);
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.some(c => c.includes(path.join('.codex', 'skills', 'vendor', 'lib')))).toBe(true);
    expect(r.candidates).toContain(r.cli);
  });

  test('a bundle whose instruction text is changed changes what is run', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-entry-mut-'));
    runs.push({ base });
    const project = createFixtureProject(base, TAG);
    const installed = installCodexBundle(CODEX_OUT, project);
    const skill = path.join(installed, 'skills', 'completion-verification', 'SKILL.md');
    const { generate } = extractLifecycleCommands(installed);
    fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').split(generate).join('node "$LIFECYCLE_CLI" generate --bogus-flag-from-bundle'));
    const changed = extractLifecycleCommands(installed);
    expect(changed.generate).toContain('--bogus-flag-from-bundle');
    const home = emptyHome();
    const cli = lifecycleCliCandidates(installed, { project, home }).find(c => fs.existsSync(c));
    const res = runCommand(changed.generate, { project, cli, home });
    expect(res.command).toContain('--bogus-flag-from-bundle');
    // The CLI itself started and refused the bogus flag: tooling was found and a JSON failure came back.
    expect(res.toolingMissing).toBe(false);
    expect(res.json).not.toBeNull();
    expect(res.json.ok).toBe(false);
  });

  test('without the bundle vendor tooling the entry point reports tooling missing, not success', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-entry-nov-'));
    runs.push({ base });
    const project = createFixtureProject(base, TAG);
    const installed = installCodexBundle(CODEX_OUT, project);
    fs.rmSync(path.join(installed, 'skills', 'vendor'), { recursive: true, force: true });
    const home = emptyHome();
    const { generate } = extractLifecycleCommands(installed);
    const cli = lifecycleCliCandidates(installed, { project, home }).find(c => fs.existsSync(c)) || null;
    expect(cli).toBeNull();
    const res = runCommand(generate.replace(/<tag>/g, TAG).replace(/<TRD_FILE_PATH>/g, `docs/TRD/TRD-${TAG}.md`), { project, cli, home });
    expect(res.toolingMissing).toBe(true);
  });
});
