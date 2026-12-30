'use strict';

/**
 * TRD-006-TEST (#637): the generated Codex bundle ships the lifecycle tooling and it runs from the
 * vendored path in a project that has only a copy of `.codex/`. Temp project only; no network.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CODEX_OUT = path.join(__dirname, '..', '..', 'codex', '.codex');
const VENDOR = path.join(CODEX_OUT, 'skills', 'vendor');
const STEP5B_SKILL = path.join(CODEX_OUT, 'skills', 'completion-verification', 'SKILL.md');
const TAG = '2026-a3e62a03-demo-feature';
const REQUIRED = [
  'lib/lifecycle-report-cli.js',
  'lib/lifecycle-report.js',
  'lib/lifecycle-usage-sources.js',
  'config/lifecycle-report.json',
];

const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

/** A temp project holding a copy of the Codex output where the installer puts it. */
function installedProject() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-codex-'));
  roots.push(r);
  fs.cpSync(CODEX_OUT, path.join(r, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}

function runVendored(root, args) {
  const cli = path.join(root, '.codex', 'skills', 'vendor', 'lib', 'lifecycle-report-cli.js');
  const res = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  return { status: res.status, out: JSON.parse(res.stdout.trim().split('\n').pop()), stderr: res.stderr };
}

describe('Codex bundle ships the lifecycle report', () => {
  test('files shipped: the three modules and the config are under the vendor tree', () => {
    for (const f of REQUIRED) expect(fs.existsSync(path.join(VENDOR, f))).toBe(true);
  });

  test('runs from the bundle: mark appends a ledger line and generate writes a report', () => {
    const r = installedProject();
    fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
    fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`),
      `---\nprd_reference: docs/PRD/PRD-${TAG}.md\n---\n# trd\n`);

    for (const [phase, event] of [['Plan', 'start'], ['Plan', 'end']]) {
      const m = runVendored(r, ['mark', '--tag', TAG, '--phase', phase, '--event', event, '--root', r]);
      expect(m.out.ok).toBe(true);
    }
    const ledger = path.join(r, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
    expect(fs.readFileSync(ledger, 'utf8').trim().split('\n')).toHaveLength(2);

    const g = runVendored(r, ['generate', '--trd', `docs/TRD/TRD-${TAG}.md`, '--prd', `docs/PRD/PRD-${TAG}.md`,
      '--root', r, '--session-dir', path.join(r, 'sessions')]);
    expect(g.out.ok).toBe(true);
    expect(fs.existsSync(g.out.reportPath)).toBe(true);
    expect(g.stderr).not.toMatch(/Cannot find module|ENOENT/);
  });

  test('genuine failure still stated: no PRD gives ok:false and the skill prints the failure line', () => {
    const r = installedProject();
    fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd without a prd reference\n');
    const g = runVendored(r, ['generate', '--trd', `docs/TRD/TRD-${TAG}.md`, '--root', r,
      '--session-dir', path.join(r, 'sessions')]);
    expect(g.status).toBe(1);
    expect(g.out.ok).toBe(false);
    expect(typeof g.out.message).toBe('string');
    expect(g.out.message).not.toMatch(/Cannot find module/);
    const skill = fs.readFileSync(STEP5B_SKILL, 'utf8');
    expect(skill).toContain('`ok:false`, or no resolvable PRD or CLI: print');
    expect(skill).toContain('`LIFECYCLE REPORT FAILED: <message>`');
  });
});
