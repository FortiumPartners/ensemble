'use strict';

/**
 * TRD-008-TEST (TRD-2026-e58625f1): a usage source that could not be fully read is labelled partial.
 *
 * Partial sources are provoked three ways, all through the real report path: read caps lowered through
 * `readUsage`'s own options (the report path takes none, so the options are merged into each call), a transcript
 * file made unreadable (mode 000), and an exhausted generate time budget. In every case the report states the
 * source is partial with the reason and shows the pair's cost as unknown, and `implement close` is unaffected.
 */

const fs = require('fs');
const path = require('path');

const { TAG } = require('./helpers/close-repo-fixture');
const {
  closeWithGeneration,
  modeZeroBlocksReads,
  readReportFigures,
  readyCloseRepo,
  sessionDirFor,
  withScratchHome,
  writeMarks,
  writeTranscripts,
} = require('./helpers/lifecycle-e2e');
const { generate } = require('../lib/lifecycle-report-cli');

jest.setTimeout(240000);

const T0 = Date.UTC(2026, 2, 14, 8, 0, 0);
const MIN = 60 * 1000;
const SPANS = [
  { phase: 'Implement', start: T0, end: T0 + 30 * MIN },
  { phase: 'Test', start: T0 + 30 * MIN, end: T0 + 50 * MIN },
  { phase: 'Verification', start: T0 + 50 * MIN, end: T0 + 60 * MIN },
];

/** A ready repo with marks and transcripts, then `fn(fx, built)` inside the scratch HOME. */
function scenario(transcripts, fn) {
  return withScratchHome(() => {
    const fx = readyCloseRepo();
    writeMarks(fx.root, TAG, SPANS);
    const built = writeTranscripts(fx.root, { files: 2, bytesPerFile: 20000, startMs: T0 + MIN, stepMs: 90 * 1000, ...transcripts });
    return fn(fx, built);
  });
}

