'use strict';

/**
 * `scaffoldComplete` of the plan's live state: a scaffold is done when EVERY bead of the plan of record exists, not only the
 * ones a phase lists. `scaffold-planner.js` also appends a task no phase references and creates a synthesized test per test
 * sub-item of every ordered task, so the expected identities are read from `trd-cli scaffold-plan` itself.
 *
 * The markdown parser cannot produce an unreferenced task (that path is defensive), so the plan is fed to the real
 * `readLiveState` from a stubbed `trd-cli` and tracker list; the integration cases live in `engine-plan-next.test.js`.
 */

jest.mock('../lib/engine/cli-json', () => ({ ...jest.requireActual('../lib/engine/cli-json'), runTrd: jest.fn() }));
jest.mock('../lib/engine/tracker', () => ({ ...jest.requireActual('../lib/engine/tracker'), readIssues: jest.fn() }));

const { runTrd } = require('../lib/engine/cli-json');
const { readIssues } = require('../lib/engine/tracker');
const { readLiveState } = require('../lib/engine/plan');

const SLUG = 'w';
const entry = id => ({ titlePrefix: id === 'epic' ? `[trd:${SLUG}]` : `[trd:${SLUG}:task:${id}]` });
const PLAN = {
  epic: { titlePrefix: `[trd:${SLUG}]` },
  stories: [{ titlePrefix: `[trd:${SLUG}:phase:1]` }],
  tasks: [entry('TRD-001'), entry('LOOSE-1')],
  // LOOSE-1 is in no phase: the planner appends it, and creates a synthesized test for its test sub-item.
  synthesizedTests: [entry('TRD-001-TEST-S1'), entry('LOOSE-1-TEST-S1')],
};
const PREFIXES = [PLAN.epic, ...PLAN.stories, ...PLAN.tasks, ...PLAN.synthesizedTests].map(e => e.titlePrefix);
const issue = (prefix, n) => ({ id: `st-${n}`, status: 'open', title: `${prefix} something`, type: 'task' });

function complete(prefixes) {
  runTrd.mockReturnValue({ exitCode: 0, json: { ok: true, plan: PLAN, slug: SLUG } });
  readIssues.mockReturnValue({ adapter: 'beads', issues: prefixes.map(issue) });
  const state = readLiveState({}, {
    flipCheckboxes: () => ({ changed: [] }),
    phases: [{ n: 1, taskIds: ['TRD-001'] }],
    prBackend: () => null,
    prPlan: {},
    readReview: () => ({ STATE: 'missing' }),
    slug: SLUG,
    strategyInformational: () => false,
    trdPath: 'docs/TRD/w.md',
  });
  return state.scaffoldComplete();
}

describe('scaffoldComplete reads the plan of record', () => {
  test('every planned bead present: complete', () => {
    expect(complete(PREFIXES)).toBe(true);
  });

  test.each(PREFIXES.map(prefix => [prefix]))('only %s missing: not complete, so the scaffold resumes', missing => {
    expect(complete(PREFIXES.filter(prefix => prefix !== missing))).toBe(false);
  });

  test('the synthesized test of a task no phase lists is part of completeness', () => {
    const missing = `[trd:${SLUG}:task:LOOSE-1-TEST-S1]`;
    expect(complete(PREFIXES.filter(prefix => prefix !== missing))).toBe(false);
  });

  test('no epic is not complete, and does not need the plan', () => {
    runTrd.mockClear();
    expect(complete([])).toBe(false);
    expect(runTrd).not.toHaveBeenCalled();
  });

  test('a plan that cannot be read is UNAVAILABLE, never "complete"', () => {
    runTrd.mockReturnValue({ exitCode: 2, json: null });
    readIssues.mockReturnValue({ adapter: 'beads', issues: [issue(PLAN.epic.titlePrefix, 1)] });
    const state = readLiveState({}, { flipCheckboxes: () => ({ changed: [] }), phases: [], prBackend: () => null, prPlan: {}, readReview: () => ({}), slug: SLUG, strategyInformational: () => false, trdPath: 'x.md' });
    expect(state.scaffoldComplete()).toMatchObject({ status: 'UNAVAILABLE', code: 'SCAFFOLD_PLAN_UNREADABLE' });
  });
});
