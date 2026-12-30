'use strict';

/**
 * TRD-003-TEST (TRD-2026-e58625f1): a closed TRD produces a lifecycle report through the real entry point.
 *
 * `implement close` runs through `main()` in a real git repository. Phase marks are written by the real
 * `mark` function and the transcripts are built by `lifecycle-transcripts.js`. Whether the report exists
 * and what it says is read off the disk. HOME is a scratch directory under ~/.omp/lifecycle-e2e/ for the run.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { TAG } = require('./helpers/close-repo-fixture');
const {
  PHASES,
  realRepo,
  SCRATCH_BASE,
  closeAndRead,
  compareFigures,
  expectedFigures,
  readReportFigures,
  readyCloseRepo,
  realReports,
  realRepoStatus,
  scratchEntries,
  sessionDirFor,
  withScratchHome,
  writePriceOverride,
  writeMarks,
  writeTranscripts,
} = require('./helpers/lifecycle-e2e');

jest.setTimeout(240000);

const T0 = Date.UTC(2026, 2, 14, 8, 0, 0);
const MIN = 60 * 1000;
// Implement 08:00-08:30 (1800 s), Test 08:30-08:50 (1200 s), Verification 08:50-09:00 (600 s).
const SPANS = [
  { phase: 'Implement', start: T0, end: T0 + 30 * MIN },
  { phase: 'Test', start: T0 + 30 * MIN, end: T0 + 50 * MIN },
  { phase: 'Verification', start: T0 + 50 * MIN, end: T0 + 60 * MIN },
];
// `implement close` runs the verify suite, and the engine marks that run as a Test span on its own clock (#633). Close at
// a time inside the fixture's Test span so the engine's mark sits within it and the pinned phase times stay exact.
const CLOSE_NOW = Math.floor((T0 + 40 * MIN) / 1000);
const EXPECTED_SEC = { Implement: 1800, Test: 1200, Verification: 600 };

/** One scenario: a ready repo, marks, transcripts inside the spans, then the real close. */
function runScenario() {
  return withScratchHome(home => {
    const fx = readyCloseRepo();
    writeMarks(fx.root, TAG, SPANS);
    const built = writeTranscripts(fx.root, { files: 2, bytesPerFile: 20000, startMs: T0 + MIN, stepMs: 20 * 1000 });
    const closed = closeAndRead(fx, { now: CLOSE_NOW });
    return { fx, built, home, ...closed };
  });
}

describe('withScratchHome', () => {
  test('HOME is a scratch directory under ~/.omp/lifecycle-e2e/, restored and removed afterwards', () => {
    const before = process.env.HOME;
    let inside;
    withScratchHome(home => {
      inside = home;
      expect(process.env.HOME).toBe(home);
      expect(os.homedir()).toBe(home);
      expect(path.relative(SCRATCH_BASE, home).startsWith('..')).toBe(false);
      expect(fs.existsSync(home)).toBe(true);
    });
    expect(process.env.HOME).toBe(before);
    expect(fs.existsSync(inside)).toBe(false);
  });

  test('a throwing callback still restores HOME and removes the directory', () => {
    const before = process.env.HOME;
    let inside;
    expect(() => withScratchHome(home => { inside = home; throw new Error('boom'); })).toThrow('boom');
    expect(process.env.HOME).toBe(before);
    expect(fs.existsSync(inside)).toBe(false);
  });

  test('a rejecting async callback still restores HOME and removes the directory', async () => {
    const before = process.env.HOME;
    let inside;
    await expect(withScratchHome(async home => { inside = home; throw new Error('late'); })).rejects.toThrow('late');
    expect(process.env.HOME).toBe(before);
    expect(fs.existsSync(inside)).toBe(false);
  });

  test('a scratch base under the OS temp directory is refused', () => {
    const before = process.env.HOME;
    expect(() => withScratchHome(() => {}, { base: path.join(os.tmpdir(), 'lifecycle-e2e') })).toThrow(/OS temp directory/);
    expect(process.env.HOME).toBe(before);
  });
});

