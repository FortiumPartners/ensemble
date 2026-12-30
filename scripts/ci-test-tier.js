#!/usr/bin/env node
'use strict';

/**
 * Prints the test tier this environment would use, `fast` or `full`, on stdout (the reason goes to stderr).
 * Same decision jest makes (scripts/lib/test-tiers.js resolveTier); useful for a human or a log line.
 */

const path = require('path');
const { resolveTier } = require('./lib/test-tiers');

const r = resolveTier(process.env, path.join(__dirname, '..'));
process.stderr.write(`test tier: ${r.tier} (${r.reason})\n`);
process.stdout.write(`${r.tier}\n`);
