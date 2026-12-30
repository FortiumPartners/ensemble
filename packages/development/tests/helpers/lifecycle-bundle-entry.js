'use strict';

/**
 * Lifecycle bundle entry-point harness (#637, TRD-009; REQ-011).
 *
 * Follows a runtime bundle's own completion-verification text the way a user's harness would: it
 * installs the bundle into a fixture project, reads the Step 5b and lifecycle mark commands out of the
 * bundle's instructions, resolves `$LIFECYCLE_CLI` with the bundle's own tool-path-resolution tier, and
 * runs the commands exactly as written. It never names a repository path to the tool and never
 * hardcodes the commands.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const FAILURE_RE = /LIFECYCLE (?:REPORT|MARK) FAILED:[^\n]*/;
const TAG_RE = /^[0-9]{4}-[0-9a-f]{8}-[a-z0-9-]+$/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full, out); } else out.push(full);
  }
  return out;
}

/** Read the bundle's copy of a skill's SKILL.md (outside vendor/). */
function readBundleSkill(bundleRoot, skill) {
  const file = walk(bundleRoot).find(f => f.endsWith(`${path.sep}${skill}${path.sep}SKILL.md`) && !f.split(path.sep).includes('vendor'));
  if (!file) throw new Error(`bundle has no ${skill} skill: ${bundleRoot}`);
  return fs.readFileSync(file, 'utf8');
}

/**
 * The lifecycle commands written in the bundle's completion-verification text, in the text's own
 * words, with `<placeholders>` left in place. Returns {marks:[...], generate}.
 */
function extractLifecycleCommands(bundleRoot) {
  const text = readBundleSkill(bundleRoot, 'completion-verification');
  const cmds = [...text.matchAll(/`(node "\$LIFECYCLE_CLI" (?:mark|generate)[^`]*)`/g)].map(m => m[1]);
  const marks = cmds.filter(c => / mark /.test(c));
  const generate = cmds.find(c => / generate /.test(c));
  if (!generate) throw new Error('completion-verification names no Step 5b generate command');
  return { marks, generate };
}

/**
 * The bundle's own `$LIFECYCLE_CLI` candidates, taken from its tool-path-resolution text: for Codex the
 * project `.codex` vendor tier, then the Codex home tier. `<project>` and `${CODEX_HOME:-~/.codex}` are
 * the text's own placeholders; they are filled from the fixture project and environment.
 */
function lifecycleCliCandidates(bundleRoot, { project, home, env = {} }) {
  const text = readBundleSkill(bundleRoot, 'tool-path-resolution');
  const tier = /Codex vendor bundle[\s\S]*?(?=\n\d+\. \*\*|\n\nIf none)/.exec(text);
  if (!tier) throw new Error('tool-path-resolution has no Codex vendor tier');
  const paths = [...tier[0].matchAll(/`([^`]*vendor\/lib\/<file>)`/g)].map(m => m[1]);
  if (paths.length === 0) throw new Error('Codex vendor tier names no vendor/lib path');
  const codexHome = env.CODEX_HOME || path.join(home, '.codex');
  return paths.map(p => p
    .replace('<project>', project)
    .replace('${CODEX_HOME:-~/.codex}', codexHome)
    .replace('<file>', 'lifecycle-report-cli.js'));
}

/** Resolve `$LIFECYCLE_CLI` by the bundle's order; the first candidate that exists wins. */
function resolveLifecycleCli(bundleRoot, ctx) {
  const candidates = lifecycleCliCandidates(bundleRoot, ctx);
  return { path: candidates.find(c => fs.existsSync(c)) || null, candidates };
}

/** A fixture project holding a PRD/TRD pair and a ledger, outside any repository. */
function createFixtureProject(base, tag) {
  const project = path.join(base, 'project');
  const dir = path.join(project, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(path.join(project, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(project, 'docs', 'TRD'), { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(project, 'docs', 'PRD', `PRD-${tag}.md`), '# prd\n');
  fs.writeFileSync(path.join(project, 'docs', 'TRD', `TRD-${tag}.md`), `---\nprd_reference: docs/PRD/PRD-${tag}.md\n---\n# trd\n`);
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${tag}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  return project;
}

/** Install a Codex bundle the way the installer does: copy `.codex/` into the target project. */
function installCodexBundle(bundleRoot, project) {
  fs.cpSync(bundleRoot, path.join(project, '.codex'), { recursive: true });
  return path.join(project, '.codex');
}

function fill(cmd, tag, trdPath) {
  return cmd.replace(/<tag>/g, tag).replace(/<TRD_FILE_PATH>/g, trdPath);
}

/**
 * Run one command line exactly as written, in `project`, with LIFECYCLE_CLI resolved by the bundle.
 * The outcome is `report`, `ok` (a mark succeeded), or `failure`; `toolingMissing` is true when the
 * command could not start the tool.
 */
function runCommand(command, { project, cli, home, env = {} }) {
  const res = spawnSync('sh', ['-c', command], {
    cwd: project, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, ...env, ...(cli ? { LIFECYCLE_CLI: cli } : {}) },
  });
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  let json = null;
  try { json = JSON.parse((res.stdout || '').trim().split('\n').pop()); } catch (e) { /* not JSON */ }
  const toolingMissing = !cli || /Cannot find module|MODULE_NOT_FOUND|No such file/.test(out) || (!json && res.status !== 0);
  const failureLine = (FAILURE_RE.exec(out) || [])[0] || (json && json.ok === false ? `LIFECYCLE FAILED: ${json.message}` : null);
  return { command, status: res.status, stdout: res.stdout, stderr: res.stderr, json, toolingMissing, failureLine };
}

/**
 * Follow the bundle's completion text against a fixture pair: marks around verification, then Step 5b.
 * @returns {{cli: string|null, candidates: string[], marks: object[], generate: object, tag: string}}
 */
function followCompletion(bundleRoot, { tag, home, env = {} }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-entry-'));
  const project = createFixtureProject(base, tag);
  const installed = installCodexBundle(bundleRoot, project);
  const trdPath = `docs/TRD/TRD-${tag}.md`;
  const { marks, generate } = extractLifecycleCommands(installed);
  const { path: cli, candidates } = resolveLifecycleCli(installed, { project, home, env });
  const ctx = { project, cli, home, env };
  const markResults = TAG_RE.test(tag) ? marks.map(m => runCommand(fill(m, tag, trdPath), ctx)) : [];
  const generateResult = runCommand(fill(generate, tag, trdPath), ctx);
  return { base, project, cli, candidates, marks: markResults, generate: generateResult, tag, ledger: path.join(project, '.ensemble', 'state', 'lifecycle', `${tag}.jsonl`) };
}

module.exports = { extractLifecycleCommands, resolveLifecycleCli, lifecycleCliCandidates, createFixtureProject, installCodexBundle, runCommand, followCompletion, FAILURE_RE };
