'use strict';

/**
 * TRD-016-TEST (TRD-2026-d571763f): the hand-off protocol and `implement accept`.
 *
 * Every scenario drives the real entry point `main(argv, ctx)` through the real `buildRegistry()`
 * against a real git repository. No shipped verb returns `NEEDS_AGENT` yet, so the scenarios
 * register one throwaway fixture verb on that real registry; it calls the same `handOff` and
 * `resolveChoice` a shipped verb will. What was recorded is read off the disk, and what HEAD is
 * off real `git`, never off the verb's own report.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const { buildRegistry } = require('../lib/ensemble-cli');
const { DEFAULT_WAIT_SECONDS, MAX_RESULT_BYTES, handOff, resolveChoice } = require('../lib/engine/handoff');
const { expectMatchesOutputSchema, makeCtx, runMain } = require('./helpers/engine-run');
const { initRepo, makeRepo, writeToolchainYaml } = require('./helpers/engine-repo');
const { createTrackerStub } = require('./fixtures/engine/tracker-stub');

const NOW = Math.floor(Date.UTC(2026, 10, 27, 12, 0, 0) / 1000);
const RUN = 'r1';

jest.setTimeout(60000);

function git(fx, args) {
  return execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();
}

/** A repository on `main` with a feature branch checked out, the state `pr-prose` needs. */
function featureRepo() {
  const fx = makeRepo({ files: { 'README.md': 'widget\n' } });
  git(fx, ['branch', '-M', 'main']);
  git(fx, ['switch', '-c', 'feat/widget']);
  fx.base = git(fx, ['rev-parse', 'HEAD']);
  return fx;
}

function commit(fx, name) {
  fs.writeFileSync(path.join(fx.root, name), `${name}\n`);
  git(fx, ['add', '--', name]);
  git(fx, ['commit', '--quiet', '-m', name]);
  return git(fx, ['rev-parse', 'HEAD']);
}

/** The real registry plus the fixture verbs that stand in for 017/018/019. */
function registryFor(fx) {
  const registry = buildRegistry();
  const base = { exitCodes: [0, 1, 2, 3, 4, 5], group: 'fixture', policyKeys: [], sideEffect: 'write' };
  const empty = { additionalProperties: false, properties: {}, type: 'object' };
  registry.register({
    ...base,
    handler: call =>
      handOff(call, {
        agents: [{ brief: { base: fx.base, branch: 'feat/widget' }, name: 'prose' }],
        role: 'pr-prose',
      }),
    inputSchema: empty,
    name: 'prose',
    outputSchema: empty,
    summary: 'fixture: a verb that needs the pr-prose agent',
  });
  registry.register({
    ...base,
    handler: call =>
      handOff(call, {
        agents: [{ brief: { base: fx.reviewBase || fx.base, prId: 'pr-1' }, name: 'r1' }],
        role: 'reviewer',
      }),
    inputSchema: empty,
    name: 'review',
    outputSchema: empty,
    summary: 'fixture: a verb that needs the reviewer agent',
  });
  registry.register({
    ...base,
    handler: call =>
      handOff(call, {
        agents: [{ brief: { beads: fx.dispatchBeads, instructions: 'build the wave' }, name: 'wave' }],
        role: 'builder-wave',
      }),
    inputSchema: empty,
    name: 'build',
    outputSchema: empty,
    summary: 'fixture: a verb that needs the builder-wave agent',
  });
  registry.register({
    ...base,
    handler: call =>
      resolveChoice(call, {
        flag: '--pr-backend',
        id: 'pr-backend',
        options: [{ value: 'gh' }, { value: 'manual' }],
        question: 'Which PR backend?',
      }),
    inputSchema: empty,
    name: 'choose',
    outputSchema: empty,
    summary: 'fixture: a verb that needs a decision',
  });
  return registry;
}

function run(fx, argv, env = {}) {
  return runMain(
    ['--run-id', RUN, ...argv],
    makeCtx({ cwd: fx.root, env: { ...fx.env, ...env }, now: NOW, registry: registryFor(fx) })
  );
}

function accept(fx, step, resultFile) {
  return run(fx, ['implement', 'accept', '--step', step, '--result-file', resultFile]);
}

/** Hand off to the pr-prose agent and return its manifest. */
function manifest(fx, verb = 'prose') {
  const out = run(fx, ['fixture', verb]);
  expect(out.envelope.status).toBe('NEEDS_AGENT');
  return out.envelope.data;
}

