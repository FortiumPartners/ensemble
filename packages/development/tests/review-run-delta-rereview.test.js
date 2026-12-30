'use strict';

/** Re-review of the next head and the fail-closed whole-range reads. Split from review-run-delta-cli.test.js so jest runs the parts in parallel (issue #650); fixture and helpers: helpers/review-run-delta.js. */

const { fs, path, spawnSync, CLI, LINES, medPath, body, git, write, fx, setGh, cliEnv, cli, prep, coll, statePath, readStateFile, runFile, finding, answerReview, answerVotes, firstRound, push, edited, F1, F2, expectFullRead } = require('./helpers/review-run-delta');

describe('a re-review of the next head through the real CLI (kata xb4j)', () => {
  test('first round records the verdicts the next round can carry: each settled finding bound to the hash of its cited hunk at the reviewed head', () => {
    const first = firstRound('r1');
    expect(first.prepare.agents).toHaveLength(8);
    expect(first.prepare.reReview).toBeUndefined();
    expect(first.verify.agents.flatMap((a) => a.candidateIds)).toHaveLength(6);
    const state = readStateFile();
    expect(state.carry).toMatchObject({ appliedRange: 'full-range', carried: 0, recorded: 2, skipped: [] });
    expect(state.verdicts).toHaveLength(2);
    for (const verdict of state.verdicts) {
      expect(verdict).toMatchObject({ head: fx.head1, outcome: 'present', prId: '7', baseSha: expect.stringMatching(/^[0-9a-f]{40}$/), depth: 'standard', expectedVerifiers: 3 });
      expect(verdict.hunkHash).toMatch(/^[0-9a-f]{64}$/);
      expect(verdict.votes).toHaveLength(3);
    }
    expect(state.verdicts.map((v) => v.file).sort()).toEqual(['med/a02.js', 'med/a03.js']);
  });

  test('a fix push: the re-review plans a delta (fewer agents), carries the verdict the push left alone and verifies only what changed', () => {
    firstRound('b1');
    const stateBefore = readStateFile();
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'fix1');
    const p = prep('b2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    // the plan: the delta, read by one slice (two reviewers and the lane) instead of the 8 agents of a full re-read
    expect(p.out).toMatchObject({ status: 'DISPATCH', headSha: head2, mode: { mode: 'light' } });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { lastReviewedSha: fx.head1, changedPaths: 1, readPaths: 1, agentsPlanned: 3, agentsFullRead: 8 } });
    expect(p.out.agents.map((a) => a.name)).toEqual(['reviewer-s1-a', 'reviewer-s1-b', 'security-lane']);
    expect(p.out.sizing.work.files).toBe(1);
    // a delta's slice is labelled for what it was handed, and the stated limit names only the whole-range readers this plan has
    expect(p.out.sizing.slices.map((slice) => slice.diff)).toEqual(['delta']);
    expect(p.out.reReview.delta.limits).toContain('read on the whole range in this round: the security lane');
    // the reviewers read the DELTA diff, not the whole range
    const brief = fs.readFileSync(p.out.agents[0].briefPath, 'utf8');
    const diffPath = /Diff for your slice: (\S+)/.exec(brief)[1];
    expect(path.basename(diffPath)).toBe('delta.diff');
    expect(fs.readFileSync(diffPath, 'utf8')).toContain('diff --git a/med/a02.js b/med/a02.js');
    expect(fs.readFileSync(diffPath, 'utf8')).not.toContain('med/a03.js');
    // the security lane is not narrowed: it keeps the WHOLE range (a defect two hops from the push is in no read set)
    const lane = p.out.agents.find((a) => a.role === 'security');
    const laneBrief = fs.readFileSync(lane.briefPath, 'utf8');
    expect(path.basename(/Diff: (\S+)/.exec(laneBrief)[1])).toBe('range.diff');
    expect(laneBrief).toContain(`${fx.baseSha}..${head2}`);
    expect(lane.work).toMatchObject({ files: 19 });
    // the reviewers raise the same two defects again: the first on a line the push changed, the second on code it did not touch
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(...F1), finding(...F2)] } });
    const v = coll('b2');
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 1, verified: 1 } });
    // only the changed one goes to verifiers
    const asked = v.out.agents.flatMap((a) => a.candidateIds);
    expect(asked).toHaveLength(3);
    expect(new Set(asked).size).toBe(1);
    answerVotes(v.out);
    const done = coll('b2');
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', carry: { appliedRange: 'delta', carried: 1, reverified: 1, readPaths: 1 } });
    expect(done.out.reReview.appliedRange).toBe('delta');
    // the ledger: the carried finding is the PRIOR entry restamped with this head, the changed one is a fresh entry, the prior entry the
    // fresh one replaces is gone, and no two share an id
    const ids = done.out.ledger.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(done.out.ledger).toHaveLength(2);
    const carried = done.out.ledger.find((entry) => entry.locationOrLink === F2[0]);
    const priorF2 = stateBefore.ledger.find((entry) => entry.locationOrLink === F2[0]);
    expect(carried).toMatchObject({ id: priorF2.id, headSha: head2, carriedFrom: fx.head1, verification: { outcome: 'present' } });
    const changed = done.out.ledger.find((entry) => entry.locationOrLink === F1[0]);
    expect(changed.id).not.toBe(stateBefore.ledger.find((entry) => entry.locationOrLink === F1[0]).id);
    expect(changed.verification).toMatchObject({ outcome: 'present', reason: 'verifier-majority' });
    expect(done.out.votes.outcomes.map((o) => o.outcome)).toEqual(expect.arrayContaining(['present']));
    expect(done.out.coverage).toEqual({ complete: true, unreviewedSlices: [], uncovered: [] });
    // what the next round may carry: the carried record (restamped) and the new one
    const state = readStateFile();
    expect(state.verdicts.map((v) => [v.file, v.head, v.carriedFrom || null]).sort()).toEqual([['med/a02.js', head2, null], ['med/a03.js', head2, fx.head1]]);
    expect(state.carry).toMatchObject({ appliedRange: 'delta', carried: 1 });
    // timing of a delta run (verify round included) stays readable
    const timing = spawnSync(process.execPath, [path.join(__dirname, '..', 'lib', 'pr-review-cli.js'), 'timing'], { input: JSON.stringify({ runId: 'b2', cwd: fx.work }), env: cliEnv(), encoding: 'utf8', cwd: fx.root });
    expect(JSON.parse(timing.stdout)).toMatchObject({ ok: true });
    // the delta round's deadlines are sized (and floored) over the read set by the same model as any round
    // #282's 22-minute floor applies to a delta round's agents like any other's (the same dispatch computes every deadline)
    for (const agent of p.out.agents.filter((a) => a.role === 'reviewer')) expect(agent.deadlineMinutes).toBeGreaterThanOrEqual(22);
    // the run file records the same plan
    expect(runFile('b2').reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
  });
});

