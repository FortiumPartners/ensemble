'use strict';

/**
 * The loop, run for real: after the checkout step.
 * Split out of implement-trd-tasks-engine-skill.test.js (see that file's header) so jest runs the slow
 * loop scenarios in parallel; the fixture and skill text are shared through helpers/engine-skill-loop.js.
 */

const { execFileSync } = require('child_process');

const { makeCtx, runMain } = require('./helpers/engine-run');
const { TRD_PATH, ask, widgetRepo } = require('./helpers/engine-skill-loop');

describe('the loop runs against the real engine', () => {
  jest.setTimeout(120000);

  // Found by running the loop end to end, fixed by TRD-020 follow-up #516: the first step, `implement branch
  // --apply`, writes the saved branch choices into the TRD's frontmatter, and the next `implement next` used to
  // refuse 'working directory is dirty' for that very change. Kept as the proof the loop passes its first step.
  test('after the checkout step the engine does not refuse the next call for the dirt it just made, and moves on to the scaffold', () => {
    const fx = widgetRepo();
    const env = runMain(['--non-interactive', 'implement', 'env', '--preflight'], makeCtx({ cwd: fx.root, env: fx.env }));
    const runId = env.envelope.data.PREFLIGHT.RUN_ID;
    const first = ask(fx, runId).envelope.data.ACTION;
    expect(first.id).toBe('checkout');
    const applied = runMain(['--run-id', runId, '--non-interactive', 'implement', 'branch', '--stdin'], makeCtx({ cwd: fx.root, env: fx.env, stdin: JSON.stringify(first.args) }));
    expect({ error: applied.envelope.error, status: applied.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(execFileSync('git', ['status', '--porcelain', '--', TRD_PATH], { cwd: fx.root, encoding: 'utf8' })).not.toBe('');
    const second = ask(fx, runId);
    expect({ error: second.envelope.error, status: second.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(second.envelope.data.ACTION.id).toBe('scaffold');
  });
});