function writeResult(fx, outPath, body) {
  const file = path.join(fx.root, outPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  return file;
}

const proseResult = (agent, head, extra = {}) => ({
  head,
  howToRevert: 'git revert the squash commit',
  risk: 'low: one new verb',
  role: 'pr-prose',
  step: agent.step,
  ...extra,
});

/** What an agent does with a `resultTemplate`: replace each `FILL: ` value with its own text and keep the rest. */
const fillTemplate = template =>
  JSON.parse(JSON.stringify(template), (key, value) => (typeof value === 'string' && value.startsWith('FILL: ') ? 'filled in' : value));

const acceptedDir = fx => path.join(fx.root, '.ensemble', 'state', 'engine', RUN, 'accepted');

describe('a verb that needs judgement returns a manifest', () => {
  test('NEEDS_AGENT carries the agents, the HEAD sha and a next naming implement accept', () => {
    const fx = featureRepo();
    const head = git(fx, ['rev-parse', 'HEAD']);
    const out = run(fx, ['fixture', 'prose']);

    expect(out.exitCode).toBe(3);
    expect(out.envelope).toMatchObject({ ok: true, status: 'NEEDS_AGENT' });
    const { agents, baseHead } = out.envelope.data;
    expect(baseHead).toBe(head);
    expect(agents).toHaveLength(1);
    expect(Object.keys(agents[0]).sort()).toEqual(
      ['briefPath', 'deadlineAtIso', 'name', 'outPath', 'prompt', 'resultTemplate', 'role', 'step'].sort()
    );
    expect(agents[0].outPath).toBe(`.ensemble/state/engine/${RUN}/results/pr-prose--prose.json`);
    expect(agents[0].deadlineAtIso).toBe(new Date((NOW + 900) * 1000).toISOString());
    expect(out.envelope.next.verb).toBe('implement accept');
    expect(out.envelope.next.calls[0].args).toEqual([
      '--run-id', RUN, 'implement', 'accept', '--step', 'pr-prose--prose', '--result-file', agents[0].outPath,
      '--wait-seconds', String(DEFAULT_WAIT_SECONDS),
    ]);

    // The brief the agent will read is on disk and names the head it was written against.
    const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agents[0].briefPath), 'utf8'));
    expect(brief).toMatchObject({ branch: 'feat/widget', head, role: 'pr-prose', step: 'pr-prose--prose' });
    // The hand-off wrote state only under the self-ignoring state directory.
    expect(git(fx, ['status', '--porcelain'])).toBe('');
  });

  test('every agent carries a resultTemplate the engine itself builds from the brief, and the prompt points at it', () => {
    const fx = featureRepo();
    const { agents, baseHead } = manifest(fx);
    expect(agents[0].resultTemplate).toEqual({
      head: baseHead,
      howToRevert: expect.stringMatching(/^FILL: /),
      risk: expect.stringMatching(/^FILL: /),
      role: 'pr-prose',
      step: agents[0].step,
    });
    expect(agents[0].prompt).toContain('resultTemplate');
    expect(fillTemplate(agents[0].resultTemplate).risk).toBe('filled in');
  });

  test('the same input twice gives the same manifest', () => {
    const fx = featureRepo();
    expect(run(fx, ['fixture', 'prose']).stdout).toBe(run(fx, ['fixture', 'prose']).stdout);
  });

  test('a hand-off without --run-id is INVALID_INPUT', () => {
    const fx = featureRepo();
    const out = runMain(['fixture', 'prose'], makeCtx({ cwd: fx.root, env: fx.env, now: NOW, registry: registryFor(fx) }));
    expect(out.envelope).toMatchObject({ error: { code: 'RUN_ID_REQUIRED' }, status: 'INVALID_INPUT' });
  });
});

