'use strict';
// Issue 545: `main().then((code) => process.exit(code))` discarded whatever was still buffered
// when stdout is a pipe, so a JSON answer over the 64 KiB pipe buffer reached the reader cut off.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', 'lib', 'review-run-cli.js');
const SIZE = 300000;

let dir;
let preload;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.homedir(), '.omp-review-run-cli-545-'));
  preload = path.join(dir, 'pad.js');
  // Makes the one JSON line the CLI prints large, as a review with many findings does.
  fs.writeFileSync(preload, `const real = JSON.stringify;\nJSON.stringify = function (value, ...rest) {\n  const text = real.call(this, value, ...rest);\n  return value && value.ok === false && value.reason ? real.call(this, { ...value, pad: 'x'.repeat(${SIZE}) }) : text;\n};\n`);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// spawnSync reads the pipe like the engine does (cli-json.js).
function run() {
  const r = spawnSync(process.execPath, ['--require', preload, CLI, 'prepare'], { input: '{}', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, stdout: r.stdout };
}

test('a JSON answer larger than the pipe buffer reaches the reader whole, with the exit code kept', () => {
  const r = run();
  expect(r.code).toBe(1);
  expect(r.stdout.length).toBeGreaterThan(SIZE);
  expect(() => JSON.parse(r.stdout)).not.toThrow();
});
