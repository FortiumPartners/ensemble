'use strict';

/** A last round with a verifier that did not return is a delta base (kata p5dt), first half. Split from review-run-delta-cli.test.js so jest runs the parts in parallel (issue #650); fixture and helpers: helpers/review-run-delta.js. */

const { fs, path, LINES, ALL_PATHS, body, git, write, fx, setGh, prep, coll, statePath, readStateFile, runFile, finding, answerReview, answerVotes, shortOfMajority, push, edited, F1 } = require('./helpers/review-run-delta');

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

  test('the re-review after a fix push is a delta, not a full read: it carries the verdict the verifiers settled and verifies the candidates they left unverified again, under the same ids', () => {
    const first = roundWithSilentVerifier('pa1');
    const head2 = push(fx.head1, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'pa-fix');
    const p = prep('pa2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    // before: scope full, reasons [.., 'prior-round-unusable:state-round-incomplete'], the 8 agents of a full read
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { lastReviewedSha: fx.head1, changedPaths: 1, readPaths: 1, agentsPlanned: 3, agentsFullRead: 8, unverifiedFromLastRound: 3 } });
    expect(p.out.reReview.reasons.some((reason) => reason.startsWith('prior-round-unusable'))).toBe(false);
    expect(p.out.agents.map((agent) => agent.name)).toEqual(['reviewer-s1-a', 'reviewer-s1-b', 'security-lane']);
    expect(p.out.reReview.delta.limits.join('\n')).toMatch(/left 3 candidates unverified/);
    // the reviewers raise the verdict-settled defect again: the push left it alone, so it keeps its verdict
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(first.settled.locationOrLink, first.settled.failureMode)] } });
    const v = coll('pa2');
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 1, verified: 3, unverifiedFromLastRound: { kept: [] } } });
    expect([...v.out.carry.unverifiedFromLastRound.verifiedAgain].sort()).toEqual(idsOf(first.waiting));
    // exactly the three the last round left unverified, nobody is asked about the settled one
    expect(new Set(v.out.agents.flatMap((agent) => agent.candidateIds))).toEqual(new Set(idsOf(first.waiting)));
    answerVotes(v.out);
    const done = coll('pa2');
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', carry: { appliedRange: 'delta', carried: 1, reverified: 3 }, votes: { verification: 'performed' } });
    expect(done.out.reReview.appliedRange).toBe('delta');
    // the ledger: nothing dropped, nothing duplicated, the ids stable
    expect(idsOf(done.out.ledger)).toEqual(idsOf(first.state.ledger));
    for (const entry of done.out.ledger) expect(outcomeOf(entry)).toBe('present');
    expect(done.out.ledger.find((entry) => entry.id === first.settled.id)).toMatchObject({ headSha: head2, carriedFrom: fx.head1 });
    for (const prior of first.waiting) {
      const entry = done.out.ledger.find((candidate) => candidate.id === prior.id);
      // verified by THIS round's three verifiers alone: none of the earlier round's partial votes is counted
      expect(entry.verification).toMatchObject({ outcome: 'present', reason: 'verifier-majority', tally: { real: 3, notReal: 0, expected: 3 }, incompleteVerifiers: [] });
      expect(entry.carriedFrom).toBeUndefined();
    }
    expect(done.out.notReviewed).toMatchObject({ unreviewedSlices: [], incompleteVerifiers: [], expiredAgents: [] });
    // what the next round may carry: the carried verdict and the three this round settled
    const state = readStateFile();
    expect(state.verdicts.map((verdict) => verdict.id).sort()).toEqual(idsOf(first.state.ledger));
    expect(state.carry).toMatchObject({ appliedRange: 'delta', carried: 1, reverified: 3, unverifiedFromLastRound: { kept: [] } });
    expect(runFile('pa2').reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
  });

  test('a candidate left unverified whose cited line the push edited and nobody raised again is cleared like any fixed finding: not verified again, not dropped, not counted refuted', () => {
    const first = roundWithSilentVerifier('pb1');
    const target = first.waiting[0];
    const head2 = push(fx.head1, { [citedAt(target.locationOrLink).file]: editLine(citedAt(target.locationOrLink)) }, 'pb-fix');
    const p = prep('pb2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', delta: { unverifiedFromLastRound: 3 } });
    answerReview(p.out);
    const v = coll('pb2');
    // the other two are put to verifiers again; the one the push fixed is not
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 2 } });
    expect(new Set(v.out.agents.flatMap((agent) => agent.candidateIds))).toEqual(new Set(idsOf(first.waiting.filter((entry) => entry.id !== target.id))));
    answerVotes(v.out);
    const done = coll('pb2');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 2, cleared: [target.id], unverifiedFromLastRound: { kept: [] } } });
    expect(idsOf(done.out.ledger)).toEqual(idsOf(first.state.ledger));
    const fixed = done.out.ledger.find((entry) => entry.id === target.id);
    expect(fixed).toMatchObject({ cleared: true, clearedBy: head2 });
    // it was never verified: neither confirmed nor refuted
    expect(fixed.verification).toMatchObject({ outcome: 'unverified', reason: 'verifier-incomplete' });
    expect(done.out.ledger.filter((entry) => outcomeOf(entry) === 'filtered')).toEqual([]);
  });

  test('a candidate left unverified that a delta reviewer raises again is verified once, as the new candidate: the same claim is never put to verifiers twice and its old entry is replaced', () => {
    const first = roundWithSilentVerifier('pc1');
    const again = first.waiting[0];
    const head2 = push(fx.head1, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'pc-fix');
    const p = prep('pc2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta' });
    answerReview(p.out, { findings: { 'reviewer-s1-b': [finding(again.locationOrLink, again.failureMode)] } });
    const v = coll('pc2');
    // the one raised again is a fresh candidate, the other two are the last round's: three, none of them twice
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 3 } });
    const asked = new Set(v.out.agents.flatMap((agent) => agent.candidateIds));
    expect(asked.size).toBe(3);
    expect(asked.has(again.id)).toBe(false);
    expect([...v.out.carry.unverifiedFromLastRound.verifiedAgain].sort()).toEqual(idsOf(first.waiting.filter((entry) => entry.id !== again.id)));
    answerVotes(v.out);
    const done = coll('pc2');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 3 } });
    // each claim once: the old entry of the claim raised again is replaced by its fresh one (a new id)
    expect(done.out.ledger).toHaveLength(4);
    const claim = done.out.ledger.filter((entry) => entry.failureMode === again.failureMode);
    expect(claim).toHaveLength(1);
    expect(claim[0].id).not.toBe(again.id);
    expect(outcomeOf(claim[0])).toBe('present');
  });

  test('a candidate left unverified whose place this head cannot give (its file was renamed) is not verified again: it stays in the ledger exactly as recorded, unverified and blocking, and the round says so', () => {
    // the file the candidate cites is one the PR changed and the push renames, so the delta is still a delta (a file the PR itself added
    // and the push deleted is in no classification of the range, which is a full read) and git pairs the rename: the cited place is gone
    const first = roundWithSilentVerifier('pd1', { findings: [X1, X2, ['README.md:1', 'the title line names the wrong project'], X4], hold: 'README.md' });
    const lost = first.waiting.find((entry) => entry.locationOrLink.startsWith('README.md'));
    expect(lost).toBeDefined();
    git(fx.work, 'checkout', '-q', '-B', 'pd-rename', fx.head1);
    fs.mkdirSync(path.join(fx.work, 'docs'), { recursive: true });
    git(fx.work, 'mv', 'README.md', 'docs/README.md');
    git(fx.work, 'commit', '-q', '-m', 'move the readme');
    const head2 = git(fx.work, 'rev-parse', 'HEAD');
    setGh({ head: head2 });
    const p = prep('pd2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', delta: { unverifiedFromLastRound: 3 } });
    answerReview(p.out, { lanePaths: [...ALL_PATHS, 'README.md', 'docs/README.md'] });
    const v = coll('pd2');
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 2, unverifiedFromLastRound: { kept: [{ id: lost.id, reason: 'location-unanchored' }] } } });
    expect(new Set(v.out.agents.flatMap((agent) => agent.candidateIds)).has(lost.id)).toBe(false);
    answerVotes(v.out);
    const done = coll('pd2');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 2, unverifiedFromLastRound: { kept: [{ id: lost.id, reason: 'location-unanchored' }] } } });
    // as recorded: not cleared, not verified, not dropped, not refuted
    expect(done.out.ledger.find((entry) => entry.id === lost.id)).toEqual(first.state.ledger.find((entry) => entry.id === lost.id));
    // and the round does not read as fully verified
    expect(done.out.votes).toMatchObject({ verification: 'partial', reason: expect.stringContaining(lost.id) });
    expect(done.out.reducedReview).toContain('verification partial');
    expect(done.out.reducedReview).toContain(lost.id);
    expect(done.out.gate.mergeable).toBe(false);
    expect(done.out.gate.blockers.map((blocker) => blocker.code)).toContain('open-important-finding');
  });

  test('a candidate kept because its file was renamed stays kept in the round after that: an unrelated push leaves the old path absent at both ends, and it is not put to verifiers at a path the head does not hold', () => {
    const first = roundWithSilentVerifier('pr1', { findings: [X1, X2, ['README.md:1', 'the title line names the wrong project'], X4], hold: 'README.md' });
    const lost = first.waiting.find((entry) => entry.locationOrLink.startsWith('README.md'));
    expect(lost).toBeDefined();
    git(fx.work, 'checkout', '-q', '-B', 'pr-rename', fx.head1);
    fs.mkdirSync(path.join(fx.work, 'docs'), { recursive: true });
    git(fx.work, 'mv', 'README.md', 'docs/README.md');
    git(fx.work, 'commit', '-q', '-m', 'move the readme');
    const head2 = git(fx.work, 'rev-parse', 'HEAD');
    setGh({ head: head2 });
    const p2 = prep('pr2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p2.out.reReview).toMatchObject({ scope: 'delta', delta: { unverifiedFromLastRound: 3 } });
    answerReview(p2.out, { lanePaths: [...ALL_PATHS, 'README.md', 'docs/README.md'] });
    const v2 = coll('pr2');
    expect(v2.out.carry.unverifiedFromLastRound.kept).toEqual([{ id: lost.id, reason: 'location-unanchored' }]);
    answerVotes(v2.out);
    expect(coll('pr2').out).toMatchObject({ status: 'DONE' });
    // round three, an unrelated push: README.md is absent at both ends of the diff, so no line of it was touched, which is no place for the candidate
    const head3 = push(head2, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'pr-fix3');
    const p3 = prep('pr3', { lastReviewedSha: head2, remediationShas: [head3] });
    expect(p3.out.reReview).toMatchObject({ scope: 'delta', delta: { unverifiedFromLastRound: 1 } });
    answerReview(p3.out);
    const done = coll('pr3');
    // nobody is asked: the candidate stays in the ledger as recorded, unverified, and the round does not read as fully verified
    expect(done.out).toMatchObject({ status: 'DONE', carry: { unverifiedFromLastRound: { verifiedAgain: [], kept: [{ id: lost.id, reason: 'location-unanchored' }] } } });
    expect(done.out.votes).toMatchObject({ verification: 'partial', reason: expect.stringContaining(lost.id) });
    expect(done.out.ledger.find((entry) => entry.id === lost.id).verification).toMatchObject({ outcome: 'unverified', reason: 'verifier-incomplete' });
  });
});
