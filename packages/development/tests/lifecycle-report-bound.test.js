'use strict';

/**
 * TRD-007-TEST: the 10 s generation bound on a large transcript directory (PRD AC-004-1..3).
 * Reduced size by default (always runs); LIFECYCLE_BOUND_FULL=1 runs the 200 MB "complete" and
 * 300 MB "partial" directories. Every time assertion is against the full 10000 ms product bound.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { boundOf, expectationMet, underTmp } = require('../scripts/lifecycle-report-bound');
const { buildTranscriptDir } = require('./helpers/lifecycle-transcripts');
const { fullSizeDecision } = require('./helpers/lifecycle-bound-gate');
const usageSources = require('../lib/lifecycle-usage-sources');
const { generate } = require('../lib/lifecycle-report-cli');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'lifecycle-report-bound.js');
const BOUND_MS = 10000;
const GATE = fullSizeDecision(process.env);
const FULL = GATE.run;
// One scratch directory per test process: parallel runs (other worktrees, a CI matrix on a shared home)
// must not delete each other's fixtures.
fs.mkdirSync(path.join(os.homedir(), '.omp'), { recursive: true });
const SCRATCH = fs.mkdtempSync(path.join(os.homedir(), '.omp', 'lifecycle-bound-test-'));

function run(args, opts = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, '--scratch', SCRATCH, ...args], { encoding: 'utf8', maxBuffer: 1 << 24, ...opts });
  const lines = r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { status: r.status, stderr: r.stderr, lines };
}

// The decision is printed once, whichever way it went, so a skipped full-size run is never silent.
beforeAll(() => {
  process.stderr.write(`[lifecycle-report-bound] ${GATE.reason}\n`);
});

afterAll(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

describe('lifecycle report bound script', () => {
  test('within the bound: reduced directory exits 0 and is under 10000 ms', () => {
    const r = run(['--size-mb', '20', '--expect', 'complete']);
    expect(r.status).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].elapsedMs).toBeLessThanOrEqual(BOUND_MS);
    expect(r.lines[0].budgetMs).toBe(BOUND_MS);
    expect(r.lines[0].usageStatus).toBe('available');
  });

  test('time and size printed: one JSON line with the directory size and the measured time', () => {
    const r = run(['--size-mb', '8', '--expect', 'any']);
    expect(r.status).toBe(0);
    const l = r.lines[0];
    for (const k of ['sizeBytes', 'files', 'elapsedMs', 'budgetMs', 'usageStatus', 'reason']) expect(l).toHaveProperty(k);
    expect(Math.abs(l.sizeBytes - 8 * 1024 * 1024)).toBeLessThan(1024);
    expect(l.files).toBe(1);
    expect(Number.isFinite(l.elapsedMs)).toBe(true);
    expect(l.elapsedMs).toBeGreaterThan(0);
  });

  test('a measured time above the budget exits 1 and states the time and the budget', () => {
    const r = run(['--size-mb', '8', '--budget-ms', '1']);
    expect(r.status).toBe(1);
    expect(r.lines[0].budgetMs).toBe(1);
    expect(r.lines[0].elapsedMs).toBeGreaterThan(1);
    expect(r.lines[0].reason).toMatch(/elapsed \d+ ms is over the 1 ms budget/);
  });

  test('--expect partial on a directory under the read caps exits 1', () => {
    const r = run(['--size-mb', '8', '--expect', 'partial']);
    expect(r.status).toBe(1);
    expect(r.lines[0].usageStatus).toBe('available');
    expect(r.lines[0].reason).toMatch(/expected partial/);
  });

  test('--expect without --size-mb is refused, since the pair expects one complete and one partial', () => {
    for (const v of ['any', 'complete', 'partial']) {
      const r = spawnSync(process.execPath, [SCRIPT, '--expect', v], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/--expect needs --size-mb/);
    }
  });

  test('refuses a scratch path under the OS temp directory and leaves no directory behind', () => {
    const bad = path.join(os.tmpdir(), 'lifecycle-bound-refused');
    const r = spawnSync(process.execPath, [SCRIPT, '--scratch', bad, '--size-mb', '1'], { encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/refusing a scratch path under the OS temp directory/);
    expect(fs.existsSync(bad)).toBe(false);
    expect(underTmp(bad)).toBe(true);
    expect(underTmp(SCRATCH)).toBe(false);
  });

  test('removes the generated directory when it finishes', () => {
    run(['--size-mb', '2']);
    expect(fs.readdirSync(SCRATCH)).toEqual([]);
  });

  test('expectationMet: complete accepts a full read or a time-cap partial; partial needs a named bound', () => {
    expect(expectationMet('complete', 'available', null)).toBe(true);
    expect(expectationMet('complete', 'partial', 'time cap')).toBe(true);
    expect(expectationMet('complete', 'partial', 'byte cap')).toBe(false);
    expect(expectationMet('complete', 'unavailable', null)).toBe(false);
    expect(expectationMet('partial', 'partial', 'byte cap')).toBe(true);
    expect(expectationMet('partial', 'partial', 'time cap')).toBe(true);
    expect(expectationMet('partial', 'partial', null)).toBe(false);
    expect(expectationMet('partial', 'available', null)).toBe(false);
    expect(expectationMet('any', 'unavailable', null)).toBe(true);
  });

  test('underTmp allows a path under the operator home even when that home is under the temp directory, and still refuses other temp paths', () => {
    const fakeHome = path.join(os.tmpdir(), 'sandbox-home-for-test');
    const spy = jest.spyOn(os, 'homedir').mockReturnValue(fakeHome);
    try {
      jest.isolateModules(() => {
        const { underTmp: inSandbox } = require('../scripts/lifecycle-report-bound');
        expect(inSandbox(path.join(fakeHome, '.omp', 'lifecycle-bound'))).toBe(false);
        expect(inSandbox(path.join(os.tmpdir(), 'elsewhere'))).toBe(true);
      });
    } finally {
      spy.mockRestore();
    }
  });

  test('boundOf names the byte cap or the time cap, and nothing else', () => {
    expect(boundOf('usage source partial: a.jsonl pushes the total past the 268435456 byte limit')).toBe('byte cap');
    expect(boundOf('usage source partial: a.jsonl read exceeded the 6000 ms time limit')).toBe('time cap');
    expect(boundOf('usage source partial: 2 transcript file(s) could not be read')).toBeNull();
    expect(boundOf(null)).toBeNull();
  });
});

describe('reduced size with proportionally lowered read caps (TRD-009)', () => {
  const MB = 1024 * 1024;
  // About 32 MB in four files; the caps are the production 64 MB / 256 MB scaled by 1/4 and 3/32 so
  // the same code path (byte cap) is reached at a size that runs in every suite.
  const CAPS = { maxFileBytes: 16 * MB, maxTotalBytes: 24 * MB };
  const TAG = '2026-b0b0b0b2-lifecycle-bound-reduced';
  let dir;

  beforeAll(() => {
    const base = path.join(SCRATCH, 'reduced');
    const built = buildTranscriptDir({ dir: path.join(base, 'sessions'), files: 4, bytesPerFile: 8 * MB });
    expect(built.bytes).toBeGreaterThan(31 * MB);
    const trd = `docs/TRD/TRD-${TAG}.md`;
    const prd = `docs/PRD/PRD-${TAG}.md`;
    fs.mkdirSync(path.join(base, 'root', 'docs', 'TRD'), { recursive: true });
    fs.mkdirSync(path.join(base, 'root', 'docs', 'PRD'), { recursive: true });
    fs.writeFileSync(path.join(base, 'root', trd), `---\nprd_reference: ${prd}\n---\n# Reduced bound fixture TRD\n`);
    fs.writeFileSync(path.join(base, 'root', prd), '# Reduced bound fixture PRD\n');
    dir = { base, trd };
  });

  afterAll(() => {
    if (dir) fs.rmSync(dir.base, { recursive: true, force: true });
  });

  test('offline: no network call is made, elapsed is within 10000 ms, and the report is labelled partial with the cap named', () => {
    const http = require('http');
    const https = require('https');
    const net = require('net');
    const refuse = name => () => { throw new Error(`network call attempted: ${name}`); };
    const spies = [
      jest.spyOn(http, 'request').mockImplementation(refuse('http.request')),
      jest.spyOn(https, 'request').mockImplementation(refuse('https.request')),
      jest.spyOn(net, 'connect').mockImplementation(refuse('net.connect')),
      jest.spyOn(net, 'createConnection').mockImplementation(refuse('net.createConnection')),
      jest.spyOn(require('dns'), 'lookup').mockImplementation(refuse('dns.lookup')),
    ];
    const realRead = usageSources.readUsage;
    const read = jest.spyOn(usageSources, 'readUsage').mockImplementation(o => realRead({ ...o, ...CAPS }));
    try {
      const t0 = process.hrtime.bigint();
      const r = generate({ trd: dir.trd, root: path.join(dir.base, 'root'), 'session-dir': path.join(dir.base, 'sessions') });
      const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
      expect(r.ok).toBe(true);
      expect(read).toHaveBeenCalledTimes(1);
      expect(elapsedMs).toBeLessThanOrEqual(BOUND_MS);
      const text = fs.readFileSync(r.reportPath, 'utf8');
      const m = /^- Status: (\S+)(?: \((.*)\))?$/m.exec(text.slice(text.indexOf('\n## Usage source')));
      expect(m && m[1]).toBe('partial');
      expect(boundOf(m[2])).toBe('byte cap');
      expect(m[2]).toMatch(/byte limit/);
      expect(m[2]).toContain(String(CAPS.maxTotalBytes));
    } finally {
      read.mockRestore();
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('full-size gate decision (TRD-009)', () => {
  test('unset: the full-size checks do not run and the reason says how to run them', () => {
    const d = fullSizeDecision({});
    expect(d.run).toBe(false);
    expect(d.reason).toMatch(/skipped: set LIFECYCLE_BOUND_FULL=1/);
  });

  test('LIFECYCLE_BOUND_FULL=1: they run', () => {
    expect(fullSizeDecision({ LIFECYCLE_BOUND_FULL: '1' }).run).toBe(true);
  });

  test('any other value of LIFECYCLE_BOUND_FULL does not run them', () => {
    expect(fullSizeDecision({ LIFECYCLE_BOUND_FULL: '0' }).run).toBe(false);
    expect(fullSizeDecision({ LIFECYCLE_BOUND_FULL: 'true' }).run).toBe(false);
  });

  test('the opt-out wins over LIFECYCLE_BOUND_FULL=1 and is logged with its value', () => {
    const d = fullSizeDecision({ LIFECYCLE_BOUND_FULL: '1', LIFECYCLE_BOUND_SKIP_FULL: '1' });
    expect(d.run).toBe(false);
    expect(d.reason).toMatch(/LIFECYCLE_BOUND_SKIP_FULL=1 is set \(it overrides LIFECYCLE_BOUND_FULL=1\)/);
  });

  test('an empty or 0 opt-out is no opt-out', () => {
    expect(fullSizeDecision({ LIFECYCLE_BOUND_FULL: '1', LIFECYCLE_BOUND_SKIP_FULL: '' }).run).toBe(true);
    expect(fullSizeDecision({ LIFECYCLE_BOUND_FULL: '1', LIFECYCLE_BOUND_SKIP_FULL: '0' }).run).toBe(true);
  });
});

(FULL ? describe : describe.skip)('full size (LIFECYCLE_BOUND_FULL=1)', () => {
  jest.setTimeout(120000);

  test('complete directory (200 MB): within the budget, read completely or stopped on the time cap', () => {
    const r = run(['--size-mb', '200', '--expect', 'complete']);
    expect(r.status).toBe(0);
    const l = r.lines[0];
    expect(l.sizeBytes).toBeGreaterThan(190 * 1024 * 1024);
    // Read completely, or, on a machine slow enough to reach the 6 s read cap first, a partial that names the time cap.
    expect(['available', 'partial']).toContain(l.usageStatus);
    if (l.usageStatus === 'partial') expect(l.bound).toBe('time cap');
    expect(l.elapsedMs).toBeLessThanOrEqual(BOUND_MS);
  });

  test('partial directory (300 MB): partial, a named bound, still within 10000 ms', () => {
    const r = run(['--size-mb', '300', '--expect', 'partial']);
    expect(r.status).toBe(0);
    const l = r.lines[0];
    expect(l.usageStatus).toBe('partial');
    expect(['byte cap', 'time cap']).toContain(l.bound);
    expect(l.elapsedMs).toBeLessThanOrEqual(BOUND_MS);
  });

  test('default run builds the complete and the partial directory', () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.lines.map(l => l.label)).toEqual(['complete', 'partial']);
  });
});
