'use strict';

/**
 * Per-criterion completion review: `ensemble implement review-criteria`, the `criteria-review`
 * role of `implement accept`, and how `implement verify` and `implement close` read its result.
 *
 * The mechanical checks of `implement verify` prove that a test task claims a criterion and that
 * its file exists. They cannot see a criterion claimed by a task that cannot satisfy it (a
 * criterion about what a report shows, claimed by the task that only writes marks). An
 * independent reviewer, given the diff and the PRD's criteria and nothing of the TRD, answers
 * one row per criterion; a binding row that is not covered blocks completion.
 *
 * Every scenario drives the real entry point `main(argv, ctx)` through the real registry against
 * a real git repository. What was recorded is read off the disk and the tracker stub.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');

const { buildRegistry } = require('../lib/ensemble-cli');
const { deriveStatus } = require('../lib/pr-review-status');
const { statePath, writeState } = require('../lib/pr-review-state');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./helpers/engine-run');
const { initRepo, makeRepo, writeToolchainYaml } = require('./helpers/engine-repo');
const { createTrackerStub, fixturePrd, fixtureTrd } = require('./fixtures/engine/tracker-stub');

const TRD_PATH = 'docs/TRD/widget-engine.md';
const PRD_PATH = 'docs/PRD/PRD-fixture.md';
const SLUG = 'widget-engine';
const BEADS_EXPORT = '.beads/issues.jsonl';
const SATISFIES = { 'TRD-001': 'REQ-001', 'TRD-003': 'REQ-002', 'TRD-004': 'REQ-003' };
const VALIDATES = {
  'TRD-001-TEST': 'AC-001-1, AC-001-2, AC-001-3',
  'TRD-003-TEST': 'AC-002-1',
  'TRD-004-TEST': 'AC-003-1',
};
/** The binding criteria of fixturePrd({acs: true}): REQ-003 is Could, so AC-003-1 is not reviewed. */
const BINDING = ['AC-001-1', 'AC-001-2', 'AC-001-3', 'AC-002-1'];
const STORE_TEST = 'tests/widget-store.test.js';
const NOW = Math.floor(Date.UTC(2026, 2, 14, 12, 0, 0) / 1000);

jest.setTimeout(240000);

/** A `workflow` adapter that really runs `git`: the closure's HEAD and commit are real. */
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


function scaffoldCalls(fx) {
  const out = execFileSync(
    process.execPath,
    [path.join(__dirname, '..', 'lib', 'trd-cli.js'), 'scaffold-calls', fx.trdPath || TRD_PATH, '--json'],
    { cwd: fx.root, env: fx.env, encoding: 'utf8' }
  );
  return JSON.parse(out);
}

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();
}

/** A finished build of the criteria-bearing PRD: every mechanical check is clean. */
function repo(trdPath = TRD_PATH) {
  const files = {
    'README.md': 'widget engine\n',
    'package.json': `${JSON.stringify({
      name: SLUG,
      version: '1.0.0',
      scripts: { test: 'node -e "process.exit(0)"' },
    })}\n`,
    [trdPath]: fixtureTrd({ prd: true, satisfies: SATISFIES, targetFiles: true, validates: VALIDATES }),
    [PRD_PATH]: fixturePrd({ acs: true }),
    [BEADS_EXPORT]: '',
    'src/render.js': 'module.exports = () => "report";\nmodule.exports.phases = () => ["a"];\n',
    [STORE_TEST]: "test('proves it', () => {});\n",
    'tests/widget-delete.test.js': "test('proves it', () => {});\n",
  };
  const fx = makeRepo({ files, init: false });
  fx.trdPath = trdPath;
  fx.tracker = createTrackerStub(fx.root);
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
  fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
  for (const issue of fx.tracker.issues()) {
    if (issue.type !== 'epic') fx.tracker.setStatus(issue.id, 'closed');
  }
  return fx;
}

function run(fx, verb, argv = [], globals = ['--run-id', 'r1', '--non-interactive']) {
  return runMain(
    [...globals, 'implement', verb, ...argv],
    makeCtx({ cwd: fx.root, env: fx.env, now: NOW })
  );
}
const runTrd = (fx, verb, argv = [], globals) => run(fx, verb, [TRD_PATH, ...argv], globals);

/** Hand off to the reviewer and return its manifest entry. */
function handOff(fx) {
  const { envelope } = runTrd(fx, 'review-criteria');
  expect(envelope.status).toBe('NEEDS_AGENT');
  return envelope.data.agents[0];
}

