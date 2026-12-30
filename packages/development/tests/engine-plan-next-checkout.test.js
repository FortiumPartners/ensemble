'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (the checkout step: the saved choices).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  makeCtx,
  runMain,
  fs,
  path,
  TRD_PATH,
  BRANCH,
  repo,
  next,
  write,
  git,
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

    test('the branch choices the action wrote into the TRD are the engine\'s own change, not dirt', () => {
      const fx = checkedOut();
      // The producer really changed the TRD (it is the saved choices), and nothing else.
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);
      expect(git(fx, ['diff', '--', TRD_PATH])).toContain('ensemble_implement_trd_beads');

      const { envelope, exitCode } = next(fx);
      expect(exitCode).toBe(0);
      expect(envelope.data.ACTION).toMatchObject({ id: 'scaffold' });
      expect(envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('stay');
      // The gate still saw the file: it reports it as the engine's, not by hiding the tree.
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);
    });

    test('the scaffold commits the saved choices, so the next wave\'s preflight finds nothing outside .beads/', () => {
      const fx = checkedOut();
      const action = next(fx).envelope.data.ACTION;
      expect(action).toMatchObject({ id: 'scaffold' });
      expect(git(fx, ['branch', '--show-current'])).toBe(BRANCH);
      const before = git(fx, ['rev-parse', 'HEAD']);
      expect(git(fx, ['status', '--porcelain'])).toBe(`M ${TRD_PATH}`);

      const out = runAction(fx, action);
      expect(out.exitCode).toBe(0);

      const dirt = git(fx, ['status', '--porcelain']).split('\n').filter(line => line !== '' && !line.slice(3).startsWith('.beads/'));
      expect(dirt).toEqual([]);
      expect(git(fx, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
      expect(git(fx, ['show', '--name-only', '--format=%s', 'HEAD'])).toBe(`chore(trd): record implement-trd-tasks choices\n\n${TRD_PATH}`);
    });

    test('the scaffold leaves the TRD alone when the owner also edited it, or when the branch is the default', () => {
      const edited = checkedOut();
      const editedAction = next(edited).envelope.data.ACTION;
      write(edited, TRD_PATH, `${fs.readFileSync(path.join(edited.root, TRD_PATH), 'utf8')}\nowner note\n`);
      const headBefore = git(edited, ['rev-parse', 'HEAD']);
      expect(runAction(edited, editedAction).exitCode).toBe(0);
      expect(git(edited, ['rev-parse', 'HEAD'])).toBe(headBefore);
      expect(git(edited, ['status', '--porcelain'])).toContain(TRD_PATH);

      const onMain = checkedOut();
      const mainAction = next(onMain).envelope.data.ACTION;
      git(onMain, ['switch', '--quiet', '-c', 'main']);
      const mainHead = git(onMain, ['rev-parse', 'HEAD']);
      expect(runAction(onMain, mainAction).exitCode).toBe(0);
      expect(git(onMain, ['rev-parse', 'HEAD'])).toBe(mainHead);
    });

  });
});
