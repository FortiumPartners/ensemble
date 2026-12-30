'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (`next` follows live state: the whole-run walk and the plan-only exit).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  makeCtx,
  runMain,
  fs,
  path,
  TRD_PATH,
  SLUG,
  BRANCH,
  STORY,
  taskIds,
  epicId,
  REVIEW_PATHS,
  WITH_NODE,
  setPrs,
  scaffoldCalls,
  repo,
  run,
  next,
  write,
  git,
  runAction,
  answerReviewers,
  commitBranchWork,
  nextId,
} = require('./helpers/engine-plan-next-fixture');

jest.setTimeout(240000);

describe('next follows live state, one step at a time', () => {
  test('from a fresh TRD to COMPLETE, each answer follows what the tracker, git and the TRD file now say', () => {
    const fx = repo({ bareOrigin: true });
    // The origin is a plain path, so the PR backend is the caller's to name, on every call.
    const A = ['--pr-backend', 'gh', ...WITH_NODE];
    expect(nextId(fx, A)).toBe('checkout');

    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    expect(nextId(fx, A)).toBe('scaffold');

    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    // The branch's own work lands after the scaffold (a fresh run would call newer sources stale).
    commitBranchWork(fx);
    let answer = next(fx, A).envelope.data;
    expect(answer.ACTION).toMatchObject({ id: 'delegate', kind: 'agent', verb: 'implement delegate' });
    expect(answer.ACTION.args['root-epic-id']).toBe(epicId(fx));
    expect(answer.ACTION.args['max-parallel']).toBe(3);
    expect(answer.COMPLETED).toEqual(['checkout', 'scaffold']);

    // One task left open: the build is not finished.
    const [last, ...rest] = taskIds(fx);
    for (const id of rest) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx, A)).toBe('delegate');

    fx.tracker.setStatus(last, 'closed');
    expect(nextId(fx, A)).toBe('gate-1');

    fx.tracker.setStatus(fx.ids[STORY(1)], 'closed');
    expect(nextId(fx, A)).toBe('gate-2');

    fx.tracker.setStatus(fx.ids[STORY(2)], 'closed');
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION).toMatchObject({ id: 'review-completion', kind: 'agent', verb: 'review run' });
    // The action carries every argument it needs: nothing is left for the caller to invent.
    const head = git(fx, ['rev-parse', 'HEAD']);
    expect(answer.ACTION.args).toMatchObject({
      base: git(fx, ['merge-base', 'refs/remotes/origin/main', 'HEAD']),
      'base-ref': 'main',
      head,
      'review-id': `${SLUG}-completion`,
    });

    // Run THAT action through the real entry point and the real runner; the reviewers answer.
    const started = runAction(fx, answer.ACTION);
    expect(started.envelope.status).toBe('NEEDS_AGENT');
    expect(started.exitCode).toBe(3);
    expect(started.envelope.data.agents.length).toBeGreaterThan(0);
    answerReviewers(started.envelope.data, REVIEW_PATHS);
    const finished = runMain(started.envelope.next.calls[0].args, makeCtx({ cwd: fx.root, env: fx.env }));
    expect(finished.envelope.status).toBe('OK');
    expect(finished.envelope.data).toMatchObject({
      REPORT_PATH: `.ensemble/pr-review/pr-${SLUG}-completion.json`,
      VERDICT: 'PASS',
    });

    // The report `implement close` reads is the one the runner wrote, and `next` advances on it.
    const read = run(fx, 'pr-review');
    expect(read.envelope.data).toMatchObject({ HEAD_SHA: head, LOCAL_PHASE: 'LOCAL_REVIEW_COMPLETE', STATE: 'complete' });
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION.id).toBe('close');
    expect(answer.COMPLETED).toEqual(['checkout', 'scaffold', 'delegate', 'gate-1', 'gate-2', 'review-completion']);

    // The review belongs to the head it read: a later commit makes it due again, with the new head.
    write(fx, 'src/extra.js', 'module.exports = 2;\n');
    git(fx, ['add', '--', 'src/extra.js']);
    git(fx, ['commit', '--quiet', '-m', 'a later commit']);
    answer = next(fx, A).envelope.data;
    expect(answer.ACTION.id).toBe('review-completion');
    expect(answer.ACTION.args.head).toBe(git(fx, ['rev-parse', 'HEAD']));
    expect(answer.ACTION.args.head).not.toBe(head);
    git(fx, ['reset', '--quiet', '--hard', head]);
    expect(nextId(fx, A)).toBe('close');

    fx.tracker.setStatus(epicId(fx), 'closed');
    expect(nextId(fx, A)).toBe('sync-checkboxes');

    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    expect(nextId(fx, A)).toBe('pr-completion');

    // A pushed branch is not a pull request: origin carrying it changes nothing.
    git(fx, ['push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH}`]);
    expect(nextId(fx, A)).toBe('pr-completion');

    // The host reporting an open pull request from the branch is what says the step happened.
    setPrs(fx, [BRANCH]);
    answer = next(fx, A).envelope.data;
    expect(answer.STATE).toBe('COMPLETE');
    expect(answer.ACTION).toBeNull();
  });

  test('a closed epic is COMPLETE, whatever stale evidence the earlier steps left behind', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    // Nothing else is finished: open stories, open tasks, no review. The epic itself is closed.
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    setPrs(fx, [BRANCH]);

    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(0);
    expect(envelope.data.STATE).toBe('COMPLETE');
    expect(envelope.next).toBeNull();
  });

  test('a closed epic whose checkboxes are still unchecked is not COMPLETE', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx)).toBe('sync-checkboxes');
  });
  test('--plan-only ends at EXIT once the scaffold exists', () => {
    const fx = repo();
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    expect(nextId(fx, ['--plan-only'])).toBe('scaffold');
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    const { envelope, exitCode } = next(fx, ['--plan-only']);
    expect(exitCode).toBe(0);
    expect(envelope.data.STATE).toBe('EXIT');
    expect(envelope.data.ACTION).toBeNull();
  });
});
