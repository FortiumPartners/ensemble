#!/usr/bin/env node
'use strict';

/**
 * Fails when the checked-in Pi output is not exactly what the Pi generator
 * produces from the sources (a hand edit, or sources changed without
 * regenerating).
 *
 * How: snapshot every non-ignored file under packages/, run the Pi generator
 * (build + `node dist/index.js`, no version bump), compare, then restore the
 * snapshot so the check never leaves the working tree changed.
 *
 * Wired into `npm run generate:validate`.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function listFiles() {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'packages'],
    { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }
  ).toString('utf-8');
  return out.split('\0').filter(Boolean);
}

function snapshot() {
  const map = new Map();
  for (const rel of listFiles()) {
    const abs = path.join(ROOT, rel);
    try {
      if (fs.lstatSync(abs).isFile()) map.set(rel, fs.readFileSync(abs));
    } catch {
      /* deleted-but-tracked file: absent from the snapshot */
    }
  }
  return map;
}

function restore(before, after) {
  for (const rel of after.keys()) {
    if (!before.has(rel)) fs.rmSync(path.join(ROOT, rel), { force: true });
  }
  for (const [rel, buf] of before) {
    const abs = path.join(ROOT, rel);
    if (!after.has(rel) || !after.get(rel).equals(buf)) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    }
  }
}

function main() {
  const before = snapshot();
  let after;
  try {
    execFileSync('npm', ['run', 'generate', '--workspace=packages/pi', '--silent'], {
      cwd: ROOT,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    after = snapshot();
  } finally {
    // Restore even if generation failed part-way.
    restore(before, snapshot());
  }

  const drift = [];
  for (const [rel, buf] of before) {
    if (!after.has(rel)) drift.push(`${rel} (would be removed by generation)`);
    else if (!after.get(rel).equals(buf)) drift.push(`${rel} (differs from generated output)`);
  }
  for (const rel of after.keys()) {
    if (!before.has(rel)) drift.push(`${rel} (missing; generation would create it)`);
  }

  if (drift.length > 0) {
    process.stderr.write('Pi generated output is out of date or hand-edited:\n');
    for (const d of drift.sort()) process.stderr.write(`  ${d}\n`);
    process.stderr.write('Run `npm run generate:pi` and commit the result.\n');
    process.exit(1);
  }
  process.stdout.write(`Pi generated output matches a fresh build (${before.size} files checked)\n`);
}

main();
