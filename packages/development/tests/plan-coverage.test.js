'use strict';

/**
 * Issue #642: execution must not start unless the generated task list (the beads that exist now)
 * covers every PRD/TRD requirement, acceptance criterion and task.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { parseTRD } = require('../lib/trd-parser');
const { extractPrdContext } = require('../lib/prd-parser');
const { buildScaffoldPlan } = require('../lib/scaffold-planner');
const { checkPlanCoverage, formatPlanRefusal, PLAN_INCOMPLETE } = require('../lib/plan-coverage');

const FX = path.join(__dirname, 'fixtures', 'trd-checks');
const CLI = path.join(__dirname, '..', 'lib', 'trd-cli.js');
const TRD_TEXT = fs.readFileSync(path.join(FX, 'valid.md'), 'utf8');
const PRD_TEXT = fs.readFileSync(path.join(FX, 'valid-prd.md'), 'utf8');
const SLUG = 'valid';

/** The beads a faithful scaffold would create for these documents, as tracker rows. */
function scaffoldedIssues(trdText = TRD_TEXT, prdText = PRD_TEXT) {
  const parsed = parseTRD(trdText);
  const prdContext = extractPrdContext(prdText);
  const plan = buildScaffoldPlan(parsed, { trdSlug: SLUG, trdFilePath: 'docs/TRD/valid.md', prdFilePath: 'docs/PRD/valid.md', prdContext });
  return [...plan.tasks, ...plan.synthesizedTests].map((t, i) => ({ id: `b${i}`, title: t.title, status: 'open', description: t.description }));
}

function check(issues, { trdText = TRD_TEXT, prdText = PRD_TEXT } = {}) {
  return checkPlanCoverage({ parsed: parseTRD(trdText), prdContext: extractPrdContext(prdText), slug: SLUG, issues });
}

const codes = (result) => result.findings.map((f) => f.code);
const without = (issues, taskId) => issues.filter((i) => !i.title.startsWith(`[trd:${SLUG}:task:${taskId}]`));
const rewrite = (issues, taskId, fn) =>
  issues.map((i) => (i.title.startsWith(`[trd:${SLUG}:task:${taskId}]`) ? { ...i, description: fn(i.description) } : i));