describe('implement accept records only a valid, current, still-applicable result', () => {
  test('the pr-prose resultTemplate, filled in, is accepted as written', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    writeResult(fx, agent.outPath, fillTemplate(agent.resultTemplate));
    expect(accept(fx, agent.step, agent.outPath).envelope).toMatchObject({ data: { ACCEPTED: true }, status: 'OK' });
  });

  test('a schema-valid result under the results directory is recorded', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head));

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.exitCode).toBe(0);
    expect(out.envelope.status).toBe('OK');
    expectMatchesOutputSchema(buildRegistry().get('implement', 'accept'), out.envelope);
    expect(out.envelope.data).toMatchObject({ ACCEPTED: true, HEAD: head, ROLE: 'pr-prose', STEP: agent.step });

    const recorded = JSON.parse(fs.readFileSync(path.join(fx.root, out.envelope.data.RECORD_PATH), 'utf8'));
    expect(recorded.result.risk).toBe('low: one new verb');
    expect(recorded.head).toBe(head);
    // Accepting the same bytes again is the same answer, not a second record.
    expect(accept(fx, agent.step, agent.outPath).stdout).toBe(out.stdout);
  });

  test('a different result for an already accepted step is REFUSED, not overwritten', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head));
    expect(accept(fx, agent.step, agent.outPath).exitCode).toBe(0);
    writeResult(fx, agent.outPath, proseResult(agent, head, { risk: 'changed my mind' }));

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.envelope).toMatchObject({ error: { code: 'ALREADY_ACCEPTED' }, status: 'REFUSED' });
    const record = fs.readdirSync(acceptedDir(fx)).map(f => fs.readFileSync(path.join(acceptedDir(fx), f), 'utf8'));
    expect(record.join('')).toContain('low: one new verb');
  });

  test.each([
    ['an unknown key', agent => ({ extra: 'x' }), 'extra'],
    ['a missing field', () => ({ risk: undefined }), 'risk'],
    ['a wrong type', () => ({ risk: 7 }), 'risk'],
  ])('a result with %s is INVALID_INPUT and nothing is recorded', (_label, mutate, field) => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head, mutate(agent)));

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.exitCode).toBe(2);
    expect(out.envelope).toMatchObject({ error: { code: 'SCHEMA_VIOLATION' }, status: 'INVALID_INPUT' });
    expect(out.envelope.error.message).toContain(field);
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('a file that is not JSON, or answers a different step, is INVALID_INPUT', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, '{"risk": ');
    expect(accept(fx, agent.step, agent.outPath).envelope.error.code).toBe('INVALID_JSON');

    writeResult(fx, agent.outPath, proseResult(agent, head, { step: 'pr-prose--other' }));
    expect(accept(fx, agent.step, agent.outPath).envelope.error.code).toBe('STEP_MISMATCH');
    expect(accept(fx, 'nonsense', agent.outPath).envelope.error.code).toBe('UNKNOWN_STEP');
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('an oversized result is refused without being parsed', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head, { risk: 'x'.repeat(MAX_RESULT_BYTES) }));

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.envelope).toMatchObject({ error: { code: 'RESULT_TOO_LARGE' }, status: 'INVALID_INPUT' });
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test.each(['review', 'build'])('%s without delegated completion still rejects HEAD movement', verb => {
    const fx = featureRepo();
    fx.dispatchBeads = ['task-1'];
    const [agent] = manifest(fx, verb).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    const moved = commit(fx, 'later.txt');
    const body = verb === 'review'
      ? { role: 'reviewer', head, step: agent.step, base: fx.base, findings: [], verdict: 'pass' }
      : { role: 'builder-wave', head, ending_head: moved, step: agent.step, beads: ['task-1'], status: 'done', summary: 'built' };
    writeResult(fx, agent.outPath, body);
    const out = accept(fx, agent.step, agent.outPath);
    expect(out.envelope.status).toBe('REFUSED');
    expect(out.envelope.error.code).toBe('STALE_RESULT');
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('a result produced before HEAD moved is REFUSED as stale', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const old = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, old));
    const moved = commit(fx, 'later.txt');

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.exitCode).toBe(1);
    expect(out.envelope).toMatchObject({ error: { code: 'STALE_RESULT' }, status: 'REFUSED' });
    expect(out.envelope.error.details).toEqual({ dispatchedHead: old, head: moved });
    expect(moved).not.toBe(old);
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('a result path outside the results directory is PATH_ESCAPE', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    const body = proseResult(agent, head);
    writeResult(fx, 'elsewhere.json', body);
    writeResult(fx, `.ensemble/state/engine/${RUN}/briefs/stray.json`, body);
    fs.mkdirSync(path.join(fx.root, '..', 'outside'), { recursive: true });
    const outside = path.join(fx.root, '..', 'outside', 'r.json');
    fs.writeFileSync(outside, JSON.stringify(body));
    // A symlink that sits in the results directory but leads out of it.
    fs.symlinkSync(path.join(fx.root, 'elsewhere.json'), path.join(fx.root, '.ensemble/state/engine', RUN, 'results', 'link.json'));

    for (const candidate of [
      'elsewhere.json',
      `.ensemble/state/engine/${RUN}/briefs/stray.json`,
      path.relative(fx.root, outside),
      `.ensemble/state/engine/${RUN}/results/link.json`,
      `.ensemble/state/engine/${RUN}/results/../briefs/stray.json`,
    ]) {
      const out = accept(fx, agent.step, candidate);
      expect({ candidate, code: out.envelope.error && out.envelope.error.code, status: out.envelope.status }).toEqual({
        candidate,
        code: 'PATH_ESCAPE',
        status: 'INVALID_INPUT',
      });
    }
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('the precondition is re-derived: pr-prose off a feature branch is REFUSED even with a fresh result', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head));
    // Same commit, so the result is not stale -- only the live branch changed.
    git(fx, ['switch', 'main']);

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.envelope).toMatchObject({ error: { code: 'PRECONDITION_NOT_MET' }, status: 'REFUSED' });
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('a result cannot claim the current HEAD for an older dispatch', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const moved = commit(fx, 'later.txt');
    writeResult(fx, agent.outPath, proseResult(agent, moved));

    const out = accept(fx, agent.step, agent.outPath);
    expect(out.envelope).toMatchObject({ error: { code: 'STALE_RESULT' }, status: 'REFUSED' });
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('a result for a step the engine never dispatched is REFUSED', () => {
    const fx = featureRepo();
    const head = git(fx, ['rev-parse', 'HEAD']);
    const agent = { step: 'pr-prose--ghost' };
    const outPath = `.ensemble/state/engine/${RUN}/results/pr-prose--ghost.json`;
    writeResult(fx, outPath, proseResult(agent, head));

    const out = accept(fx, agent.step, outPath);
    expect(out.envelope).toMatchObject({ error: { code: 'NO_DISPATCH' }, status: 'REFUSED' });
    expect(fs.existsSync(acceptedDir(fx))).toBe(false);
  });

  test('pr-prose is bound to the dispatched branch', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const head = git(fx, ['rev-parse', 'HEAD']);
    writeResult(fx, agent.outPath, proseResult(agent, head));
    git(fx, ['switch', '-c', 'feat/other']);

    expect(accept(fx, agent.step, agent.outPath).envelope.error.code).toBe('PRECONDITION_NOT_MET');
  });

  describe('state directories never lead outside the project', () => {
    function outsideDir(fx, name) {
      const dir = path.join(path.dirname(fx.root), `${path.basename(fx.root)}-${name}`);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    }
    const listing = dir => fs.readdirSync(dir).sort();

    test('an accepted directory that is a symlink out of the tree is refused and the target stays untouched', () => {
      const fx = featureRepo();
      const [agent] = manifest(fx).agents;
      const head = git(fx, ['rev-parse', 'HEAD']);
      writeResult(fx, agent.outPath, proseResult(agent, head));
      const outside = outsideDir(fx, 'accepted');
      fs.symlinkSync(outside, acceptedDir(fx));

      const out = accept(fx, agent.step, agent.outPath);
      expect(out.envelope).toMatchObject({ error: { code: 'PATH_ESCAPE' }, status: 'INVALID_INPUT' });
      expect(listing(outside)).toEqual([]);
    });

    test('a symlinked engine state directory stops a hand-off before anything is created', () => {
      const fx = featureRepo();
      const outside = outsideDir(fx, 'engine');
      fs.mkdirSync(path.join(fx.root, '.ensemble', 'state'), { recursive: true });
      fs.symlinkSync(outside, path.join(fx.root, '.ensemble', 'state', 'engine'));

      const out = run(fx, ['fixture', 'prose']);
      expect(out.envelope).toMatchObject({ error: { code: 'PATH_ESCAPE' }, status: 'INVALID_INPUT' });
      expect(listing(outside)).toEqual([]);
    });

    test('a symlink planted at the accepted file is never written through', () => {
      const fx = featureRepo();
      const [agent] = manifest(fx).agents;
      const head = git(fx, ['rev-parse', 'HEAD']);
      writeResult(fx, agent.outPath, proseResult(agent, head));
      const outside = outsideDir(fx, 'victim');
      const victim = path.join(outside, 'victim.json');
      fs.writeFileSync(victim, 'untouched');
      fs.mkdirSync(acceptedDir(fx), { recursive: true });
      fs.symlinkSync(victim, path.join(acceptedDir(fx), `${agent.step}.json`));

      const out = accept(fx, agent.step, agent.outPath);
      expect(out.envelope.status).toBe('REFUSED');
      expect(fs.readFileSync(victim, 'utf8')).toBe('untouched');
      expect(listing(outside)).toEqual(['victim.json']);
    });

    test('a brief that is a symlink out of the briefs directory is not trusted', () => {
      const fx = featureRepo();
      const [agent] = manifest(fx).agents;
      const head = git(fx, ['rev-parse', 'HEAD']);
      writeResult(fx, agent.outPath, proseResult(agent, head));
      const briefFile = path.join(fx.root, agent.briefPath);
      const copy = path.join(outsideDir(fx, 'brief'), 'brief.json');
      fs.copyFileSync(briefFile, copy);
      fs.rmSync(briefFile);
      fs.symlinkSync(copy, briefFile);

      expect(accept(fx, agent.step, agent.outPath).envelope).toMatchObject({
        error: { code: 'NO_DISPATCH' },
        status: 'REFUSED',
      });
    });
  });

  describe('reviewer', () => {
    const result = (agent, head, base) => ({ base, findings: [], head, role: 'reviewer', step: agent.step, verdict: 'pass' });

    test('the resultTemplate, filled in, is accepted', () => {
      const fx = featureRepo();
      commit(fx, 'one.txt');
      const [agent] = manifest(fx, 'review').agents;
      expect(agent.resultTemplate).toMatchObject({ base: fx.base, findings: [], role: 'reviewer', verdict: 'pass' });
      writeResult(fx, agent.outPath, fillTemplate(agent.resultTemplate));
      expect(accept(fx, agent.step, agent.outPath).envelope.status).toBe('OK');
    });

    test('the dispatched base must be a strict ancestor of HEAD; a real ancestor is accepted', () => {
      const fx = featureRepo();
      commit(fx, 'one.txt');
      const head = git(fx, ['rev-parse', 'HEAD']);

      fx.reviewBase = head; // dispatched with nothing to review
      let [agent] = manifest(fx, 'review').agents;
      writeResult(fx, agent.outPath, result(agent, head, head));
      expect(accept(fx, agent.step, agent.outPath).envelope).toMatchObject({
        error: { code: 'PRECONDITION_NOT_MET' },
        status: 'REFUSED',
      });

      fx.reviewBase = fx.base;
      [agent] = manifest(fx, 'review').agents;
      writeResult(fx, agent.outPath, result(agent, head, fx.base));
      expect(accept(fx, agent.step, agent.outPath).envelope.status).toBe('OK');
    });

    test('a base that is not a commit is a definitive REFUSED, but a git outage stays UNAVAILABLE', () => {
      const fx = featureRepo();
      commit(fx, 'one.txt');
      const head = git(fx, ['rev-parse', 'HEAD']);
      fx.reviewBase = 'f'.repeat(40);
      const [agent] = manifest(fx, 'review').agents;
      writeResult(fx, agent.outPath, result(agent, head, 'f'.repeat(40)));
      expect(accept(fx, agent.step, agent.outPath).envelope).toMatchObject({
        error: { code: 'PRECONDITION_NOT_MET' },
        status: 'REFUSED',
      });

      // Same result, but git dies with a fatal error while resolving the base: not "no such commit".
      fx.reviewBase = fx.base;
      const [real] = manifest(fx, 'review').agents;
      writeResult(fx, real.outPath, result(real, head, fx.base));
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { env: fx.env, encoding: 'utf8' }).trim();
      const shim = path.join(path.dirname(fx.root), `${path.basename(fx.root)}-gitshim`);
      fs.mkdirSync(shim, { recursive: true });
      fs.writeFileSync(
        path.join(shim, 'git'),
        `#!/bin/sh\ncase "$*" in *--verify*) echo 'fatal: object database unreadable' >&2; exit 128;; esac\nexec ${realGit} "$@"\n`,
        { mode: 0o755 }
      );
      const out = run(fx, ['implement', 'accept', '--step', real.step, '--result-file', real.outPath], {
        PATH: `${shim}:${fx.env.PATH}`,
      });
      expect(out.envelope.status).toBe('UNAVAILABLE');
      expect(out.envelope.error.code).toBe('GIT_UNAVAILABLE');
    });

    test('a result cannot substitute a different base than was dispatched', () => {
      const fx = featureRepo();
      commit(fx, 'one.txt');
      const head = git(fx, ['rev-parse', 'HEAD']);
      const [agent] = manifest(fx, 'review').agents;
      // `head` is a valid ancestor-or-equal commit, but it is not the base that was dispatched.
      const middle = commit(fx, 'two.txt');
      git(fx, ['reset', '--quiet', '--hard', head]);
      writeResult(fx, agent.outPath, result(agent, head, middle));

      expect(accept(fx, agent.step, agent.outPath).envelope).toMatchObject({
        error: { code: 'BINDING_MISMATCH' },
        status: 'REFUSED',
      });
      expect(fs.existsSync(acceptedDir(fx))).toBe(false);
    });
  });

  describe('builder-wave', () => {
    function builderRepo() {
      const fx = makeRepo({ files: { 'README.md': 'widget\n' }, init: false });
      fx.tracker = createTrackerStub(fx.root, {
        issues: [
          { id: 'bd-1', status: 'open', title: '[trd:w] TRD-001: one' },
          { id: 'bd-2', status: 'open', title: '[trd:w] TRD-002: two' },
          { id: 'bd-9', status: 'closed', title: '[trd:w] TRD-009: unrelated' },
        ],
      });
      initRepo(fx, {});
      git(fx, ['branch', '-M', 'main']);
      const pre = runMain(
        ['tool', 'preflight', '--require', 'tracker.list', '--run-id', RUN],
        makeCtx({ cwd: fx.root, env: fx.env })
      );
      expect(pre.exitCode).toBe(0);
      fx.dispatchBeads = ['bd-1', 'bd-2'];
      return fx;
    }
    const result = (agent, head, beads, status = 'done') => ({
      beads, head, role: 'builder-wave', status, step: agent.step, summary: 'built',
    });
    const dispatch = fx => {
      const { agents, baseHead } = manifest(fx, 'build');
      return { agent: agents[0], head: baseHead };
    };

    test('the resultTemplate, filled in, is accepted: it is the shape the agent no longer has to guess', () => {
      const fx = builderRepo();
      const { agent } = dispatch(fx);
      expect(agent.resultTemplate).toMatchObject({ beads: ['bd-1', 'bd-2'], role: 'builder-wave', status: 'done', step: agent.step });
      fx.tracker.setStatus('bd-1', 'closed');
      fx.tracker.setStatus('bd-2', 'closed');
      writeResult(fx, agent.outPath, fillTemplate(agent.resultTemplate));
      expect(accept(fx, agent.step, agent.outPath).envelope.status).toBe('OK');
    });

    test('done with every dispatched bead closed in the tracker is recorded', () => {
      const fx = builderRepo();
      const { agent, head } = dispatch(fx);
      fx.tracker.setStatus('bd-1', 'closed');
      fx.tracker.setStatus('bd-2', 'closed');
      writeResult(fx, agent.outPath, result(agent, head, ['bd-2', 'bd-1']));
      expect(accept(fx, agent.step, agent.outPath).envelope.status).toBe('OK');
    });

    test('a dispatched bead still open in the tracker is REFUSED even though the result says done', () => {
      const fx = builderRepo();
      const { agent, head } = dispatch(fx);
      fx.tracker.setStatus('bd-1', 'closed');
      writeResult(fx, agent.outPath, result(agent, head, ['bd-1', 'bd-2']));

      const out = accept(fx, agent.step, agent.outPath);
      expect(out.envelope).toMatchObject({ error: { code: 'PRECONDITION_NOT_MET' }, status: 'REFUSED' });
      expect(out.envelope.error.details).toEqual({ beads: ['bd-2'] });
      expect(fs.existsSync(acceptedDir(fx))).toBe(false);
    });

    test.each([
      ['an empty bead list', []],
      ['an unrelated closed bead', ['bd-9']],
      ['a subset of the dispatched beads', ['bd-1']],
      ['the dispatched beads plus a stray one', ['bd-1', 'bd-2', 'bd-9']],
    ])('done with %s is REFUSED as a different job from the one dispatched', (_label, beads) => {
      const fx = builderRepo();
      const { agent, head } = dispatch(fx);
      for (const id of ['bd-1', 'bd-2']) fx.tracker.setStatus(id, 'closed');
      writeResult(fx, agent.outPath, result(agent, head, beads));

      const out = accept(fx, agent.step, agent.outPath);
      expect(out.envelope).toMatchObject({ error: { code: 'BINDING_MISMATCH' }, status: 'REFUSED' });
      expect(fs.existsSync(acceptedDir(fx))).toBe(false);
    });

    test('blocked may report a subset of the dispatched beads, never another bead', () => {
      const fx = builderRepo();
      const { agent, head } = dispatch(fx);
      writeResult(fx, agent.outPath, result(agent, head, ['bd-1'], 'blocked'));
      expect(accept(fx, agent.step, agent.outPath).envelope.status).toBe('OK');

      const fy = builderRepo();
      const second = dispatch(fy);
      writeResult(fy, second.agent.outPath, result(second.agent, second.head, ['bd-9'], 'blocked'));
      expect(accept(fy, second.agent.step, second.agent.outPath).envelope.error.code).toBe('BINDING_MISMATCH');
    });
  });
});

