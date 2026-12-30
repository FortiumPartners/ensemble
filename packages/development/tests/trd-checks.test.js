'use strict';

/**
 * Behavioral tests for the trd-cli requirement-check subcommands
 * (validate, analyze, req-status, verify) against fixture TRDs.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { runValidate, runAnalyze, runReqStatus, runVerify } = require('../lib/trd-cli');

const CLI = path.join(__dirname, '..', 'lib', 'trd-cli.js');
const FX = path.join(__dirname, 'fixtures', 'trd-checks');
const fx = (name) => path.join(FX, name);
const codes = (list) => list.map((e) => e.code);

describe('validate', () => {
  test('valid TRD + PRD passes with no errors or warnings', () => {
    const r = runValidate([fx('valid.md'), '--prd', fx('valid-prd.md')]);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.stats).toMatchObject({ tasks: 4, implTasks: 2, testTasks: 2, prdRequirements: 2 });
    expect(r.skipped).toEqual([]);
  });

  test('without a PRD the PRD-dependent checks are skipped, not passed', () => {
    const r = runValidate([fx('valid.md')]);
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([
      'orphaned_satisfies',
      'requirement_coverage',
      'ac_references',
      'ac_coverage',
      'ac_test_coverage',
    ]);
  });

  test('dependency cycle is an error naming the cycle', () => {
    const r = runValidate([fx('cyclic.md')]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['DEPENDENCY_CYCLE']);
    expect(new Set(r.errors[0].cycle)).toEqual(new Set(['TRD-001', 'TRD-002', 'TRD-003']));
    expect(r.errors[0].cycle[0]).toBe(r.errors[0].cycle[r.errors[0].cycle.length - 1]);
  });

  test('missing Master Task List section; heading-style ids are not tasks', () => {
    const r = runValidate([fx('missing-section.md')]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['MISSING_MASTER_TASK_LIST', 'NO_TASKS']);
    expect(r.stats.tasks).toBe(0);
  });

  test('unresolved dependency errors; cross-TRD refs are tolerated and counted', () => {
    const r = runValidate([fx('unresolved-dep.md')]);
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ code: 'UNRESOLVED_DEPENDENCY', task: 'TRD-001', dep: 'TRD-099' });
    expect(r.stats.externalDependencies).toBe(1);
  });

  test('traceability: orphaned satisfies, an uncovered requirement and unclaimed ACs are errors; bad AC ref and missing test pair are warnings', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-'));
    const trd = path.join(tmp, 'trace.md');
    fs.writeFileSync(
      trd,
      [
        '# TRD: Trace',
        '',
        '## Master Task List',
        '',
        '### Phase 1: X',
        '',
        '- [ ] **TRD-001**: Impl (1h) [satisfies REQ-009]',
        '  - Implementation AC:',
        '    - [ ] a',
        '- [ ] **TRD-002**: Impl2 (1h) [satisfies REQ-001]',
        '  - Implementation AC:',
        '    - [ ] a',
        '- [ ] **TRD-002-TEST**: T (1h) [verifies TRD-002]',
        '  - Test AC:',
        '    - [ ] a',
        '    - Validates PRD ACs: AC-777-1',
        '',
      ].join('\n')
    );
    const r = runValidate([trd, '--prd', fx('valid-prd.md')]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors).sort()).toEqual(
      ['ORPHANED_SATISFIES', 'UNCLAIMED_AC', 'UNCLAIMED_AC', 'UNCOVERED_REQUIREMENT'].sort()
    );
    expect(r.errors.find((e) => e.code === 'ORPHANED_SATISFIES')).toMatchObject({ task: 'TRD-001', req: 'REQ-009' });
    expect(r.errors.find((e) => e.code === 'UNCOVERED_REQUIREMENT').req).toBe('REQ-002');
    expect(r.errors.filter((e) => e.code === 'UNCLAIMED_AC').map((e) => e.ac).sort()).toEqual(['AC-001-1', 'AC-002-1']);
    expect(codes(r.warnings).sort()).toEqual(['INVALID_AC_REFERENCE', 'MISSING_TEST_PAIR'].sort());
    expect(r.warnings.find((w) => w.code === 'MISSING_TEST_PAIR').task).toBe('TRD-001');
  });

  test('explicit --prd that does not exist is an error', () => {
    expect(() => runValidate([fx('valid.md'), '--prd', fx('nope.md')])).toThrow(/PRD file not found/);
  });
});

// The audit of missed acceptance criteria (see CHANGELOG): coverage was checked per requirement,
// so a PRD criterion no task claimed produced `ok: true` with no warning. Every criterion must
// now be claimed by a task, and by a test task, or be declared manual with a reason.
describe('validate: acceptance-criterion coverage', () => {
  const prd = fx('ac-prd.md');

  test('a PRD criterion that no task claims is an error naming the criterion', () => {
    const r = runValidate([fx('ac-unclaimed.md'), '--prd', prd]);
    expect(r.ok).toBe(false);
    const unclaimed = r.errors.filter((e) => e.code === 'UNCLAIMED_AC');
    expect(unclaimed.map((e) => e.ac)).toEqual(['AC-001-2', 'AC-001-3']);
    expect(unclaimed[0].message).toMatch(/AC-001-2/);
    // The requirement itself IS covered, which is exactly why per-requirement coverage let this through.
    expect(codes(r.errors)).not.toContain('UNCOVERED_REQUIREMENT');
    expect(r.passed).not.toContain('ac_coverage');
  });

  test('a criterion claimed only by an implementation task has no test task proving it', () => {
    const r = runValidate([fx('ac-untested.md'), '--prd', prd]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['UNTESTED_AC']);
    expect(r.errors[0]).toMatchObject({ ac: 'AC-001-2', tasks: ['TRD-001'] });
  });

  test('a Validates PRD ACs list wrapped over several lines claims every criterion on it', () => {
    const r = runValidate([fx('ac-wrapped.md'), '--prd', prd]);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.passed).toEqual(expect.arrayContaining(['ac_coverage', 'ac_test_coverage']));
  });

  test('a criterion declared manually verified, with a reason, is accepted and reported', () => {
    const r = runValidate([fx('ac-manual.md'), '--prd', prd]);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.manualAcs).toEqual([
      expect.objectContaining({ ac: 'AC-001-2', task: 'TRD-001-TEST', reason: expect.stringMatching(/rendered report/) }),
    ]);
  });

  test('a joining "and" between manual AC ids is not counted as a reason', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-manual-and-'));
    try {
      const src = fs.readFileSync(fx('ac-manual-no-reason.md'), 'utf8');
      const file = path.join(dir, 'trd.md');
      fs.writeFileSync(file, src.replace('Manually verified PRD ACs: AC-001-2', 'Manually verified PRD ACs: AC-001-2 and AC-001-2 - tbd'));
      const r = runValidate([file, '--prd', prd]);
      expect(codes(r.errors)).toEqual(['MANUAL_AC_NO_REASON']);
      const { parseTRD } = require('../lib/trd-parser');
      const task = Object.values(parseTRD(fs.readFileSync(file, 'utf8')).tasksById).find((t) => t.manualAcs.length > 0);
      expect(task.manualAcs).toEqual([{ ac: 'AC-001-2', reason: 'tbd' }]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('a wrapped AC list line is matched in linear time (#654)', () => {
    const { extractManualAcs } = require('../lib/trd-parser');
    const ids = (n, gap) => Array.from({ length: n }, (_, i) => `AC-1-${i + 1}`).join(gap);
    const timed = (text) => { const t = Date.now(); const r = extractManualAcs(text); return { r, ms: Date.now() - t }; };

    test.each([[26, ' '], [16, '   '], [18, '  ']])('%i ids joined by %j then prose does not backtrack', (n, gap) => {
      const { ms } = timed(`Manually verified PRD ACs: AC-9-9\n${ids(n, gap)} then some prose\n`);
      expect(ms).toBeLessThan(500);
    });

    test('a wrapped list of ids on the next line is still folded into the claim', () => {
      const { r } = timed('Manually verified PRD ACs: AC-1-1,\n  AC-1-2, and AC-1-3\n  - needs a human eye');
      expect(r.map((x) => x.ac)).toEqual(expect.arrayContaining(['AC-1-1', 'AC-1-2', 'AC-1-3']));
    });
  });

  describe('manual AC reason parsing keeps author prose intact', () => {
    const { extractManualAcs } = require('../lib/trd-parser');
    const manual = (v) => extractManualAcs(`Manually verified PRD ACs: ${v}`);

    test('a joining "and" between ids is dropped, leaving only the reason', () => {
      expect(manual('AC-001-1 and AC-001-2 - tbd')).toEqual([
        { ac: 'AC-001-1', reason: 'tbd' },
        { ac: 'AC-001-2', reason: 'tbd' },
      ]);
    });

    test('an "and" inside reason prose is kept', () => {
      expect(manual('AC-001-1 - UI and UX')).toEqual([{ ac: 'AC-001-1', reason: 'UI and UX' }]);
      expect(manual('AC-001-2 - needs a human and a rendered report')).toEqual([
        { ac: 'AC-001-2', reason: 'needs a human and a rendered report' },
      ]);
    });

    test('a comma plus "and" id list captures every id and a clean reason', () => {
      expect(manual('AC-001-1, AC-001-2 and AC-001-3 - reason words here')).toEqual([
        { ac: 'AC-001-1', reason: 'reason words here' },
        { ac: 'AC-001-2', reason: 'reason words here' },
        { ac: 'AC-001-3', reason: 'reason words here' },
      ]);
    });

    test('a serial comma list ", and" leaves a clean reason', () => {
      expect(manual('AC-1-1, AC-1-2, and AC-1-3 need a human eye')).toEqual([
        { ac: 'AC-1-1', reason: 'need a human eye' },
        { ac: 'AC-1-2', reason: 'need a human eye' },
        { ac: 'AC-1-3', reason: 'need a human eye' },
      ]);
      expect(manual('AC-1-1, and AC-1-2: visual')).toEqual([
        { ac: 'AC-1-1', reason: 'visual' },
        { ac: 'AC-1-2', reason: 'visual' },
      ]);
      expect(manual('AC-1-1 & AC-1-2 - visual')).toEqual([
        { ac: 'AC-1-1', reason: 'visual' },
        { ac: 'AC-1-2', reason: 'visual' },
      ]);
    });
  });

  test('a manual declaration without a reason is an error', () => {
    const r = runValidate([fx('ac-manual-no-reason.md'), '--prd', prd]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['MANUAL_AC_NO_REASON']);
    expect(r.errors[0].ac).toBe('AC-001-2');
  });

  test('a TRD that names a PRD which cannot be found is an error, not a skipped check', () => {
    const r = runValidate([fx('prd-missing.md')]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['PRD_UNRESOLVED']);
    expect(r.errors[0].message).toMatch(/does-not-exist-anywhere/);
  });

  test('a PRD that has no parseable requirements is an error, not a skipped check', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-'));
    const emptyPrd = path.join(tmp, 'prd.md');
    fs.writeFileSync(emptyPrd, '# PRD\n\nRequirement one. Requirement two.\n');
    const r = runValidate([fx('ac-wrapped.md'), '--prd', emptyPrd]);
    expect(r.ok).toBe(false);
    expect(codes(r.errors)).toEqual(['PRD_UNPARSED']);
  });

  test('no PRD named at all still skips the PRD-dependent checks, and says so', () => {
    const r = runValidate([fx('valid.md')]);
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual(
      expect.arrayContaining(['orphaned_satisfies', 'requirement_coverage', 'ac_references', 'ac_coverage', 'ac_test_coverage'])
    );
  });
});

describe('analyze', () => {
  test('valid fixture: phases, depth, estimates, verdict READY', () => {
    const r = runAnalyze([fx('valid.md'), '--prd', fx('valid-prd.md')]);
    expect(r.verdict).toBe('READY');
    expect(r.phases.map((p) => [p.n, p.tasks, p.hours])).toEqual([[1, 2, 3], [2, 2, 1]]);
    expect(r.dependencies.maxDepth).toBe(3);
    expect(r.dependencies.criticalPathEnd).toBe('TRD-002-TEST');
    expect(r.estimates).toEqual({ totalHours: 4, missing: ['TRD-002'] });
    expect(r.traceability.uncoveredRequirements).toEqual([]);
    expect(r.prd).toMatchObject({ requirements: 2, acceptanceCriteria: 2, hasNonGoals: true, hasConstraints: true });
  });

  test('cycle yields NOT READY and reports cycles with null depth ignored', () => {
    const r = runAnalyze([fx('cyclic.md')]);
    expect(r.verdict).toBe('NOT READY');
    expect(r.dependencies.cycles).toHaveLength(1);
    expect(r.dependencies.maxDepth).toBe(0);
  });

  test('missing estimates and untraced impl tasks are listed', () => {
    const r = runAnalyze([fx('unresolved-dep.md')]);
    expect(r.estimates.missing).toEqual([]);
    expect(r.traceability.implTasksWithoutSatisfies).toEqual(['TRD-001', 'TRD-002']);
    const valid = runAnalyze([fx('valid.md')]);
    expect(valid.traceability.implTasksWithoutSatisfies).toEqual([]);
  });
});

describe('req-status', () => {
  test('checkbox rollup by phase and requirement status from checkboxes', () => {
    const r = runReqStatus([fx('valid.md'), '--prd', fx('valid-prd.md')]);
    expect(r.checklist).toMatchObject({ total: 4, done: 2, pct: 50 });
    expect(r.checklist.phases.map((p) => [p.n, p.done, p.total, p.pct])).toEqual([[1, 2, 2, 100], [2, 0, 2, 0]]);
    const byReq = Object.fromEntries(r.requirements.map((q) => [q.req, q.status]));
    expect(byReq).toEqual({ 'REQ-001': 'SATISFIED', 'REQ-002': 'PENDING' });
    expect(r.summary).toEqual({ SATISFIED: 1, IN_PROGRESS: 0, PENDING: 1, NOT_PLANNED: 0 });
  });

  test('bead statuses override checkboxes; --verified gates SATISFIED; both br list shapes accepted', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-'));
    const issues = [
      { id: 'a', title: '[trd:valid:task:TRD-001-TEST] t', status: 'closed' },
      { id: 'b', title: '[trd:valid:task:TRD-002-TEST] t', status: 'in_progress' },
      { id: 'c', title: '[trd:other:task:TRD-002-TEST] t', status: 'closed' },
    ];
    for (const [name, payload] of [['bare.json', issues], ['wrapped.json', { issues, total: 3 }]]) {
      const file = path.join(tmp, name);
      fs.writeFileSync(file, JSON.stringify(payload));
      const r = runReqStatus([fx('valid.md'), '--prd', fx('valid-prd.md'), '--issues-json', file, '--verified', 'REQ-001']);
      const byReq = Object.fromEntries(r.requirements.map((q) => [q.req, q.status]));
      expect(byReq).toEqual({ 'REQ-001': 'SATISFIED', 'REQ-002': 'IN_PROGRESS' });
    }
    const file = path.join(tmp, 'bare.json');
    const unverified = runReqStatus([fx('valid.md'), '--prd', fx('valid-prd.md'), '--issues-json', file, '--verified', '']);
    const req1 = unverified.requirements.find((q) => q.req === 'REQ-001');
    expect(req1.status).toBe('IN_PROGRESS');
    expect(req1.note).toMatch(/no req-verified token/);
  });

  describe('comment evidence (--comments-json)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-ev-'));
    const write = (name, payload) => {
      const file = path.join(tmp, name);
      fs.writeFileSync(file, JSON.stringify(payload));
      return file;
    };
    const issues = write('issues.json', [
      { id: 'br-a', title: '[trd:valid:task:TRD-001-TEST] t', status: 'closed' },
      { id: 'br-b', title: '[trd:valid:task:TRD-002-TEST] t', status: 'closed' },
    ]);
    const run = (comments, extra) =>
      runReqStatus([fx('valid.md'), '--prd', fx('valid-prd.md'), '--issues-json', issues, ...(comments ? ['--comments-json', comments] : []), ...(extra || [])]);
    const byReq = (r) => Object.fromEntries(r.requirements.map((q) => [q.req, q]));

    test('closed bead with PASSED verdict is SATISFIED; FAILED or missing verdict is not', () => {
      const comments = write('c1.json', [
        { beadId: 'br-a', comments: ['status:closed qa:backend verdict:passed req-satisfied:REQ-001 ac-proven:AC-001-1'] },
        { beadId: 'br-b', comments: ['status:closed qa:backend verdict:failed req-satisfied:REQ-002'] },
      ]);
      const r = run(comments);
      expect(r.evidence).toBe('verdict-verified');
      expect(byReq(r)['REQ-001'].status).toBe('SATISFIED');
      expect(byReq(r)['REQ-002'].status).toBe('IN_PROGRESS');
      expect(byReq(r)['REQ-002'].note).toMatch(/PASSED verdict/);

      const noVerdict = write('c2.json', { 'br-a': ['status:closed done'], 'br-b': [] });
      const r2 = run(noVerdict);
      expect(byReq(r2)['REQ-001'].status).toBe('IN_PROGRESS');
      expect(byReq(r2)['REQ-002'].status).toBe('IN_PROGRESS');
    });

    test('ac-proven tokens (bead and epic comments, br comment-list shape) populate acsProven', () => {
      const comments = write('c3.json', [
        { id: 1, issue_id: 'br-a', author: 'x', text: 'status:closed verdict:passed req-satisfied:REQ-001 ac-proven:AC-001-1, AC-001-2' },
        { id: 2, issue_id: 'br-epic', author: 'x', text: 'req-verified:REQ-001 by:TRD-001-TEST qa:backend ac-proven:AC-001-3' },
      ]);
      const q = byReq(run(comments))['REQ-001'];
      expect(q.acsProven).toEqual(['AC-001-1', 'AC-001-2', 'AC-001-3']);
      expect(byReq(run(comments))['REQ-002'].acsProven).toEqual([]);
    });

    test('without comments the result is labelled closed-only and acsProven is empty', () => {
      const r = run(null);
      expect(r.evidence).toBe('closed-only');
      expect(byReq(r)['REQ-001'].status).toBe('SATISFIED');
      expect(byReq(r)['REQ-001'].acsProven).toEqual([]);
    });

    test('unreadable comments file is an error', () => {
      expect(() => run(path.join(tmp, 'nope.json'))).toThrow(/comments/i);
    });
  });

  test('requirement with no test task is NOT_PLANNED', () => {
    const r = runReqStatus([fx('unresolved-dep.md')]);
    expect(r.requirements).toEqual([]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-'));
    const trd = path.join(tmp, 'np.md');
    fs.writeFileSync(trd, '# T\n\n## Master Task List\n\n### Phase 1: X\n\n- [ ] **TRD-001**: Impl (1h) [satisfies REQ-001]\n');
    expect(runReqStatus([trd]).requirements[0].status).toBe('NOT_PLANNED');
  });
});

describe('verify', () => {
  test('checkbox mode builds the chain from the TRD and writes a report on request', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trd-checks-'));
    const report = path.join(tmp, 'out', 'report.md');
    const r = runVerify([fx('valid.md'), '--prd', fx('valid-prd.md'), '--report-path', report]);
    expect(r.ok).toBe(true);
    expect(r.chain.map((c) => c.req_id)).toEqual(['REQ-001', 'REQ-002']);
    const req1 = r.chain.find((c) => c.req_id === 'REQ-001');
    expect(req1.primary_impl_task_id).toBe('TRD-001');
    expect(req1.primary_test_task_id).toBe('TRD-001-TEST');
    // Complete impl but tests were not run (no --run-tests): partial, never verified.
    expect(req1.verdict).toBe('partial');
    expect(r.chain.find((c) => c.req_id === 'REQ-002').verdict).toBe('in_progress');
    expect(r.verdict).toBe('PARTIAL');
    expect(fs.readFileSync(report, 'utf8')).toContain('| REQ-001 |');
  });

  test('invalid mode and TRD without tasks are errors', () => {
    expect(() => runVerify([fx('valid.md'), '--mode', 'bogus'])).toThrow(/Invalid --mode/);
    expect(() => runVerify([fx('missing-section.md')])).toThrow(/no tasks found/);
    expect(() => runVerify([fx('valid.md'), '--mode', 'beads'])).toThrow(/requires --beads-evidence/);
  });
});

describe('executable', () => {
  test.each(['validate', 'analyze', 'req-status'])('%s prints one JSON object and exits 0', (sub) => {
    const res = spawnSync('node', [CLI, sub, fx('valid.md')], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(() => JSON.parse(res.stdout)).not.toThrow();
  });

  test('missing file reports {error} and exits 1', () => {
    const res = spawnSync('node', [CLI, 'validate', fx('absent.md')], { encoding: 'utf8' });
    expect(res.status).toBe(1);
    expect(JSON.parse(res.stdout).error).toMatch(/Cannot read TRD file/);
  });
});
