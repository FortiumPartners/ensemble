'use strict';

const { useDelegateFixture } = require('./helpers/engine-delegate-fixture');

const { git, buildCommit, manifest, accept } = useDelegateFixture();

test('a committing wave cannot replace its immutable dispatch head', () => {
  const m = manifest();
  const endingHead = buildCommit();
  const out = accept(m, { head: endingHead });
  expect(out.envelope.status).toBe('REFUSED');
  expect(out.envelope.error.code).toBe('STALE_RESULT');
});

test.each(['unrelated', 'rewritten'])('%s history cannot be accepted as builder completion', mode => {
  buildCommit();
  const m = manifest();
  const branch = git(['branch', '--show-current']);
  const parents = mode === 'rewritten' ? ['-p', git(['rev-parse', `${m.brief.head}^`])] : [];
  const other = git(['commit-tree', `${m.brief.head}^{tree}`, ...parents, '-m', mode]);
  try {
    git(['switch', '--detach', other]);
    const out = accept(m);
    expect(out.envelope.status).toBe('REFUSED');
    expect(out.envelope.error.code).toBe('STALE_RESULT');
    expect(out.envelope.error.message).toContain('ancestor');
  } finally {
    git(['switch', branch]);
  }
});
