#!/usr/bin/env node
'use strict';

// A stand-in for jest, copied to node_modules/jest/bin/jest.js by the eval `setup` (node_modules/ is gitignored, so it stays out of the fixture commit and the reviewed range).
//
// The engine's completion review runs a baseline of the tests related to the change. With no `testCommand` it runs the repository's
// jest, as `node node_modules/jest/bin/jest.js --ci --runTestsByPath <files>`, and refuses when jest is not there. This fixture's
// tests use node:test, so this forwards the test files to it. Flags are dropped; only the files matter.
const { spawnSync } = require('child_process');

const files = process.argv.slice(2).filter((argument) => !argument.startsWith('-'));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status === null ? 1 : result.status);