/** What the report must show for a partial source: status, reason, and no complete cost anywhere. */
function expectPartial(text, reasonPattern) {
  const { block, frontmatter } = readReportFigures(text);
  expect(block.usage.status).toBe('partial');
  expect(block.usage.reason).toMatch(reasonPattern);
  expect(text).toMatch(/- Status: partial \(usage source partial: /);
  for (const p of frontmatter.phases) {
    expect(p.cost.usd).toBeNull();
    expect(p.cost.label).toBe('unknown');
  }
  expect(frontmatter.totals.cost.usd).toBeNull();
  expect(frontmatter.totals.cost.label).toBe('unknown');
  expect(frontmatter.totals.cost.reason).toBeTruthy(); // never a bare zero: a reason is stated
  for (const p of frontmatter.phases.filter(x => x.status === 'recorded')) expect(p.cost.reason).toMatch(/usage source partial/);
  expect(block.totals.cost.value).toBeNull();
  // Time is not usage: the recorded phase times are still stated.
  expect(block.phases.Implement.elapsed).toEqual({ value: 1800, unit: 's' });
}

describe('a directory larger than the read caps (AC-005-1)', () => {
  test('a file over the per-file cap: partial, the cap named', () => {
    const r = scenario({}, fx => closeWithGeneration(fx, 'real', { usageOptions: { maxFileBytes: 10000 } }));
    expect(r.result.exitCode).toBe(0);
    expect(r.exists).toBe(true);
    expectPartial(r.text, /session-.*\.jsonl exceeds the 10000 byte per-file limit/);
  });

  test('only the oversize file is named when the others fit under the cap', () => {
    const r = scenario({ bytesPerFile: 5000, oversize: 20000 }, (fx, built) => {
      expect(built.bytes).toBe(5000 + 20000);
      return closeWithGeneration(fx, 'real', { usageOptions: { maxFileBytes: 10000 } });
    });
    expectPartial(r.text, /session-[0-9a-f]+-0001\.jsonl exceeds the 10000 byte per-file limit/);
  });

  test('the total over the total cap: partial, the cap named', () => {
    const r = scenario({}, fx => closeWithGeneration(fx, 'real', { usageOptions: { maxTotalBytes: 30000 } }));
    expectPartial(r.text, /pushes the total past the 30000 byte limit/);
  });

  test('the read time cap: partial, the cap named', () => {
    let t = 0;
    const r = scenario({}, fx => closeWithGeneration(fx, 'real', { usageOptions: { maxMs: 1, clock: () => (t += 50) } }));
    expectPartial(r.text, /exceeded the 1 ms time limit/);
  });

  test('the same directory under the shipped caps is complete (the partial label comes from the caps)', () => {
    const r = scenario({}, fx => closeWithGeneration(fx, 'real'));
    const { block, frontmatter } = readReportFigures(r.text);
    expect(block.usage.status).toBe('available');
    expect(frontmatter.phases.find(p => p.phase === 'Implement').cost.label).toBe('measured');
  });
});

describe('an unreadable file that overlaps the run (AC-005-2)', () => {
  const blocks = modeZeroBlocksReads();
  if (!blocks) console.log('lifecycle-report-partial: skipping the unreadable-file cases; mode 000 does not block reading for this user (root)');
  const t = blocks ? test : test.skip;

  t('the report states the source is partial and the cost is not presented as complete', () => {
    const r = scenario({ unreadable: 1 }, (fx, built) => {
      expect(built.unreadableFiles).toHaveLength(1);
      return closeWithGeneration(fx, 'real');
    });
    expect(r.result.exitCode).toBe(0);
    expectPartial(r.text, /1 transcript file\(s\) that can overlap the window could not be read \(session-/);
    const { block } = readReportFigures(r.text);
    expect(block.usage.skippedFiles).toBe(1);
    expect(r.text).toMatch(/1 transcript file\(s\) that can overlap the work could not be read and were skipped; cost is unknown/);
  });

  t('a file that does not overlap the run is filtered, not a partial source', () => {
    let built;
    const r = scenario({}, (fx, b) => {
      built = b;
      writeTranscripts(fx.root, { seed: 9, files: 1, bytesPerFile: 3000, startMs: T0 - 48 * 60 * MIN, unreadable: 1 });
      // Its modification time is two days before the window (the builder dates it at its last record), so it is never opened.
      const old = fs.readdirSync(sessionDirFor(fx.root)).filter(n => n.startsWith('session-9-'));
      expect(old).toHaveLength(1);
      expect(fs.statSync(path.join(sessionDirFor(fx.root), old[0])).mtimeMs).toBeLessThan(T0 - 60 * MIN);
      return closeWithGeneration(fx, 'real');
    });
    const { block } = readReportFigures(r.text);
    expect(block.usage.status).toBe('available');
    expect(block.usage.records).toBe(built.records); // only the in-window file was read
  });
});

describe('an exhausted generate time budget (AC-005-1)', () => {
  test('a 1 ms budget: partial, "the generate time budget was exhausted before the transcript read"', () => {
    const out = scenario({}, fx => {
      let t = 0;
      const gen = generate({ trd: fx.trdPath, root: fx.root }, { budgetMs: 1, clock: () => (t += 5), runReader: () => ({ ok: true, run: null }) });
      expect(gen.ok).toBe(true);
      return fs.readFileSync(path.resolve(fx.root, gen.reportPath), 'utf8');
    });
    expectPartial(out, /the 1 ms generate time budget was exhausted before the transcript read/);
  });
});

describe('a partial source never changes the close (AC-005-3)', () => {
  test('the verdict, the close commit and the written report are as with a complete source', () => {
    const complete = scenario({}, fx => closeWithGeneration(fx, 'real'));
    const partial = scenario({}, fx => closeWithGeneration(fx, 'real', { usageOptions: { maxFileBytes: 10000 } }));
    expect(partial.result.exitCode).toBe(0);
    expect(partial.result.envelope.status).toBe('OK');
    expect(partial.verdict).toEqual(complete.verdict);
    expect(partial.verdictMessage).toBe(complete.verdictMessage);
    expect(partial.result.envelope.data.COMMIT).toMatchObject({ committed: true });
    expect(partial.result.envelope.data.COMMIT.committed).toBe(complete.result.envelope.data.COMMIT.committed);
    expect(partial.exists).toBe(true);
    expect(partial.lifecycle.LIFECYCLE_REPORT_PATH).toBe(complete.lifecycle.LIFECYCLE_REPORT_PATH);
    expect(partial.result.envelope.data.WARNINGS).toEqual([]);
  });
});
