'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, shared, delegate, task, TRD } = useDelegateFixture();

test('lists unresolved root reference entries', () => {
  fx.tracker.setDescription(shared.epic, '## References\n- TRD: docs/TRD/missing.md\n');
  const out = delegate();
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.details.missing.length).toBeGreaterThan(0);
  for (const missing of out.envelope.error.details.missing) expect(out.envelope.error.message).toContain(missing);
});

test('resolves present task reference blocks and lists every invalid entry before dispatch', () => {
  const first = task('TRD-001');
  const later = task('TRD-003');
  fx.tracker.setDescription(first, `## References\nTRD: ${TRD}\nTRD Task: ${TRD}#trd-999\nPRD: docs/PRD/missing.md\n`);
  fx.tracker.setDescription(later, '## References\nTRD: docs/TRD/missing.md\n');
  const out = delegate();
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.details.missing).toEqual(expect.arrayContaining([
    `${first}: TRD task trd-999 not found in ${TRD}`,
    `${first}: PRD file docs/PRD/missing.md cannot be read: ENOENT`,
    `${later}: TRD file docs/TRD/missing.md cannot be read: ENOENT`,
  ]));
  for (const missing of out.envelope.error.details.missing) expect(out.envelope.error.message).toContain(missing);
  expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'briefs'))).toBe(false);
});

test('an unavailable tracker.show is not reported as missing references', () => {
  const adapter = yaml.load(shared.trackerAdapter);
  delete adapter.capabilities['tracker.show'];
  fs.writeFileSync(path.join(fx.tracker.adapterDir, 'adapter.yaml'), yaml.dump(adapter));
  const out = delegate();
  expect(out.envelope.status).toBe('UNAVAILABLE');
  expect(out.envelope.error.code).toBe('REFERENCES_UNREADABLE');
  expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'briefs'))).toBe(false);
});
