#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');
// Node 22/24 interpret a positional directory as a module, not a test-discovery root.
const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/slugify.test.js'], { encoding: 'utf8' });
if (result.error) throw result.error;
const output = `${result.stdout || ''}${result.stderr || ''}`;
if (process.argv[2] === 'text') process.stdout.write(output);
else {
  const count = name => Number(output.match(new RegExp('^# ' + name + ' (\\d+)', 'm'))?.[1] || 0);
  const total = count('tests');
  if (total === 0) { console.error(output); process.exit(2); }
  console.log(JSON.stringify({ success: result.status === 0, passed: count('pass'), failed: count('fail'), total,
    skipped: count('skipped'), duration: Number(output.match(/^# duration_ms ([0-9.]+)/m)?.[1] || 0),
    failures: result.status === 0 ? [] : [{ file: 'test/', test: output }],
  }));
}
process.exitCode = result.status === null ? 2 : result.status;