/** The result a reviewer writes: the template with every row answered by `answer(row)`. */
function writeResult(fx, agent, answer, mutate = rows => rows) {
  const result = { ...agent.resultTemplate };
  result.rows = mutate(agent.resultTemplate.rows.map(row => ({ ...row, ...answer(row) })));
  const file = path.join(fx.root, agent.outPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(result)}\n`);
  return result;
}

const covered = () => ({ evidence: [{ file: 'src/render.js', line: 1 }], note: 'the renderer prints it', status: 'covered' });
const accept = (fx, agent) => run(fx, 'accept', ['--step', agent.step, '--result-file', agent.outPath]);

/** A reviewed repo: hand off, answer every row, accept. */
function reviewed(answer = covered) {
  const fx = repo();
  const agent = handOff(fx);
  writeResult(fx, agent, answer);
  expect(accept(fx, agent).envelope.status).toBe('OK');
  return fx;
}

const reportText = fx =>
  fs.readFileSync(path.join(fx.root, `docs/reports/${SLUG}-completion-2026-03-14.md`), 'utf8');

function recordReview(fx) {
  const sha = git(fx, ['rev-parse', 'HEAD']);
  const tree = git(fx, ['rev-parse', 'HEAD^{tree}']);
  const status = deriveStatus({
    baseSha: sha,
    coverage: { gaps: [], status: 'complete' },
    findingCounts: { actionable: 0, awaitingDecision: 0, deferred: 0, total: 0 },
    headSha: sha,
    headTreeSha: tree,
    remotePhase: 'REMOTE_REVIEW_COMPLETE',
    reviewedHeadSha: sha,
    reviewedTreeSha: tree,
    roundsUsed: 0,
    tests: { command: 'npm test', exitCode: 0, passed: true },
  });
  expect(writeState(statePath(`${SLUG}-completion`, fx.root), { ...status, headSha: sha, prId: `${SLUG}-completion` }, { cwd: fx.root }).ok).toBe(true);
}

describe('review-criteria hands the criteria to an independent reviewer', () => {
  test('the brief carries the binding criteria and the PRD, and nothing of the TRD or the plan', () => {
    const fx = repo();
    const agent = handOff(fx);

    expect(agent.role).toBe('criteria-review');
    const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agent.briefPath), 'utf8'));
    expect(brief.criteria.map(c => c.ac)).toEqual(BINDING);
    expect(brief.criteria[0]).toMatchObject({ ac: 'AC-001-1', priority: 'Must', req: 'REQ-001' });
    expect(brief.criteria[0].text).toContain('store case 1');
    expect(brief.prd).toBe(PRD_PATH);
    // What was asked, never what the author meant: the reviewer is not pointed at the TRD.
    const raw = JSON.stringify(brief);
    expect(raw).not.toContain(TRD_PATH);
    expect(raw).not.toMatch(/TRD-0\d\d/);
    expect(brief.instructions).toMatch(/do not read/i);
    expect(agent.resultTemplate.rows.map(r => r.ac)).toEqual(BINDING);
  });

  test('it is REFUSED while a mechanical gap remains, so the reviewer never reads unfinished work', () => {
    const fx = repo();
    fx.tracker.setStatus(fx.ids[`[trd:${SLUG}:task:TRD-002]`], 'open');

    const { envelope } = runTrd(fx, 'review-criteria');
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('REVIEW_NOT_READY');
  });

  test('a PRD with no binding criteria needs no review', () => {
    const fx = repo();
    fs.writeFileSync(path.join(fx.root, PRD_PATH), fixturePrd());
    git(fx, ['commit', '-qam', 'prd without criteria']);
    const { envelope } = runTrd(fx, 'review-criteria');
    expect(envelope.status).toBe('OK');
    expect(envelope.data.STATE).toBe('not-required');
  });
});

describe('accept refuses a criteria-review result that is not a complete, honest answer', () => {
  const refusedBy = (fx, agent) => {
    const { envelope } = accept(fx, agent);
    expect(envelope.status).not.toBe('OK');
    return envelope;
  };

  test('a row missing, repeated or unknown is refused, so no criterion can be skipped', () => {
    for (const mutate of [
      rows => rows.slice(1),
      rows => [...rows, rows[0]],
      rows => [...rows.slice(1), { ...rows[0], ac: 'AC-999-1' }],
    ]) {
      const fx = repo();
      const agent = handOff(fx);
      writeResult(fx, agent, covered, mutate);
      expect(refusedBy(fx, agent).error.code).toBe('BINDING_MISMATCH');
    }
  });

  test('a covered row with no evidence is refused', () => {
    const fx = repo();
    const agent = handOff(fx);
    writeResult(fx, agent, () => ({ evidence: [], note: 'trust me', status: 'covered' }));
    expect(refusedBy(fx, agent).error.message).toMatch(/evidence/i);
  });

  test('evidence must name a file in the repository, inside its line count, and not a planning document', () => {
    const cases = [
      [{ file: 'src/nope.js', line: 1 }, /does not exist/],
      [{ file: 'src/render.js', line: 999 }, /line/],
      [{ file: 'docs/TRD/widget-engine.md', line: 1 }, /planning document|code/i],
      [{ file: './docs/TRD/widget-engine.md', line: 1 }, /planning document|code/i],
      [{ file: './/docs/PRD/widget-engine.md', line: 1 }, /planning document|code/i],
      [{ file: 'src', line: 1 }, /not a file/],
      [{ file: '../outside.js', line: 1 }, /outside|path/i],
      [{ file: './docs/TRD/widget-engine.md', line: 1 }, /planning document|code/i],
      [{ file: 'docs//PRD/widget-engine.md', line: 1 }, /planning document|code/i],
      [{ file: 'src', line: 1 }, /not a file|does not exist/i],
    ];
    for (const [evidence, message] of cases) {
      const fx = repo();
      const agent = handOff(fx);
      writeResult(fx, agent, () => ({ evidence: [evidence], note: 'n', status: 'covered' }));
      expect(refusedBy(fx, agent).error.message).toMatch(message);
    }
  });

  test('an answer written against an earlier head is stale once the branch moves', () => {
    const fx = repo();
    const agent = handOff(fx);
    writeResult(fx, agent, covered);
    fs.writeFileSync(path.join(fx.root, 'src/more.js'), 'x\n');
    git(fx, ['add', 'src/more.js']);
    git(fx, ['commit', '-qm', 'more']);
    expect(refusedBy(fx, agent).error.code).toBe('STALE_RESULT');
  });
});

describe('verify reads the recorded review', () => {
  test('every criterion covered keeps the verdict COMPLETE and puts the rows in the report', () => {
    const fx = reviewed();
    const { envelope } = runTrd(fx, 'verify');

    expect(envelope.data.gaps).toEqual([]);
    expect(envelope.data.verdict).toBe('COMPLETE');
    expect(envelope.data.CRITERIA_REVIEW).toBe('complete');
    expectMatchesOutputSchema(buildRegistry().get('implement', 'verify'), envelope);
    expect(reportText(fx)).toContain('## Criterion Review');
    expect(reportText(fx)).toContain('| AC-001-1 | REQ-001 | Must | covered | src/render.js:1 |');
  });

  test('a binding criterion the reviewer found not covered is a gap, and the verdict INCOMPLETE', () => {
    const fx = reviewed(row =>
      row.ac === 'AC-002-1'
        ? { evidence: [], note: 'the report never names the stages', status: 'not-covered' }
        : covered()
    );
    const { envelope } = runTrd(fx, 'verify');

    expect(envelope.data.verdict).toBe('INCOMPLETE');
    expect(envelope.data.gaps).toHaveLength(1);
    expect(envelope.data.gaps[0]).toMatchObject({ ac: 'AC-002-1', class: 'AC-NOT-COVERED', req: 'REQ-002' });
    expect(envelope.data.gaps[0].detail).toContain('the report never names the stages');
    expect(reportText(fx)).toContain('| AC-002-1 | REQ-002 | Should | not-covered | (none) |');
  });

  // A reviewer that cannot judge a binding criterion has not shown it holds, so it blocks like
  // not-covered until a person looks (the owner's decision: a criterion nobody verified is a gap).
  test('a binding criterion the reviewer could not verify is AC-NOT-VERIFIABLE and blocks', () => {
    const fx = reviewed(row =>
      row.ac === 'AC-001-3' ? { evidence: [], note: 'needs a browser', status: 'not-verifiable' } : covered()
    );
    const { envelope } = runTrd(fx, 'verify');
    expectMatchesOutputSchema(buildRegistry().get('implement', 'verify'), envelope);
    expect(envelope.data.verdict).toBe('INCOMPLETE');
    expect(envelope.data.gaps).toHaveLength(1);
    expect(envelope.data.gaps[0]).toMatchObject({ ac: 'AC-001-3', class: 'AC-NOT-VERIFIABLE', req: 'REQ-001' });
    expect(envelope.data.gaps[0].detail).toContain('needs a browser');
    expect(reportText(fx)).toContain('| AC-001-3 | REQ-001 | Must | not-verifiable | (none) |');
  });

  test('no review yet is reported as missing and changes no verdict by itself', () => {
    const fx = repo();
    const { envelope } = runTrd(fx, 'verify');
    expect(envelope.data.verdict).toBe('COMPLETE');
    expect(envelope.data.CRITERIA_REVIEW).toBe('missing');
  });

  test('a review recorded for an earlier head no longer counts', () => {
    const fx = reviewed();
    fs.writeFileSync(path.join(fx.root, 'src/more.js'), 'x\n');
    git(fx, ['add', 'src/more.js']);
    git(fx, ['commit', '-qm', 'more']);
    expect(runTrd(fx, 'verify').envelope.data.CRITERIA_REVIEW).toBe('missing');
  });
});

describe('close needs the review to have been done and to have passed', () => {
  const closedEpic = fx => fx.tracker.mutations().some(argv => argv[0].startsWith('close'));

  test('no review is REFUSED non-interactively and interactively, and nothing is closed', () => {
    const fx = repo();
    recordReview(fx);
    for (const globals of [['--run-id', 'r1', '--non-interactive'], ['--run-id', 'r1']]) {
      const { envelope } = runTrd(fx, 'close', [], globals);
      expect(envelope.status).toBe('REFUSED');
      expect(envelope.error.code).toBe('CRITERIA_REVIEW_MISSING');
    }
    expect(closedEpic(fx)).toBe(false);
  });

  test('an interactive operator may override a missing review, a non-interactive run never', () => {
    const fx = repo();
    recordReview(fx);
    const refused = runTrd(fx, 'close', ['--override-incomplete'], ['--run-id', 'r1', '--non-interactive']);
    expect(refused.envelope.error.code).toBe('CRITERIA_REVIEW_MISSING');

    const overridden = runTrd(fx, 'close', ['--override-incomplete'], ['--run-id', 'r1']);
    expect(overridden.envelope.status).toBe('OK');
    expect(overridden.envelope.data.OVERRIDDEN).toBe(true);
  });

  test('a covered review closes the epic', () => {
    const fx = reviewed();
    recordReview(fx);
    const { envelope } = runTrd(fx, 'close');
    expect(envelope.status).toBe('OK');
    expect(envelope.data).toMatchObject({ OVERRIDDEN: false, VERDICT: 'COMPLETE' });
    expect(closedEpic(fx)).toBe(true);
  });

  test('a not-covered criterion is REFUSED as an incomplete completion', () => {
    const fx = reviewed(row => (row.ac === 'AC-001-1' ? { evidence: [], note: 'absent', status: 'not-covered' } : covered()));
    recordReview(fx);
    const { envelope } = runTrd(fx, 'close');
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('COMPLETION_INCOMPLETE');
    expect(closedEpic(fx)).toBe(false);
  });
});

describe('the shipped review-criteria verb writes its Verification span (issue #679)', () => {
  const TAGGED = 'docs/TRD/TRD-2026-aaaa1111-widget-engine.md';
  const ledger = fx => {
    const file = path.join(fx.root, '.ensemble', 'state', 'lifecycle', '2026-aaaa1111-widget-engine.jsonl');
    return (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []).filter(e => e.phase === 'Verification');
  };

  test('the hand-off of the real verb starts it and the accepted result ends it', () => {
    const fx = repo(TAGGED);
    const { envelope } = run(fx, 'review-criteria', [TAGGED]);
    expect(envelope.status).toBe('NEEDS_AGENT');
    const agent = envelope.data.agents[0];
    expect(ledger(fx).map(e => [e.phase, e.event, e.ref])).toEqual([['Verification', 'start', agent.step]]);
    writeResult(fx, agent, covered);
    expect(accept(fx, agent).envelope.status).toBe('OK');
    expect(ledger(fx).map(e => [e.phase, e.event, e.ref])).toEqual([['Verification', 'start', agent.step], ['Verification', 'end', agent.step]]);
  });
});