describe('checkPlanCoverage', () => {
  test('AC-4: a complete plan passes with no findings', () => {
    const result = check(scaffoldedIssues());
    expect(result).toMatchObject({ ok: true, code: null, findings: [], hint: null });
    expect(result.stats).toMatchObject({ tasks: 4, requirements: 2, acs: 2 });
  });

  test('AC-1: a TRD task with no bead is refused and named', () => {
    const result = check(without(scaffoldedIssues(), 'TRD-002'));
    expect(result.ok).toBe(false);
    expect(result.code).toBe(PLAN_INCOMPLETE);
    expect(result.findings.find((f) => f.code === 'PLAN_TASK_MISSING').ids).toEqual(['TRD-002']);
  });

  test('every missing task is named, test tasks included', () => {
    const result = check(without(without(scaffoldedIssues(), 'TRD-001-TEST'), 'TRD-002-TEST'));
    expect(result.findings.find((f) => f.code === 'PLAN_TASK_MISSING').ids).toEqual(['TRD-001-TEST', 'TRD-002-TEST']);
  });

  test('a task with two beads is reported', () => {
    const issues = scaffoldedIssues();
    const twin = { ...issues.find((i) => i.title.includes(':task:TRD-001]')), id: 'dup' };
    expect(check([...issues, twin]).findings.find((f) => f.code === 'PLAN_TASK_DUPLICATE').ids).toEqual(['TRD-001']);
  });

  test('AC-2: a requirement no task bead reaches is refused and named', () => {
    const issues = scaffoldedIssues().map((i) => ({ ...i, description: i.description.replace(/REQ-002/gi, 'REQ-0xx') }));
    const finding = check(issues).findings.find((f) => f.code === 'PLAN_REQ_UNREACHED');
    expect(finding.ids).toEqual(['REQ-002']);
  });

  test('AC-3: a criterion absent from every bead is refused and named', () => {
    const issues = ['TRD-002', 'TRD-002-TEST'].reduce((acc, id) => rewrite(acc, id, (d) => d.replace(/AC-002-1/g, 'AC-gone')), scaffoldedIssues());
    expect(check(issues).findings.find((f) => f.code === 'PLAN_AC_MISSING').ids).toEqual(['AC-002-1']);
  });

  test('AC-3: a criterion whose Given/When/Then text was cut is not carried', () => {
    const issues = rewrite(rewrite(scaffoldedIssues(), 'TRD-002', cut), 'TRD-002-TEST', cut);
    function cut(d) {
      return d.replace(/- AC-002-1:.*$/m, '- AC-002-1: Given a widget');
    }
    expect(check(issues).findings.find((f) => f.code === 'PLAN_AC_MISSING').ids).toEqual(['AC-002-1']);
  });

  test('AC-3: a criterion on non-test beads only is refused and named', () => {
    const carried = rewrite(scaffoldedIssues(), 'TRD-002', (d) => `${d}\n- AC-002-1: Given a widget | When deleted | Then it is gone`);
    const issues = rewrite(carried, 'TRD-002-TEST', (d) => d.replace(/AC-002-1/g, 'AC-gone'));
    const findings = check(issues).findings;
    expect(findings.find((f) => f.code === 'PLAN_AC_UNTESTED').ids).toEqual(['AC-002-1']);
    expect(codes(check(issues))).not.toContain('PLAN_AC_MISSING');
  });

  test('a criterion declared "Manually verified PRD ACs:" needs no test bead', () => {
    const trd = TRD_TEXT.replace('    - Validates PRD ACs: AC-002-1', '    - Manually verified PRD ACs: AC-002-1 - a person must watch the delete animation');
    const issues = scaffoldedIssues(trd);
    const carried = rewrite(issues, 'TRD-002', (d) => `${d}\n- AC-002-1: Given a widget | When deleted | Then it is gone`);
    const result = check(rewrite(carried, 'TRD-002-TEST', (d) => d.replace(/AC-002-1/g, 'AC-gone')), { trdText: trd });
    expect(codes(result)).not.toContain('PLAN_AC_UNTESTED');
  });

  test('issue 647: a manual-only criterion on no bead (as the real scaffold emits it) passes the check', () => {
    const trd = TRD_TEXT.replace('    - Validates PRD ACs: AC-002-1', '    - Manually verified PRD ACs: AC-002-1 - a person must watch the delete animation');
    const result = check(scaffoldedIssues(trd), { trdText: trd });
    expect(codes(result)).not.toContain('PLAN_AC_MISSING');
    expect(codes(result)).not.toContain('PLAN_AC_UNTESTED');
    expect(result.ok).toBe(true);
  });

  test('issue 648: a free-text criterion (no Given/When/Then) on a freshly scaffolded plan passes', () => {
    const prd = PRD_TEXT.replace('- AC-001-1: Given a user, when they create a widget, then it is stored.', '- AC-001-1: The CLI prints usage text.');
    const issues = scaffoldedIssues(TRD_TEXT, prd);
    const result = check(issues, { prdText: prd });
    expect(codes(result)).not.toContain('PLAN_AC_MISSING');
    expect(result.ok).toBe(true);
  });

  test('issue 648: a free-text criterion whose id was removed from every bead is still refused', () => {
    const prd = PRD_TEXT.replace('- AC-001-1: Given a user, when they create a widget, then it is stored.', '- AC-001-1: The CLI prints usage text.');
    const issues = scaffoldedIssues(TRD_TEXT, prd).map((i) => ({ ...i, description: i.description.replace(/AC-001-1/gi, 'AC-gone') }));
    expect(check(issues, { prdText: prd }).findings.find((f) => f.code === 'PLAN_AC_MISSING').ids).toEqual(['AC-001-1']);
  });

  test('issue 648: a hostile task id in a bead title never reaches the refusal text unescaped', () => {
    const hostile = '$(touch pwned)"`;x';
    const issues = [...scaffoldedIssues(), { id: 'x', title: `[trd:${SLUG}:task:${hostile}] Stray`, status: 'open', description: 'stray REQ-077 AC-077-1' }];
    const result = check(issues);
    expect(codes(result)).toContain('PLAN_ORPHAN_BEAD');
    for (const f of result.findings) {
      expect(f.message).not.toMatch(/[$`"';\\]/);
      for (const id of f.ids) expect(id).not.toMatch(/[$`"';\\]/);
    }
    expect(formatPlanRefusal(result)).toContain('PLAN_ORPHAN_BEAD');
  });

  test('a bead whose task id the TRD does not define is an orphan', () => {
    const issues = [...scaffoldedIssues(), { id: 'x', title: `[trd:${SLUG}:task:TRD-099] Stray`, status: 'open', description: 'stray' }];
    expect(check(issues).findings.find((f) => f.code === 'PLAN_ORPHAN_BEAD').ids).toEqual(['TRD-099 (x)']);
  });

  test('a REQ or AC id on a bead that the PRD does not define is reported', () => {
    const issues = rewrite(scaffoldedIssues(), 'TRD-001', (d) => `${d}\nAlso see REQ-077 and AC-077-1.`);
    expect(check(issues).findings.find((f) => f.code === 'PLAN_ORPHAN_REF').ids).toEqual(['REQ-077 on TRD-001', 'AC-077-1 on TRD-001']);
  });

  test('closed beads count: the check reads every bead, not only open ones', () => {
    const issues = scaffoldedIssues().map((i) => ({ ...i, status: 'closed' }));
    expect(check(issues).ok).toBe(true);
  });

  test('AC-6: the refusal names every finding and how to fix the plan', () => {
    const text = formatPlanRefusal(check(without(scaffoldedIssues(), 'TRD-002')));
    expect(text).toContain('PLAN_INCOMPLETE');
    expect(text).toContain('PLAN_TASK_MISSING');
    expect(text).toContain('TRD-002');
    expect(text).toMatch(/re-run the scaffold/);
    expect(text).toMatch(/do not skip or override/i);
  });

  test('a PRD the TRD names but that yields no requirements is a refusal, never a silent skip', () => {
    const result = checkPlanCoverage({ parsed: parseTRD(TRD_TEXT), prdContext: { requirements: {}, acs: {} }, slug: SLUG, issues: scaffoldedIssues(), prdNamed: true });
    expect(result.ok).toBe(false);
    expect(codes(result)).toEqual(['PLAN_PRD_UNRESOLVED']);
  });

  test('without a PRD only the task checks apply', () => {
    const result = checkPlanCoverage({ parsed: parseTRD(TRD_TEXT), prdContext: { requirements: {}, acs: {} }, slug: SLUG, issues: without(scaffoldedIssues(), 'TRD-001') });
    expect(codes(result)).toEqual(['PLAN_TASK_MISSING']);
  });
});

describe('trd-cli check-plan', () => {
  let dir;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.homedir(), '.omp-plan-coverage-'));
    fs.mkdirSync(path.join(dir, 'docs', 'TRD'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs', 'PRD'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'TRD', 'valid.md'), TRD_TEXT);
    fs.writeFileSync(path.join(dir, 'docs', 'PRD', 'valid-prd.md'), PRD_TEXT);
    fs.writeFileSync(path.join(dir, 'docs', 'PRD', 'valid.md'), PRD_TEXT);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function cli(issues) {
    const file = path.join(dir, 'issues.json');
    fs.writeFileSync(file, JSON.stringify(issues));
    const out = spawnSync('node', [CLI, 'check-plan', 'docs/TRD/valid.md', '--prd', 'docs/PRD/valid-prd.md', '--issues-json', file], { cwd: dir, encoding: 'utf8' });
    return { status: out.status, json: JSON.parse(out.stdout) };
  }

  test('exit 0 and ok:true for a complete plan', () => {
    expect(cli(scaffoldedIssues())).toMatchObject({ status: 0, json: { ok: true, slug: 'valid' } });
  });

  test('exit 1 with the distinct PLAN_INCOMPLETE code for an incomplete one', () => {
    const out = cli(without(scaffoldedIssues(), 'TRD-001'));
    expect(out.status).toBe(1);
    expect(out.json).toMatchObject({ ok: false, code: 'PLAN_INCOMPLETE' });
    expect(out.json.findings[0].ids).toEqual(['TRD-001']);
  });

  test('check-plan refuses when the TRD names a PRD that cannot be found', () => {
    const file = path.join(dir, 'issues.json');
    fs.writeFileSync(file, JSON.stringify(scaffoldedIssues()));
    const trd = TRD_TEXT.replace('# TRD: Widget', '# TRD: Widget\n\n**PRD Reference:** docs/PRD/does-not-exist.md');
    fs.writeFileSync(path.join(dir, 'docs', 'TRD', 'orphan-prd.md'), trd);
    const out = spawnSync('node', [CLI, 'check-plan', 'docs/TRD/orphan-prd.md', '--issues-json', file], { cwd: dir, encoding: 'utf8' });
    const json = JSON.parse(out.stdout);
    expect(out.status).toBe(1);
    expect(json.findings.map((f) => f.code)).toContain('PLAN_PRD_UNRESOLVED');
  });

  test('AC-7: an unreadable tracker is a refusal, never a pass', () => {
    const out = spawnSync('node', [CLI, 'check-plan', 'docs/TRD/valid.md', '--prd', 'docs/PRD/valid-prd.md'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, ENSEMBLE_TRACKER: 'no-such-adapter' },
    });
    expect(out.status).toBe(1);
    expect(JSON.parse(out.stdout).ok).not.toBe(true);
  });
});

describe('bead-context runs the live plan check', () => {
  let dir;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.homedir(), '.omp-plan-coverage-bc-'));
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.mkdirSync(path.join(dir, 'docs', 'TRD'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'docs', 'PRD'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'TRD', 'valid.md'), TRD_TEXT);
    fs.writeFileSync(path.join(dir, 'docs', 'PRD', 'valid.md'), PRD_TEXT);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function beadContext(issues, extra = []) {
    const beadFile = path.join(dir, 'bead.json');
    const issuesFile = path.join(dir, 'issues.json');
    const bead = issues.find((i) => i.title.includes(':task:TRD-002]'));
    fs.writeFileSync(beadFile, JSON.stringify(bead));
    fs.writeFileSync(issuesFile, JSON.stringify(issues));
    const out = spawnSync('node', [CLI, 'bead-context', '--bead', bead.id, '--issue-json', beadFile, '--issues-json', issuesFile, ...extra], { cwd: dir, encoding: 'utf8' });
    return { status: out.status, json: JSON.parse(out.stdout) };
  }

  test('a complete plan lets the bead through', () => {
    expect(beadContext(scaffoldedIssues())).toMatchObject({ status: 0, json: { ok: true } });
  });

  test('an incomplete plan refuses the bead with PLAN_INCOMPLETE and the findings', () => {
    const out = beadContext(without(scaffoldedIssues(), 'TRD-001-TEST'));
    expect(out.status).toBe(1);
    expect(out.json.ok).toBe(false);
    expect(out.json.planCoverage.code).toBe('PLAN_INCOMPLETE');
    expect(out.json.missing.join('\n')).toContain('PLAN_TASK_MISSING');
    expect(out.json.missing.join('\n')).toContain('TRD-001-TEST');
  });

  test('--no-plan-check skips it (the engine, after its own gate)', () => {
    expect(beadContext(without(scaffoldedIssues(), 'TRD-001-TEST'), ['--no-plan-check']).json.ok).toBe(true);
  });
});

