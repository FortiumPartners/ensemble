'use strict';

/**
 * A large `tracker.list` result reaches a PIPED reader whole (engine verify blocker, TRD-2026-d571763f).
 *
 * `toolchain-cli.js` used to end with `process.exit(code)` right after `process.stdout.write(json)`.
 * Node writes to a pipe asynchronously, so anything past the pipe buffer was discarded: the engine's
 * `runJsonCli` read 131072 bytes of a 5 MB envelope, failed to parse it and reported
 * TRACKER_UNREADABLE. The tests drive the real entry point as a subprocess with stdout piped, which is
 * how the engine reads it; a redirect to a file hides the defect because files are written synchronously.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { runJsonCli } = require('../lib/engine/cli-json');
const { initRepo, makeRepo } = require('./helpers/engine-repo');
const { createTrackerStub } = require('./fixtures/engine/tracker-stub');

jest.setTimeout(120000);

const CLI = path.join(__dirname, '..', 'lib', 'toolchain-cli.js');
const ROWS = 40;
const ROW_BYTES = 150 * 1024;
const PIPE_BUFFER = 131072;

function bigTracker() {
  const fx = makeRepo({ files: { 'README.md': 'x\n' }, init: false });
  const issues = Array.from({ length: ROWS }, (_, i) => ({
    id: `br-big${i}`,
    title: `[big] row ${i}`,
    description: `${i}:`.padEnd(ROW_BYTES, 'x'),
    issue_type: 'task',
  }));
  fx.tracker = createTrackerStub(fx.root, { issues });
  initRepo(fx, {});
  return fx;
}

const ARGS = ['run', 'tracker.list', '--json', '--non-interactive'];

describe('the toolchain CLI writes its whole result to a pipe', () => {
  test('a multi-megabyte tracker.list parses, with every row, and the exit code is kept', () => {
    const fx = bigTracker();
    const piped = runJsonCli(CLI, ARGS, { cwd: fx.root, env: fx.env });
    expect(piped.exitCode).toBe(0);
    expect(piped.json).not.toBeNull();
    expect(JSON.stringify(piped.json).length).toBeGreaterThan(ROWS * ROW_BYTES);
    // The adapter's own answer rides in `data` as the text it printed.
    expect(JSON.parse(piped.json.data).issues).toHaveLength(ROWS);
  });

  test('piped and file-redirected output are byte-identical, and larger than the old truncation point', () => {
    const fx = bigTracker();
    const piped = spawnSync(process.execPath, [CLI, ...ARGS], {
      cwd: fx.root, env: fx.env, maxBuffer: 64 * 1024 * 1024,
    });
    const file = path.join(`${fx.root}-tracker`, 'redirect.out');
    const fd = fs.openSync(file, 'w');
    const redirected = spawnSync(process.execPath, [CLI, ...ARGS], { cwd: fx.root, env: fx.env, stdio: ['ignore', fd, 'pipe'] });
    fs.closeSync(fd);
    expect(piped.status).toBe(0);
    expect(redirected.status).toBe(0);
    expect(piped.stdout.length).toBeGreaterThan(PIPE_BUFFER * 10);
    expect(piped.stdout.equals(fs.readFileSync(file))).toBe(true);
  });

  test('a refusal keeps its non-zero exit code and its whole envelope on the pipe', () => {
    const fx = bigTracker();
    const out = spawnSync(process.execPath, [CLI, 'run', 'tracker.no-such-capability', '--json', '--non-interactive'], {
      cwd: fx.root, env: fx.env, encoding: 'utf8',
    });
    expect(out.status).not.toBe(0);
    expect(() => JSON.parse(out.stdout)).not.toThrow();
  });
});