describe('every re-review the runner cannot stand behind reads the whole range (fail closed)', () => {
  test('no state report of the last round: head-never-seen, a full read, never a silent skip', () => {
    firstRound('c1');
    fs.rmSync(statePath());
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'c-fix');
    expectFullRead(prep('c2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['head-never-seen', 'prior-round-unusable:state-absent']);
  });

  test('a head the state did not record (the caller names an ancestor nobody reviewed): a full read', () => {
    firstRound('d1');
    const mid = push(fx.head1, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'd-mid');
    const head3 = push(mid, { 'med/a02.js': edited(1, 'FIXED') }, 'd-fix');
    expectFullRead(prep('d2', { lastReviewedSha: mid, remediationShas: [head3] }), ['head-never-seen', 'prior-round-unusable:state-other-head']);
  });

  test('a force-pushed head that no longer descends from the reviewed one: a full read', () => {
    firstRound('e1');
    git(fx.work, 'checkout', '-q', '-B', 'e-force', 'main');
    LINES.forEach((count, index) => write(fx.work, medPath(index), `${body(count)}// rewritten\n`));
    git(fx.work, 'add', '.');
    git(fx.work, 'commit', '-q', '-m', 'force-pushed replacement');
    const forced = git(fx.work, 'rev-parse', 'HEAD');
    setGh({ head: forced });
    expectFullRead(prep('e2', { lastReviewedSha: fx.head1, remediationShas: [forced] }), ['range-is-full']);
  });

  test('a last head this repository does not hold: never a delta', () => {
    firstRound('f1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'f-fix');
    const unknown = '1'.repeat(40);
    const r = prep('f2', { lastReviewedSha: unknown, remediationShas: [head2] });
    // either refused outright or read whole: never narrowed to a delta against a head nobody can place
    if (r.out.status === 'DISPATCH') expectFullRead(r, ['range-is-full', 'commit-facts-unavailable']);
    else expect(r.out).toMatchObject({ ok: false });
  });

  test('a last round that left something unread (a skipped reviewer): the delta cannot stand for the rest of the PR, a full read', () => {
    setGh({ head: fx.head1 });
    fs.rmSync(statePath(), { force: true });
    const p = prep('g1');
    answerReview(p.out, { skip: ['reviewer-s1-b'] });
    // the skipped reviewer's deadline passes: it is reported not reviewed and the round still ends
    const done = coll('g1', { now: Date.now() + 2 * 3600 * 1000 });
    expect(done.out).toMatchObject({ status: 'DONE' });
    expect(readStateFile().notReviewed.expiredAgents.length + readStateFile().notReviewed.unreviewedSlices.length).toBeGreaterThan(0);
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'g-fix');
    expectFullRead(prep('g2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-round-incomplete']);
  });

  test('a state report with no recorded verdicts (written by anything but this runner): a full read', () => {
    firstRound('h1');
    const state = readStateFile();
    delete state.verdicts;
    fs.writeFileSync(statePath(), JSON.stringify(state));
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'h-fix');
    expectFullRead(prep('h2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-verdicts-unrecorded']);
  });

  test('a state report that says it reviewed another head than the one it was written for: a full read', () => {
    firstRound('q1');
    const state = readStateFile();
    state.reviewedHeadSha = '3'.repeat(40);
    fs.writeFileSync(statePath(), JSON.stringify(state));
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'q-fix');
    expectFullRead(prep('q2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-other-head']);
  });

  test('a last round whose security lane raised a finding: the lane findings are not in the ledger, so the whole range is read again', () => {
    setGh({ head: fx.head1 });
    fs.rmSync(statePath(), { force: true });
    const p = prep('r1s');
    answerReview(p.out, { findings: { 'security-lane': [finding('med/a02.js:5', 'a secret read from the environment is written to the log')] } });
    expect(coll('r1s').out).toMatchObject({ status: 'DONE', security: { status: 'findings' } });
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'r-fix');
    expectFullRead(prep('r2s', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-security-open']);
  });

  test('a last round with a path read under too few lenses (underReviewedPaths): the delta cannot stand for it, a full read', () => {
    firstRound('u1');
    const state = readStateFile();
    state.notReviewed.underReviewedPaths = [{ path: 'med/a05.js', lenses: 1 }];
    fs.writeFileSync(statePath(), JSON.stringify(state));
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'u-fix');
    expectFullRead(prep('u2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-round-incomplete']);
  });

  test('a state report whose run record is gone or says another head: a full read', () => {
    firstRound('i1');
    const record = path.join(fx.work, '.ensemble', 'pr-review', 'run', 'i1', 'run.json');
    const original = fs.readFileSync(record, 'utf8');
    fs.rmSync(record);
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'i-fix');
    expectFullRead(prep('i2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-run-record-mismatch']);
    fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(original), headSha: '2'.repeat(40) }));
    expectFullRead(prep('i3', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-run-record-mismatch']);
  });

  test('a state report whose run id is not a plain run id never reads a file outside the run directory', () => {
    firstRound('j1');
    const state = readStateFile();
    state.runId = '../../../escape';
    fs.writeFileSync(statePath(), JSON.stringify(state));
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'j-fix');
    expectFullRead(prep('j2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-run-record-mismatch']);
  });

  test('the reviewed head and base are not payload keys: a caller cannot name what the last round reviewed', () => {
    firstRound('k1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'k-fix');
    for (const key of ['reviewedHeadSha', 'reviewedBaseSha']) {
      const r = prep(`k2${key}`, { lastReviewedSha: fx.head1, remediationShas: [head2], [key]: fx.head1 });
      expect(r.code).toBe(1);
      expect(r.out).toMatchObject({ ok: false, reason: 'invalid-input', error: expect.stringContaining(key) });
    }
  });

  test('a push that touches a sensitive path: the delta plan refuses, a full read', () => {
    firstRound('l1');
    const head2 = push(fx.head1, { 'secure/key.js': 'module.exports = "k";\n' }, 'l-fix');
    const r = prep('l2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(r.code).toBe(0);
    expect(r.out.reReview).toMatchObject({ scope: 'full', appliedRange: 'full-range', reasons: expect.arrayContaining(['sensitive-path-touched']) });
    expect(r.out.reReview.delta).toBeUndefined();
  });

  test('a push whose commit the caller does not list as a remediation: unvouched history, a full read', () => {
    firstRound('m1');
    push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'm-fix');
    const r = prep('m2', { lastReviewedSha: fx.head1 });
    expectFullRead(r, ['unvouched-history']);
  });
});
