'use strict';

const fs = require('fs');
const path = require('path');
const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { fx, buildCommit, graphWithout, manifest, accept } = useDelegateFixture();

test('a non-zero committing wave still reaches the Debug Loop', () => {
  const m = manifest();
  buildCommit();
  const out = accept(m, { exit_code: 2, output: 'failed after checkpoint' });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('BUILDER_FAILED');
  expect(out.envelope.error.details.DEBUG_LOOP[0].output).toBe('failed after checkpoint');
});

test('a blocked committing wave can retry from its verified ending head', () => {
  const m = manifest();
  const endingHead = buildCommit();
  graphWithout();
  const out = accept(m);
  expect(out.envelope.status).toBe('NEEDS_AGENT');
  const agent = out.envelope.data.agents[0];
  const brief = JSON.parse(fs.readFileSync(path.join(fx.root, agent.briefPath), 'utf8'));
  expect(brief.head).toBe(endingHead);
  expect(brief.delegation.retry).toBe(1);
});

test('done with open tasks cannot be accepted', () => {
  const m = manifest();
  buildCommit();
  const out = accept(m, { status: 'done', terminal_state: 'complete' });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('PRECONDITION_NOT_MET');
});
