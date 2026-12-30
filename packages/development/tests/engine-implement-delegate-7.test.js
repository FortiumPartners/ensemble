'use strict';

const fs = require('fs');
const path = require('path');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, task, graphWithout, manifest, accept } = useDelegateFixture();

test('a current-phase task absent from ready and plan refuses with the phase', () => {
  const m = manifest();
  const id = task('TRD-001');
  graphWithout([id]);
  const out = accept(m);
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('EXECUTION_BLOCKED');
  expect(out.envelope.error.message).toContain('current-phase 1');
  expect(out.envelope.error.details.tasks).toContain('TRD-001');
});

test('a present but unclosed task requests one retry, then refuses another', () => {
  graphWithout();
  const out = accept(manifest());
  expect(out.envelope.status).toBe('NEEDS_AGENT');
  const agent = out.envelope.data.agents[0];
  expect(agent.step).toBe('builder-wave--wave-retry');
  const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agent.briefPath), 'utf8'));
  expect(brief.delegation.retry).toBe(1);
  const again = accept({ agent, brief });
  expect(again.envelope.status).toBe('REFUSED');
  expect(again.envelope.error.code).toBe('WAVE_RETRY_EXHAUSTED');
});

test('later-phase blockers and static traceability do not refuse the current phase', () => {
  const m = manifest();
  const later = task('TRD-003');
  graphWithout([later]);
  const out = accept(m);
  expect(out.envelope.status).toBe('NEEDS_AGENT');
});
