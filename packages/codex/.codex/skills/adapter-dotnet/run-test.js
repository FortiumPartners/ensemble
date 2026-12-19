#!/usr/bin/env node
'use strict';

/**
 * .NET test runner for the `dotnet` toolchain adapter (test-runner + package-runner). Node, not
 * bash: on Windows a bare `bash` can resolve to WSL's, which cannot read a `C:/` script path.
 *
 * Usage: run-test.js [--file=<targets>] [--filter=<expr>] [--coverage] [--script=<name>]
 *
 *   --file      "." (the default) runs the whole suite. Otherwise one .csproj/.sln/.slnx/directory,
 *               or space-separated *.cs files: each runs through its owning .csproj, filtered to
 *               the class named after the file (through the solution when they span projects).
 *   --filter    `dotnet test --filter` expression (overrides any derived filter)
 *   --coverage  Collect coverage
 *   --script    package-runner.run-script's script name; only `test` is supported
 *
 * Repository git config (shared by every worktree):
 *   ensemble.dotnet.solution      solution for whole-suite and multi-project runs, e.g. src/App.slnx
 *                                 (also what selects this adapter by detection)
 *   ensemble.dotnet.suite-filter  optional filter for whole-suite runs, e.g. TestCategory!=Integration
 *
 * Microsoft.Testing.Platform (global.json "test": {"runner": "Microsoft.Testing.Platform"}) uses
 * --project/--solution and --report-trx; otherwise VSTest syntax (positional target, --logger trx).
 *
 * Prints one JSON object: {success, passed, failed, skipped, total, duration, failures[]}, or
 * {success:false, error, ...} when nothing could be run. Exits 0 only when success is true.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

class RunError extends Error {}

function parseArgs(argv) {
  const opts = { file: '.', filter: '', coverage: false, script: '' };
  for (const arg of argv) {
    const match = /^--(file|filter|script)=([\s\S]*)$/.exec(arg);
    if (match) opts[match[1]] = match[2];
    else if (arg === '--coverage') opts.coverage = true;
  }
  return opts;
}

function gitConfig(key, cwd) {
  const result = spawnSync('git', ['config', '--get', key], { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

function owningProject(file) {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    const project = fs.readdirSync(dir).filter((name) => name.endsWith('.csproj')).sort()[0];
    if (project) return path.join(dir, project);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Decide what `dotnet test` runs: `{target, filter}`.
 *
 * @param {{file: string, filter: string}} opts
 * @param {{solution: string, suiteFilter: string}} config the git config values ('' when unset)
 */
function resolveTarget(opts, config) {
  const files = opts.file.split(/\s+/).filter(Boolean);
  if (files.length === 0 || (files.length === 1 && files[0] === '.')) {
    return { target: config.solution || '.', filter: opts.filter || config.suiteFilter };
  }

  const projects = new Set();
  const classFilters = [];
  for (const file of files) {
    if (!fs.existsSync(file)) throw new RunError(`Test target not found: ${file}`);
    if (file.endsWith('.cs')) {
      const project = owningProject(file);
      if (!project) throw new RunError(`No .csproj found above the test file: ${file}`);
      projects.add(fs.realpathSync(project));
      classFilters.push(`FullyQualifiedName~${path.basename(file, '.cs')}`);
    } else {
      projects.add(fs.realpathSync(file));
    }
  }

  let target;
  if (projects.size === 1) {
    target = [...projects][0];
  } else if (config.solution) {
    target = config.solution;
  } else {
    throw new RunError('Targets span several projects; set git config ensemble.dotnet.solution');
  }
  return { target, filter: opts.filter || classFilters.join('|') };
}

function dotnetArgs({ target, filter }, { mtp, coverage, resultsDir }) {
  let args;
  if (mtp) {
    args = ['test', /\.slnx?$/.test(target) ? '--solution' : '--project', target];
    // Exit 8 = a project ran zero tests, expected when a class filter targets another project.
    // A run where nothing ran at all still fails (success requires total > 0).
    args.push('--report-trx', '--results-directory', resultsDir, '--ignore-exit-code', '8');
    if (coverage) args.push('--coverage');
  } else {
    args = ['test', target, '--logger', 'trx', '--results-directory', resultsDir];
    if (coverage) args.push('--collect:XPlat Code Coverage');
  }
  if (filter) args.push('--filter', filter);
  return args;
}

