'use strict';

/**
 * Shared close fixture (TRD-2026-e58625f1 TRD-002): the tagged/untagged close repo and the
 * fixture workflow adapter, moved out of `engine-implement-close-report.test.js` so the lifecycle
 * end-to-end harness can build the same repo. Moved verbatim; only the relative path to `lib` changed.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const { deriveSlug } = require('../../lib/trd-cli');
const { initRepo, makeRepo, writeToolchainYaml } = require('./engine-repo');
const { makeCtx, runMain } = require('./engine-run');
const { createTrackerStub, fixturePrd, fixtureTrd } = require('../fixtures/engine/tracker-stub');

const TAG = '2026-aaaa1111-widget-engine';
const TRD_PATH = `docs/TRD/TRD-${TAG}.md`;
const PRD_PATH = `docs/PRD/PRD-${TAG}.md`;
const UNTAGGED_TRD = 'docs/TRD/widget-engine.md';
const SLUG = deriveSlug(TRD_PATH);
const BEADS_EXPORT = '.beads/issues.jsonl';
const SATISFIES = { 'TRD-001': 'REQ-001', 'TRD-003': 'REQ-002', 'TRD-004': 'REQ-003' };

function writeWorkflowAdapter(fx) {
  const bin = path.join(fx.binDir, 'fixture-workflow');
  const source = [
    '#!/usr/bin/env node',
    "'use strict';",
    "const { execFileSync } = require('child_process');",
    'const argv = process.argv.slice(2);',
    "const git = args => execFileSync('git', args, { encoding: 'utf8' });",
    "if (argv[0] === 'status') { process.exit(0); }",
    "if (argv[0] === 'commit') { process.stdout.write(git(['commit', '-m', argv[1]])); process.exit(0); }",
    "if (argv[0] === 'merge-base') { process.stdout.write(git(['merge-base', argv[1], argv[2]]).trim()); process.exit(0); }",
    "process.stderr.write('stub fixture-workflow: unexpected ' + JSON.stringify(argv) + '\\n');",
    'process.exit(1);',
  ].join('\n');
  fs.writeFileSync(bin, `${source}\n`, { mode: 0o755 });
  fs.chmodSync(bin, 0o755);
  const skillDir = path.join(fx.root, 'packages', 'fixture-pkg', 'skills', 'fixture-workflow');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'adapter.yaml'),
    yaml.dump({
      adapter: 'fixture-workflow',
      version: '1.0.0',
      categories: ['workflow'],
      contract: { workflow: '1.0' },
      binaries: ['fixture-workflow'],
      allowlist: [{ bin: 'fixture-workflow', sub: ['status', 'commit', 'merge-base'] }],
      env: [],
      health: [],
      detect: [],
      capabilities: {
        'workflow.status': { run: ['fixture-workflow', 'status'] },
        'workflow.commit': { run: ['fixture-workflow', 'commit', '${message}'] },
        'workflow.merge-base': {
          run: ['fixture-workflow', 'merge-base', '${refA}', '${refB}'],
          parse: { format: 'text', map: { sha: '$' } },
        },
      },
    })
  );
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# fixture-workflow\n');
}

/** A tagged pair (TRD names its PRD with `prd_reference`) or, with `tagged: false`, the untagged fixture. */
function closeRepo({ tagged = true, criteria = false } = {}) {
  const trdPath = tagged ? TRD_PATH : UNTAGGED_TRD;
  const prdPath = tagged ? PRD_PATH : 'docs/PRD/PRD-fixture.md';
  let trd = fixtureTrd({
    prd: true,
    satisfies: SATISFIES,
    targetFiles: true,
    ...(criteria
      ? { validates: { 'TRD-001-TEST': 'AC-001-1, AC-001-2, AC-001-3', 'TRD-003-TEST': 'AC-002-1', 'TRD-004-TEST': 'AC-003-1' } }
      : {}),
  });
  if (tagged) trd = trd.replace('prd: docs/PRD/PRD-fixture.md', `prd: ${PRD_PATH}\nprd_reference: ${PRD_PATH}`);
  const fx = makeRepo({
    files: {
      'README.md': 'widget engine\n',
      'package.json': `${JSON.stringify({ name: SLUG, version: '1.0.0', scripts: { test: 'node -e "process.exit(0)"' } })}\n`,
      [trdPath]: trd,
      [prdPath]: fixturePrd(criteria ? { acs: true } : {}),
      ...(criteria
        ? {
            'src/render.js': 'module.exports = () => "report";\n',
            'tests/widget-store.test.js': "test('proves it', () => {});\n",
            'tests/widget-delete.test.js': "test('proves it', () => {});\n",
          }
        : {}),
      [BEADS_EXPORT]: '',
    },
    init: false,
  });
  fx.trdPath = trdPath;
  fx.slug = deriveSlug(trdPath);
  fx.tracker = createTrackerStub(fx.root, {});
  writeWorkflowAdapter(fx);
  writeToolchainYaml(
    fx.root,
    `${fs.readFileSync(path.join(fx.root, '.ensemble', 'toolchain.yaml'), 'utf8')}workflow: fixture-workflow\n`
  );
  initRepo(fx, {});
  const preflight = runMain(
    ['tool', 'preflight', '--require', 'tracker.list', '--run-id', 'r1'],
    makeCtx({ cwd: fx.root, env: fx.env })
  );
  expect(preflight.exitCode).toBe(0);
  const calls = JSON.parse(
    execFileSync(process.execPath, [path.join(__dirname, '..', '..', 'lib', 'trd-cli.js'), 'scaffold-calls', trdPath, '--json'], {
      cwd: fx.root,
      env: fx.env,
      encoding: 'utf8',
    })
  );
  fx.ids = fx.tracker.seedFromPlan(calls);
  return fx;
}

module.exports = {
  BEADS_EXPORT,
  PRD_PATH,
  SATISFIES,
  SLUG,
  TAG,
  TRD_PATH,
  UNTAGGED_TRD,
  closeRepo,
  writeWorkflowAdapter,
};