describe('AC-5: every path that starts execution is gated', () => {
  const skills = path.join(__dirname, '..', 'skills');
  const read = (rel) => fs.readFileSync(path.join(skills, rel), 'utf8');
  const gate = /Plan gate[^\n]*bead-context --bead <(ROOT_EPIC_ID|BEAD_ID)>/;

  test.each([
    ['ensemble-beads-build/references/phase-1-preflight.md', 'Resolve LABEL: if LABEL is unset'],
    ['ensemble-beads-build-wave/references/phase-1-preflight.md', '#### Step 1.3'],
    ['ensemble-implement-bead/references/phase-1-preflight.md', '#### Step 1.2'],
  ])('%s checks the plan before its first claim or change', (file, firstChange) => {
    const text = read(file);
    const at = text.search(gate);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(text.indexOf(firstChange));
    expect(text.slice(at, at + 400)).toMatch(/ok:false -> print `missing`/);
  });

  test('the engine gates both `implement next` and `implement delegate`', () => {
    const lib = path.join(__dirname, '..', 'lib', 'engine', 'verbs');
    for (const verb of ['implement-next.js', 'implement-delegate.js']) {
      expect(fs.readFileSync(path.join(lib, verb), 'utf8')).toContain('requireCompletePlan');
    }
  });
});

