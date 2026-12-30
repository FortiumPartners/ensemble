'use strict';

const fs = require('fs');
const path = require('path');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, task, buildCommit, manifest, accept } = useDelegateFixture();

test('a committing builder wave binds its ending head and records closed tasks', () => {
  const m = manifest();
  const endingHead = buildCommit();
  for (const id of m.brief.beads) fx.tracker.setStatus(id, 'closed');
  const counts = { closed: m.brief.beads.length, open: 0, total: m.brief.beads.length };
  const out = accept(m, { status: 'done', terminal_state: 'complete', bead_counts: counts, last_task_closed: task('TRD-003') });
  expect(out.envelope.status).toBe('OK');
  const record = JSON.parse(fs.readFileSync(path.join(fx.root, out.envelope.data.RECORD_PATH), 'utf8'));
  expect(record).toMatchObject({ head: endingHead, result: {
    head: m.brief.head, ending_head: endingHead, bead_counts: counts, last_task_closed: task('TRD-003'),
  } });
});

test('a delegated summary requires an explicit ending head', () => {
  const out = accept(manifest(), { ending_head: undefined });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('BUILDER_SUMMARY_MISSING');
});

test('a committing wave with an ending head different from live HEAD is stale', () => {
  const m = manifest();
  buildCommit();
  const out = accept(m, { ending_head: m.brief.head });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('STALE_RESULT');
});
