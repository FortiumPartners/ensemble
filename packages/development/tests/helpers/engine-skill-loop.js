'use strict';

/**
 * Shared by implement-trd-tasks-engine-skill*.test.js (split by describe block so jest runs the slow
 * loop scenarios in parallel): the skill text, and the widget repository the loop scenarios run against.
 */

const fs = require('fs');
const path = require('path');

const { runMain, makeCtx } = require('./engine-run');
const { initRepo, makeRepo } = require('./engine-repo');
const { createTrackerStub, fixtureTrd } = require('../fixtures/engine/tracker-stub');

const PKG = path.join(__dirname, '..', '..');
const REPO = path.resolve(PKG, '..', '..');
const SKILL_DIR = path.join(PKG, 'skills', 'ensemble-implement-trd-tasks');
const REFERENCE_DIR = path.join(PKG, 'skills', 'implement-trd-tasks-reference');
const SKILL_REL = 'packages/development/skills/ensemble-implement-trd-tasks/SKILL.md';
const TRD_PATH = 'docs/TRD/widget-engine.md';

const read = file => fs.readFileSync(file, 'utf8');
const SKILL = read(path.join(SKILL_DIR, 'SKILL.md'));
const PHASES = fs
  .readdirSync(path.join(SKILL_DIR, 'references'))
  .sort()
  .map(name => ({ name, text: read(path.join(SKILL_DIR, 'references', name)) }));
const REFERENCE = read(path.join(REFERENCE_DIR, 'SKILL.md'));
/** The whole prompt of the command: the skill and its phase files. */
const PROMPT = [SKILL, ...PHASES.map(phase => phase.text)].join('\n');

/** The text of a `## <heading>` section, up to the next `## ` heading. */
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}`);
  if (start === -1) throw new Error(`no '## ${heading}' section`);
  const next = text.indexOf('\n## ', start + 1);
  return text.slice(start, next === -1 ? text.length : next);
}

const DEFAULT_AGENTS = [
  'advisor',
  'architect',
  'backend-developer',
  'code-reviewer',
  'documentation-specialist',
  'product-management-orchestrator',
  'tech-lead-orchestrator',
  'test-runner',
];

function widgetRepo() {
  const fx = makeRepo({
    files: {
      '.beads/issues.jsonl': '',
      'README.md': 'widget engine\n',
      'package.json': '{"name":"widget-engine","version":"1.0.0"}\n',
      [TRD_PATH]: fixtureTrd({ targetFiles: true }),
    },
    init: false,
  });
  const pkg = path.join(fx.root, 'packages', 'development');
  fs.mkdirSync(path.join(pkg, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ensemble-development' }));
  fs.mkdirSync(path.join(pkg, 'agents'), { recursive: true });
  for (const name of DEFAULT_AGENTS) {
    fs.writeFileSync(path.join(pkg, 'agents', `${name}.yaml`), `metadata:\n  name: ${name}\n  description: fixture agent\n`);
  }
  fx.tracker = createTrackerStub(fx.root, {});
  initRepo(fx, {});
  // The staleness gate compares whole-second mtimes of tracked files with the TRD's, and this fixture writes the TRD
  // first: stamp it last, a moment ahead, so a slow build cannot leave files newer than the TRD (TRD_STALE on CI).
  const stamp = new Date(Date.now() + 10000);
  fs.utimesSync(path.join(fx.root, TRD_PATH), stamp, stamp);
  return fx;
}

/** The skill's step 3 and 4 as a caller types them: `ensemble implement next <trd>`, then the action. */
function ask(fx, runId, extra = []) {
  return runMain(
    ['--run-id', runId, '--non-interactive', 'implement', 'next', TRD_PATH, ...extra],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
}

module.exports = {
  DEFAULT_AGENTS,
  PHASES,
  PKG,
  PROMPT,
  REFERENCE,
  REFERENCE_DIR,
  REPO,
  SKILL,
  SKILL_DIR,
  SKILL_REL,
  TRD_PATH,
  ask,
  read,
  section,
  widgetRepo,
};
