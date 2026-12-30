'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (`next --advance`: model choices, COMPLETE, repeats and the declared schema).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  buildRegistry,
  makeCtx,
  runMain,
  fs,
  path,
  TRD_PATH,
  BRANCH,
  taskIds,
  epicId,
  WITH_NODE,
  setPrs,
  scaffoldCalls,
  repo,
  next,
  git,
} = require('./helpers/engine-plan-next-fixture');

jest.setTimeout(240000);

describe('next --advance runs the mechanical steps itself and stops where the model is needed', () => {
  // Without it every step costs the model two turns (ask, then run the action), each re-reading the whole context: a model that
  // wrote itself a shell loop finished the same fixture in a quarter of the turns of the skill's one-step-per-turn protocol.
  const A = ['--pr-backend', 'gh', ...WITH_NODE];
  /** The skill records the run's preflight before it first asks `next`; `workflow.branch-create` is checked against it. */
  const preflight = fx => {
    const done = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'env', '--preflight', '--pr-backend', 'gh'], makeCtx({ cwd: fx.root, env: fx.env }));
    expect(done.exitCode).toBe(0);
  };
  const advance = (fx, extra = [], options = {}) => next(fx, ['--advance', ...extra, ...A], options);

  test('a choice the model must make is returned as it is, before any step runs', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);

    // an origin that is a plain path names no host: without --pr-backend, `next` asks for it, interactive or not
    const out = next(fx, ['--advance', ...WITH_NODE], { globals: ['--run-id', 'r1'] });

    expect(out.envelope.status === 'NEEDS_CHOICE' || out.envelope.status === 'REFUSED').toBe(true);
    expect(git(fx, ['branch', '--show-current'])).toBe('main'); // nothing ran
    expect(fx.tracker.issues()).toEqual([]);
  });

  test('a COMPLETE run passes through unchanged and ran nothing', () => {
    const fx = repo({ bareOrigin: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    git(fx, ['push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH}`]);
    setPrs(fx, [BRANCH]);

    const out = advance(fx);

    expect(out.envelope.data).toMatchObject({ STATE: 'COMPLETE', ACTION: null, ADVANCED: [] });
  });

  test('a step that ran and is still the next one is handed back, never run twice', () => {
    const fx = repo({ bareOrigin: true });
    preflight(fx);
    const registry = buildRegistry();
    // The registry's specs are shared module objects: put the real handler back, or every later test sees the stub.
    const spec = registry.get('implement', 'branch');
    const real = spec.handler;
    spec.handler = () => ({ ran: true }); // reports success and changes nothing
    let out;
    try {
      out = runMain(['--run-id', 'r1', '--non-interactive', 'implement', 'next', TRD_PATH, '--advance', ...A], makeCtx({ cwd: fx.root, env: fx.env, registry }));
    } finally {
      spec.handler = real;
    }

    expect(out.envelope.data).toMatchObject({ STATE: 'STEP', ACTION: { id: 'checkout' } });
    // one step run, not a loop: `next` also reads `branch` as a derivation, which is why the handler itself is called more than once
    expect(out.envelope.data.ADVANCED).toEqual([{ id: 'checkout', status: 'OK', verb: 'implement branch' }]);
  });

  test('next now declares that it can write, and --advance is a flag it publishes', () => {
    const spec = buildRegistry().get('implement', 'next');

    expect(spec.sideEffect).toBe('write');
    expect(spec.inputSchema.properties.advance).toEqual({ type: 'boolean' });
    expect(spec.outputSchema.properties.ADVANCED).toBeDefined();
  });
});
