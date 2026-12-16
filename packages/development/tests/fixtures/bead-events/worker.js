'use strict';

const fs = require('fs');
const { runCapabilitySync } = require('../../../lib/toolchain/runner');
const { adapter, opts } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const result = runCapabilitySync(adapter, 'tracker.set-status', { id: 'a', status: 'in_progress' }, opts);
process.stdout.write(JSON.stringify(result));
