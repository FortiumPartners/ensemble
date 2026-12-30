'use strict';

/**
 * `implement bead-health` (the report changes nothing; the verb is reachable and selective about its operand).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-implement-bead-health-fixture.js`.
 */

const {
  makeCtx,
  runMain,
  fs,
  MESSAGES,
  REFERENCE,
  healthSpec,
  healthRepo,
  run,
  porcelain,
} = require('./helpers/engine-implement-bead-health-fixture');

jest.setTimeout(600000);

describe('the report changes nothing', () => {
  test('the tracker, its mutation log and the working tree are untouched, and two runs agree', () => {
    const fx = healthRepo();
    const hashBefore = fx.tracker.hash();
    const mutationsBefore = fx.tracker.mutations().length;
    const porcelainBefore = porcelain(fx);

    const first = run(fx);
    const second = run(fx);

    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(fx.tracker.hash()).toBe(hashBefore);
    expect(fx.tracker.mutations()).toHaveLength(mutationsBefore);
    expect(porcelain(fx)).toBe(porcelainBefore);
    // Nothing in the answer comes from a clock or a random value.
    expect(JSON.stringify(second.envelope.data)).toBe(JSON.stringify(first.envelope.data));
  });
});

describe('the verb is reachable, declared, and selective about its operand', () => {
  test('the registry publishes implement.bead-health and the published schemas', () => {
    const listed = runMain(['engine', 'verbs'], makeCtx());
    expect(listed.exitCode).toBe(0);
    expect(listed.envelope.data.verbs).toContainEqual({
      group: 'implement',
      name: 'bead-health',
      sideEffect: 'write',
      summary: healthSpec().summary,
    });

    const schema = runMain(['engine', 'schema', 'implement.bead-health'], makeCtx());
    expect(schema.exitCode).toBe(0);
    expect(schema.envelope.data.inputSchema).toEqual(healthSpec().inputSchema);
    expect(schema.envelope.data.outputSchema).toEqual(healthSpec().outputSchema);
  });

  test('a missing, absent or escaping operand is refused before the tracker is touched', () => {
    const fx = healthRepo({ scaffold: false });
    const before = fx.tracker.calls().length;

    const missing = runMain(
      ['--run-id', 'r1', '--non-interactive', 'implement', 'bead-health'],
      makeCtx({ cwd: fx.root, env: fx.env })
    );
    expect(missing.exitCode).toBe(1);
    expect(missing.envelope.error.code).toBe('TRD_REQUIRED');

    const absent = runMain(
      ['--run-id', 'r1', '--non-interactive', 'implement', 'bead-health', 'docs/TRD/nope.md'],
      makeCtx({ cwd: fx.root, env: fx.env })
    );
    expect(absent.exitCode).toBe(1);
    expect(absent.envelope.error.code).toBe('TRD_NOT_FOUND');

    const escaping = runMain(
      ['--run-id', 'r1', '--non-interactive', 'implement', 'bead-health', '../outside.md'],
      makeCtx({ cwd: fx.root, env: fx.env })
    );
    expect(escaping.exitCode).toBe(2);
    expect(escaping.envelope.error.code).toBe('PATH_ESCAPE');

    expect(fx.tracker.calls()).toHaveLength(before);
  });

  test('the texts this verb prints are the skill\'s own', () => {
    const reference = fs.readFileSync(REFERENCE, 'utf8');

    expect(reference).toContain(MESSAGES.RESET_TASK_NOT_FOUND);
    expect(reference).toContain(MESSAGES.RESET_TASK_AMBIGUOUS);
    expect(reference).toContain(MESSAGES.FOREMAN_TAGGING_INCOMPLETE);
  });
});
