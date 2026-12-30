'use strict';

/** Full-mode delta with several slices, non-ASCII names, rolling verification and rewritten result files. Split from review-run-delta-cli.test.js so jest runs the parts in parallel (issue #650); fixture and helpers: helpers/review-run-delta.js. */

const { fs, path, LINES, medPath, ALL_PATHS, body, git, write, fx, setGh, prep, coll, statePath, writeResult, finding, answerReview, answerVotes, firstRound, push, edited, F1, F2 } = require('./helpers/review-run-delta');

describe('a full-mode delta round with several slices: what the answer says about cross-slice reading is true', () => {
  test('TRIAGE is handed the whole range, and the sentence names the lane and TRIAGE', () => {
    git(fx.work, 'checkout', '-q', '-B', 'wide-pr2', 'main');
    LINES.forEach((count, index) => write(fx.work, medPath(index).replace(/^med\//, 'wide/'), body(count)));
    git(fx.work, 'add', '.');
    git(fx.work, 'commit', '-q', '-m', 'a wide High PR');
    const head1 = git(fx.work, 'rev-parse', 'HEAD');
    const widePaths = ALL_PATHS.map((file) => file.replace(/^med\//, 'wide/'));
    setGh({ head: head1 });
    fs.rmSync(statePath(), { force: true });
    const first = prep('x1');
    answerReview(first.out, { lanePaths: widePaths });
    expect(coll('x1').out).toMatchObject({ status: 'TRIAGE' });
    expect(coll('x1', { triage: {} }).out).toMatchObject({ status: 'DONE' });
    const docs = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`docs/d${n}.md`, `# d${n}\n${'text\n'.repeat(120)}`]));
    const head2 = push(head1, docs, 'x-fix');
    const p = prep('x2', { lastReviewedSha: head1, remediationShas: [head2] });
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
    expect(p.out.sizing.slices.length).toBeGreaterThan(1);
    const all = [...widePaths, ...Object.keys(docs)];
    answerReview(p.out, { lanePaths: all });
    const triage = coll('x2');
    expect(triage.out).toMatchObject({ status: 'TRIAGE' });
    expect(path.basename(triage.out.rangeDiff)).toBe('range.diff');
    const done = coll('x2', { triage: {} });
    expect(done.out.status).toBe('DONE');
    expect(done.out.reducedReview).toMatch(/an interaction between slices was read as a whole only by the security lane and the TRIAGE step/);
  });
});

describe('a fix push that changes a file with a non-ASCII name', () => {
  test('the delta slice counts its true lines (git quotes the name in a diff header)', () => {
    firstRound('y1');
    const lines = Array.from({ length: 40 }, (_, i) => `// l${i}`).join('\n') + '\n';
    const head2 = push(fx.head1, { 'med/café.js': lines }, 'y-fix');
    const p = prep('y2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta', delta: { changedPaths: 1 } });
    expect(p.out.sizing.work).toEqual({ files: 1, lines: 40 });
    expect(p.out.sizing.slices[0]).toMatchObject({ files: 1, lines: 40 });
  });
});

describe('rolling verification in a delta round with a carried candidate (kata 630v, #282)', () => {
  test('nine fresh candidates beside one carried verdict: eight verifiers at the cap, the ninth refilled when one arrives, the carried one never verified', () => {
    firstRound('z1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'z-fix');
    const p = prep('z2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    const claims = ['the cache key ignores the tenant so entries leak', 'the retry never backs off and hammers the host', 'the parser accepts a negative length and allocates it', 'the lock is released before the write completes', 'the timeout is read in seconds but compared in milliseconds', 'the path join lets a dotted segment climb out of the root', 'the counter is incremented twice on the error branch', 'the callback runs after the handle was closed', 'the loop reads one past the end of the list'];
    const fresh = claims.map((mode, i) => finding(`med/a02.js:${10 + i * 12}`, mode));
    answerReview(p.out, { findings: { 'reviewer-s1-a': [...fresh, finding(...F2)] } });
    const v1 = coll('z2');
    expect(v1.out).toMatchObject({ status: 'DISPATCH', round: 'verify', carry: { carried: 1, verified: 9 } });
    expect(v1.out.agents.length).toBeLessThanOrEqual(8);
    answerVotes({ agents: v1.out.agents.slice(0, 1) });
    const v2 = coll('z2');
    expect(v2.out).toMatchObject({ status: 'DISPATCH', round: 'verify', refill: true });
    const asked = new Set([...v1.out.agents, ...v2.out.agents].flatMap((a) => a.candidateIds));
    expect(asked.size).toBe(9);
  });
});

// kata 271n: a delta round collects its results through the same collector, so a result file rewritten after the round used it is flagged
// by name like any other, and a round that ends with such a change is no base for the next delta.
describe('a result file rewritten in a delta round (kata 271n)', () => {
  test('a reviewer rewrites its result after the delta round used it: flagged by name; the next re-review does not take that round as its base and reads the whole range', () => {
    firstRound('rw1');
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'fix-rw1');
    const p = prep('rw2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
    answerReview(p.out, { findings: { 'reviewer-s1-a': [finding(...F1), finding(...F2)] } });
    const verify = coll('rw2');
    expect(verify.out).toMatchObject({ status: 'DISPATCH', round: 'verify' });
    // reviewer-s1-b was not finished: it rewrites its file after the round was used (a second finding the first file lacked)
    const b = p.out.agents.find((agent) => agent.name === 'reviewer-s1-b');
    writeResult(b, { findings: [finding('med/a02.js:7', 'the second loop never stops when the list is empty')], pathsReviewed: b.paths });
    answerVotes(verify.out);
    const done = coll('rw2');
    expect(done.code).toBe(0);
    expect(done.out.status).toBe('DONE');
    expect(done.out.notReviewed.changedResults).toEqual([expect.objectContaining({ agent: 'reviewer-s1-b', role: 'reviewer', round: 'review', reason: 'result-changed-after-read' })]);
    expect(done.out.gate.blockers.map((blocker) => blocker.gapId)).toContain('coverage:result-changed:reviewer-s1-b');
    expect(done.out.ledger.every((entry) => entry.locationOrLink !== 'med/a02.js:7')).toBe(true); // the later finding is in no ledger: said, not hidden
    const head3 = push(head2, { 'med/a02.js': edited(1, 'FIXED AGAIN') }, 'fix-rw2');
    const next = prep('rw3', { lastReviewedSha: head2, remediationShas: [head3] });
    expect(next.code).toBe(0);
    expect(next.out.reReview).toMatchObject({ scope: 'full', appliedRange: 'full-range', reasons: expect.arrayContaining([expect.stringMatching(/^prior-round-unusable:state-round-incomplete/)]) });
  });

  // The planner carries the last round's stored verdicts after checking the stored state report. A result file of that run that was
  // rewritten after the run finished and before any collect saw it is in no state report: prepare looks at the files again.
  test.each([
    ['a verifier', 'pcv', (first) => first.verify.agents[0]],
    ['a reviewer', 'pcr', (first) => first.prepare.agents.find((agent) => agent.name === 'reviewer-s1-a')],
  ])('%s of the last round rewrites its result file after that run finished: the next re-review refuses to carry the round (named reason, whole range read, nothing carried) and leaves the prior run as it was', (_label, id, pick) => {
    const first = firstRound(`${id}1`);
    const agent = pick(first);
    const finalFile = path.join(fx.work, '.ensemble', 'pr-review', 'run', `${id}1`, 'final.json');
    const stored = fs.readFileSync(finalFile, 'utf8');
    // the agent was not finished after all: a different file appears after the run finished
    writeResult(agent, agent.role === 'verifier' ? { votes: agent.candidateIds.map((candidate) => ({ candidateId: candidate, verdict: 'not-real', evidence: 'changed my mind' })) } : { findings: [], pathsReviewed: agent.paths });
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, `fix-${id}`);
    const p = prep(`${id}2`, { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    expect(p.out.reReview).toMatchObject({ scope: 'full', appliedRange: 'full-range', reasons: expect.arrayContaining([`prior-round-unusable:prior-result-changed:${agent.name}`]) }); // before: a delta that carried the stored verdicts, saying nothing
    expect(p.out.agents).toHaveLength(8); // the whole range, as a first review reads it
    expect(fs.readFileSync(finalFile, 'utf8')).toBe(stored); // read-only on the prior run: not restated, not rewritten by a prepare
  });

  test('a result file of the last round rewritten with the same bytes is no change: the re-review is still a delta', () => {
    const first = firstRound('pct1');
    const agent = first.verify.agents[0];
    writeResult(agent, { votes: agent.candidateIds.map((candidate) => ({ candidateId: candidate, verdict: 'real', evidence: 'read it' })) }); // exactly what answerVotes wrote
    const head2 = push(fx.head1, { 'med/a02.js': edited(1, 'FIXED') }, 'fix-pct');
    const p = prep('pct2', { lastReviewedSha: fx.head1, remediationShas: [head2] });
    expect(p.code).toBe(0);
    expect(p.out.reReview).toMatchObject({ scope: 'delta', appliedRange: 'delta' });
  });
});
