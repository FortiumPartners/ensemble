'use strict';

/** TRD-001-TEST: the close-override statement in the lifecycle report. Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const cli = require('../lib/lifecycle-report-cli');

const TAG = '2026-a3e62a03-demo-feature';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function project() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-ovr-'));
  roots.push(r);
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  fs.mkdirSync(path.join(r, 'sessions'));
  return r;
}
const base = r => ({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: r, 'session-dir': path.join(r, 'sessions') });
const deps = { runReader: () => ({ ok: true, run: null }), now: () => new Date('2026-12-23T00:00:00.000Z') };
const normDate = s => s.replace(/priceListDate: ".*"/, 'priceListDate: "<DATE>"').replace(/Price list date: .*/, 'Price list date: <DATE>');

// Report text produced by the code as it was before the override change (commit cb633411^) for the fixture above, plus the
// one `Mark check` note issue #633 added (this fixture has Implement marks only, so Test and Verification are named).
const BASELINE = `---
lifecycleReport: 1
tag: "2026-a3e62a03-demo-feature"
prd:
  id: "PRD-2026-a3e62a03-demo-feature"
  path: "docs/PRD/PRD-2026-a3e62a03-demo-feature.md"
trd:
  id: "TRD-2026-a3e62a03-demo-feature"
  path: "docs/TRD/TRD-2026-a3e62a03-demo-feature.md"
generatedAt: "2026-12-23T00:00:00.000Z"
priceListDate: "<DATE>"
runs: []
lookupErrors: []
phases:
  - phase: "Plan"
    activities:
      - "Writing and refining the PRD"
      - "Writing and refining the TRD"
      - "Producing and refining the task breakdown (beads plan)"
    status: "no recorded activity"
    elapsedSec: "unknown"
    activeSec: "unknown"
    idleGaps: []
    cost:
      label: "unknown"
      currency: "USD"
      usd: null
      reason: "no session transcripts found"
      models: []
    usageRecords: 0
    ambiguousRecords: 0
    interruptedAttempts: 0
    activeSharePct: null
    costSharePct: null
    reason: "no new-feature run records this pair and no Plan marks were written; a pair authored by hand has neither (see the guide, Pairs authored by hand)"
  - phase: "Implement"
    activities:
      - "Building the work"
      - "Writing its tests"
    status: "recorded"
    elapsedSec: 3600
    activeSec: 3600
    idleGaps: []
    cost:
      label: "unknown"
      currency: "USD"
      usd: null
      reason: "no session transcripts found"
      models: []
    usageRecords: 0
    ambiguousRecords: 0
    interruptedAttempts: 0
    activeSharePct: 100
    costSharePct: null
  - phase: "Test"
    activities:
      - "Running test suites"
      - "Fixing what the test runs find"
    status: "no recorded activity"
    elapsedSec: "unknown"
    activeSec: "unknown"
    idleGaps: []
    cost:
      label: "unknown"
      currency: "USD"
      usd: null
      reason: "no session transcripts found"
      models: []
    usageRecords: 0
    ambiguousRecords: 0
    interruptedAttempts: 0
    activeSharePct: null
    costSharePct: null
    reason: "no Test start or end record"
  - phase: "Verification"
    activities:
      - "Code review of the change"
      - "Completion verification against the PRD and TRD"
    status: "no recorded activity"
    elapsedSec: "unknown"
    activeSec: "unknown"
    idleGaps: []
    cost:
      label: "unknown"
      currency: "USD"
      usd: null
      reason: "no session transcripts found"
      models: []
    usageRecords: 0
    ambiguousRecords: 0
    interruptedAttempts: 0
    activeSharePct: null
    costSharePct: null
    reason: "no Verification start or end record"
totals:
  elapsedSec: 3600
  activeSec: 3600
  activeClamped: false
  time:
    partial: true
    phasesKnown: 1
    phasesUnknown: 3
    missingPhases:
      - "Plan"
      - "Test"
      - "Verification"
  cost:
    label: "unknown"
    currency: "USD"
    usd: null
    reason: "no phase cost is known"
    models: []
    partial: true
    excludesUnattributed: false
    includesUnattributedUsd: 0
    includesOtherSessions: false
    missingPhases:
      - "Plan"
      - "Implement"
      - "Test"
      - "Verification"
unattributed:
  records: 0
  cost:
    label: "unknown"
    currency: "USD"
    usd: null
    reason: "no session transcripts found"
    models: []
usage:
  status: "unavailable"
  reason: "no session transcripts found"
  records: 0
  skippedLines: 0
  skippedFiles: 0
  scope: "unknown"
  scopeReason: null
  sessions: 0
usage_sources:
  - runtime: "Claude Code"
    status: "not-read"
    reason: "no session transcripts found"
  - runtime: "Codex"
    status: "not-read"
    reason: "no verified usage record for Codex"
  - runtime: "OpenCode"
    status: "not-read"
    reason: "no verified usage record for OpenCode"
  - runtime: "Pi"
    status: "not-read"
    reason: "no verified usage record for Pi"
  - runtime: "OMP"
    status: "not-read"
    reason: "no verified usage record for OMP"
  - runtime: "Foreman"
    status: "not-read"
    reason: "no verified usage record for Foreman"
locationsChecked: 1
locationNotes: []
---

# Lifecycle time and cost report: 2026-a3e62a03-demo-feature

- PRD: PRD-2026-a3e62a03-demo-feature (docs/PRD/PRD-2026-a3e62a03-demo-feature.md)
- TRD: TRD-2026-a3e62a03-demo-feature (docs/TRD/TRD-2026-a3e62a03-demo-feature.md)
- Generated: 2026-12-23T00:00:00.000Z
- Runs counted: none found
- Price list date: <DATE>

## Plan

- Definition: Writing and refining the PRD; Writing and refining the TRD; Producing and refining the task breakdown (beads plan)
- Status: no recorded activity
- Elapsed: unknown
- Active: unknown
- Cost: unknown (no session transcripts found)
- Usage records: 0
- Share of active time: unknown
- Interrupted attempts: 0
- Share of cost: unknown
- Idle gaps removed: none
- Reason: no new-feature run records this pair and no Plan marks were written; a pair authored by hand has neither (see the guide, Pairs authored by hand)

## Implement

- Definition: Building the work; Writing its tests
- Status: recorded
- Elapsed: 3600 s (1h 00m 00s) (own span; spans of different phases can overlap)
- Active: 3600 s (1h 00m 00s)
- Cost: unknown (no session transcripts found)
- Usage records: 0
- Share of active time: 100 %
- Interrupted attempts: 0
- Share of cost: unknown
- Idle gaps removed: none

## Test

- Definition: Running test suites; Fixing what the test runs find
- Status: no recorded activity
- Elapsed: unknown
- Active: unknown
- Cost: unknown (no session transcripts found)
- Usage records: 0
- Share of active time: unknown
- Interrupted attempts: 0
- Share of cost: unknown
- Idle gaps removed: none
- Reason: no Test start or end record

## Verification

- Definition: Code review of the change; Completion verification against the PRD and TRD
- Status: no recorded activity
- Elapsed: unknown
- Active: unknown
- Cost: unknown (no session transcripts found)
- Usage records: 0
- Share of active time: unknown
- Interrupted attempts: 0
- Share of cost: unknown
- Idle gaps removed: none
- Reason: no Verification start or end record

## Totals

- Elapsed: 3600 s (1h 00m 00s) (wall-clock, earliest start to latest end) (partial: Plan, Test, Verification left out)
- Active: 3600 s (1h 00m 00s) (partial: Plan, Test, Verification left out)
- Cost: unknown (no phase cost is known) (partial: Plan, Implement, Test, Verification left out)
- Cost excludes unattributed usage: no

## Unattributed usage

- Records: 0
- Cost: unknown (no session transcripts found)

## Usage source

- Status: unavailable (no session transcripts found)
- Sessions: unknown
- Records read: 0
- Transcript lines skipped: 0
- Transcript files skipped: 0

## Usage sources

- Claude Code: not read (no session transcripts found)
- Codex: not read (no verified usage record for Codex)
- OpenCode: not read (no verified usage record for OpenCode)
- Pi: not read (no verified usage record for Pi)
- OMP: not read (no verified usage record for OMP)
- Foreman: not read (no verified usage record for Foreman)
- Locations checked: 1

## Notes

- Cost is computed from recorded token counts and the price list dated above; it is a measured figure, not a bill.
- Cache-creation tokens are all priced at the 5-minute cache-write rate; 1-hour cache writes are not distinguished in the transcripts, so a measured cost can understate real spend.
- Total elapsed is the wall-clock window, not the sum of phase spans: Implement and Test can alternate, so their spans overlap. Shares use active time.
- unknown means the figure could not be measured; it is never shown as zero.
- A runtime listed as not read has unknown cost, never zero.
- Mark check: Test, Verification have no recorded marks although the pair completed. The engine writes these marks around its own dispatches (implement delegate, verify, review-criteria) and the build skills write the rest, so this run skipped them; the figures for those phases are unknown, not zero.
`;

