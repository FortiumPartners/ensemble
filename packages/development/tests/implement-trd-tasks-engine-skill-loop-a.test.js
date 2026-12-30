'use strict';

/**
 * The loop, run for real: the staleness stamp, and accept's two kinds of refusal.
 * Split out of implement-trd-tasks-engine-skill.test.js (see that file's header) so jest runs the slow
 * loop scenarios in parallel; the fixture and skill text are shared through helpers/engine-skill-loop.js.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { makeCtx, runMain } = require('./helpers/engine-run');
const { SKILL, TRD_PATH, ask, widgetRepo } = require('./helpers/engine-skill-loop');

describe('the loop runs against the real engine', () => {
  jest.setTimeout(120000);

  test('the loop fixture stamps the TRD last, so a slow build is never TRD_STALE, and a real later change still is', () => {
    const fx = widgetRepo();
    const env = runMain(['--non-interactive', 'implement', 'env', '--preflight'], makeCtx({ cwd: fx.root, env: fx.env }));
    const runId = env.envelope.data.PREFLIGHT.RUN_ID;
    // Every stamp below comes from ONE base, read once, never from a Date.now() taken after a slow call: the gate
    // compares whole-second mtimes of tracked files with the TRD's, so a loaded machine that takes 7 s or 7 minutes
    // between these lines must not change which is newer. The TRD is a day ahead (its age is then negative, never
    // stale by age), every tracked file sits a minute before it, and the later change a minute after it.
    const base = Math.floor(Date.now() / 1000) + 24 * 3600;
    const at = offsetSec => new Date((base + offsetSec) * 1000);
    fs.utimesSync(path.join(fx.root, TRD_PATH), at(0), at(0));
    const tracked = execFileSync('git', ['ls-files'], { cwd: fx.root, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const file of tracked.filter(name => name !== TRD_PATH)) fs.utimesSync(path.join(fx.root, file), at(-60), at(-60));
    const fresh = ask(fx, runId);
    expect({ error: fresh.envelope.error, status: fresh.envelope.status }).toEqual({ error: undefined, status: 'OK' });

    fs.utimesSync(path.join(fx.root, 'README.md'), at(60), at(60));
    const stale = ask(fx, runId);
    expect(stale.envelope.status).toBe('REFUSED');
    expect(stale.envelope.error.code).toBe('TRD_STALE');
  });


  test('accept answers a malformed result file INVALID_INPUT and the engine\'s verdict on the work REFUSED, records nothing for either, and the skill routes them differently', () => {
    const fx = widgetRepo();
    const env = runMain(['--non-interactive', 'implement', 'env', '--preflight'], makeCtx({ cwd: fx.root, env: fx.env }));
    const runId = env.envelope.data.PREFLIGHT.RUN_ID;
    const runDir = path.join(fx.root, '.ensemble', 'state', 'engine', runId);
    const rel = (...parts) => path.join('.ensemble', 'state', 'engine', runId, ...parts);
    const accept = (step, file) =>
      runMain(['--run-id', runId, '--non-interactive', 'implement', 'accept', '--step', step, '--result-file', rel('results', file)], makeCtx({ cwd: fx.root, env: fx.env }));
    const recorded = step => fs.existsSync(path.join(runDir, 'accepted', `${step}.json`));
    const prose = step => ({ head: '0'.repeat(40), howToRevert: 'Revert the merge commit.', risk: 'Low: nothing else calls it.', role: 'pr-prose', step });
    const write = (file, text) => {
      fs.mkdirSync(path.join(runDir, 'results'), { recursive: true });
      fs.writeFileSync(path.join(runDir, 'results', file), text);
    };

    // A real dispatch: the engine's own hand-off writes the brief and names the step.
    const { handOff } = require('../lib/engine/handoff');
    const call = { env: fx.env, globals: { runId }, now: Math.floor(Date.now() / 1000), projectRoot: fx.root };
    const dispatched = handOff(call, { agents: [{ brief: { base: 'f'.repeat(40), branch: 'feature/widget' }, label: 'phase-1-abc', name: 'prose' }], role: 'pr-prose' });
    const step = dispatched.data.agents[0].step;

    // 1. The FILE is wrong (registered role, existing file, not JSON): INVALID_INPUT / INVALID_JSON, correctable.
    write('bad.json', 'not json');
    const malformed = accept(step, 'bad.json');
    expect({ code: malformed.envelope.error.code, status: malformed.envelope.status }).toEqual({ code: 'INVALID_JSON', status: 'INVALID_INPUT' });
    expect(recorded(step)).toBe(false);

    // 2. A well-formed result for a step the engine never dispatched: REFUSED / NO_DISPATCH, not a file problem.
    write('pr-prose--ghost.json', JSON.stringify(prose('pr-prose--ghost')));
    const undispatched = accept('pr-prose--ghost', 'pr-prose--ghost.json');
    expect({ code: undispatched.envelope.error.code, status: undispatched.envelope.status }).toEqual({ code: 'NO_DISPATCH', status: 'REFUSED' });
    expect(recorded('pr-prose--ghost')).toBe(false);

    // 3. A well-formed result for a real dispatch, produced against another head: REFUSED / STALE_RESULT.
    write(`${step}.json`, JSON.stringify(prose(step)));
    const stale = accept(step, `${step}.json`);
    expect({ code: stale.envelope.error.code, status: stale.envelope.status }).toEqual({ code: 'STALE_RESULT', status: 'REFUSED' });
    expect(recorded(step)).toBe(false);
    expect(stale.exitCode).not.toBe(malformed.exitCode);

    // The skill routes those two classes differently: only the file is corrected, the verdict HALTs.
    const bullet = SKILL.split('\n').find(line => line.includes('`NEEDS_AGENT`:'));
    expect(bullet).toMatch(/`INVALID_INPUT` means the result file itself is malformed/);
    expect(bullet).toMatch(/`REFUSED`[^.]*HALT/);
    expect(bullet).toMatch(/never changing a claimed status or exit code/);
    expect(bullet).not.toMatch(/(?:fix|correct|repair)[^.;]*result file[^.;]*(?:and|then) (?:accept|retry)/i);
  });
});
