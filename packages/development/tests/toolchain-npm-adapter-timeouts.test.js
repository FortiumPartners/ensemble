'use strict';
/**
 * Regression: the npm adapter's `package-runner.run-script` capability must run in the LONG
 * timeout class, because a package's own `test` script IS the whole suite.
 *
 * The bug this pins: `packages/core/skills/adapter-package-runner-npm/adapter.yaml` declared no
 * `timeoutClass` on `package-runner.run-script`, so `resolveCapabilityTimeout` fell back to the
 * `short` class and the runner's own 60000 ms default bound. The engine's final verification
 * (`implement verify` -> `package-runner.run-script script=test`) runs the repo's root
 * `npm test` -- measured at 553 s wall-clock -- so the suite was killed at 60 s and reported as
 * `TEST-SUITE-FAILURE` (`timeout class short exceeded 60000ms`).
 *
 * What is asserted here, against the REAL shipped manifest and the REAL runner:
 * - routing/budget: the manifest declares the long class for `run-script`, keeps
 *   `package-runner.install` on the short class, and the runner resolves each capability to the
 *   bound the manifest declares (long bound for `run-script`, 60000 ms for `install`);
 * - timeout/failure behavior: the bound the runner actually hands to `execFile` is the manifest's
 *   long bound for `run-script` and 60000 ms for `install`, and a timed-out call reports the class
 *   and the bound it was killed under;
 * - a mutation proof showing the assertions above are load-bearing: dropping the manifest's
 *   `timeoutClass` (the pre-fix manifest's shape) puts `run-script` back on the 60000 ms short
 *   bound.
 *
 * The manifest is the narrowest place that can carry this: `resolveCapabilityTimeout` picks the
 * class from the capability's own `timeoutClass` and the bound from the adapter's own `timeouts`
 * block, and a project's `.ensemble/toolchain.yaml` `timeouts` still overrides both -- so the
 * fix does not touch the engine, does not loosen any other command, and does not make the
 * bound unbounded.
 */
jest.mock('child_process', () => ({
  execFile: jest.fn(),
  execFileSync: jest.fn()
}));

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const Ajv = require('ajv');
const { execFile } = require('child_process');
const { runCapability, resolveCapabilityTimeout } = require('../lib/toolchain/runner');
const manifestSchema = require('../toolchain/schemas/adapter-manifest-schema.json');

const REPO_ROOT = path.join(__dirname, '..', '..', '..');
const MANIFEST_PATH = path.join(
  REPO_ROOT,
  'packages',
  'core',
  'skills',
  'adapter-package-runner-npm',
  'adapter.yaml'
);

const RUN_SCRIPT = 'package-runner.run-script';
const INSTALL = 'package-runner.install';

