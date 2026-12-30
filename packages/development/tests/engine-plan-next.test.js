'use strict';

/**
 * TRD-020-TEST (TRD-2026-d571763f): the planner and precondition enforcement (the pure plan, stacked mode, pull request evidence, out-of-order verbs, staleness, derivation steps and the audit ledger).
 *
 * Split from one file so jest runs the parts in parallel (issue #649); the shared fixture is `helpers/engine-plan-next-fixture.js`.
 */

const {
  execFileSync,
  spawn,
  buildRegistry,
  sortKeys,
  expectMatchesOutputSchema,
  makeCtx,
  runMain,
  fs,
  path,
  crypto,
  TRD_PATH,
  SLUG,
  BRANCH,
  AZURE_REMOTE,
  STORY,
  taskIds,
  epicId,
  setPrs,
  failHost,
  scaffoldCalls,
  repo,
  run,
  next,
  git,
  nextId,
} = require('./helpers/engine-plan-next-fixture');

jest.setTimeout(240000);

describe('plan is a pure function of the TRD and the flags', () => {
  test('two runs are byte-equal, and neither the tracker nor the working tree moves them', () => {
    const fx = repo();
    const first = run(fx, 'plan');
    const second = run(fx, 'plan');
    expect(first.exitCode).toBe(0);
    expect(JSON.stringify(first.envelope)).toBe(JSON.stringify(second.envelope));
    expectMatchesOutputSchema(buildRegistry().get('implement', 'plan'), first.envelope);

    // Seed the tracker and close everything: a plan that peeked at either would change.
    fx.ids = fx.tracker.seedFromPlan(scaffoldCalls(fx));
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const third = run(fx, 'plan');
    expect(JSON.stringify(third.envelope)).toBe(JSON.stringify(first.envelope));
  });

  test('the graph lists id, verb, kind, preconditions and products, in run order', () => {
    const { envelope } = run(repo(), 'plan');
    const steps = envelope.data.STEPS;
    expect(steps.map(step => step.id)).toEqual([
      'checkout',
      'scaffold',
      'delegate',
      'gate-1',
      'gate-2',
      'review-completion',
      'close',
      'sync-checkboxes',
      'pr-completion',
    ]);
    expect(steps.find(step => step.id === 'delegate')).toMatchObject({
      kind: 'agent',
      preconditions: ['EPIC_OPEN'],
      verb: 'implement delegate',
    });
    for (const step of steps) {
      expect(['engine', 'agent', 'choice']).toContain(step.kind);
      expect(step.preconditions.length).toBeGreaterThan(0);
      expect(step.produces.length).toBeGreaterThan(0);
    }
    expect(steps.find(step => step.id === 'gate-2').preconditions).toContain('PHASE_2_TASKS_CLOSED');
  });

  test('--plan-only stops the plan at the scaffold, and conflicts with --execute', () => {
    const fx = repo();
    const planOnly = run(fx, 'plan', ['--plan-only']);
    expect(planOnly.envelope.data.STEPS.map(step => step.id)).toEqual(['checkout', 'scaffold']);
    expect(planOnly.envelope.data.STOP_AFTER).toBe('scaffold');
    const both = run(fx, 'plan', ['--plan-only', '--execute']);
    expect(both.envelope.status).toBe('REFUSED');
    expect(both.envelope.error.code).toBe('PLAN_EXECUTE_EXCLUSIVE');
  });
});

