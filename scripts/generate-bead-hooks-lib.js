#!/usr/bin/env node
'use strict';

// The installed CJS development plugin uses the same lifecycle code and Pi evaluator as TS hosts.
const fs = require('fs');
const path = require('path');
const { build } = require('./generate-run-index-lib');
const root = path.join(__dirname, '..');
const OUT_DIR = path.join(root, 'packages/development/lib/bead-hooks-runtime');

function expected() {
  return build({
    srcDir: path.join(root, 'packages'),
    entrySources: ['agent-core/src/lifecycle-hooks/index.ts', 'pi-extension/src/lifecycle/prompt-evaluator.ts'],
    headerForSource: rel => `// DO NOT EDIT - generated from packages/${rel} by scripts/generate-bead-hooks-lib.js\n`,
    compilerOptions: {
      baseUrl: path.join(root, 'packages'),
      paths: { '@sunstone-partners/ensemble-agent-core': ['agent-core/src/lifecycle-hooks/index.ts'] },
    },
  });
}

function filesAt(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const rel = prefix + entry.name;
    return entry.isDirectory() ? filesAt(path.join(dir, entry.name), `${rel}/`) : [rel];
  });
}

function check({ outDir = OUT_DIR } = {}) {
  const files = expected();
  const problems = [];
  for (const [rel, text] of files) {
    const file = path.join(outDir, rel);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) problems.push(rel);
  }
  for (const rel of filesAt(outDir)) if (!files.has(rel)) problems.push(rel);
  return problems;
}

function generate() {
  const files = expected();
  for (const [rel, text] of files) {
    const file = path.join(OUT_DIR, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const rel of filesAt(OUT_DIR)) if (!files.has(rel)) fs.rmSync(path.join(OUT_DIR, rel));
}

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const problems = check();
    if (problems.length) {
      console.error(`Bead hook runtime differs from TS sources: ${problems.join(', ')}; run npm run generate`);
      process.exitCode = 1;
    } else console.log('Bead hook runtime matches lifecycle sources');
  } else {
    generate();
    console.log('Generated CJS bead hook runtime from agent-core and Pi evaluator sources');
  }
}

module.exports = { check, generate, OUT_DIR };
