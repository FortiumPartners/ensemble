'use strict';

/** A last round with a verifier that did not return is a delta base (kata p5dt), second half. Split from review-run-delta-cli.test.js so jest runs the parts in parallel (issue #650); fixture and helpers: helpers/review-run-delta.js. */

const { fs, path, LINES, medPath, ALL_PATHS, body, git, write, fx, setGh, prep, coll, statePath, readStateFile, runFile, finding, answerReview, answerVotes, shortOfMajority, push, edited, F1, expectFullRead } = require('./helpers/review-run-delta');

// kata p5dt: a verifier that did not return is no gap in what the last round READ (every path was read, the lane was clean). Its
// candidates stay `unverified` (the votes contract), so the delta round puts the ones in code the push left alone to verifiers again and
// keeps the verdicts the other verifiers settled: the delta of kata xb4j is reachable when a verifier expires (8 of 31 did in the first
// final-code measurement, and the High re-review that followed was a full re-read for that alone: `prior-round-unusable:state-round-incomplete`).
describe('a last round with a verifier that did not return is a delta base (kata p5dt)', () => {
  const X1 = F1;
  const X2 = ['med/a04.js:10', 'the cache key on line 10 ignores the tenant so entries leak'];
  const X3 = ['med/a06.js:20', 'the retry on line 20 never backs off and hammers the host'];
  const X4 = ['med/a10.js:30', 'the lock on line 30 is released before the write completes'];
  /** A clock reading past every deadline: an agent whose file is not there is expired. */
  const pastEveryDeadline = (hours = 2) => Date.now() + hours * 3600 * 1000;
  const idsOf = (entries) => entries.map((entry) => entry.id).sort();
  const outcomeOf = (entry) => entry.verification.outcome;
  /** `med/a04.js:10` -> its file, the index of that file in LINES and the line. */
  const citedAt = (location) => {
    const [, number, line] = /^med\/a(\d+)\.js:(\d+)$/.exec(location);
    return { file: `med/a${number}.js`, index: Number(number) - 1, line: Number(line) };
  };
  const editLine = ({ index, line }) => body(LINES[index]).replace(`// line ${line}\n`, `// line ${line} fixed\n`);

  /**
   * Round one on head1 with four candidates. Four candidates at Standard depth make a pool of four verifiers holding three candidates
   * each, so the one verifier that never writes its file leaves the three candidates it holds `unverified` (verifier-incomplete) and
   * leaves the fourth, which its three other verifiers all answered, settled: the shape of the measured High run (2 settled, 5 unverified).
   */
  function roundWithSilentVerifier(runId, { findings = [X1, X2, X3, X4], hold, majority = false } = {}) {
    setGh({ head: fx.head1 });
    fs.rmSync(statePath(), { force: true });
    const p = prep(runId);
    expect(p.code).toBe(0);
    const [a, b, c, d] = findings.map((entry) => finding(...entry));
    answerReview(p.out, { findings: { 'reviewer-s1-a': [a, b], 'reviewer-s2-a': [c], 'reviewer-s3-a': [d] } });
    const v = coll(runId);
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify' });
    expect(v.out.agents).toHaveLength(4);
    // the verifier that never writes: the first, or (`hold`) one that holds the candidate citing that file, so that candidate is left unverified
    const held = hold === undefined ? null : runFile(runId).candidates.find((candidate) => candidate.locationOrLink.startsWith(hold)).id;
    const silent = held === null ? v.out.agents[0] : v.out.agents.find((agent) => agent.candidateIds.includes(held));
    // by default the voters leave the silent verifier's candidates a vote short of a majority; `majority` lets 2 of 3 real settle them (kata dx53)
    answerVotes({ agents: v.out.agents.filter((agent) => agent.name !== silent.name) }, majority ? 'real' : shortOfMajority(v.out.agents, silent, 3));
    const done = coll(runId, { now: pastEveryDeadline() });
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', votes: { verification: 'partial' } });
    const state = readStateFile();
    const byMajority = (entry) => entry.verification.settledOnMajority === true;
    const settled = state.ledger.filter((entry) => outcomeOf(entry) === 'present' && !byMajority(entry));
    // what the silent verifier held: unverified, or (`majority`) present on 2 of the 3 expected verifiers with the missing one named
    const waiting = state.ledger.filter((entry) => (majority ? byMajority(entry) : outcomeOf(entry) === 'unverified'));
    // what the round recorded, as the measured run recorded it: one verifier named with its candidates, nothing unread, one verdict
    expect(state.notReviewed).toMatchObject({ unreviewedSlices: [], unreviewedPaths: [], underReviewedPaths: [], unbriefable: [], changedResults: [] });
    expect(state.notReviewed.incompleteVerifiers).toEqual([expect.objectContaining({ verifier: silent.name, candidateIds: silent.candidateIds })]);
    expect(state.notReviewed.expiredAgents).toEqual([expect.objectContaining({ name: silent.name, role: 'verifier' })]);
    expect(settled).toHaveLength(1);
    expect(waiting).toHaveLength(3);
    if (majority) {
      for (const entry of waiting) expect(entry.verification).toMatchObject({ outcome: 'present', reason: 'verifier-majority', settledOnMajority: true, tally: { real: 2, expected: 3 } });
    } else {
      expect(waiting.map((entry) => entry.verification.reason)).toEqual(['verifier-incomplete', 'verifier-incomplete', 'verifier-incomplete']);
    }
    // a verdict settled on a majority is not recorded for a carry (kata dx53): only the one every expected verifier settled is
    expect(state.verdicts.map((verdict) => verdict.id)).toEqual([settled[0].id]);
    return { prepare: p.out, verify: v.out, done: done.out, silent, state, settled: settled[0], waiting };
  }

  test('a delta round whose own verifier did not return leaves its candidates unverified under the same ids and is a base for the next delta, which verifies them', () => {
    const first = roundWithSilentVerifier('pe1');
    const head2 = push(fx.head1, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'pe-fix1');
    const p2 = prep('pe2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p2.out.reReview).toMatchObject({ scope: 'delta', delta: { unverifiedFromLastRound: 3 } });
    answerReview(p2.out);
    const v2 = coll('pe2');
    // three candidates, three verifiers each holding all three: two that never write leave one vote of three, short of a majority, so all three are unverified again
    expect(v2.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 3 } });
    expect(v2.out.agents).toHaveLength(3);
    answerVotes({ agents: v2.out.agents.slice(2) });
    const done2 = coll('pe2', { now: pastEveryDeadline() });
    // every candidate this round asked about is unverified again, so by the votes contract the round's own verification was not performed
    expect(done2.out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 3 }, votes: { verification: 'not-performed', reason: 'verifier-incomplete' } });
    expect(idsOf(done2.out.ledger)).toEqual(idsOf(first.state.ledger));
    expect(idsOf(done2.out.ledger.filter((entry) => outcomeOf(entry) === 'unverified'))).toEqual(idsOf(first.waiting));
    expect(readStateFile().notReviewed.incompleteVerifiers).toHaveLength(2);
    // the third round is a delta again, and this time the verifiers return
    const head3 = push(head2, { 'med/a07.js': `${body(LINES[6])}// extra\n` }, 'pe-fix2');
    const p3 = prep('pe3', { lastReviewedSha: head2, remediationShas: [head3] });
    expect(p3.out.reReview).toMatchObject({ scope: 'delta', delta: { lastReviewedSha: head2, unverifiedFromLastRound: 3 } });
    answerReview(p3.out);
    const v3 = coll('pe3');
    expect(v3.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 3 } });
    answerVotes(v3.out);
    const done3 = coll('pe3');
    expect(done3.out).toMatchObject({ status: 'DONE', votes: { verification: 'performed' } });
    expect(idsOf(done3.out.ledger)).toEqual(idsOf(first.state.ledger));
    for (const entry of done3.out.ledger) expect(outcomeOf(entry)).toBe('present');
  });

  test('what is read stays read: a verifier gap beside a lost security lane, or beside a slice nobody read, is still a full re-read', () => {
    // the lane is no verifier: a round whose lane never returned is no base (it was the case before, and stays)
    setGh({ head: fx.head1 });
    fs.rmSync(statePath(), { force: true });
    const lane = prep('pf1');
    answerReview(lane.out, { skip: ['security-lane'] });
    expect(coll('pf1', { now: pastEveryDeadline() }).out).toMatchObject({ status: 'DONE', security: { status: 'not-run' } });
    expect(readStateFile().notReviewed.expiredAgents).toEqual([expect.objectContaining({ name: 'security-lane', role: 'security' })]);
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'pf-fix');
    expectFullRead(prep('pf2', { lastReviewedSha: fx.head1, remediationShas: [head2] }), ['prior-round-unusable:state-round-incomplete']);

    // a slice nobody read AND verifiers that did not return: the unread slice alone makes the round no base
    fs.rmSync(statePath(), { force: true });
    setGh({ head: fx.head1 });
    const slice = prep('pg1');
    answerReview(slice.out, { skip: ['reviewer-s1-b'], findings: { 'reviewer-s2-a': [finding(...X1)] } });
    const verify = coll('pg1', { now: pastEveryDeadline() });
    expect(verify.out).toMatchObject({ status: 'DISPATCH', round: 'verify' });
    answerVotes(verify.out); // written before the dispatch time this call stamped: not this dispatch's results, the verifiers expire
    expect(coll('pg1', { now: pastEveryDeadline(4) }).out).toMatchObject({ status: 'DONE' });
    const state = readStateFile();
    expect(state.notReviewed.unreviewedSlices.length).toBeGreaterThan(0);
    expect(state.notReviewed.incompleteVerifiers.length).toBeGreaterThan(0);
    const head3 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED AGAIN') }, 'pg-fix');
    expectFullRead(prep('pg2', { lastReviewedSha: fx.head1, remediationShas: [head3] }), ['prior-round-unusable:state-round-incomplete']);
  });

  // Kata dx53 settles a candidate present on the strict majority of its expected verifiers although one did not return (the missing one stays
  // named) and the carry refuses such a verdict (it needs every expected vote). The delta round must not carry it either, and verifies it
  // again like an unverified one.
  test('a candidate a majority of the verifiers settled while one did not return is no verdict to carry: the delta verifies it again under its id, and one a reviewer raises again is verified as a fresh candidate', () => {
    const first = roundWithSilentVerifier('pm1', { majority: true });
    const raised = first.waiting[0];
    const head2 = push(fx.head1, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'pm-fix');
    const p = prep('pm2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    // before: the round named a lost verifier, so state-round-incomplete and a full read; its ledger accounts for the loss
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { unverifiedFromLastRound: 3 } });
    expect(p.out.reReview.reasons.some((reason) => reason.startsWith('prior-round-unusable'))).toBe(false);
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(first.settled.locationOrLink, first.settled.failureMode), finding(raised.locationOrLink, raised.failureMode)] } });
    const v = coll('pm2');
    // the fully settled verdict is carried; the majority-settled finding the reviewers raised again is a candidate of its own, the other two come back from the ledger
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 1, verified: 3 } });
    expect([...v.out.carry.unverifiedFromLastRound.verifiedAgain].sort()).toEqual(idsOf(first.waiting.filter((entry) => entry.id !== raised.id)));
    answerVotes(v.out);
    const done = coll('pm2');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { appliedRange: 'delta', carried: 1, reverified: 3 }, votes: { verification: 'performed' } });
    expect(done.out.ledger).toHaveLength(4);
    expect(done.out.ledger.filter((entry) => entry.failureMode === raised.failureMode)).toHaveLength(1);
    for (const entry of done.out.ledger) {
      expect(outcomeOf(entry)).toBe('present');
      // all but the carried verdict were settled by THIS round's whole electorate: none is a majority settlement any more
      if (entry.id !== first.settled.id) expect(entry.verification).toMatchObject({ tally: { real: 3, expected: 3 }, incompleteVerifiers: [] });
      if (entry.id !== first.settled.id) expect(entry.verification.settledOnMajority).toBeUndefined();
    }
    expect(done.out.ledger.find((entry) => entry.id === first.settled.id)).toMatchObject({ carriedFrom: fx.head1 });
    expect(done.out.notReviewed).toMatchObject({ incompleteVerifiers: [], expiredAgents: [] });
  });

  test('a High-tier first round (Deep depth, the lane, TRIAGE) that lost a verifier: the re-review is a delta that carries the settled verdict, and TRIAGE names the candidates it will verify again', () => {
    git(fx.work, 'checkout', '-q', '-B', 'wide-pa', 'main');
    LINES.forEach((count, index) => write(fx.work, medPath(index).replace(/^med\//, 'wide/'), body(count)));
    git(fx.work, 'add', '.');
    git(fx.work, 'commit', '-q', '-m', 'a wide High PR');
    const head1 = git(fx.work, 'rev-parse', 'HEAD');
    const widePaths = ALL_PATHS.map((file) => file.replace(/^med\//, 'wide/'));
    const wide = ([location, claim]) => finding(location.replace(/^med\//, 'wide/'), claim);
    setGh({ head: head1 });
    fs.rmSync(statePath(), { force: true });
    const first = prep('ph1');
    expect(first.out).toMatchObject({ status: 'DISPATCH', mode: { mode: 'full' } });
    answerReview(first.out, { lanePaths: widePaths, findings: { 'reviewer-s1-a': [wide(X1), wide(X2), wide(X3), wide(X4)] } });
    expect(coll('ph1').out).toMatchObject({ status: 'TRIAGE' });
    const v1 = coll('ph1', { triage: {} });
    expect(v1.out).toMatchObject({ status: 'DISPATCH', round: 'verify', depth: { mode: 'deep', verifiersPerCandidate: 5 } });
    // seven verifiers, five of them on each candidate: the silent one holds three of the four, so it leaves those three unverified
    const silent = v1.out.agents.find((agent) => agent.candidateIds.length === 3);
    expect(silent).toBeDefined();
    answerVotes({ agents: v1.out.agents.filter((agent) => agent.name !== silent.name) }, shortOfMajority(v1.out.agents, silent, 5));
    expect(coll('ph1', { now: pastEveryDeadline() }).out).toMatchObject({ status: 'DONE', mode: { mode: 'full' } });
    const state1 = readStateFile();
    const settled = state1.ledger.filter((entry) => outcomeOf(entry) === 'present');
    const waiting = state1.ledger.filter((entry) => outcomeOf(entry) === 'unverified');
    expect(settled).toHaveLength(1);
    expect(waiting).toHaveLength(3);

    const head2 = push(head1, { 'README.md': '# fixture, fixed\n' }, 'ph-fix');
    const p = prep('ph2', { lastReviewedSha: head1, remediationShas: [head2] });
    expect(p.out).toMatchObject({ status: 'DISPATCH', mode: { mode: 'full' }, depth: { mode: 'deep', verifiersPerCandidate: 5 } });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { changedPaths: 1, agentsPlanned: 3, agentsFullRead: 7, unverifiedFromLastRound: 3 } });
    answerReview(p.out, { lanePaths: [...widePaths, 'README.md'], findings: { 'reviewer-s1-a': [finding(settled[0].locationOrLink, settled[0].failureMode)] } });
    const triage = coll('ph2');
    expect(triage.out).toMatchObject({ status: 'TRIAGE', reReview: { scope: 'delta', appliedRange: 'delta' }, coverage: { complete: true } });
    expect(triage.out.candidates).toHaveLength(4);
    expect(idsOf(triage.out.candidates.filter((candidate) => candidate.fromLastRound === true))).toEqual(idsOf(waiting));
    const v2 = coll('ph2', { triage: {} });
    expect(v2.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 1, verified: 3 } });
    answerVotes(v2.out);
    const done = coll('ph2');
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', mode: { mode: 'full' }, carry: { appliedRange: 'delta', carried: 1, reverified: 3 }, votes: { verification: 'performed' } });
    expect(idsOf(done.out.ledger)).toEqual(idsOf(state1.ledger));
    for (const entry of done.out.ledger) expect(outcomeOf(entry)).toBe('present');
    expect(done.out.ledger.find((entry) => entry.id === settled[0].id)).toMatchObject({ headSha: head2, carriedFrom: head1 });
    expect(done.out.coverage).toEqual({ complete: true, unreviewedSlices: [], uncovered: [] });
  });
});