describe('stacked mode: the story stays open, so the gate leaves its own evidence', () => {
  const STACKED = { ENSEMBLE_USE_STACKED_PRS: 'true' };

  test('pr steps follow their gate, and the gate is done when its PASS comment is recorded', () => {
    const fx = repo({ scaffolded: true });
    const plan = run(fx, 'plan', [], { env: STACKED }).envelope.data.STEPS.map(step => step.id);
    expect(plan.slice(plan.indexOf('gate-1'), plan.indexOf('gate-1') + 4)).toEqual(['gate-1', 'pr-1', 'gate-2', 'pr-2']);

    // The branch `implement pr` will push for phase 1 is the saved plan's, from the one CLI that owns it.
    const phaseBranch = JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(__dirname, '..', 'lib', 'trd-cli.js'), 'pr-plan', TRD_PATH, '--stacked', '--json'],
        { cwd: fx.root, encoding: 'utf8', env: fx.env }
      )
    ).actions.find(action => action.kind === 'phase-gate' && action.phaseN === 1).branch;
    const options = { env: STACKED };
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    expect(nextId(fx, [], options)).toBe('gate-1');

    // A FAIL is a recorded result but not a passed gate under a blocking strategy.
    fx.tracker.addComment(fx.ids[STORY(1)], 'Quality gate result: FAIL | passed: 1/2 | strategy: tdd');
    expect(nextId(fx, [], options)).toBe('gate-1');

    fx.tracker.addComment(fx.ids[STORY(1)], 'Quality gate result: PASS | passed: 2/2 | strategy: tdd');
    const answer = next(fx, [], options).envelope.data;
    expect(answer.ACTION).toMatchObject({ args: { phase: 1 }, id: 'pr-1', kind: 'agent', verb: 'implement pr' });

    // The branch exists locally and then on origin: still no pull request.
    git(fx, ['branch', '-f', phaseBranch, 'HEAD']);
    expect(nextId(fx, [], options)).toBe('pr-1');
    git(fx, ['update-ref', `refs/remotes/origin/${phaseBranch}`, phaseBranch]);
    expect(nextId(fx, [], options)).toBe('pr-1');

    // A pull request from some other branch is not this one's either.
    setPrs(fx, ['somebody/else']);
    expect(nextId(fx, [], options)).toBe('pr-1');

    setPrs(fx, [phaseBranch]);
    expect(nextId(fx, [], options)).toBe('gate-2');
  });
});

describe('pull request evidence is a pull request, and an outage is not "none yet"', () => {
  /** A finished build whose only outstanding step is the completion pull request. */
  function atCompletionPr() {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    fx.tracker.setStatus(epicId(fx), 'closed');
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');
    const file = path.join(fx.root, TRD_PATH);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/- \[ \] \*\*/g, '- [x] **'));
    git(fx, ['commit', '--quiet', '-am', 'sync']);
    return fx;
  }

  test('a host that cannot answer is UNAVAILABLE, not a reason to ask for the step again or to skip it', () => {
    const fx = atCompletionPr();
    expect(nextId(fx)).toBe('pr-completion');
    failHost(fx);
    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(5);
    expect(envelope.status).toBe('UNAVAILABLE');
    expect(envelope.error.code).toBe('PR_EVIDENCE_UNAVAILABLE');
  });

  test('the manual backend still observes the host: the step is due until a matching pull request exists, then it is done', () => {
    const fx = atCompletionPr();
    git(fx, ['update-ref', `refs/remotes/origin/${BRANCH}`, 'HEAD']);
    const manual = ['--pr-backend', 'manual'];

    const due = next(fx, manual);
    expect(due.exitCode).toBe(0);
    expect(due.envelope.data.ACTION).toMatchObject({
      args: { completion: true, 'pr-backend': 'manual' },
      id: 'pr-completion',
      verb: 'implement pr',
    });

    // The person opens it by hand; the host now says so.
    setPrs(fx, [BRANCH]);
    expect(next(fx, manual).envelope.data.STATE).toBe('COMPLETE');

    // A host that cannot be read is still an outage under the manual backend.
    failHost(fx);
    const outage = next(fx, manual);
    expect(outage.envelope.status).toBe('UNAVAILABLE');
    expect(outage.envelope.error.code).toBe('PR_EVIDENCE_UNAVAILABLE');
  });

  test('a pull request into the wrong base does not satisfy the step', () => {
    const fx = atCompletionPr();
    setPrs(fx, [BRANCH], 'release/9');
    expect(nextId(fx)).toBe('pr-completion');
    setPrs(fx, [BRANCH], 'main');
    expect(nextId(fx)).toBe('COMPLETE');
  });
});

