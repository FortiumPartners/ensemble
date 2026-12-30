'use strict';

/**
 * Lifecycle bundle check (#637, TRD-007; extended by TRD-008).
 *
 * Reads a generated runtime bundle, finds the files that carry lifecycle report instructions
 * (a Step 5b report call or a lifecycle mark command) and checks that the tooling those
 * instructions name is shipped in the same bundle.
 */

const fs = require('fs');
const path = require('path');

const INSTRUCTION_RE = /lifecycle-report-cli\.js|\$LIFECYCLE_CLI|LIFECYCLE_CLI\b|Step 5b|LIFECYCLE MARK FAILED|lifecycle report/;
const TEXT_EXT = new Set(['.md', '.json', '.yaml', '.yml', '.txt']);
const REQUIRED_TOOLING = ['lib/lifecycle-report-cli.js', 'lib/lifecycle-report.js', 'lib/lifecycle-usage-sources.js', 'lib/lifecycle-session-locations.js', 'config/lifecycle-report.json'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full, out); }
    else out.push(full);
  }
  return out;
}

/** Bundle files (relative paths) whose text carries lifecycle report or mark instructions. */
function findLifecycleInstructions(bundleRoot) {
  return walk(bundleRoot)
    .filter(f => TEXT_EXT.has(path.extname(f)) && !f.split(path.sep).includes('vendor'))
    .filter(f => INSTRUCTION_RE.test(fs.readFileSync(f, 'utf8')))
    .map(f => path.relative(bundleRoot, f));
}

/**
 * Resolution layouts, one per bundle kind, mirroring tool-path-resolution's order for the tier the
 * bundle serves: a Claude Code plugin keeps tooling at `packages/development/<req>`; Pi, Codex and
 * OpenCode bundles keep it under a `vendor/` directory. A tool counts as shipped when any layout of
 * the bundle finds it inside the same bundle root.
 */
const LAYOUTS = {
  plugin: rel => [`packages/development/${rel}`],
  vendor: rel => [`vendor/${rel}`],
};

/** Relative paths of the lifecycle tooling files found in the bundle under the given layouts. */
function findShippedTooling(bundleRoot, layouts = ['vendor']) {
  const shipped = new Set();
  const files = new Set(walk(bundleRoot).map(f => path.relative(bundleRoot, f).split(path.sep).join('/')));
  for (const req of REQUIRED_TOOLING) {
    for (const name of layouts) {
      for (const candidate of LAYOUTS[name](req)) {
        if (files.has(candidate) || [...files].some(f => f.endsWith(`/${candidate}`))) shipped.add(req);
      }
    }
  }
  return [...shipped];
}

/**
 * @param {string} name bundle name, used in the failure message
 * @param {string} bundleRoot
 * @param {{layouts?: string[], instructionRoot?: string}} [opts] layouts: resolution layouts of this
 *   bundle kind; instructionRoot: directory holding the instructions when it is a part of the bundle
 * @returns {{name: string, instructions: string[], missing: string[], ok: boolean, message: string}}
 * ok is true when there are no lifecycle instructions or every tool they need is shipped.
 */
function checkBundle(name, bundleRoot, opts = {}) {
  const layouts = opts.layouts || ['vendor'];
  const instructions = findLifecycleInstructions(opts.instructionRoot || bundleRoot);
  const shipped = new Set(findShippedTooling(bundleRoot, layouts));
  const missing = instructions.length ? REQUIRED_TOOLING.filter(r => !shipped.has(r)) : [];
  const message = missing.length
    ? `bundle '${name}' names lifecycle tooling it does not ship: ${missing.join(', ')}`
    : '';
  return { name, instructions, missing, ok: missing.length === 0, message };
}

module.exports = { checkBundle, findLifecycleInstructions, findShippedTooling, REQUIRED_TOOLING, LAYOUTS };
