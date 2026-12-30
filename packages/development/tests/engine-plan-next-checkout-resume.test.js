'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (the checkout step: scaffold resume).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  makeCtx,
  runMain,
  SLUG,
  scaffoldCalls,
  repo,
  next,
  runAction,
} = require('./helpers/engine-plan-next-fixture');

jest.setTimeout(240000);

describe('next follows live state, one step at a time', () => {
  describe('the checkout step runs as returned, and the next call is not refused for the change it made', () => {
    /** A fresh repo whose `next` has returned checkout and whose action has been RUN. */
    function checkedOut() {
      const fx = repo();
      const first = next(fx);
      expect({ error: first.envelope.error, status: first.envelope.status }).toEqual({ error: undefined, status: 'OK' });
      expect(first.envelope.data.ACTION).toMatchObject({ id: 'checkout', verb: 'implement branch' });
      const preflight = runMain(['implement', 'env', '--preflight', '--run-id', 'r1'], makeCtx({ cwd: fx.root, env: fx.env }));
      expect(preflight.exitCode).toBe(0);
      // Run THAT action through the real entry point, not a hand-made `git switch`.
      const applied = runAction(fx, first.envelope.data.ACTION);
      expect(applied.exitCode).toBe(0);
      expect(applied.envelope.data.APPLIED).toBe(true);
      return fx;
    }

    test('a scaffold that crashed partway (an epic and some beads) is not reported done: next resumes it', () => {
      const fx = checkedOut();
      const calls = scaffoldCalls(fx);
      fx.ids = fx.tracker.seedFromPlan({ ...calls, creates: calls.creates.slice(0, calls.creates.length - 3) });
      expect(Object.keys(fx.ids)).toHaveLength(calls.creates.length - 3);
      expect(fx.ids[`[trd:${SLUG}]`]).toBeDefined();

      const answer = next(fx).envelope.data;
      expect(answer.ACTION).toMatchObject({ id: 'scaffold', verb: 'implement scaffold' });
      expect(answer.COMPLETED).not.toContain('scaffold');

      // The resumed scaffold creates only what is missing, after which the plan moves on.
      expect(runAction(fx, answer.ACTION).exitCode).toBe(0);
      expect(next(fx).envelope.data.COMPLETED).toContain('scaffold');
    });

    test('a scaffold that crashed before its last synthesized test bead is not done: it resumes and creates only that bead', () => {
      const fx = checkedOut();
      const calls = scaffoldCalls(fx);
      // The plan creates epic, stories, tasks, then synthesized tests: the fixture TRD has one, and it is the last create.
      const last = calls.creates[calls.creates.length - 1];
      expect(last.titlePrefix).toMatch(/:task:TRD-001-TEST-S1\]$/);
      fx.ids = fx.tracker.seedFromPlan({ ...calls, creates: calls.creates.slice(0, -1) });
      const before = fx.tracker.mutations().length;

      const answer = next(fx).envelope.data;
      expect(answer.ACTION).toMatchObject({ id: 'scaffold', verb: 'implement scaffold' });

      const out = runAction(fx, answer.ACTION);
      expect(out.exitCode).toBe(0);
      expect(out.envelope.data.BEADS).toMatchObject({ created: 1, reused: calls.creates.length - 1 });
      const creates = fx.tracker.mutations().slice(before).filter(argv => argv[0] === 'create' || argv[0] === 'create-detailed');
      expect(creates).toHaveLength(1);
      expect(next(fx).envelope.data.COMPLETED).toContain('scaffold');
    });

  });
});
