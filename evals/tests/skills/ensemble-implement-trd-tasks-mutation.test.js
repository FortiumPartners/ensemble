'use strict';

const { probePair } = require('../ensemble-engine-runner');

jest.setTimeout(600000);

test.each([
  ['gate', 'REFUSED', 'TESTS_FAILED'],
  ['close', 'REFUSED', 'OPEN_BEADS'],
  ['accept', 'INVALID_INPUT', 'SCHEMA_VIOLATION'],
  ['precondition', 'REFUSED', 'NOT_SCAFFOLDED'],
])('%s mutation makes the entry-point eval fail while its unpatched control passes', (name, status, code) => {
  const evidence = probePair(name);
  expect(evidence.control).toMatchObject({ pass: true, status, code });
  // A broken preload or a crash cannot count as killing a mutation: observe the unsafe success.
  expect(evidence.mutant).toMatchObject({ pass: false, status: 'OK', exitCode: 0 });
  expect(evidence.mutant.detail).toContain('observed OK');
  expect(evidence.applied.length).toBeGreaterThan(0);
  expect(evidence.applied.every(entry => entry.filename.includes('/lib/engine/'))).toBe(true);
  expect(evidence.trace.filter(call => call.entry === 'ensemble').length).toBeGreaterThan(1);
});
