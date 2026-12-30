'use strict';

/**
 * TRD-001-TEST: the transcript builder is deterministic, honours the requested size, streams,
 * and its totals equal what the real reader sums (PRD AC-004-2).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildTranscriptDir, CHUNK_BYTES } = require('./helpers/lifecycle-transcripts');
const { readUsage } = require('../lib/lifecycle-usage-sources');

const ROOT = path.join(os.homedir(), '.omp', 'lifecycle-transcripts-test');
const made = [];

function scratch(name) {
  const dir = path.join(ROOT, `${process.pid}-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  made.push(dir);
  return dir;
}

function dirBytes(dir) {
  return fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
}

function sumRecords(records) {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const r of records) {
    t.input += r.inputTokens;
    t.output += r.outputTokens;
    t.cacheRead += r.cacheReadTokens;
    t.cacheWrite += r.cacheWriteTokens;
  }
  return t;
}

afterAll(() => {
  // Only this process's own subdirectories (named <pid>-...): ROOT is shared with any other jest process on this home.
  if (!fs.existsSync(ROOT)) return;
  for (const entry of fs.readdirSync(ROOT)) {
    if (entry.startsWith(`${process.pid}-`)) fs.rmSync(path.join(ROOT, entry), { recursive: true, force: true });
  }
  if (fs.readdirSync(ROOT).length === 0) fs.rmdirSync(ROOT);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('buildTranscriptDir', () => {
  test('deterministic: the same seed gives identical bytes and totals', () => {
    const a = scratch('det-a');
    const b = scratch('det-b');
    const ra = buildTranscriptDir({ dir: a, files: 3, bytesPerFile: 200 * 1024, seed: 7 });
    const rb = buildTranscriptDir({ dir: b, files: 3, bytesPerFile: 200 * 1024, seed: 7 });
    expect(ra.totals).toEqual(rb.totals);
    expect(ra.records).toBe(rb.records);
    expect(ra.firstTs).toBe(rb.firstTs);
    expect(ra.lastTs).toBe(rb.lastTs);
    const names = fs.readdirSync(a);
    expect(names).toEqual(fs.readdirSync(b));
    expect(names.length).toBe(3);
    for (const n of names) {
      expect(fs.readFileSync(path.join(a, n)).equals(fs.readFileSync(path.join(b, n)))).toBe(true);
    }
  });

  test('a different seed gives different totals', () => {
    const a = buildTranscriptDir({ dir: scratch('seed-a'), bytesPerFile: 100 * 1024, seed: 1 });
    const b = buildTranscriptDir({ dir: scratch('seed-b'), bytesPerFile: 100 * 1024, seed: 2 });
    expect(a.totals).not.toEqual(b.totals);
  });

  test('totals match the reader: record sums equal the returned totals', () => {
    const dir = scratch('reader');
    const built = buildTranscriptDir({ dir, files: 2, bytesPerFile: 300 * 1024, seed: 3, models: ['claude-sonnet-4-5-20250929', 'claude-opus-4-5'] });
    const read = readUsage({ sessionDir: dir });
    expect(read.ok).toBe(true);
    expect(read.skippedLines).toBe(0);
    expect(read.records.length).toBe(built.records);
    expect(built.records).toBeGreaterThan(100);
    expect(sumRecords(read.records)).toEqual(built.totals);
    expect(built.byRequest.size).toBe(built.records);
    expect(new Set(read.records.map(r => r.model))).toEqual(new Set(['claude-sonnet-4-5-20250929', 'claude-opus-4-5']));
    expect(read.records[0].ts).toBe(built.firstTs);
    expect(read.records[read.records.length - 1].ts).toBe(built.lastTs);
  });

  test('size honoured: 4 MB over 2 files is within 1% and no file exceeds its share', () => {
    const dir = scratch('size');
    const total = 4 * 1024 * 1024;
    const built = buildTranscriptDir({ dir, files: 2, bytesPerFile: total / 2, seed: 5 });
    const size = dirBytes(dir);
    expect(size).toBe(built.bytes);
    expect(Math.abs(size - total) / total).toBeLessThan(0.01);
    for (const f of fs.readdirSync(dir)) expect(fs.statSync(path.join(dir, f)).size).toBeLessThanOrEqual(total / 2);
  });

  test('streams: a file several chunks long is written in chunk-sized writes only', () => {
    const dir = scratch('stream');
    const spy = jest.spyOn(fs, 'writeSync');
    const bytesPerFile = 5 * CHUNK_BYTES;
    const built = buildTranscriptDir({ dir, bytesPerFile, seed: 9 });
    const lengths = spy.mock.calls.map(c => c[1].length);
    expect(lengths.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(CHUNK_BYTES + 4096);
    expect(built.bytes).toBeLessThanOrEqual(bytesPerFile);
  });

  test('refuses a path under the OS temp directory and a symlinked directory', () => {
    expect(() => buildTranscriptDir({ dir: path.join(os.tmpdir(), 'lifecycle-transcripts-refused'), bytesPerFile: 1024 })).toThrow(/temp/);
    const real = scratch('link-real');
    fs.mkdirSync(real, { recursive: true });
    const link = scratch('link');
    fs.symlinkSync(real, link);
    expect(() => buildTranscriptDir({ dir: link, bytesPerFile: 1024 })).toThrow(/symlink/);
  });

  test('rejects invalid sizes', () => {
    expect(() => buildTranscriptDir({ dir: scratch('bad'), files: 0, bytesPerFile: 1024 })).toThrow(/files/);
    expect(() => buildTranscriptDir({ dir: scratch('bad2'), bytesPerFile: -1 })).toThrow(/bytesPerFile/);
  });
});

describe('partial-source options (TRD-008)', () => {
  test('oversize makes only the last file that size', () => {
    const dir = scratch('oversize');
    const b = buildTranscriptDir({ dir, files: 3, bytesPerFile: 4000, oversize: 9000, seed: 5 });
    const sizes = fs.readdirSync(dir).sort().map(f => fs.statSync(path.join(dir, f)).size);
    expect(sizes).toEqual([4000, 4000, 9000]);
    expect(b.bytes).toBe(17000);
    expect(b.unreadableFiles).toEqual([]);
    expect(readUsage({ sessionDir: dir, maxFileBytes: 5000 })).toMatchObject({ ok: false, status: 'partial' });
  });

  test('unreadable makes that many of the first files mode 000, dated at their last record', () => {
    const dir = scratch('unreadable');
    const b = buildTranscriptDir({ dir, files: 3, bytesPerFile: 4000, unreadable: 2, seed: 6 });
    expect(b.unreadableFiles).toHaveLength(2);
    for (const f of b.unreadableFiles) {
      expect(fs.statSync(f).mode & 0o777).toBe(0);
      expect(fs.statSync(f).mtimeMs).toBeLessThanOrEqual(Date.parse(b.lastTs));
    }
    expect(fs.statSync(path.join(dir, fs.readdirSync(dir).sort()[2])).mode & 0o777).not.toBe(0);
    expect(() => buildTranscriptDir({ dir: scratch('toomany'), files: 1, bytesPerFile: 1000, unreadable: 2 })).toThrow(/unreadable/);
  });
});