function decode(text) {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#xD;/g, '').replace(/&#xA;/g, '\n').replace(/&amp;/g, '&');
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]) : null;
}

/** Sum TRX reports into the test-runner result shape (without `success`). */
function parseTrx(xmlDocuments) {
  let passed = 0, failed = 0, skipped = 0, total = 0, duration = 0;
  const failures = [];
  for (const xml of xmlDocuments) {
    const counters = /<Counters\b[^>]*>/.exec(xml);
    if (counters) {
      total += Number(attr(counters[0], 'total'));
      passed += Number(attr(counters[0], 'passed'));
      failed += Number(attr(counters[0], 'failed'));
    }
    const times = /<Times\b[^>]*>/.exec(xml);
    if (times) {
      const ms = Date.parse(attr(times[0], 'finish')) - Date.parse(attr(times[0], 'start'));
      if (!Number.isNaN(ms)) duration += ms / 1000;
    }
    for (const result of xml.match(/<UnitTestResult\b[\s\S]*?(?:\/>|<\/UnitTestResult>)/g) || []) {
      const outcome = attr(result, 'outcome');
      if (outcome === 'NotExecuted') skipped += 1;
      if (outcome !== 'Failed') continue;
      const message = /<Message>([\s\S]*?)<\/Message>/.exec(result);
      const stack = /<StackTrace>([\s\S]*?)<\/StackTrace>/.exec(result);
      const location = stack ? /in (.+):line (\d+)/.exec(decode(stack[1])) : null;
      failures.push({
        test: attr(result, 'testName'),
        error: message ? decode(message[1]).trim() : 'Test failed',
        file: location ? location[1] : null,
        line: location ? Number(location[2]) : null
      });
    }
  }
  return { passed, failed, skipped, total, duration: Math.round(duration * 1000) / 1000, failures };
}

function trxFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return trxFiles(full);
    return entry.name.endsWith('.trx') ? [full] : [];
  });
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.script && opts.script !== 'test') {
    throw new RunError(`package-runner.run-script: only script=test is supported by the dotnet adapter (got '${opts.script}')`);
  }
  const cwd = process.cwd();
  const plan = resolveTarget(opts, {
    solution: gitConfig('ensemble.dotnet.solution', cwd),
    suiteFilter: gitConfig('ensemble.dotnet.suite-filter', cwd)
  });
  if (!fs.existsSync(plan.target)) throw new RunError(`Test target not found: ${plan.target}`);

  let globalJson = '';
  try {
    globalJson = fs.readFileSync(path.join(cwd, 'global.json'), 'utf8');
  } catch {
    // no global.json: VSTest
  }

  const resultsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-dotnet-'));
  try {
    const args = dotnetArgs(plan, {
      mtp: globalJson.includes('Microsoft.Testing.Platform'),
      coverage: opts.coverage,
      resultsDir
    });
    const run = spawnSync('dotnet', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (run.error) throw new RunError(`could not run dotnet: ${run.error.message}`);

    const reports = trxFiles(resultsDir);
    if (reports.length === 0) {
      const output = `${run.stdout || ''}${run.stderr || ''}`.trimEnd().split('\n').slice(-40).join('\n');
      return { success: false, error: 'dotnet test produced no results (build or restore failed?)', output };
    }
    const summary = parseTrx(reports.map((file) => fs.readFileSync(file, 'utf8')));
    return { success: summary.failed === 0 && summary.total > 0 && run.status === 0, ...summary };
  } finally {
    fs.rmSync(resultsDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  let result;
  try {
    result = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    result = { success: false, error: error.message };
  }
  console.log(JSON.stringify(result));
  // On failure the runner reports stderr, not stdout, so the full-suite gate shows this.
  if (!result.success) process.stderr.write(`${failureSummary(result)}\n`);
  process.exitCode = result.success ? 0 : 1;
}

function failureSummary(result) {
  if (result.error) return result.output ? `${result.error}\n${result.output}` : result.error;
  const lines = result.failures.slice(0, 20).map((f) => `- ${f.test}: ${String(f.error).split('\n')[0]}`);
  const head = result.total === 0 ? 'no tests ran' : `${result.failed} of ${result.total} tests failed`;
  return [head, ...lines].join('\n');
}

module.exports = { parseArgs, resolveTarget, dotnetArgs, parseTrx, failureSummary };
