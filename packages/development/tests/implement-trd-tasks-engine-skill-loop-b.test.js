'use strict';

/**
 * The loop, run for real: the proposed branch and the stdin form.
 * Split out of implement-trd-tasks-engine-skill.test.js (see that file's header) so jest runs the slow
 * loop scenarios in parallel; the fixture and skill text are shared through helpers/engine-skill-loop.js.
 */


const { makeCtx, runMain } = require('./helpers/engine-run');
const { PHASES, REFERENCE, SKILL, TRD_PATH, ask, widgetRepo } = require('./helpers/engine-skill-loop');

describe('the loop runs against the real engine', () => {
  jest.setTimeout(120000);

  test('non-interactive with no branch flag, the engine takes the proposed branch, and no prose says it HALTs', () => {
    const fx = widgetRepo();
    const env = runMain(['--non-interactive', 'implement', 'env', '--preflight'], makeCtx({ cwd: fx.root, env: fx.env }));
    const runId = env.envelope.data.PREFLIGHT.RUN_ID;
    const answer = ask(fx, runId);
    expect({ error: answer.envelope.error, status: answer.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(answer.envelope.data.CONTEXT.branch.BRANCH_RESOLVED_BY).toBe('non-interactive-proposed');
    expect(answer.envelope.data.ACTION.id).toBe('checkout');

    // The prose says what the engine does, wherever it speaks of branch intent.
    for (const [name, text] of [['SKILL.md', SKILL], ['phase 1', PHASES[0].text], ['reference', REFERENCE]]) {
      for (const line of text.split('\n').filter(entry => /branch intent/i.test(entry))) {
        expect({ name, line, halts: /unresolved branch intent[^.]*\bHALT/i.test(line) && !/is not one/.test(line) }).toEqual({ halts: false, line, name });
      }
    }
    expect(PHASES[0].text).toMatch(/non-interactive run takes the proposed branch/);
  });


  test('`next` answers STEP, and piping ACTION.args to ACTION.verb on stdin (the skill\'s instruction) does what the flags do', () => {
    const fx = widgetRepo();
    // Step 2 of the skill: the run id is `data.PREFLIGHT.RUN_ID` of `implement env --preflight`.
    const env = runMain(['--non-interactive', 'implement', 'env', '--preflight'], makeCtx({ cwd: fx.root, env: fx.env }));
    expect({ error: env.envelope.error, status: env.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    const runId = env.envelope.data.PREFLIGHT.RUN_ID;
    expect(typeof runId).toBe('string');

    const first = ask(fx, runId);
    expect(first.envelope.status).toBe('OK');
    expect(first.envelope.data.STATE).toBe('STEP');
    const action = first.envelope.data.ACTION;
    expect(action.verb).toMatch(/^implement [a-z-]+$/);
    expect(action.args.trd).toBe(TRD_PATH);

    // The prose says: `echo '<args>' | ensemble <verb> --stdin --run-id "$RUN_ID"`.
    const [group, verb] = action.verb.split(' ');
    const viaStdin = runMain(
      ['--run-id', runId, '--non-interactive', group, verb, '--stdin'],
      makeCtx({ cwd: fx.root, env: fx.env, stdin: JSON.stringify(action.args) })
    );
    expect({ error: viaStdin.envelope.error, status: viaStdin.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(viaStdin.exitCode).toBe(0);

  });
});