describe('a decision in a non-interactive run', () => {
  test('interactive: NEEDS_CHOICE with the options and the flag', () => {
    const fx = featureRepo();
    const out = run(fx, ['fixture', 'choose']);
    expect(out.exitCode).toBe(4);
    expect(out.envelope.status).toBe('NEEDS_CHOICE');
    expect(out.envelope.data.CHOICE).toMatchObject({ flag: '--pr-backend', id: 'pr-backend' });
  });

  test.each([
    ['--non-interactive', ['--non-interactive'], {}],
    ['FOREMAN_TASK_TITLE', [], { FOREMAN_TASK_TITLE: 'task' }],
  ])('%s: REFUSED naming the exact flag, never a prompt', (_label, flags, env) => {
    const fx = featureRepo();
    const out = run(fx, [...flags, 'fixture', 'choose'], env);
    expect(out.exitCode).toBe(1);
    expect(out.envelope).toMatchObject({ error: { code: 'CHOICE_REQUIRED' }, status: 'REFUSED' });
    expect(out.envelope.error.message).toContain('--pr-backend <gh|manual>');
  });
});

describe('roles are published', () => {
  test('--describe lists builder-wave, criteria-review, reviewer and pr-prose with both schemas', () => {
    const { envelope } = runMain(['--describe'], makeCtx());
    const roles = Object.fromEntries(envelope.data.roles.map(role => [role.name, role]));
    expect(Object.keys(roles).sort()).toEqual(['builder-wave', 'criteria-review', 'pr-prose', 'reviewer']);
    for (const role of Object.values(roles)) {
      expect(role.briefSchema.additionalProperties).toBe(false);
      expect(role.resultSchema.additionalProperties).toBe(false);
    }
    expect(envelope.data.verbs.map(v => `${v.group} ${v.name}`)).toContain('implement accept');
  });
});