describe('writeMarks', () => {
  test('each mark is written by the real mark function to the tag ledger with the given timestamp', () => {
    withScratchHome(() => {
      const fx = readyCloseRepo();
      const entries = writeMarks(fx.root, TAG, SPANS);
      expect(entries).toHaveLength(6);
      const ledger = path.join(fx.root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
      const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map(l => JSON.parse(l));
      expect(lines.map(l => [l.phase, l.event, l.ts])).toEqual([
        ['Implement', 'start', new Date(T0).toISOString()],
        ['Implement', 'end', new Date(T0 + 30 * MIN).toISOString()],
        ['Test', 'start', new Date(T0 + 30 * MIN).toISOString()],
        ['Test', 'end', new Date(T0 + 50 * MIN).toISOString()],
        ['Verification', 'start', new Date(T0 + 50 * MIN).toISOString()],
        ['Verification', 'end', new Date(T0 + 60 * MIN).toISOString()],
      ]);
    });
  });

  test('an invalid mark is an error, not a silent skip', () => {
    withScratchHome(() => {
      const fx = readyCloseRepo();
      expect(() => writeMarks(fx.root, TAG, [{ phase: 'Bogus', start: T0, end: T0 + MIN }])).toThrow(/INVALID_INPUT/);
    });
  });
});

describe('a closed TRD produces a lifecycle report through the real entry point', () => {
  test('report written under the pair tag and states each phase time', () => {
    const { result, exists, text, reportPath, fx } = runScenario();
    expect(result.exitCode).toBe(0);
    expect(result.envelope.status).toBe('OK');
    expect(result.envelope.data.LIFECYCLE_REPORT_PATH).toBe(`docs/reports/${TAG}-lifecycle-report.md`);
    expect(reportPath).toBe(path.join(fx.root, 'docs', 'reports', `${TAG}-lifecycle-report.md`));
    expect(exists).toBe(true);
    const { block } = readReportFigures(text);
    for (const [phase, sec] of Object.entries(EXPECTED_SEC)) {
      expect(block.phases[phase].elapsed).toEqual({ value: sec, unit: 's' });
      expect(text).toContain(`## ${phase}`);
      expect(text).toContain(`- Elapsed: ${sec} s`);
    }
  });

  test('the report text comes from the file on disk, not from the verb result', () => {
    const { text, reportPath, fx } = runScenario();
    expect(text).toBe(fs.readFileSync(reportPath, 'utf8'));
    expect(fs.existsSync(path.join(fx.root, 'docs', 'reports', `${TAG}-lifecycle-report.md`))).toBe(true);
  });

  test('transcripts are read from the scratch HOME session directory for the repo', () => {
    const { fx, built, text } = runScenario();
    expect(built.records).toBeGreaterThan(0);
    expect(sessionDirFor(fx.root)).toContain(path.join('.claude', 'projects'));
    const { block } = readReportFigures(text);
    expect(block.usage.status).toBe('available');
    expect(block.usage.records).toBe(built.records);
  });

  test('block and body agree: every figure has the same value and unit in both', () => {
    const { text } = runScenario();
    const { block, body } = readReportFigures(text);
    expect(Object.keys(block.phases).sort()).toEqual(Object.keys(body.phases).sort());
    expect(Object.keys(body.phases)).toEqual(expect.arrayContaining(PHASES.filter(p => p !== 'Plan')));
    expect(body.phases).toEqual(block.phases);
    expect(body.totals).toEqual(block.totals);
    expect(body.unattributed).toEqual(block.unattributed);
    expect(block.totals.elapsed.value).toBe(3600);
    expect(block.totals.elapsed.unit).toBe('s');
  });

  test('the scratch home is gone after the scenario', () => {
    const { home } = runScenario();
    expect(fs.existsSync(home)).toBe(false);
  });
});

/**
 * A scenario with known transcripts: priced at whole USD per token, so the reported cost pins the exact token
 * totals. `spans` are the marks; `extra` is an optional second transcript file built after the first
 * (for a record placed outside every span). Expected figures come from the builders' records only.
 */
function runKnown({ spans = SPANS, extra = null } = {}) {
  return withScratchHome(home => {
    const fx = readyCloseRepo();
    writePriceOverride(fx.root);
    writeMarks(fx.root, TAG, spans);
    const main = writeTranscripts(fx.root, { files: 2, bytesPerFile: 20000, startMs: T0 + MIN, stepMs: 90 * 1000, seed: 1 });
    const builds = [main];
    if (extra) builds.push(writeTranscripts(fx.root, { seed: 2, ...extra }));
    const closed = closeAndRead(fx, { now: CLOSE_NOW });
    return { fx, home, builds, spans, ...closed, figures: readReportFigures(closed.text), expected: expectedFigures({ builds, spans }) };
  });
}

describe('reported figures agree with the transcripts (AC-002-1..3)', () => {
  test('usage equals the builder totals: every phase time, record count and cost matches', () => {
    const { builds, figures, expected, result } = runKnown();
    expect(result.exitCode).toBe(0);
    expect(builds[0].records).toBeGreaterThan(0);
    expect(expected.unattributed.records).toBe(0);
    expect(expected.totals.cost).toBeGreaterThan(1000); // whole-USD-per-token pricing makes cost pin the tokens
    expect(compareFigures(figures, expected)).toEqual([]);
  });

  test('the expected cost is derived from the builder token totals, not from the report', () => {
    const { builds, expected } = runKnown();
    const t = builds[0].totals;
    expect(expected.totals.cost).toBeCloseTo(t.input * 1 + t.output * 2 + t.cacheRead * 3 + t.cacheWrite * 5, 6);
  });

  test('a changed token figure is detected: the comparison fails when the reported cost is one token off', () => {
    const { figures, expected } = runKnown();
    const wrong = JSON.parse(JSON.stringify(figures));
    wrong.block.phases.Implement.cost.value += 1; // one input token
    const bad = compareFigures(wrong, expected);
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0]).toMatch(/block\.Implement\.cost: reported .* USD, expected .* USD/);
  });

  test('a mismatch in seconds or in record count is reported with its unit', () => {
    const { figures, expected } = runKnown();
    const wrong = JSON.parse(JSON.stringify(figures));
    wrong.body.phases.Test.elapsed.value += 1;
    wrong.block.phases.Test.usageRecords += 1;
    const bad = compareFigures(wrong, expected);
    expect(bad.join('\n')).toMatch(/body\.Test\.elapsed: reported 1201 s, expected 1200 s/);
    expect(bad.join('\n')).toMatch(/block\.Test\.usageRecords/);
  });

  test('moving one mark changes that phase time by the same amount and no other phase', () => {
    const base = runKnown();
    const MOVE_SEC = 150;
    const moved = SPANS.map(sp => (sp.phase === 'Verification' ? { ...sp, end: sp.end + MOVE_SEC * 1000 } : sp));
    const after = runKnown({ spans: moved });
    expect(compareFigures(base.figures, base.expected)).toEqual([]);
    expect(compareFigures(after.figures, after.expected)).toEqual([]);
    for (const phase of Object.keys(EXPECTED_SEC)) {
      const delta = after.figures.block.phases[phase].elapsed.value - base.figures.block.phases[phase].elapsed.value;
      expect(delta).toBe(phase === 'Verification' ? MOVE_SEC : 0);
    }
    expect(after.figures.block.totals.elapsed.value - base.figures.block.totals.elapsed.value).toBe(MOVE_SEC);
  });

  test('a record outside every span but inside the read window is unattributed and the total includes it (decision 4 of #640)', () => {
    // After the last mark (09:00) and within the one-hour margin; the file's first timestamp is inside the window.
    const extra = { files: 1, bytesPerFile: 3000, startMs: T0 + 75 * MIN, stepMs: 1000 };
    const { builds, figures, expected, text } = runKnown({ extra });
    expect(builds[1].records).toBeGreaterThan(0);
    expect(expected.unattributed.records).toBe(builds[1].records);
    expect(compareFigures(figures, expected)).toEqual([]);
    expect(figures.block.unattributed.records).toBe(builds[1].records);
    expect(figures.block.unattributed.cost.value).toBeGreaterThan(0);
    // Every record is priced, so nothing is left out: the total is the phase costs PLUS the unattributed cost, and the
    // amount added is carried on its own.
    expect(figures.block.totals.excludesUnattributed).toBe(false);
    expect(figures.block.totals.includesUnattributedUsd).toBeCloseTo(figures.block.unattributed.cost.value, 3);
    const phaseCost = Object.values(figures.block.phases).reduce((a, p) => a + (p.cost.value || 0), 0);
    expect(figures.block.totals.cost.value).toBeCloseTo(phaseCost + figures.block.unattributed.cost.value, 3);
    expect(text).toMatch(/Cost excludes unattributed usage: no/);
    expect(text).toMatch(/Cost includes unattributed usage: yes \(/);
    expect(text).not.toContain('The cost total excludes usage that fell outside every phase span');
  });
});

