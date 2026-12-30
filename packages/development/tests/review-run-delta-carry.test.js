'use strict';

/** What a delta round carries, the full-mode and security-lane cases, and cross-slice readers. Split from review-run-delta-cli.test.js so jest runs the parts in parallel (issue #650); fixture and helpers: helpers/review-run-delta.js. */

const { fs, path, LINES, medPath, ALL_PATHS, body, git, write, fx, setGh, prep, coll, statePath, readStateFile, finding, answerReview, answerVotes, firstRound, push, edited, F1, F2 } = require('./helpers/review-run-delta');

describe('what a delta round does with the findings of the round before', () => {
  test('a finding in code the push fixed is cleared and one in code nobody re-read stays, still blocking (never dropped by the narrower read)', () => {
    firstRound('n1');
    const before = readStateFile().ledger;
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'n-fix');
    const p = prep('n2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
    answerReview(p.out);
    const done = coll('n2');
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', carry: { appliedRange: 'delta', carried: 0, reverified: 0 } });
    const byLocation = (location) => done.out.ledger.find((entry) => entry.locationOrLink === location);
    expect(byLocation(F1[0])).toMatchObject({ id: before.find((e) => e.locationOrLink === F1[0]).id, cleared: true, clearedBy: head2 });
    expect(byLocation(F2[0]).cleared).toBeUndefined();
    expect(done.out.carry.cleared).toEqual([byLocation(F1[0]).id]);
    // the Important finding nobody re-read still blocks
    expect(done.out.gate.mergeable).toBe(false);
    expect(done.out.gate.blockers.map((b) => b.code)).toContain('open-important-finding');
  });

  test('a push that edits the cited line of BOTH findings: nothing is carried, both go to verifiers again', () => {
    firstRound('o1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED'), 'med/a03.js': '// line 1 changed\n' }, 'o-fix');
    const p = prep('o2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', delta: { changedPaths: 2, readPaths: 2 } });
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(...F1), finding(...F2)] } });
    const v = coll('o2');
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 2 } });
    expect(new Set(v.out.agents.flatMap((a) => a.candidateIds)).size).toBe(2);
    answerVotes(v.out);
    const done = coll('o2');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 2 } });
    expect(done.out.ledger).toHaveLength(2);
    expect(done.out.ledger.every((entry) => entry.carriedFrom === undefined)).toBe(true);
  });

  test('a verdict the push left alone stays carried through a SECOND fix push: the carry chains from round to round', () => {
    firstRound('p1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'p-fix1');
    const p2 = prep('p2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    answerReview(p2.out, { findings: { 'reviewer-s1-a': [finding(...F1), finding(...F2)] } });
    answerVotes(coll('p2').out);
    expect(coll('p2').out).toMatchObject({ status: 'DONE', carry: { carried: 1 } });
    // round three: another one-line push to a different file; the finding in med/a03.js is carried again, from the FIRST head
    const head3 = push(head2, { 'med/a05.js': `${body(LINES[4])}// extra\n` }, 'p-fix2');
    const p3 = prep('p3', { lastReviewedSha: head2, remediationShas: [head3] });
    expect(p3.out.reReview).toMatchObject({ scope: 'delta', delta: { lastReviewedSha: head2, changedPaths: 1 } });
    answerReview(p3.out, { findings: { 'reviewer-s1-a': [finding(...F2)] } });
    const done = coll('p3');
    expect(done.out).toMatchObject({ status: 'DONE', carry: { carried: 1, reverified: 0 } });
    expect(done.out.ledger.find((entry) => entry.locationOrLink === F2[0])).toMatchObject({ headSha: head3, carriedFrom: fx.head1 });
    expect(readStateFile().verdicts.find((v) => v.file === 'med/a03.js')).toMatchObject({ head: head3, carriedFrom: fx.head1 });
  });
});