describe('a hand-off cannot be abandoned by ending the turn (a headless run ends with the model\'s turn)', () => {
  // The failure this pins: the wave agent was launched without run_in_background: false, the tool returned "Async agent
  // launched", the model said it was waiting for the summary and ended its turn, and `claude -p` ended with it ($0.91 and 294 s
  // for nothing). The hand-off now says how to dispatch and gives the next step something to block on.
  test('every hand-off says to run agents in the foreground and never to end the turn early', () => {
    const fx = featureRepo();
    const { dispatch } = manifest(fx);

    expect(dispatch).toContain('run_in_background: false');
    expect(dispatch).toMatch(/Never end your turn/);
    expect(dispatch).toMatch(/headless run ends with your turn/);
  });

  test('every next call waits for the result file', () => {
    const fx = featureRepo();
    const out = run(fx, ['fixture', 'review']);

    for (const callSpec of out.envelope.next.calls) {
      expect(callSpec.args).toEqual(expect.arrayContaining(['--wait-seconds', String(DEFAULT_WAIT_SECONDS)]));
    }
  });

  test('without --wait-seconds a missing result file is still refused at once, as before', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;

    const started = Date.now();
    const out = accept(fx, agent.step, path.join(fx.root, agent.outPath));

    expect(Date.now() - started).toBeLessThan(2000);
    expect(out.envelope).toMatchObject({ error: { code: 'RESULT_NOT_FOUND' }, status: 'INVALID_INPUT' });
  });

  test('a result that never arrives is a pending retry, not a file the model should write itself', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const resultFile = path.join(fx.root, agent.outPath);

    const out = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', resultFile, '--wait-seconds', '1']);

    expect(out.exitCode).toBe(3);
    expect(out.envelope).toMatchObject({ ok: true, status: 'NEEDS_AGENT' });
    expect(out.envelope.data).toMatchObject({ pending: true, runId: RUN, waitedSeconds: 1 });
    expect(out.envelope.data.agents).toEqual([
      expect.objectContaining({ outPath: agent.outPath, role: 'pr-prose', step: agent.step }),
    ]);
    expect(out.envelope.data.note).toMatch(/run the next call to keep waiting/);
    expect(out.envelope.next.calls[0].args).toEqual([
      '--run-id', RUN, 'implement', 'accept', '--step', agent.step, '--result-file', agent.outPath, '--wait-seconds', '1',
    ]);
    expect(fs.existsSync(acceptedDir(fx))).toBe(false); // nothing was recorded
    expect(fs.existsSync(resultFile)).toBe(false); // and nothing was written for the agent
  });

  test('the pending record carries the resultTemplate too, and a result written from it is accepted (every role)', () => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;
    const pending = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', path.join(fx.root, agent.outPath), '--wait-seconds', '1']);
    const [record] = pending.envelope.data.agents;
    expect(pending.envelope.data.pending).toBe(true);
    expect(record.resultTemplate).toEqual(agent.resultTemplate);

    // the self-authoring path the note allows: write the result from the pending record's template, then accept it
    writeResult(fx, record.outPath, fillTemplate(record.resultTemplate));
    expect(accept(fx, record.step, record.outPath).envelope).toMatchObject({ data: { ACCEPTED: true }, status: 'OK' });

    // the same for a reviewer, and none is invented when no valid brief was ever written
    const reviewer = manifest(fx, 'review').agents[0];
    const waiting = run(fx, ['implement', 'accept', '--step', reviewer.step, '--result-file', path.join(fx.root, reviewer.outPath), '--wait-seconds', '1']);
    expect(waiting.envelope.data.agents[0].resultTemplate).toEqual(reviewer.resultTemplate);
    const ghost = run(fx, ['implement', 'accept', '--step', 'pr-prose--ghost', '--result-file', `.ensemble/state/engine/${RUN}/results/pr-prose--ghost.json`, '--wait-seconds', '1']);
    expect(ghost.envelope.data.agents[0]).not.toHaveProperty('resultTemplate');
  });

  test('a result that arrives during the wait is accepted', () => {
    const fx = featureRepo();
    const head = git(fx, ['rev-parse', 'HEAD']);
    const [agent] = manifest(fx).agents;
    const resultFile = path.join(fx.root, agent.outPath);
    // a separate process writes it while this one blocks in the wait, as an agent running beside the model would
    spawn(
      process.execPath,
      ['-e', `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(resultFile)}, ${JSON.stringify(JSON.stringify(proseResult(agent, head)))}), 600)`],
      { detached: true, stdio: 'ignore' }
    ).unref();

    const started = Date.now();
    const out = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', resultFile, '--wait-seconds', '20']);

    expect(out.envelope).toMatchObject({ ok: true, status: 'OK', data: { ACCEPTED: true, STEP: agent.step } });
    expect(Date.now() - started).toBeLessThan(10000);
  });

  test('a result still being written is not read half-way', () => {
    const fx = featureRepo();
    const head = git(fx, ['rev-parse', 'HEAD']);
    const [agent] = manifest(fx).agents;
    const resultFile = path.join(fx.root, agent.outPath);
    const full = JSON.stringify(proseResult(agent, head));
    // a partial file first, the whole of it later: reading at the first sight of it would be INVALID_JSON
    spawn(
      process.execPath,
      ['-e', `const fs = require('fs'); const f = ${JSON.stringify(resultFile)}; const full = ${JSON.stringify(full)};
        setTimeout(() => fs.writeFileSync(f, full.slice(0, 20)), 300);
        setTimeout(() => fs.writeFileSync(f, full), 1100);`],
      { detached: true, stdio: 'ignore' }
    ).unref();

    const out = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', resultFile, '--wait-seconds', '20']);

    expect(out.envelope).toMatchObject({ ok: true, status: 'OK', data: { ACCEPTED: true } });
  });

  test('a result that is already there is accepted at once, wait or no wait', () => {
    const fx = featureRepo();
    const head = git(fx, ['rev-parse', 'HEAD']);
    const [agent] = manifest(fx).agents;
    const resultFile = writeResult(fx, agent.outPath, proseResult(agent, head));

    const started = Date.now();
    const out = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', resultFile, '--wait-seconds', '30']);

    expect(out.envelope.status).toBe('OK');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  test.each([['-1'], ['541'], ['1.5'], ['soon']])('--wait-seconds %s is refused', value => {
    const fx = featureRepo();
    const [agent] = manifest(fx).agents;

    const out = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', path.join(fx.root, agent.outPath), '--wait-seconds', value]);

    expect(out.envelope.status).toBe('INVALID_INPUT');
  });
});

