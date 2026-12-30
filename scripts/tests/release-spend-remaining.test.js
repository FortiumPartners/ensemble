'use strict';

// The combined release cap, enforced across both loops and both arms. Two layers: the budgeting script on result-file
// fixtures, and the REAL "Bootstrap missing previous release baseline" step (its `run:` extracted from the workflow
// and executed under bash -e) with a fake `git` and a fake `evals/run.js`, so what the second loop is told to spend is
// read off the process it starts. Nothing here touches GitHub or spends anything.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');

const { build } = require('../release-spend-report');
const { remaining } = require('../release-spend-remaining');

const ROOT = path.join(__dirname, '..', '..');
const workflow = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release-spend.yml'), 'utf8'));
const step = workflow.jobs.compare.steps.find(s => s.name === 'Bootstrap missing previous release baseline');

const MODEL = 'claude-sonnet-5-5';
const record = (arm, cost, evalId = 'eval-1') => ({ arm, evalId, model: 'sonnet', costUsd: cost, inputTokens: 1, outputTokens: 1, outcome: 'pass' });
/** A harness result file: `totalCostUsd` is the suite total (every arm and judge); the records carry the per-run costs. */
const resultFile = (overrides = {}) => ({
  requestedModel: MODEL, runtime: 'claude', maxUsd: 40, replay: null, incomplete: 0, totalCostUsd: 23.5,
  records: [record('with-skill', 10), record('with-skill', 8), record('baseline', 4), record('baseline', 1.5)],
  ...overrides,
});

let dirs;
beforeEach(() => { dirs = []; });
afterEach(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'release-cap-')); dirs.push(d); return d; };

/** results dir + the report built from it the way the workflow builds it */
function loopOne(file = resultFile()) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'evals', 'results'), { recursive: true });
  if (file !== null) fs.writeFileSync(path.join(dir, 'evals', 'results', 'one.json'), JSON.stringify(file));
  const report = file && Array.isArray(file.records) ? build(path.join(dir, 'evals', 'results')) : { recordCount: 2, totalCostUsd: 18 };
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report));
  return { dir, report, results: path.join(dir, 'evals', 'results') };
}

