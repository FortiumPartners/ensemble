'use strict';

/**
 * TRD-018-TEST (TRD-2026-d571763f): the test gate, the prose and the grader.
 * Phase and completion pull requests, `ensemble implement pr`. Every scenario drives the real entry point
 * `main(argv, ctx)` against a real git repository whose `origin` is a real bare repository, with real adapters
 * over stub binaries; whether something was pushed is read off `git ls-remote`, and whether a pull request was
 * created or proposed off the stubs' call log, never off the verb's own report. The prose hand-off is driven
 * end to end: the verb answers `NEEDS_AGENT`, the test writes the result file, `implement accept` records it,
 * and the verb is run again.
 *
 * The scenarios are split over engine-implement-pr{,-b,-c,-d,-e}.test.js so jest runs them in parallel; the
 * fixture and helpers are shared through helpers/engine-pr-repo.js.
 */

const fs = require('fs');
const path = require('path');

const {
  PHASE_1_BRANCH,
  PROSE,
  RUN,
  SLUG,
  STACKED,
  callLog,
  externalCalls,
  git,
  phase1,
  prRepo,
  remoteBranches,
  runPr,
  runWithProse,
  supplyProse,
} = require('./helpers/engine-pr-repo');

jest.setTimeout(240000);

describe('the tests gate the PR', () => {
  test('failing full tests are REFUSED, and no prose was requested and nothing left the repository', () => {
    const fx = prRepo();
    fx.tracker.setTestResult({ failed: 2, passed: 7, success: false, total: 9 });

    const { envelope, exitCode } = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(exitCode).not.toBe(0);
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('TESTS_FAILED');
    expect(envelope.error.message).toContain('PR creation blocked');
    expect(externalCalls(fx)).toEqual([]);
    expect(remoteBranches(fx)).toEqual(['main']);
    expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'engine', RUN, 'briefs'))).toBe(false);
  });

  test('the suite that runs is the whole one, not the phase files', () => {
    const fx = prRepo();
    runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
    const runs = callLog(fx).filter(line => line.startsWith('test-run '));

    expect(runs).toEqual(['test-run .']);
  });
});

describe('the Risk and How-to-revert prose is the model\'s, and only that', () => {
  test('no accepted prose: NEEDS_AGENT for pr-prose, bound to this branch, before anything is pushed', () => {
    const fx = prRepo();
    const { envelope, exitCode } = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(exitCode).toBe(3);
    expect(envelope.status).toBe('NEEDS_AGENT');
    const [agent] = envelope.data.agents;
    expect(agent.role).toBe('pr-prose');
    const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agent.briefPath), 'utf8'));
    expect(brief.branch).toBe(PHASE_1_BRANCH);
    expect(brief.base).toBe(git(fx, ['merge-base', 'main', 'HEAD']));
    expect(envelope.next.verb).toBe('implement accept');
    expect(externalCalls(fx)).toEqual([]);
  });

  test('supplied prose is inserted unedited between the template headings', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });

    expect(envelope.status).toBe('OK');
    expect(envelope.data.BODY).toContain(`## Risk\n${PROSE.risk}\n`);
    expect(envelope.data.BODY).toContain(`## How to revert\n${PROSE.howToRevert}\n`);
  });

  test('prose accepted for an earlier HEAD is not reused after a new commit', () => {
    const fx = prRepo();
    const first = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
    supplyProse(fx, first.envelope);

    fs.writeFileSync(path.join(fx.root, 'more.js'), 'module.exports = 1;\n');
    git(fx, ['add', '--', 'more.js']);
    git(fx, ['commit', '--quiet', '-m', 'more']);

    const again = runPr(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
    expect(again.envelope.status).toBe('NEEDS_AGENT');
    expect(externalCalls(fx)).toEqual([]);
  });
});

describe('the body is graded before anything is created', () => {
  test('a How to revert that says nothing is REFUSED naming the section, and nothing is pushed', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' }, { ...PROSE, howToRevert: '.' });

    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('PR_BODY_GRADE_FAILED');
    expect(envelope.error.message).toContain('how-to-revert');
    expect(envelope.error.message).not.toContain('risk');
    expect(externalCalls(fx)).toEqual([]);
    expect(remoteBranches(fx)).toEqual(['main']);
  });

  test('every section and the Directed by line are in a body the grader accepts', () => {
    const fx = prRepo();
    const { envelope } = runWithProse(fx, phase1, { ...STACKED, ENSEMBLE_PR_BACKEND: 'gh' });
    const body = envelope.data.BODY;

    expect(body).toContain(`PR/Phase 1 of TRD ${SLUG}.`);
    expect(body).toContain('**Shippable:** widgets can be stored');
    expect(body).toMatch(/Strategy: \w[\w-]*\. Tasks: .*TRD-001.*\. Bead: \S+\./);
    expect(body).toContain('## Testing');
    expect(body).toContain('PASSED (9/9)');
    expect(body).toContain('not measured');
  });
});
