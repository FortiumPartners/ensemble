'use strict';

/**
 * The opt-in `dotnet` adapter and the two runner changes it needs:
 *   - `${ADAPTER_DIR}`: an adapter can run a script it ships (`runner.js#expandAdapterDir`),
 *     because script arguments are otherwise resolved against the project root.
 *   - win32 env names match case-insensitively (`runner.js#buildChildEnv`): PowerShell passes
 *     `Path`/`SystemRoot`, which an exact match against `PATH`/`SYSTEMROOT` dropped.
 * Scratch lives under ~/.omp/ensemble-adapter-dotnet-test/, never the system temp directory.
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { buildChildEnv, expandAdapterDir, runCapabilitySync } = require('../lib/toolchain/runner');
const { validateAdapterDir } = require('../lib/toolchain/validate');
const { detectAdapter } = require('../lib/toolchain/detect');
const dotnetScript = require('../skills/adapter-dotnet/run-test.js');

const SHIPPED_DIR = path.join(__dirname, '..', 'skills', 'adapter-dotnet');
const SCRATCH_ROOT = path.join(os.homedir(), '.omp', 'ensemble-adapter-dotnet-test');

function mkScratch(label) {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, `${label}-`));
}

afterAll(() => fs.rmSync(SCRATCH_ROOT, { recursive: true, force: true }));

describe('expandAdapterDir', () => {
  const manifest = {
    adapter: 'fixture',
    allowlist: [{ bin: 'node', sub: ['${ADAPTER_DIR}/run.js'] }],
    capabilities: { 'x.run': { run: ['node', '${ADAPTER_DIR}/run.js', '--file=${file}'] } }
  };

  test('expands run templates and allowlist entries to the same forward-slash path', () => {
    const dir = path.join('C:', 'plugins', 'adapter-fixture');
    const { adapter } = expandAdapterDir(manifest, dir);
    const expected = `${dir.split(path.sep).join('/')}/run.js`;
    expect(adapter.capabilities['x.run'].run).toEqual(['node', expected, '--file=${file}']);
    expect(adapter.allowlist[0].sub).toEqual([expected]);
    expect(manifest.capabilities['x.run'].run[1]).toBe('${ADAPTER_DIR}/run.js');
  });

  test('refuses with INVALID_ARG when the manifest uses the token and no directory is given', () => {
    expect(expandAdapterDir(manifest, undefined).envelope.error.code).toBe('INVALID_ARG');
  });

  test('returns a manifest that never uses the token unchanged', () => {
    const plain = { adapter: 'plain', capabilities: { 'x.run': { run: ['node', '--version'] } } };
    expect(expandAdapterDir(plain, undefined).adapter).toBe(plain);
  });

  test('runCapabilitySync runs a script shipped in the adapter directory, past the allowlist', () => {
    const dir = mkScratch('shipped-script');
    fs.writeFileSync(path.join(dir, 'run.js'), 'console.log(JSON.stringify({ arg: process.argv[2] }));\n');
    const fixture = { ...manifest, binaries: ['node'] };
    const result = runCapabilitySync(fixture, 'x.run', { file: 'a.cs' }, { adapterDir: dir });
    expect(result.ok).toBe(true);
    expect(JSON.parse(result.data)).toEqual({ arg: '--file=a.cs' });
  });
});

describe('buildChildEnv on win32', () => {
  const parent = { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', Secret: 'x' };

  test('matches allowed names case-insensitively on win32', () => {
    expect(buildChildEnv(['SYSTEMROOT'], parent, undefined, 'win32')).toEqual({
      Path: 'C:\\bin',
      SystemRoot: 'C:\\Windows'
    });
  });

  test('keeps exact matching on other platforms', () => {
    expect(buildChildEnv(['SYSTEMROOT'], parent, undefined, 'linux')).toEqual({});
  });
});

describe('shipped dotnet adapter', () => {
  test('passes the static adapter gate', () => {
    const result = validateAdapterDir(SHIPPED_DIR);
    expect(result.errors).toEqual([]);
  });

  test('is selected by detection only when the repository sets ensemble.dotnet.solution', () => {
    const projectRoot = mkScratch('detect');
    execFileSync('git', ['init', '-q'], { cwd: projectRoot });
    const ctx = { projectRoot, env: { XDG_CONFIG_HOME: projectRoot } };
    expect(detectAdapter('package-runner', ctx)).toBeNull();

    execFileSync('git', ['config', 'ensemble.dotnet.solution', 'src/App.slnx'], { cwd: projectRoot });
    expect(detectAdapter('package-runner', ctx)).toEqual({ value: 'dotnet', source: 'detection' });
    expect(detectAdapter('test-runner', ctx)).toEqual({ value: 'dotnet', source: 'detection' });
  });
});

describe('dotnet run-test.js', () => {
  test('"." runs the configured solution with the suite filter', () => {
    const plan = dotnetScript.resolveTarget(
      { file: '.', filter: '' },
      { solution: 'src/App.slnx', suiteFilter: 'TestCategory!=Integration' }
    );
    expect(plan).toEqual({ target: 'src/App.slnx', filter: 'TestCategory!=Integration' });
  });

  test('test files in two projects run through the solution, filtered to their classes', () => {
    const root = mkScratch('targets');
    for (const project of ['A.Tests', 'B.Tests']) {
      fs.mkdirSync(path.join(root, project));
      fs.writeFileSync(path.join(root, project, `${project}.csproj`), '<Project />');
      fs.writeFileSync(path.join(root, project, `${project[0]}Tests.cs`), '');
    }
    const files = ['A.Tests/ATests.cs', 'B.Tests/BTests.cs'].map((f) => path.join(root, f)).join(' ');
    expect(dotnetScript.resolveTarget({ file: files, filter: '' }, { solution: 'App.slnx', suiteFilter: '' })).toEqual({
      target: 'App.slnx',
      filter: 'FullyQualifiedName~ATests|FullyQualifiedName~BTests'
    });
    expect(() => dotnetScript.resolveTarget({ file: files, filter: '' }, { solution: '', suiteFilter: '' })).toThrow(
      /ensemble\.dotnet\.solution/
    );
  });

  test('Microsoft.Testing.Platform gets --solution/--report-trx; VSTest gets the positional form', () => {
    const plan = { target: 'src/App.slnx', filter: 'X' };
    expect(dotnetScript.dotnetArgs(plan, { mtp: true, coverage: false, resultsDir: 'r' })).toEqual([
      'test', '--solution', 'src/App.slnx', '--report-trx', '--results-directory', 'r', '--ignore-exit-code', '8',
      '--filter', 'X'
    ]);
    expect(dotnetScript.dotnetArgs(plan, { mtp: false, coverage: false, resultsDir: 'r' })).toEqual([
      'test', 'src/App.slnx', '--logger', 'trx', '--results-directory', 'r', '--filter', 'X'
    ]);
  });

  test('parses a TRX report into the test-runner result shape', () => {
    const trx = `<TestRun>
      <Times start="2026-12-07T10:00:00.000Z" finish="2026-12-07T10:00:02.500Z" />
      <Results>
        <UnitTestResult testName="Passes" outcome="Passed" />
        <UnitTestResult testName="Skipped" outcome="NotExecuted" />
        <UnitTestResult testName="Breaks" outcome="Failed"><Output><ErrorInfo>
          <Message>Expected &lt;1&gt; but was &lt;2&gt;</Message>
          <StackTrace>at T.Breaks() in C:\\src\\T.cs:line 12</StackTrace>
        </ErrorInfo></Output></UnitTestResult>
      </Results>
      <ResultSummary><Counters total="3" passed="1" failed="1" /></ResultSummary>
    </TestRun>`;
    const summary = dotnetScript.parseTrx([trx]);
    expect(summary).toEqual({
      passed: 1,
      failed: 1,
      skipped: 1,
      total: 3,
      duration: 2.5,
      failures: [{ test: 'Breaks', error: 'Expected <1> but was <2>', file: 'C:\\src\\T.cs', line: 12 }]
    });
    expect(dotnetScript.failureSummary(summary)).toBe('1 of 3 tests failed\n- Breaks: Expected <1> but was <2>');
  });
});