describe('issue 647: the bypass flag is engine-internal', () => {
  test('no skill or command source names --no-plan-check; only the engine passes it', () => {
    const root = path.join(__dirname, '..');
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'tests') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(md|yaml)$/.test(e.name) && fs.readFileSync(full, 'utf8').includes('no-plan-check')) hits.push(path.relative(root, full));
      }
    };
    walk(path.join(root, 'skills'));
    walk(path.join(root, 'commands'));
    expect(hits).toEqual([]);
    expect(fs.readFileSync(path.join(root, 'lib/engine/verbs/implement-bead-health.js'), 'utf8')).toContain('--no-plan-check');
  });
});

describe('issue 642: shipped skills bundle parity', () => {
  const ROOT = path.join(__dirname, '..', '..', '..');
  const bundle = path.join(ROOT, 'packages', 'skills', 'ensemble', 'packages', 'development');
  const source = path.join(ROOT, 'packages', 'development');
  const files = [
    'lib/plan-coverage.js',
    'lib/trd-cli.js',
    'lib/engine/plan-gate.js',
    'lib/engine/verbs/implement-next.js',
    'lib/engine/verbs/implement-delegate.js',
    'skills/ensemble-beads-build/references/phase-1-preflight.md',
    'skills/ensemble-beads-build-wave/references/phase-1-preflight.md',
    'skills/ensemble-implement-bead/references/phase-1-preflight.md',
  ];

  test.each(files)('bundle copy of %s matches source', (rel) => {
    expect(fs.readFileSync(path.join(bundle, rel), 'utf8')).toBe(fs.readFileSync(path.join(source, rel), 'utf8'));
  });

  test('bundled trd-cli exposes check-plan', () => {
    expect(fs.readFileSync(path.join(bundle, 'lib/trd-cli.js'), 'utf8')).toContain("'check-plan'");
  });
});
