'use strict';

/**
 * Regression for the v10.6.0 release-gate failure: merging a large number of usage records must not overflow the
 * call stack. `records.push(...list)` passes every element as an argument, which throws "Maximum call stack size
 * exceeded" for a few hundred thousand records, so a 200 MB session directory failed with INTERNAL in the full-size
 * bound test while every reduced-size test passed. Synthetic records only; no files are read.
 */

const path = require('path');
const us = require('../lib/lifecycle-usage-sources');
const loc = require('../lib/lifecycle-session-locations');

// Well past the argument-count limit at which a spread call overflows the stack on current Node (about 120k).
const N = 400000;
const SESSION_DIR = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'proj');
const many = () => Array.from({ length: N }, (_, i) => ({ ts: '2026-01-01T00:00:00Z', model: 'm-1', inputTokens: i, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }));

describe('large record sets merge without overflowing the call stack', () => {
  test('readUsageSources merges a source that returns a very large record list', () => {
    const big = { runtime: 'Big', read: () => ({ ok: true, records: many() }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [big] });
    expect(r.sources.find(s => s.runtime === 'Big').status).toBe('read');
    expect(r.records.filter(x => x.model === 'm-1').length).toBeGreaterThanOrEqual(N);
  });

  test('readUsageSources merges a very large shared source and marks every record shared', () => {
    const big = { runtime: 'BigShared', attribution: 'shared', read: () => ({ ok: true, records: many() }) };
    const r = us.readUsageSources({ sessionDir: SESSION_DIR, sources: [big] });
    expect(r.records.filter(x => x.attribution === 'shared').length).toBe(N);
  });

  test('readLocations merges a very large record list from one location', () => {
    const dir = SESSION_DIR;
    const r = loc.readLocations([{ dir, kind: 'primary' }], () => ({ ok: true, records: many() }));
    expect(r.ok).toBe(true);
    expect(r.records.length).toBe(N);
  });
});