describe('layout unchanged (TRD-012-TEST)', () => {
  test('the end-to-end report lists the headings in the fixed order the render suite pins', () => {
    const { text } = runKnown();
    const headings = text.split('\n').filter(l => /^## /.test(l));
    // The render suite pins the first four in this order; the same order holds on a report from a real close.
    expect(headings.slice(0, 4)).toEqual(['## Plan', '## Implement', '## Test', '## Verification']);
    // Totals follows the phases, and no heading is repeated.
    expect(headings.indexOf('## Totals')).toBeGreaterThan(3);
    expect(new Set(headings).size).toBe(headings.length);
    expect(headings).toContain('## Usage source');
    expect(headings.indexOf('## Usage source')).toBeGreaterThan(headings.indexOf('## Totals'));
  });
});

describe('repeatable and traceless (AC-003-1, AC-003-2)', () => {
  test('twice in a row in one process: both pass and the scratch directory is gone after each', () => {
    for (let i = 0; i < 2; i += 1) {
      const { result, home, exists, text } = runKnown();
      expect(result.exitCode).toBe(0);
      expect(exists).toBe(true);
      expect(text).toContain('## Totals');
      expect(fs.existsSync(home)).toBe(false);
      expect(scratchEntries()).toEqual(expect.not.arrayContaining([path.basename(home)]));
    }
    // Only this test's own homes are checked above: the scratch base is shared with other jest workers and with
    // the mutation suite's child runs, so a diff of the whole base would race with them.
  });

  test('both runs state identical figures', () => {
    const a = runKnown();
    const b = runKnown();
    expect(b.figures.block.phases).toEqual(a.figures.block.phases);
    expect(b.figures.block.totals).toEqual(a.figures.block.totals);
  });

  test('a scenario that fails midway still leaves no scratch directory', () => {
    // A private base inside the scratch base, so nothing another process creates can show up in it.
    fs.mkdirSync(SCRATCH_BASE, { recursive: true });
    const base = fs.mkdtempSync(path.join(SCRATCH_BASE, 'midway-'));
    try {
      expect(() => withScratchHome(() => { readyCloseRepo(); throw new Error('midway'); }, { base })).toThrow('midway');
      expect(scratchEntries(base)).toEqual([]);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test('the real repository is untouched: same status before and after, and no new report under docs/reports/', () => {
    const status = realRepoStatus();
    const reports = realReports();
    const run = runKnown();
    expect(path.relative(realRepo(), run.reportPath).startsWith('..')).toBe(true); // the report was written outside the real repository
    expect(realRepoStatus()).toEqual(status);
    expect(realReports()).toEqual(reports);
  });
});
