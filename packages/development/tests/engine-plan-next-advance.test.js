'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (`next --advance` runs the mechanical steps: the first walk).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  makeCtx,
  runMain,
  fs,
  path,
  BRANCH,
  WITH_NODE,
  repo,
  next,
  git,
} = require('./helpers/engine-plan-next-fixture');

jest.setTimeout(240000);

describe('next --advance runs the mechanical steps itself and stops where the model is needed', () => {
  // Without it every step costs the model two turns (ask, then run the action), each re-reading the whole context: a model that
  // wrote itself a shell loop finished the same fixture in a quarter of the turns of the skill's one-step-per-turn protocol.
  const ledger = fx => {
    const dir = path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'ledger');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
  };
  const A = ['--pr-backend', 'gh', ...WITH_NODE];
  /** The skill records the run's preflight before it first asks `next`; `workflow.branch-create` is checked against it. */
  const preflight = fx => {
    const done = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'env', '--preflight', '--pr-backend', 'gh'], makeCtx({ cwd: fx.root, env: fx.env }));
    expect(done.exitCode).toBe(0);
  };
  const advance = (fx, extra = [], options = {}) => next(fx, ['--advance', ...extra, ...A], options);

  test('from a fresh TRD it checks out and scaffolds, then hands the builder wave to the model in one call', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = advance(fx);

    expect({ exit: out.exitCode, status: out.envelope.status, error: out.envelope.error }).toEqual({ error: undefined, exit: 3, status: 'NEEDS_AGENT' });
    expect(out.envelope.data.agents.map(agent => agent.name)).toEqual(['wave']);
    expect(out.envelope.data.advanced.map(step => step.id)).toEqual(['checkout', 'scaffold', 'delegate']);
    expect(out.envelope.data.advanced[2]).toMatchObject({ status: 'NEEDS_AGENT', verb: 'implement delegate' });
    // what the steps did is real: the branch exists and the tracker holds the scaffolded beads
    expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH);
    expect(fx.tracker.issues().length).toBeGreaterThan(0);
    // and the hand-off is the same one the model would have been given by running `implement delegate` itself
    expect(out.envelope.next.verb).toBe('implement accept');
  });

  test('without --advance nothing runs: the same call only names the step', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = next(fx, A);

    expect(out.envelope.data).toMatchObject({ STATE: 'STEP', ACTION: { id: 'checkout' } });
    expect(out.envelope.data.ADVANCED).toBeUndefined();
    expect(git(fx, ['branch', '--show-current'])).toBe('main');
    expect(fx.tracker.issues()).toEqual([]);
  });

  test('--plan-only --advance does the whole plan and stops at EXIT, listing what ran', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    const out = advance(fx, ['--plan-only']);

    expect(out.exitCode).toBe(0);
    expect(out.envelope.data).toMatchObject({ ACTION: null, STATE: 'EXIT' });
    expect(out.envelope.data.ADVANCED.map(step => step.id)).toEqual(['checkout', 'scaffold']);
    expect(out.envelope.data.ADVANCED.every(step => step.status === 'OK')).toBe(true);
  });

  test('the steps it runs leave the audit record a call under --run-id leaves, each under its own verb', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    advance(fx, ['--plan-only']);

    const records = ledger(fx);
    expect(records.map(record => record.step)).toEqual(expect.arrayContaining(['implement branch', 'implement scaffold']));
    expect(records.every(record => /^[0-9a-f]{64}$/.test(record.input_sha256) && /^[0-9a-f]{64}$/.test(record.output_sha256))).toBe(true);
  });

  test('a step that refuses comes back as its own refusal, with the steps before it already done', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);
    fx.tracker.failCreateAt(10);

    const refused = advance(fx, ['--plan-only']);

    // exactly what `implement scaffold` answers when a create fails: its own code, naming the bead
    expect(refused.exitCode).toBe(1);
    expect(refused.envelope.status).toBe('REFUSED');
    expect(refused.envelope.error.code).toBe('CREATE_FAILED');
    expect(refused.envelope.error.message).toMatch(/could not create bead/);
    expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH); // the checkout before it already ran
    expect(fx.tracker.issues()).toHaveLength(9); // and nothing further was created
    expect(refused.envelope.ok).toBe(false); // a refusal is the step's own answer, not a list of steps
  });


});