function loadManifest() {
  return yaml.load(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

afterEach(() => {
  execFile.mockReset();
});

describe('shipped npm adapter manifest: per-class timeout budget', () => {
  test('declares a long class for run-script and keeps install on the short class', () => {
    const manifest = loadManifest();

    expect(manifest.capabilities[RUN_SCRIPT].timeoutClass).toBe('long');
    // No `timeoutClass` on install => the resolver's default `short` class, unchanged.
    expect(manifest.capabilities[INSTALL].timeoutClass).toBeUndefined();
  });

  test('short bound is still 60000 ms and the long bound covers a whole package suite, bounded', () => {
    const manifest = loadManifest();

    // The short bound is untouched: every ordinary npm command keeps the runner's 60000 ms
    // default, so nothing but `run-script` got looser.
    expect(manifest.timeouts.short).toBe(60000);
    // The long bound must exceed the measured root suite (553 s = 553000 ms) with margin, and
    // must stay bounded: never longer than the repo's own worst-case-holder ceiling
    // (`packages/development/lib/local-ci-lock.js`'s 1800000 ms).
    expect(manifest.timeouts.long).toBeGreaterThanOrEqual(600000);
    expect(manifest.timeouts.long).toBeLessThanOrEqual(1800000);
  });

  test('manifest still validates against the adapter-manifest schema', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(manifestSchema);
    expect(validate(loadManifest())).toBe(true);
  });
});

describe('the runner resolves each npm capability to the bound the manifest declares', () => {
  test('run-script resolves to the long class and the manifest long bound', () => {
    const manifest = loadManifest();
    const resolved = resolveCapabilityTimeout(manifest, manifest.capabilities[RUN_SCRIPT], {});

    expect(resolved.timeoutClass).toBe('long');
    expect(resolved.boundMs).toBe(manifest.timeouts.long);
    expect(resolved.boundMs).not.toBe(60000);
  });

  test('install resolves to the short class and the 60000 ms short bound', () => {
    const manifest = loadManifest();
    const resolved = resolveCapabilityTimeout(manifest, manifest.capabilities[INSTALL], {});

    expect(resolved.timeoutClass).toBe('short');
    expect(resolved.boundMs).toBe(60000);
  });

  test('mutation proof: without the manifest long class, run-script falls back to the 60000 ms short bound', () => {
    const manifest = loadManifest();
    const preFix = JSON.parse(JSON.stringify(manifest));
    delete preFix.capabilities[RUN_SCRIPT].timeoutClass;

    const resolved = resolveCapabilityTimeout(preFix, preFix.capabilities[RUN_SCRIPT], {});
    expect(resolved.timeoutClass).toBe('short');
    expect(resolved.boundMs).toBe(60000);
  });
});

describe('the runner enforces those bounds when it spawns, and reports them on timeout', () => {
  function succeed(stdout = 'ok\n') {
    execFile.mockImplementation((file, cmdArgs, options, callback) => {
      // Deferred, never synchronous: the runner reads its own `rootPid` binding inside this
      // callback, so a synchronous callback would hit the temporal dead zone.
      setImmediate(() => callback(null, stdout, ''));
    });
  }

  function timeout() {
    execFile.mockImplementation((file, cmdArgs, options, callback) => {
      const error = new Error('Command failed: killed');
      error.killed = true;
      error.signal = 'SIGTERM';
      setImmediate(() => callback(error, '', ''));
    });
  }

  test('run-script is spawned with the manifest long bound', async () => {
    const manifest = loadManifest();
    succeed();

    const result = await runCapability(manifest, RUN_SCRIPT, { script: 'test', args: '' });

    expect(result.ok).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(1);
    const [, , options] = execFile.mock.calls[0];
    expect(options.timeout).toBe(manifest.timeouts.long);
    expect(options.killSignal).toBe('SIGKILL');
  });

  test('install is spawned with the 60000 ms short bound', async () => {
    const manifest = loadManifest();
    succeed();

    const result = await runCapability(manifest, INSTALL, {});

    expect(result.ok).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(1);
    const [, , options] = execFile.mock.calls[0];
    expect(options.timeout).toBe(60000);
  });

  test('a killed run-script reports the long class and the long bound', async () => {
    const manifest = loadManifest();
    timeout();

    const result = await runCapability(manifest, RUN_SCRIPT, { script: 'test', args: '' });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('TIMEOUT');
    expect(result.error.message).toBe(
      `npm: capability '${RUN_SCRIPT}' (timeout class 'long') exceeded its timeout of ` +
        `${manifest.timeouts.long}ms and was killed`
    );
  });

  test('a killed install reports the short class and the 60000 ms bound', async () => {
    const manifest = loadManifest();
    timeout();

    const result = await runCapability(manifest, INSTALL, {});

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('TIMEOUT');
    expect(result.error.message).toBe(
      `npm: capability '${INSTALL}' (timeout class 'short') exceeded its timeout of 60000ms and was killed`
    );
  });
});

describe('every shipped runtime copy of the npm adapter carries the same timeout budget', () => {
  // The pi and codex bundles ship their own COPY of this manifest, generated from the core
  // source. A copy generated from a stale source (or a generator that stops copying
  // `adapter.yaml` at all) would silently fall back to the 60000 ms short bound in that
  // runtime while the core source still looks correct -- so the copies are checked here too.
  // Compared semantically, not byte-for-byte: the generators own the byte-level form, and
  // what the consumer needs is the same class and the same bound.
  const COPIES = [
    ['pi', path.join(REPO_ROOT, 'packages', 'pi', 'skills', 'adapter-package-runner-npm', 'adapter.yaml')],
    [
      'codex',
      path.join(REPO_ROOT, 'packages', 'codex', '.codex', 'skills', 'adapter-package-runner-npm', 'adapter.yaml')
    ]
  ];

  test.each(COPIES)('%s copy declares the same timeouts and classes as the core source', (runtime, copyPath) => {
    expect(fs.existsSync(copyPath)).toBe(true);
    const source = loadManifest();
    const copy = yaml.load(fs.readFileSync(copyPath, 'utf8'));

    expect(copy.timeouts).toEqual(source.timeouts);
    expect(copy.capabilities[RUN_SCRIPT].timeoutClass).toBe('long');
    expect(copy.capabilities[INSTALL].timeoutClass).toBeUndefined();
    expect(resolveCapabilityTimeout(copy, copy.capabilities[RUN_SCRIPT], {})).toEqual({
      timeoutClass: 'long',
      boundMs: source.timeouts.long
    });
  });
});