describe('a full-mode (High tier) re-review: the headline case of the measurement (kata q3a9)', () => {
  /** A High PR of the shape of the real full-mode run: 19 files under a High path (wide/**), so the run is Deep with the lane and a TRIAGE stop. */
  function wideHead() {
    git(fx.work, 'checkout', '-q', '-B', 'wide-pr', 'main');
    LINES.forEach((count, index) => write(fx.work, medPath(index).replace(/^med\//, 'wide/'), body(count)));
    git(fx.work, 'add', '.');
    git(fx.work, 'commit', '-q', '-m', 'a wide High PR');
    return git(fx.work, 'rev-parse', 'HEAD');
  }
  const widePaths = ALL_PATHS.map((file) => file.replace(/^med\//, 'wide/'));

  test('a 1-file fix push to a High PR: Deep depth, the lane and TRIAGE all stay, but one slice reads the delta and the saving is in the plan', () => {
    const head1 = wideHead();
    setGh({ head: head1 });
    fs.rmSync(statePath(), { force: true });
    const first = prep('w1');
    expect(first.out).toMatchObject({ status: 'DISPATCH', mode: { mode: 'full' } });
    expect(first.out.agents).toHaveLength(7);
    answerReview(first.out, { lanePaths: widePaths, findings: { 'reviewer-s1-a': [finding('wide/a03.js:1', 'the first line returns before the guard on line 2 can run')] } });
    expect(coll('w1').out).toMatchObject({ status: 'TRIAGE' });
    const v1 = coll('w1', { triage: {} });
    expect(v1.out).toMatchObject({ status: 'DISPATCH', round: 'verify' });
    answerVotes(v1.out);
    expect(coll('w1').out).toMatchObject({ status: 'DONE', mode: { mode: 'full' } });
    expect(readStateFile().verdicts).toHaveLength(1);

    const head2 = push(head1, { 'README.md': '# fixture, fixed\n' }, 'w-fix');
    const p = prep('w2', { lastReviewedSha: head1, remediationShas: [head2] });
    expect(p.out).toMatchObject({ status: 'DISPATCH', mode: { mode: 'full' }, depth: { mode: 'deep', verifiersPerCandidate: 5 } });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { changedPaths: 1, readPaths: 1, agentsPlanned: 3, agentsFullRead: 7 } });
    expect(p.out.agents.map((a) => a.name)).toEqual(['reviewer-s1-a', 'reviewer-s1-b', 'security-lane']);
    // the reviewer raises the earlier defect again; the push did not touch it, so it keeps its verdict
    answerReview(p.out, { lanePaths: [...widePaths, 'README.md'], findings: { 'reviewer-s1-a': [finding('wide/a03.js:1', 'the first line returns before the guard on line 2 can run')] } });
    const triage = coll('w2');
    expect(triage.out).toMatchObject({ status: 'TRIAGE', reReview: { scope: 'delta', appliedRange: 'delta' }, coverage: { complete: true } });
    // TRIAGE reads the whole range, like the lane
    expect(path.basename(triage.out.rangeDiff)).toBe('range.diff');
    expect(p.out.reReview.delta.limits).toContain('read on the whole range in this round: the security lane, the TRIAGE step');
    // nothing is left to verify: every candidate kept its verdict, so the run goes from TRIAGE straight to the verdict
    const done = coll('w2', { triage: {} });
    expect(done.out).toMatchObject({ ok: true, status: 'DONE', mode: { mode: 'full' }, carry: { appliedRange: 'delta', carried: 1, reverified: 0 } });
    expect(done.out.ledger).toHaveLength(1);
    expect(done.out.ledger[0]).toMatchObject({ locationOrLink: 'wide/a03.js:1', headSha: head2, carriedFrom: head1, verification: { outcome: 'present' } });
    expect(done.out.coverage).toEqual({ complete: true, unreviewedSlices: [], uncovered: [] });
  });
});

describe('the security lane of a delta round', () => {
  test('a lane that lists only the delta paths did not cover the range it was given: unavailable, never clean', () => {
    firstRound('s1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 's-fix');
    const p = prep('s2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    answerReview(p.out, { lanePaths: ['med/a02.js'] });
    const done = coll('s2');
    expect(done.out).toMatchObject({ status: 'DONE', security: { status: 'unavailable' } });
    expect(done.out.gate.mergeable).toBe(false);
  });
});

describe('the carry is refused for a file the push touched, even where its cited hunk is byte-identical', () => {
  test('a push to line 100 of the file whose line 5 holds a settled finding: the finding is verified again, not carried', () => {
    firstRound('t1');
    const head2 = push(fx.head1, { 'med/a02.js': body(LINES[1]).replace('// line 100\n', '// line 100 touched\n') }, 't-fix');
    const p = prep('t2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta' });
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(...F1)] } });
    const v = coll('t2');
    // hunk unchanged (lines 2-8 of med/a02.js are as they were) but the file is in the delta: planCarry says cited-file-in-delta
    expect(v.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 0, verified: 1, reasons: expect.arrayContaining(['cited-file-in-delta']) } });
    answerVotes(v.out);
    expect(coll('t2').out).toMatchObject({ status: 'DONE', carry: { carried: 0, reverified: 1 } });
  });
});

describe('the readers that cross slices in a delta round with several slices', () => {
  /** Nine changed Medium paths: two slices (the limit is 8 files), so the light run adds the whole-range reader. */
  const nine = () => Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [medPath(n), `${body(LINES[n])}// pushed\n`]));

  test('the whole-range reader of a light delta round is handed range.diff and every changed path of the PR', () => {
    firstRound('v1');
    const head2 = push(fx.head1, nine(), 'v-fix');
    const p = prep('v2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
    const reader = p.out.agents.find((a) => a.name === 'reviewer-range');
    expect(reader).toBeDefined();
    const brief = fs.readFileSync(reader.briefPath, 'utf8');
    expect(path.basename(/Diff for the whole range: (\S+)/.exec(brief)[1])).toBe('range.diff');
    for (const file of ALL_PATHS) expect(brief).toContain(file);
    // the reviewer budget (kata: tool calls and snippets) reaches the delta round's reader and slice reviewers
    expect(brief).toMatch(/Throwaway snippets[^\n]*3/);
    const sliceBrief = fs.readFileSync(p.out.agents.find((a) => a.name === 'reviewer-s1-a').briefPath, 'utf8');
    expect(sliceBrief).toMatch(/Throwaway snippets[^\n]*3/);
    expect(p.out.reReview.delta.limits).toContain('read on the whole range in this round: the security lane, the whole-range reader');
    expect(p.out.sizing.slices.every((slice) => ['delta', 'slice'].includes(slice.diff))).toBe(true);
  });
});