describe('the delegated builder-wave resultTemplate (what implement delegate hands out)', () => {
  const { ROLES } = require('../lib/engine/roles');
  const { validateInput } = require('../lib/engine/validate');
  const brief = {
    beads: ['bd-1'],
    delegation: { retry: 0, rootEpicId: 'bd-0', trd: 'docs/TRD/w.md' },
    head: 'a'.repeat(40),
    instructions: 'build',
    role: 'builder-wave',
    step: 'builder-wave--wave',
  };

  test('carries every summary field the builder precondition requires, and validates once filled', () => {
    const template = ROLES['builder-wave'].resultTemplate(brief);
    for (const key of ['bead_counts', 'branch_state', 'ending_head', 'exit_code', 'last_task_closed', 'terminal_state']) {
      expect(template).toHaveProperty(key);
    }
    expect(template.head).toBe(brief.head);
    // ending_head must be replaced by the agent: the template must not pass for a real report.
    expect(template.ending_head).toMatch(/^FILL: /);
    expect(() => validateInput(template, ROLES['builder-wave'].resultSchema)).toThrow(/ending_head/);
    expect(() => validateInput({ ...fillTemplate(template), ending_head: 'b'.repeat(40) }, ROLES['builder-wave'].resultSchema)).not.toThrow();
  });

  test('every role builds a template that validates against its own result schema once filled', () => {
    const briefs = {
      'builder-wave': brief,
      'pr-prose': { base: 'c'.repeat(40), branch: 'feat/x', head: 'a'.repeat(40), role: 'pr-prose', step: 'pr-prose' },
      reviewer: { base: 'c'.repeat(40), head: 'a'.repeat(40), prId: 'pr-1', role: 'reviewer', step: 'reviewer' },
    };
    for (const [role, b] of Object.entries(briefs)) {
      const filled = { ...fillTemplate(ROLES[role].resultTemplate(b)) };
      if (role === 'builder-wave') filled.ending_head = 'b'.repeat(40);
      expect(() => validateInput(filled, ROLES[role].resultSchema)).not.toThrow();
    }
  });
});
