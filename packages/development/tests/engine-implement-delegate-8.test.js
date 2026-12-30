'use strict';

const fs = require('fs');
const path = require('path');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, task, graphWithout, manifest, accept } = useDelegateFixture();

test('the lowest unfinished phase advances from live closed task state', () => {
  const m = manifest();
  for (const id of ['TRD-001', 'TRD-001-TEST', 'TRD-002', 'TRD-002-TEST']) fx.tracker.setStatus(task(id), 'closed');
  const later = task('TRD-003');
  graphWithout([later]);
  const out = accept(m);
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.details.current_phase).toBe(2);
});

test('a work-graph outage is unavailable, never an empty ready list', () => {
  const m = manifest();
  const config = path.join(fx.root, '.ensemble', 'toolchain.yaml');
  const original = fs.readFileSync(config, 'utf8');
  try {
    fs.writeFileSync(config, `${original}\nwork-graph: fixture-tracker\n`);
    const out = accept(m);
    expect(out.envelope.status).toBe('UNAVAILABLE');
    expect(out.envelope.error.code).toBe('WORK_GRAPH_UNREADABLE');
  } finally { fs.writeFileSync(config, original); }
});
