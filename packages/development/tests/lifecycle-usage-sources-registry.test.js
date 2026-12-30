'use strict';

/** TRD-001-TEST scenarios: source naming (PRD REQ-001, AC-001-1, AC-001-2). Synthetic fixtures only. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const us = require('../lib/lifecycle-usage-sources');

const SESSION_DIR = path.join(__dirname, 'fixtures', 'lifecycle-usage', 'proj');
const NOT_READ = ['Codex', 'OpenCode', 'Pi', 'OMP', 'Foreman'];

describe('usage source naming', () => {
  test('not read named: other runtimes are not-read with a reason, Claude Code is read', () => {
    const { sources } = us.readUsageSources({ sessionDir: SESSION_DIR });
    for (const name of NOT_READ) {
      const s = sources.find(x => x.runtime === name);
      expect(s.status).toBe('not-read');
      expect(typeof s.reason).toBe('string');
      expect(s.reason.length).toBeGreaterThan(0);
    }
    expect(sources.find(x => x.runtime === 'Claude Code').status).toBe('read');
  });

  test('unknown not zero: a not-read source prices as unknown, never zero', () => {
    const { sources, records } = us.readUsageSources({ sessionDir: path.join(os.tmpdir(), 'no-such-dir-xyz-registry') });
    expect(sources.every(s => s.status === 'not-read')).toBe(true);
    const priced = us.priceUsage(records, us.loadPriceList({}));
    expect(priced.label).toBe('unknown');
    expect(priced.usd).toBeNull();
    expect(priced.usd).not.toBe(0);
  });

  test('no paths: statuses read from a temp home serialize without a path or home directory', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-home-'));
    try {
      const dir = path.join(home, '.claude', 'projects', 'p');
      const json = JSON.stringify(us.readUsageSources({ sessionDir: dir }).sources);
      expect(json).not.toContain(home);
      expect(json).not.toContain(os.homedir());
      expect(json).not.toMatch(/"[^"]*\/[A-Za-z0-9._-]+\/[^"]*"/);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
