'use strict';

/**
 * TRD-011-TEST: the user guide states, per registered runtime, whether the report is produced and
 * whether cost is read, and explains worktree sessions and CLAUDE_CONFIG_DIR (REQ-007, AC-007-1, AC-007-2).
 */

const fs = require('fs');
const path = require('path');
const { USAGE_SOURCE_RUNTIMES } = require('../lib/lifecycle-usage-sources');

const ROOT = path.join(__dirname, '..', '..', '..');
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs', 'guides', 'lifecycle-report.md'), 'utf8');

function runtimeRows() {
  const rows = {};
  for (const line of GUIDE.split('\n')) {
    const cells = line.split('|').map(c => c.trim());
    if (cells.length >= 4 && cells[0] === '' && cells[1]) rows[cells[1]] = cells.slice(2, -1);
  }
  return rows;
}

describe('lifecycle report guide: runtime coverage (TRD-011-TEST)', () => {
  const runtimes = Array.isArray(USAGE_SOURCE_RUNTIMES)
    ? USAGE_SOURCE_RUNTIMES
    : Object.keys(USAGE_SOURCE_RUNTIMES);

  test('registry is non-empty so the table check is meaningful', () => {
    expect(runtimes.length).toBeGreaterThanOrEqual(6);
  });

  test('every registered runtime has a row stating produced and read (AC-007-1)', () => {
    const rows = runtimeRows();
    for (const name of runtimes) {
      const row = rows[name];
      expect(row).toBeDefined();
      const [produced, cost] = row;
      expect(produced).toMatch(/\S/);
      expect(cost).toMatch(/^(Yes|No)/);
      expect(produced).toMatch(/^(Yes|No|Not verified|Time only)/);
    }
  });

  test('only Claude Code is stated as cost read; others are not read', () => {
    const rows = runtimeRows();
    expect(rows['Claude Code'][1]).toMatch(/^Yes/);
    for (const name of runtimes.filter(n => n !== 'Claude Code')) {
      expect(rows[name][1]).toMatch(/not read/);
    }
  });

  test('names worktrees and CLAUDE_CONFIG_DIR (AC-007-2)', () => {
    expect(GUIDE).toMatch(/worktree/i);
    expect(GUIDE).toContain('CLAUDE_CONFIG_DIR');
    expect(GUIDE).toContain('~/.claude');
  });

  test('has a Record locations section covering both', () => {
    const m = GUIDE.match(/### Record locations\n([\s\S]*?)(\n###? |$)/);
    expect(m).not.toBeNull();
    expect(m[1]).toMatch(/worktree/i);
    expect(m[1]).toContain('CLAUDE_CONFIG_DIR');
  });
});