describe('a verb called out of order refuses, whatever the plan said', () => {
  test('gate, close and the completion PR on an unscaffolded TRD each name what is missing', () => {
    const fx = repo();
    // The plan says "checkout" is next; the verbs do not take the plan's word for anything.
    expect(nextId(fx)).toBe('checkout');

    const gate = run(fx, 'gate');
    expect(gate.exitCode).toBe(1);
    expect(gate.envelope.status).toBe('REFUSED');
    expect(gate.envelope.error.code).toBe('NOT_SCAFFOLDED');
    expect(gate.envelope.error.message).toContain(SLUG);

    const close = run(fx, 'close');
    expect(close.envelope.status).toBe('REFUSED');
    expect(close.envelope.error.code).toBe('COMPLETION_INCOMPLETE');

    const delegate = run(fx, 'delegate', ['--root-epic-id', 'st-404']);
    expect(delegate.envelope.status).toBe('REFUSED');
    expect(delegate.envelope.error.code).toBe('ROOT_EPIC_NOT_SCOPED');

    expect(fx.tracker.mutations()).toEqual([]);
  });
});

describe('the fixture does not make a TRD stale, and the staleness gate still can', () => {
  /** Every file under the repository outside .git, with its whole-second mtime. */
  const mtimes = root => {
    const out = [];
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push({ file: path.relative(root, full), mtimeSec: Math.floor(fs.statSync(full).mtimeMs / 1000) });
      }
    };
    walk(root);
    return out;
  };

  test('the TRD is the last thing the fixture writes: no file is newer than it, whatever second the build crossed', () => {
    const fx = repo();
    const all = mtimes(fx.root);
    const trd = all.find(entry => entry.file === TRD_PATH).mtimeSec;
    expect(all.filter(entry => entry.mtimeSec > trd).map(entry => entry.file)).toEqual([]);
    // A build that took seconds: every other file lands later than it was written, and the answer is unchanged.
    for (const entry of all) {
      if (entry.file !== TRD_PATH) fs.utimesSync(path.join(fx.root, entry.file), new Date(Date.now() + 3000), new Date(Date.now() + 3000));
    }
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    const answer = next(fx, ['--plan-only']);
    expect({ error: answer.envelope.error, status: answer.envelope.status }).toEqual({ error: undefined, status: 'OK' });
    expect(answer.envelope.data.ACTION.id).toBe('scaffold');
  });

  test('a tracked file changed after the TRD is still reported as drift, by the real gate', () => {
    const fx = repo();
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(fx.root, 'README.md'), later, later);
    const { envelope, exitCode } = next(fx, ['--plan-only']);
    expect(exitCode).not.toBe(0);
    expect(envelope.error.code).toBe('TRD_STALE');
    expect(envelope.error.details.STALE_DRIFT).toBe(true);
  });
});