describe('the budgeting script', () => {
  test('the report written INTO the results directory (the workflow default) is not read as spend', () => {
    // The third live gate run died here: evals/results/release-spend.json sits next to the harness result, has no cap, and
    // was read as a stale result ("written under cap undefined"), so the historical loop never started.
    const { dir, results, report } = loopOne();
    const inside = path.join(results, 'release-spend.json');
    fs.copyFileSync(path.join(dir, 'report.json'), inside);
    expect(() => remaining(results, { cap: 40, report, model: MODEL, runtime: 'claude' })).toThrow(/cap undefined/);
    expect(remaining(results, { cap: 40, report, reportPath: inside, model: MODEL, runtime: 'claude' })).toMatchObject({ spent: 23.5, remaining: 16.5, files: 1 });
    // a relative spelling of the same path is the same file; another JSON file in the directory is still read
    const rel = path.relative(process.cwd(), inside);
    expect(remaining(results, { cap: 40, report, reportPath: rel, model: MODEL, runtime: 'claude' }).files).toBe(1);
    fs.writeFileSync(path.join(results, 'stray.json'), JSON.stringify({ totalCostUsd: 1 }));
    expect(() => remaining(results, { cap: 40, report, reportPath: inside, model: MODEL, runtime: 'claude' })).toThrow(/stale or foreign/);
  });

  test('the remainder is the cap minus the SUITE total: baseline-arm and judge spend count, the report alone does not', () => {
    const { results, report } = loopOne();
    expect(report.totalCostUsd).toBe(18); // with-skill arm only: the old path would have left 40 - 18 = 22
    const out = remaining(results, { cap: 40, report, model: MODEL, runtime: 'claude' });
    expect(out.spent).toBe(23.5);
    expect(out.remaining).toBe(16.5);
  });

  test('a loop answered entirely from the cache charges nothing but its report still counts the original cost', () => {
    // The release gate re-run on an unchanged evals tree restores the eval cache: every run is reused, the suite total is
    // $0, and the report sums what the runs originally measured. That is the same loop, not a foreign one.
    const cached = (arm, cost) => ({ ...record(arm, 0), cached: true, reusedCostUsd: cost });
    const { results, report } = loopOne(resultFile({ totalCostUsd: 0, records: [cached('with-skill', 10), cached('with-skill', 8), cached('baseline', 4), cached('baseline', 1.5)] }));
    expect(report.totalCostUsd).toBe(18);
    expect(remaining(results, { cap: 40, report, model: MODEL, runtime: 'claude' })).toMatchObject({ spent: 0, remaining: 40 });
    // the guard still refuses a report that claims more than the suite charged plus what the cache carried over
    expect(() => remaining(results, { cap: 40, report: { recordCount: 2, totalCostUsd: 99 }, model: MODEL, runtime: 'claude' })).toThrow(/not the same loop/);
  });

  test('several result files of the loop are summed', () => {
    const { dir, results, report } = loopOne(resultFile({ totalCostUsd: 10, records: [record('with-skill', 6), record('baseline', 4)] }));
    fs.writeFileSync(path.join(dir, 'evals', 'results', 'two.json'), JSON.stringify(resultFile({ totalCostUsd: 7, records: [record('with-skill', 5), record('baseline', 2)] })));
    const both = build(results);
    expect(remaining(results, { cap: 40, report: both }).remaining).toBe(23);
    expect(report.recordCount).toBe(1);
  });

  test.each([
    ['exactly the cap', { totalCostUsd: 40 }, /exhausted/],
    ['over the cap', { totalCostUsd: 41 }, /over the 40 USD cap/],
    ['a remainder that rounds to nothing', { totalCostUsd: 39.999 }, /exhausted/],
    ['a missing suite total', { totalCostUsd: undefined }, /totalCostUsd must be a non-negative finite number/],
    ['a string total', { totalCostUsd: '12' }, /totalCostUsd must be/],
    ['a negative total', { totalCostUsd: -1 }, /totalCostUsd must be/],
    ['a null total', { totalCostUsd: null }, /totalCostUsd must be/],
    ['a stale file written under another cap', { maxUsd: 30 }, /stale or foreign/],
    ['a replay', { replay: { scenario: 'x' } }, /replay/],
    ['another model', { requestedModel: 'claude-opus-5-5' }, /model/],
    ['another runtime', { runtime: 'pi' }, /runtime/],
    ['an incomplete run', { incomplete: 1 }, /incomplete run/],
    ['no records', { records: [] }, /no records/],
  ])('refuses %s', (_label, overrides, message) => {
    const { dir, results } = loopOne();
    const good = JSON.parse(fs.readFileSync(path.join(results, 'one.json'), 'utf8'));
    fs.writeFileSync(path.join(results, 'one.json'), JSON.stringify({ ...good, ...overrides }));
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
    expect(() => remaining(results, { cap: 40, report, model: MODEL, runtime: 'claude' })).toThrow(message);
  });

  test('a non-finite total (Infinity serialises as null) and NaN never pass for "nothing spent"', () => {
    const { results, report } = loopOne();
    fs.writeFileSync(path.join(results, 'one.json'), JSON.stringify({ ...resultFile(), totalCostUsd: Infinity }));
    expect(() => remaining(results, { cap: 40, report })).toThrow(/totalCostUsd must be/);
    expect(() => remaining(results, { cap: Number.NaN, report })).toThrow(/cap must be/);
  });

  test('evidence that is not the loop the report was built from is refused', () => {
    const { results, report } = loopOne();
    expect(() => remaining(results, { cap: 40, report: { ...report, recordCount: 5 } })).toThrow(/not the same loop/);
    // a suite total below the with-skill cost the report summed cannot be the same loop
    fs.writeFileSync(path.join(results, 'one.json'), JSON.stringify(resultFile({ totalCostUsd: 3 })));
    expect(() => remaining(results, { cap: 40, report })).toThrow(/below the current report/);
  });

  test('an empty or missing results directory is refused, never read as zero spend', () => {
    const { report } = loopOne();
    const empty = tmp();
    expect(() => remaining(empty, { cap: 40, report })).toThrow(/no first-loop result files/);
    expect(() => remaining(path.join(empty, 'absent'), { cap: 40, report })).toThrow(/cannot read/);
  });

  test('a file that is not JSON is refused', () => {
    const { results, report } = loopOne();
    fs.writeFileSync(path.join(results, 'one.json'), '{ nope');
    expect(() => remaining(results, { cap: 40, report })).toThrow(/not valid JSON/);
  });

  test('the command line prints the remainder, or exits 2 with the reason and nothing on stdout', () => {
    const { dir, results } = loopOne();
    const run = (...extra) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-spend-remaining.js'), '--results-dir', results, '--report', path.join(dir, 'report.json'), ...extra], { encoding: 'utf8' });
    expect(run('--cap', '40', '--model', MODEL, '--runtime', 'claude')).toMatchObject({ status: 0, stdout: '16.50\n' });
    expect(run('--cap', '23.5')).toMatchObject({ status: 2, stdout: '' });
    expect(run('--cap', 'abc').status).toBe(2);
    expect(run().status).toBe(2);
  });
});

