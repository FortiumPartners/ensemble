#!/usr/bin/env node
'use strict';

/**
 * Runs the shipped test-runner script for one framework: `node run-framework.js <framework> <runner args...>`.
 *
 * The adapter cannot name those scripts itself. In this repository they sit at
 * `packages/<framework>/skills/<framework>/`, in an installed plugin at `skills/<framework>/` beside this
 * adapter, and a script path in a manifest is resolved against the project, which has neither. This file
 * finds the script from its own location (`__dirname`, with symlinks resolved), runs it with the project as
 * the working directory, and passes its output and exit code straight through.
 *
 * A script that cannot be found, an unknown framework or a missing interpreter exits 2 with the reason on
 * stderr. The adapter tolerates exit codes 0 and 1 only (1 means a failing suite), so these surface as an
 * error that names the cause, not as output that fails to parse.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const FRAMEWORKS = {
  jest: { interpreter: 'node', script: 'run-test.js' },
  pytest: { interpreter: 'python3', script: 'run-test.py' },
  exunit: { interpreter: 'elixir', script: 'run-test.exs' },
  xunit: { interpreter: 'bash', script: 'run-test.sh' },
  rspec: { interpreter: 'ruby', script: 'run-test.rb' }
};

/** Where `<framework>/` can be: beside this adapter (installed plugin), or in its own package (repository). */
function candidateDirs(framework, adapterDir) {
  return [
    path.join(adapterDir, '..', framework),
    path.join(adapterDir, '..', '..', '..', framework, 'skills', framework)
  ];
}

function fail(message) {
  process.stderr.write(`test-runner adapter: ${message}\n`);
  return 2;
}

function main(argv, adapterDir = __dirname) {
  const [framework, ...rest] = argv;
  const spec = Object.prototype.hasOwnProperty.call(FRAMEWORKS, framework) ? FRAMEWORKS[framework] : undefined;
  if (!spec) return fail(`unknown framework '${framework}' (known: ${Object.keys(FRAMEWORKS).join(', ')})`);
  const candidates = candidateDirs(framework, adapterDir).map((dir) => path.join(dir, spec.script));
  const script = candidates.find((candidate) => fs.existsSync(candidate));
  if (!script) return fail(`the ${framework} runner ${spec.script} is not installed; looked in ${candidates.map((c) => path.resolve(c)).join(' and ')}`);
  const child = spawnSync(spec.interpreter, [script, ...rest], { stdio: 'inherit' });
  if (child.error) return fail(`could not run ${spec.interpreter} for the ${framework} runner: ${child.error.message}`);
  if (child.signal) return fail(`the ${framework} runner was stopped by ${child.signal}`);
  return child.status;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { main, candidateDirs, FRAMEWORKS };