describe('derivation steps are folded into next', () => {
  test('a fresh TRD returns args, env, team, branch and resume as context and the first mutating step as the action', () => {
    const fx = repo();
    const before = { head: git(fx, ['rev-parse', 'HEAD']), status: git(fx, ['status', '--porcelain']) };
    const { envelope } = next(fx);
    expect(Object.keys(envelope.data.CONTEXT).sort()).toEqual(['args', 'branch', 'env', 'resume', 'team']);
    expect(envelope.data.CONTEXT.resume.IS_RESUME).toBe(false);
    expect(envelope.data.CONTEXT.branch.BRANCH_ACTION).toBe('create');
    expect(envelope.data.CONTEXT.team.TEAM_ROLES).toBeDefined();
    expect(envelope.data.CONTEXT.env.PR_BACKEND).toBe('gh');
    expect(envelope.data.CONTEXT.args.MAX_PARALLEL).toBe(3);

    // The action is the first step that CHANGES something, never a derivation.
    expect(envelope.data.ACTION).toMatchObject({ id: 'checkout', verb: 'implement branch' });
    expect(['args', 'env', 'team', 'branch', 'resume']).not.toContain(envelope.data.ACTION.id);

    // Reading is all it did: nothing written, nothing created, nothing checked out.
    expect(git(fx, ['rev-parse', 'HEAD'])).toBe(before.head);
    expect(git(fx, ['status', '--porcelain'])).toBe(before.status);
    expect(git(fx, ['branch', '--show-current'])).not.toBe(BRANCH);
    expect(fx.tracker.mutations()).toEqual([]);
  });

  test('a derivation that needs the user is returned as it is, and asked again on the next call', () => {
    const fx = repo({ remote: AZURE_REMOTE });
    const interactive = { globals: ['--run-id', 'r1'] };
    const trdBefore = fs.readFileSync(path.join(fx.root, TRD_PATH), 'utf8');

    const first = next(fx, [], interactive);
    const second = next(fx, [], interactive);
    for (const { envelope, exitCode } of [first, second]) {
      expect(exitCode).toBe(4);
      expect(envelope.status).toBe('NEEDS_CHOICE');
      expect(envelope.data.CHOICE.id).toBe('pr_backend');
      expect(envelope.data.CHOICE.flag).toBe('--pr-backend');
      expect(envelope.next).toBeNull();
    }
    expect(JSON.stringify(second.envelope)).toBe(JSON.stringify(first.envelope));

    // Nothing was remembered: the TRD is untouched, and answering the flag moves the run on.
    expect(fs.readFileSync(path.join(fx.root, TRD_PATH), 'utf8')).toBe(trdBefore);
    const answered = next(fx, ['--pr-backend', 'manual'], interactive);
    expect(answered.envelope.data.CHOICE.id).not.toBe('pr_backend');
  });

  test('non-interactive, the same gap is a refusal that names the value to pass', () => {
    const fx = repo({ remote: AZURE_REMOTE });
    const { envelope, exitCode } = next(fx);
    expect(exitCode).toBe(1);
    expect(envelope.error.code).toBe('PR_BACKEND_UNRESOLVED');
  });
});