const reportFile = r => path.join(r, 'docs', 'reports', `${TAG}-lifecycle-report.md`);

describe('generate with override', () => {
  test('without override the text is identical to the pre-change baseline snapshot', () => {
    const r = project();
    const out = cli.generate(base(r), deps);
    expect(normDate(fs.readFileSync(out.reportPath, 'utf8'))).toBe(BASELINE);
  });

  test('an override report contains no credential or transcript prompt text from the fixture', () => {
    const r = project();
    const SECRET = 'sk-ant-SECRET-0123456789abcdef';
    const PROMPT = 'PROMPT-TEXT-SENTINEL please do the thing';
    const line = (hm, text) => JSON.stringify({ timestamp: `2026-12-22T${hm}:00.000Z`, requestId: `r-${hm}`, message: { model: 'm', content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 10 } } });
    fs.writeFileSync(path.join(r, 'sessions', 's1.jsonl'), `${line('09:30', `${PROMPT} key ${SECRET}`)}\nnot json ${SECRET}\n`);
    const out = cli.generate({ ...base(r), override: { verdict: 'INCOMPLETE', gapCount: 2 } }, deps);
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    expect(text).toContain('## Close override');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('PROMPT-TEXT-SENTINEL');
    expect(text).not.toMatch(/sk-[A-Za-z0-9_-]{8,}|api[_-]?key|password|secret/i);
  });


  test('states verdict, overridden and gap count in body and frontmatter', () => {
    const r = project();
    const out = cli.generate({ ...base(r), override: { verdict: 'INCOMPLETE', gapCount: 2 } }, deps);
    expect(out.ok).toBe(true);
    const text = fs.readFileSync(out.reportPath, 'utf8');
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    const fm = yaml.load(m[1]);
    expect(fm.override).toEqual({ verdict: 'INCOMPLETE', overridden: true, gapCount: 2 });
    const section = m[2].split('## Close override\n')[1].split('\n## ')[0];
    expect(section).toContain('INCOMPLETE');
    expect(section).toContain('overridden');
    expect(section).toContain('2');
    expect(section.trim().split('\n').filter(Boolean)).toHaveLength(3);
  });

  test('without override the text is free of the statement and identical to a run with undefined override', () => {
    const r = project();
    const a = cli.generate(base(r), deps);
    const t1 = fs.readFileSync(a.reportPath, 'utf8');
    const b = cli.generate({ ...base(r), override: undefined }, deps);
    const t2 = fs.readFileSync(b.reportPath, 'utf8');
    expect(t1).toBe(t2);
    expect(t1).not.toMatch(/override/i);
    expect(yaml.load(/^---\n([\s\S]*?)\n---/.exec(t1)[1]).override).toBeUndefined();
  });

  test('override differs from the plain report only by the override statement', () => {
    const r = project();
    const plain = fs.readFileSync(cli.generate(base(r), deps).reportPath, 'utf8');
    const ov = fs.readFileSync(cli.generate({ ...base(r), override: { verdict: 'INCOMPLETE', gapCount: 0 } }, deps).reportPath, 'utf8');
    const strip = ov.replace(/override:[\s\S]*?(?=\n[a-zA-Z]|\n---)/, '').replace(/## Close override\n[\s\S]*?\n(?=## )/, '');
    expect(strip.replace(/\n+/g, '\n')).toBe(plain.replace(/\n+/g, '\n'));
  });

  test.each([
    ['a string', 'INCOMPLETE'],
    ['another verdict', { verdict: 'COMPLETE', gapCount: 1 }],
    ['negative gap count', { verdict: 'INCOMPLETE', gapCount: -1 }],
    ['non-integer gap count', { verdict: 'INCOMPLETE', gapCount: 1.5 }],
    ['string gap count', { verdict: 'INCOMPLETE', gapCount: '2' }],
    ['null', null],
    ['array', []],
  ])('rejects %s and writes nothing', (_n, override) => {
    const r = project();
    const out = cli.generate({ ...base(r), override }, deps);
    expect(out.ok).toBe(false);
    expect(out.code).toBe('INVALID_INPUT');
    expect(fs.existsSync(reportFile(r))).toBe(false);
  });
});

describe('renderReport with a malformed override', () => {
  const lr = require('../lib/lifecycle-report');
  const report = () => lr.buildPhaseReport({ entries: [], usage: { ok: false, reason: 'x' }, priceList: { ok: true, models: {} } });
  const input = override => ({ tag: TAG, pair: { prdPath: `PRD-${TAG}.md`, trdPath: `TRD-${TAG}.md` }, generatedAt: '2026-12-22T12:00:00Z', priceListDate: '2026-12-22', report: report(), override });

  test.each([
    ['a wrong verdict', { verdict: 'COMPLETE', gapCount: 1 }],
    ['a negative gap count', { verdict: 'INCOMPLETE', gapCount: -1 }],
    ['null', null],
  ])('throws for %s instead of dropping the statement', (_n, override) => {
    expect(() => lr.renderReport(input(override))).toThrow(/override/);
  });

  test('a missing override still renders without the statement and a valid one with it', () => {
    expect(lr.renderReport(input(undefined))).not.toContain('## Close override');
    expect(lr.renderReport(input({ verdict: 'INCOMPLETE', gapCount: 2 }))).toContain('## Close override');
  });
});