describe('the real bootstrap step, run offline', () => {
  /**
   * Executes the workflow's own `run:` script. `git` is a fake that answers archive/rev-parse; `evals/run.js` is a fake that
   * records the --max-usd it was handed and writes a minimal result file for the historical loop.
   */
  function runStep({ file = resultFile(), cap = '40', mutate, runExit = 0 } = {}) {
    const fx = loopOne(file);
    const bin = path.join(fx.dir, 'fakebin'); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ncase "$1" in archive) exec tar -cf - --files-from /dev/null ;; rev-parse) echo 0123456789abcdef0123456789abcdef01234567 ;; *) exit 1 ;; esac\n', { mode: 0o755 });
    fs.mkdirSync(path.join(fx.dir, 'evals'), { recursive: true });
    const argvLog = path.join(fx.dir, 'run-argv.json');
    fs.writeFileSync(path.join(fx.dir, 'evals', 'run.js'), `
const fs = require('fs'); const path = require('path');
fs.writeFileSync(${JSON.stringify(argvLog)}, JSON.stringify(process.argv.slice(2)));
fs.mkdirSync(process.env.EVALS_RESULTS_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.EVALS_RESULTS_DIR, 'prev.json'), JSON.stringify({ records: [{ arm: 'with-skill', evalId: 'eval-1', model: 'sonnet', costUsd: 5, outcome: 'pass' }] }));
process.exitCode = Number(process.env.FAKE_RUN_EXIT || 0);
`);
    fs.symlinkSync(path.join(ROOT, 'scripts'), path.join(fx.dir, 'scripts'));
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(fx.dir, 'node_modules'));
    fs.mkdirSync(path.join(fx.dir, 'runner-temp'));
    fs.mkdirSync(path.join(fx.dir, 'release-spend-baseline')); // made by an earlier step of the workflow
    // The report sits where the workflow really writes it: the `current_report` input's default, inside the results directory.
    const reportPath = workflow.on.workflow_call.inputs.current_report.default;
    fs.mkdirSync(path.dirname(path.join(fx.dir, reportPath)), { recursive: true });
    fs.copyFileSync(path.join(fx.dir, 'report.json'), path.join(fx.dir, reportPath));
    if (mutate) mutate(fx);
    const env = {
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      HOME: fx.dir, GITHUB_WORKSPACE: fx.dir, RUNNER_TEMP: path.join(fx.dir, 'runner-temp'),
      PREVIOUS_TAG: 'v1.0.0', EVAL_MAX_USD: cap, CURRENT_REPORT: reportPath, EVAL_CONFIG: 'cfg', PACKAGES_TREE: 'p', EVALS_TREE: 'e',
      EVAL_SCENARIOS: 'eval-1', CLAUDE_CODE_OAUTH_TOKEN: 'not-a-real-token', FAKE_RUN_EXIT: String(runExit),
    };
    const result = spawnSync('bash', ['-e', '-c', step.run], { cwd: fx.dir, env, encoding: 'utf8' });
    const argv = fs.existsSync(argvLog) ? JSON.parse(fs.readFileSync(argvLog, 'utf8')) : null;
    return { ...result, argv, maxUsd: argv ? argv[argv.indexOf('--max-usd') + 1] : null };
  }

  test('failing evals (harness exit 1) still produce the baseline report; any other non-zero exit stops the step', () => {
    // The first live gate run aborted at exit 1 and threw away a whole paid loop. A failing eval still spent money, and
    // the report builder separately refuses incomplete runs, so only exit 1 is tolerated.
    const failing = runStep({ runExit: 1 });
    expect(failing.status).toBe(0);
    expect(failing.stderr).toContain('exit 1');
    for (const code of [2, 3, 4]) {
      const out = runStep({ runExit: code });
      expect(out.status).toBe(code);
    }
  });

  test('baseline-arm spend reduces what the historical loop may spend (the old path would have allowed 22.00)', () => {
    const out = runStep();
    expect(out.stderr).toBe('');
    expect(out.status).toBe(0);
    expect(out.maxUsd).toBe('16.50'); // 40 - 23.5 suite total, not 40 - 18 with-skill
  });

  test('the combined spend can never pass the cap: loop 1 suite total + loop 2 allowance is at most the cap', () => {
    for (const total of [18, 23.5, 30, 35.25, 39.5]) {
      const out = runStep({ file: resultFile({ totalCostUsd: total }) });
      expect(out.status).toBe(0);
      expect(Number(out.maxUsd) + total).toBeLessThanOrEqual(40 + 0.005);
    }
  });

  test('an exhausted cap stops before any historical call', () => {
    for (const total of [40, 40.5]) {
      const out = runStep({ file: resultFile({ totalCostUsd: total }) });
      expect(out.status).toBe(2);
      expect(out.stderr).toMatch(/refusing the historical bootstrap/);
      expect(out.argv).toBeNull(); // evals/run.js was never started
    }
  });

  test.each([
    ['a missing total', { totalCostUsd: undefined }],
    ['a negative total', { totalCostUsd: -5 }],
    ['a stale cap', { maxUsd: 30 }],
    ['an incomplete run', { incomplete: 2 }],
  ])('malformed evidence (%s) stops before any historical call', (_label, overrides) => {
    const out = runStep({ file: resultFile(overrides) });
    expect(out.status).toBe(2);
    expect(out.argv).toBeNull();
  });

  test('no first-loop results at all stops before any historical call', () => {
    const out = runStep({ mutate: fx => fs.rmSync(path.join(fx.results, 'one.json')) });
    expect(out.status).toBe(2);
    expect(out.argv).toBeNull();
  });

  test('the step reads the budget from the suite results, not from the report alone', () => {
    expect(step.run).toContain('scripts/release-spend-remaining.js');
    expect(step.run).not.toMatch(/r\.totalCostUsd/);
    expect(step.run).toMatch(/--max-usd "\$remaining"/);
  });
});