describe('the audit ledger never loses a record to a concurrent writer', () => {
  const ledgerDir = fx => path.join(fx.root, '.ensemble', 'state', 'engine', 'rc', 'ledger');

  test('eight processes finishing the same verb under one run id leave eight records, and an existing record survives', async () => {
    const fx = repo();
    const dir = ledgerDir(fx);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '0001.json'), 'earlier record\n');

    const script = [
      "const { recordCall } = require(process.argv[1]);",
      'const n = Number(process.argv[3]);',
      "const call = { globals: { runId: 'rc' }, input: { trd: 'same', writer: n }, projectRoot: process.argv[2] };",
      "const wrote = recordCall(call, { status: 'OK', verb: 'implement plan', writer: n });",
      'process.exit(wrote ? 0 : 3);',
    ].join('\n');
    const ledger = path.join(__dirname, '..', 'lib', 'engine', 'ledger.js');
    const exits = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map(
        n =>
          new Promise(resolve => {
            const child = spawn(process.execPath, ['-e', script, ledger, fx.root, String(n)], { stdio: 'ignore' });
            child.on('close', resolve);
          })
      )
    );
    expect(exits).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    const names = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort();
    expect(names).toHaveLength(9);
    expect(fs.readFileSync(path.join(dir, '0001.json'), 'utf8')).toBe('earlier record\n');
    const records = names.slice(1).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
    expect(new Set(records.map(record => record.seq)).size).toBe(8);
    expect(new Set(records.map(record => record.output_sha256)).size).toBe(8);
    expect(fs.readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('the audit ledger records, is ignored by git and is never consulted', () => {
  const ledgerDir = fx => path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'ledger');

  test('a verb under --run-id records its step, input hash, output hash and status, and git does not list it', () => {
    const fx = repo();
    const result = run(fx, 'plan');
    const files = fs.readdirSync(ledgerDir(fx));
    expect(files).toHaveLength(1);
    const record = JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), files[0]), 'utf8'));
    const sha = value => crypto.createHash('sha256').update(JSON.stringify(sortKeys(value))).digest('hex');
    expect(record).toMatchObject({
      input_sha256: sha({ trd: TRD_PATH }),
      output_sha256: sha(result.envelope),
      status: 'OK',
      step: 'implement plan',
    });

    // A different call is a different record, with different hashes.
    run(fx, 'plan', ['--plan-only']);
    const records = fs.readdirSync(ledgerDir(fx)).map(name => JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')));
    expect(records).toHaveLength(2);
    expect(records[1].input_sha256).not.toBe(records[0].input_sha256);
    expect(records[1].output_sha256).not.toBe(records[0].output_sha256);

    expect(git(fx, ['status', '--porcelain', '--untracked-files=all'])).not.toContain('.ensemble');
  });

  test('every way a registered verb can end leaves a record: a refused flag, a refused input, a mounted legacy verb', () => {
    const fx = repo();
    const read = () =>
      fs
        .readdirSync(ledgerDir(fx))
        .filter(name => name.endsWith('.json'))
        .sort()
        .map(name => JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')));

    // The parser refuses the flag before any input exists.
    const flag = run(fx, 'plan', ['--no-such-flag']);
    expect(flag.envelope.status).toBe('INVALID_INPUT');
    // The schema refuses the value after the flags were read.
    const value = run(fx, 'plan', ['--max-parallel', '0']);
    expect(value.envelope.status).toBe('INVALID_INPUT');
    // A mounted legacy verb prints its own bytes and reports only an exit code.
    const legacy = runMain(['--run-id', 'r1', 'trd', 'parse', TRD_PATH], makeCtx({ cwd: fx.root, env: fx.env }));
    expect(legacy.exitCode).toBe(0);

    expect(read().map(record => [record.step, record.status])).toEqual([
      ['implement plan', 'INVALID_INPUT'],
      ['implement plan', 'INVALID_INPUT'],
      ['trd parse', 'LEGACY_EXIT_0'],
    ]);
    // The refusal the caller saw is unchanged by having been recorded.
    expect(flag.envelope.error.code).toBeDefined();
    expect(new Set(read().map(record => record.input_sha256)).size).toBe(3);
  });

  test('a refused call is recorded with its status; a call without --run-id records nothing', () => {
    const fx = repo();
    run(fx, 'gate');
    const [name] = fs.readdirSync(ledgerDir(fx));
    expect(JSON.parse(fs.readFileSync(path.join(ledgerDir(fx), name), 'utf8')).status).toBe('REFUSED');

    const bare = repo();
    run(bare, 'plan', [], { globals: ['--non-interactive'] });
    expect(fs.existsSync(path.join(bare.root, '.ensemble', 'state', 'engine'))).toBe(false);
  });

  test('deleting the ledger does not change next, and a ledger that lies does not either', () => {
    const fx = repo({ scaffolded: true });
    git(fx, ['switch', '--quiet', '-c', BRANCH]);
    for (const id of taskIds(fx)) fx.tracker.setStatus(id, 'closed');

    const withLedger = next(fx);
    expect(withLedger.envelope.data.ACTION.id).toBe('gate-1');
    expect(fs.readdirSync(ledgerDir(fx)).length).toBeGreaterThan(0);

    // Falsify every record: say each step finished with an unrelated output.
    for (const name of fs.readdirSync(ledgerDir(fx))) {
      fs.writeFileSync(path.join(ledgerDir(fx), name), JSON.stringify({ status: 'OK', step: 'implement close' }));
    }
    const lying = next(fx);
    // `next` writes its own record, so compare what it SAID, which carries no ledger content.
    expect(JSON.stringify(lying.envelope)).toBe(JSON.stringify(withLedger.envelope));

    fs.rmSync(path.join(fx.root, '.ensemble', 'state', 'engine'), { force: true, recursive: true });
    const deleted = next(fx, [], { globals: ['--non-interactive'] });
    expect(JSON.stringify(deleted.envelope)).toBe(JSON.stringify(withLedger.envelope));
  });
});
