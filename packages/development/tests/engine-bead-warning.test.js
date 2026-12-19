'use strict';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawnSync: jest.fn() }));
const { spawnSync } = require('child_process');
const { runToolchain } = require('../lib/engine/cli-json');

test('nested successful CLI hook warnings reach engine stderr without changing JSON', () => {
  const json = { ok: true, data: { id: 'a' } };
  spawnSync.mockReturnValue({ status: 0, stdout: JSON.stringify(json),
    stderr: 'Ensemble bead hooks: audit failed\nother adapter diagnostic\n' });
  const stderr = { write: jest.fn() };
  const result = runToolchain({ projectRoot: process.cwd(), globals: {}, env: {}, stderr }, ['run', 'tracker.close', '--arg', 'id=a']);
  expect(result.json).toEqual(json);
  expect(result.exitCode).toBe(0);
  expect(stderr.write.mock.calls).toEqual([['Ensemble bead hooks: audit failed\n']]);
});

test('a broken warning stream cannot change a successful tracker envelope', () => {
  const json = { ok: true, data: { id: 'a' } };
  spawnSync.mockReturnValue({ status: 0, stdout: JSON.stringify(json), stderr: 'Ensemble bead hooks: warning\n' });
  const result = runToolchain({ projectRoot: process.cwd(), globals: {}, env: {}, stderr: { write() { throw new Error('closed'); } } }, ['run', 'tracker.close']);
  expect(result.json).toEqual(json);
});
