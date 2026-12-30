#!/usr/bin/env node
'use strict';

const path = require('path');
const { checkTiers } = require('./lib/test-tiers');

const problems = checkTiers(path.join(__dirname, '..'));
if (problems.length) {
  console.error(`test tiers: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('test tiers: every test file is in exactly one tier');
