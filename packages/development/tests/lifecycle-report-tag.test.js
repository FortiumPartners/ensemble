'use strict';

/** TRD-001-TEST: tag derivation, pair check and validation. Pure functions; synthetic paths only. */

const path = require('path');
const lr = require('../lib/lifecycle-report');

describe('deriveTag', () => {
  test('shared stem -> tag equals the stem', () => {
    const r = lr.deriveTag('docs/PRD/PRD-2026-a3e62a03-x.md', 'docs/TRD/TRD-2026-a3e62a03-x.md');
    expect(r).toMatchObject({ ok: true, tag: '2026-a3e62a03-x' });
  });

  test('prd reference read from the TRD text drives the same tag', () => {
    const trdText = '---\nprd_reference: docs/PRD/PRD-2026-a3e62a03-lifecycle-time-cost-report.md\n---\n';
    const prd = lr.prdReferenceFromTrd(trdText);
    expect(prd).toBe('docs/PRD/PRD-2026-a3e62a03-lifecycle-time-cost-report.md');
    expect(lr.deriveTag(prd, 'docs/TRD/TRD-2026-a3e62a03-lifecycle-time-cost-report.md').tag)
      .toBe('2026-a3e62a03-lifecycle-time-cost-report');
  });

  test('mismatch -> TAG_MISMATCH naming both stems, nothing written', () => {
    {
      const r = lr.deriveTag('docs/PRD/PRD-2026-a3e62a03-x.md', 'docs/TRD/TRD-2026-b4f73b14-y.md');
      expect(r.ok).toBe(false);
      expect(r.code).toBe('TAG_MISMATCH');
      expect(r.message).toContain('2026-a3e62a03-x');
      expect(r.message).toContain('2026-b4f73b14-y');
      expect(r.reportPath).toBeUndefined();
    }
  });

  test('paths without a valid stem are INVALID_INPUT', () => {
    expect(lr.deriveTag('docs/PRD/notes.md', 'docs/TRD/TRD-2026-a3e62a03-x.md').code).toBe('INVALID_INPUT');
    expect(lr.deriveTag(undefined, undefined).code).toBe('INVALID_INPUT');
    expect(lr.deriveTag('docs/TRD/TRD-2026-a3e62a03-x.md', 'docs/TRD/TRD-2026-a3e62a03-x.md').code).toBe('INVALID_INPUT');
  });
});

describe('validation', () => {
  test.each(['../x', '2026-a3e62a03-../../etc', '2026-a3e62a03-x/y', '2026-A3E62A03-x', '', 'abc', '2026-a3e62a03-', '2026-a3e62a03--'])(
    'tag %p is refused, and no path is built', (tag) => {
      expect(lr.validateTag(tag).ok).toBe(false);
      expect(lr.reportPathFor('/root', tag).ok).toBe(false);
    });

  test('tag containing ../ is refused with INVALID_INPUT', () => {
    expect(lr.validateTag('2026-a3e62a03-../x')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });

  test('valid tag builds a path under docs/reports', () => {
    const r = lr.reportPathFor('/root', '2026-a3e62a03-x');
    expect(r).toEqual({ ok: true, reportPath: path.join('/root', 'docs', 'reports', '2026-a3e62a03-x-lifecycle-report.md') });
  });

  test.each(['a/b', '../x', 'a b', 'x'.repeat(65), '..', '.', 'a;b', 'a\nb'])('ref %p is refused', (ref) => {
    expect(lr.validateRef(ref)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });

  test.each(['TRD-001', 'br-slkbs', 'a.b_c-1', 'x'.repeat(64)])('ref %p is accepted', (ref) => {
    expect(lr.validateRef(ref).ok).toBe(true);
  });

  test('ref is optional', () => {
    expect(lr.validateRef(undefined).ok).toBe(true);
  });
});
