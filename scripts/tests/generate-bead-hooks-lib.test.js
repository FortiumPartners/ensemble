'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { check, OUT_DIR } = require('../generate-bead-hooks-lib');

test('generated runtime matches both authoritative TS sources and detects modified, missing and stray files', () => {
  expect(check()).toEqual([]);
  const scratch = path.join(os.homedir(), '.omp/factory');
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'bead-generation-test-'));
  try {
    fs.cpSync(OUT_DIR, dir, { recursive: true });
    const payload = 'agent-core/src/lifecycle-hooks/payload.js';
    const evaluator = 'pi-extension/src/lifecycle/prompt-evaluator.js';
    expect(fs.readFileSync(path.join(dir, payload), 'utf8').split('\n')[0]).toMatch(/^\/\/ DO NOT EDIT - generated from packages\/agent-core\/src\/lifecycle-hooks\/payload.ts/);
    fs.appendFileSync(path.join(dir, payload), '// drift\n');
    fs.rmSync(path.join(dir, evaluator));
    fs.writeFileSync(path.join(dir, 'stray.js'), '');
    expect(check({ outDir: dir }).sort()).toEqual([payload, evaluator, 'stray.js'].sort());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
