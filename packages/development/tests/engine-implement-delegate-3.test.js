'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, shared, delegate, task, manifest, accept } = useDelegateFixture();

test('the tracker.show allowlist refusal is returned unchanged', () => {
  const adapter = yaml.load(shared.trackerAdapter);
  adapter.allowlist[0].sub = adapter.allowlist[0].sub.filter(sub => sub !== 'show');
  fs.writeFileSync(path.join(fx.tracker.adapterDir, 'adapter.yaml'), yaml.dump(adapter));
  const out = delegate();
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('NOT_ALLOWED');
  expect(out.envelope.error.message).not.toContain('missing ## References');
  expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'briefs'))).toBe(false);
});

test('a non-zero exit is a Debug Loop refusal and records no accepted result', () => {
  const m = manifest();
  const out = accept(m, { exit_code: 2, output: 'compiler failed' });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.message).toContain('Debug Loop');
  expect(out.envelope.error.details.DEBUG_LOOP[0]).toMatchObject({ exit_code: 2, output: 'compiler failed' });
  expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'engine', 'r1', 'accepted'))).toBe(false);
});

test('zero exit records the summary after the tracker proves tasks closed', () => {
  const m = manifest();
  for (const id of m.brief.beads) fx.tracker.setStatus(id, 'closed');
  const counts = { closed: m.brief.beads.length, open: 0, total: m.brief.beads.length };
  const out = accept(m, { status: 'done', terminal_state: 'complete', bead_counts: counts, last_task_closed: task('TRD-003') });
  expect(out.envelope.status).toBe('OK');
  const record = JSON.parse(fs.readFileSync(path.join(fx.root, out.envelope.data.RECORD_PATH), 'utf8'));
  expect(record.result).toMatchObject({ bead_counts: counts, branch_state: 'feature branch, clean', last_task_closed: task('TRD-003') });
});
