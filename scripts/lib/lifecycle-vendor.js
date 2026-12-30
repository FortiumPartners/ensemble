/**
 * Lifecycle Tooling Vendor (#637, TRD-006)
 *
 * Copies the lifecycle report tooling into a generator's vendor tree, beside the toolchain it
 * already vendors, so a Codex bundle's skills can run `$LIFECYCLE_CLI` instead of printing a
 * failure caused by missing tooling:
 *
 *   <vendorRoot>/lib/lifecycle-report-cli.js
 *   <vendorRoot>/lib/lifecycle-report.js
 *   <vendorRoot>/lib/lifecycle-usage-sources.js
 *   <vendorRoot>/lib/lifecycle-session-locations.js
 *   <vendorRoot>/config/lifecycle-report.json   (lifecycle-report.js reads ../config relative to lib/)
 *
 * @module scripts/lib/lifecycle-vendor
 */

'use strict';

const fs = require('fs');
const path = require('path');

const LIFECYCLE_LIB_FILES = ['lifecycle-report-cli.js', 'lifecycle-report.js', 'lifecycle-usage-sources.js', 'lifecycle-session-locations.js'];
const LIFECYCLE_CONFIG_FILE = 'lifecycle-report.json';
// The run lookup that gives Plan time spawns run-index-cli.js beside lifecycle-report.js, so its files go along (paths under lib/).
const LIFECYCLE_RUN_INDEX_FILES = ['run-index-cli.js', 'run-index-cli-core.js', 'run-index/new-feature/run-index.js', 'run-index/new-feature/types.js'];

function copyEnsured(src, dest, dryRun) {
  if (!dryRun) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return dest;
}

/**
 * @param {{sourceRoot: string, vendorRoot: string, dryRun?: boolean}} opts
 * @returns {{files: string[]}} every path written (or that would be written, in dry-run)
 */
function vendorLifecycleTooling({ sourceRoot, vendorRoot, dryRun = false }) {
  const files = [];
  for (const name of LIFECYCLE_LIB_FILES) {
    const src = path.join(sourceRoot, 'packages', 'development', 'lib', name);
    if (!fs.existsSync(src)) throw new Error(`lifecycle vendor: missing source ${src}`);
    files.push(copyEnsured(src, path.join(vendorRoot, 'lib', name), dryRun));
  }
  for (const rel of LIFECYCLE_RUN_INDEX_FILES) {
    const src = path.join(sourceRoot, 'packages', 'development', 'lib', ...rel.split('/'));
    if (!fs.existsSync(src)) throw new Error(`lifecycle vendor: missing source ${src}`);
    files.push(copyEnsured(src, path.join(vendorRoot, 'lib', ...rel.split('/')), dryRun));
  }
  const cfg = path.join(sourceRoot, 'packages', 'development', 'config', LIFECYCLE_CONFIG_FILE);
  if (!fs.existsSync(cfg)) throw new Error(`lifecycle vendor: missing source ${cfg}`);
  files.push(copyEnsured(cfg, path.join(vendorRoot, 'config', LIFECYCLE_CONFIG_FILE), dryRun));
  return { files };
}

module.exports = { vendorLifecycleTooling, LIFECYCLE_LIB_FILES, LIFECYCLE_RUN_INDEX_FILES, LIFECYCLE_CONFIG_FILE };
