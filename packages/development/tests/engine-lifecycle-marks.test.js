'use strict';

/**
 * Issue #633: the engine writes the lifecycle phase marks itself, around the dispatches it makes, instead of
 * relying on an agent following prose. Every scenario drives the real `main(argv, ctx)` through the real registry
 * against a real git repository; the ledger is read off the disk.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { buildRegistry } = require('../lib/ensemble-cli');
const { handOff } = require('../lib/engine/handoff');
const { PHASE_OF_ROLE } = require('../lib/engine/lifecycle-marks');
const { makeCtx, runMain } = require('./helpers/engine-run');
const { initRepo, makeRepo } = require('./helpers/engine-repo');
const { createTrackerStub } = require('./fixtures/engine/tracker-stub');

const NOW = Math.floor(Date.UTC(2026, 10, 27, 12, 0, 0) / 1000);
const RUN = 'r1';
const TAG = '2026-aaaa1111-widget-engine';
const TRD = `docs/TRD/TRD-${TAG}.md`;

jest.setTimeout(60000);

const git = (fx, args) => execFileSync('git', args, { cwd: fx.root, env: fx.env, encoding: 'utf8' }).trim();

function repo() {
  const fx = makeRepo({ files: { 'README.md': 'widget\n' }, init: false });
  // The builder-wave precondition reads the tracker: the dispatched bead must be closed when its result is accepted.
  fx.tracker = createTrackerStub(fx.root, { issues: [{ id: 'bd-1', status: 'open', title: '[trd:w:task:TRD-001] one' }] });
  initRepo(fx, {});
  git(fx, ['branch', '-M', 'main']);
  const pre = runMain(['tool', 'preflight', '--require', 'tracker.list', '--run-id', RUN], makeCtx({ cwd: fx.root, env: fx.env }));
  expect(pre.exitCode).toBe(0);
  git(fx, ['switch', '-c', 'feat/widget']);
  fx.base = git(fx, ['rev-parse', 'HEAD']);
  // A reviewer's base must be a strict ancestor of HEAD: there has to be a diff to review.
  fs.writeFileSync(path.join(fx.root, 'change.txt'), 'change\n');
  git(fx, ['add', '--', 'change.txt']);
  git(fx, ['commit', '--quiet', '-m', 'change']);
  return fx;
}

/** Fixture verbs that call the same `handOff` the shipped verbs call, with the lifecycle context they pass. */
function registryFor(fx) {
  const registry = buildRegistry();
  const base = { exitCodes: [0, 1, 2, 3, 4, 5], group: 'fixture', policyKeys: [], sideEffect: 'write' };
  const empty = { additionalProperties: false, properties: {}, type: 'object' };
  const verb = (name, role, brief, lifecycle) => registry.register({
    ...base,
    handler: call => handOff(call, { agents: [{ brief, name: 'a1' }], lifecycle, role }),
    inputSchema: empty,
    name,
    outputSchema: empty,
    summary: `fixture: ${name}`,
  });
  verb('build', 'builder-wave', { beads: ['bd-1'], instructions: 'build' }, { trd: fx.trd });
  verb('review', 'reviewer', { base: fx.base, prId: 'pr-1' }, { trd: fx.trd });
  verb('prose', 'pr-prose', { base: fx.base, branch: 'feat/widget' }, { trd: fx.trd });
  return registry;
}

const run = (fx, argv) => runMain(['--run-id', RUN, ...argv], makeCtx({ cwd: fx.root, env: fx.env, now: NOW, registry: registryFor(fx) }));
const fill = t => JSON.parse(JSON.stringify(t), (k, v) => (typeof v === 'string' && v.startsWith('FILL: ') ? 'filled in' : v));

function ledger(fx, tag = TAG) {
  const file = path.join(fx.root, '.ensemble', 'state', 'lifecycle', `${tag}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { const { sessionId, ...rest } = JSON.parse(l); return rest; }); // the session id is the report's concern, not these tests'
}

/** Hand off `verb`, write the agent's filled-in result and accept it. */
function dispatchAndAccept(fx, verb) {
  const out = run(fx, ['fixture', verb]);
  if (verb === 'build') fx.tracker.setStatus('bd-1', 'closed');
  expect(out.envelope.status).toBe('NEEDS_AGENT');
  const agent = out.envelope.data.agents[0];
  const file = path.join(fx.root, agent.outPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(fill(agent.resultTemplate)));
  const accepted = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
  return { agent, handoff: out, accepted };
}

describe('the phase of each dispatched role', () => {
  test('the builder wave is Implement and both reviewers are Verification; prose is not a phase', () => {
    expect(PHASE_OF_ROLE).toEqual({ 'builder-wave': 'Implement', 'criteria-review': 'Verification', reviewer: 'Verification' });
  });
});

describe('a dispatch writes its own marks', () => {
  test('hand-off writes the start and an accepted result writes the end, both from the engine', () => {
    const fx = repo();
    fx.trd = TRD;
    const out = run(fx, ['fixture', 'build']);
    expect(out.envelope.status).toBe('NEEDS_AGENT');
    const step = out.envelope.data.agents[0].step;
    expect(ledger(fx)).toEqual([{ phase: 'Implement', event: 'start', ref: step, ts: expect.any(String) }]);

    const agent = out.envelope.data.agents[0];
    const file = path.join(fx.root, agent.outPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fill(agent.resultTemplate)));
    fx.tracker.setStatus('bd-1', 'closed');
    const accepted = run(fx, ['implement', 'accept', '--step', step, '--result-file', agent.outPath]);
    expect(accepted.envelope.status).toBe('OK');
    expect(ledger(fx).map(e => [e.phase, e.event, e.ref])).toEqual([['Implement', 'start', step], ['Implement', 'end', step]]);
  });

  test('a reviewer dispatch is a Verification span', () => {
    const fx = repo();
    fx.trd = TRD;
    const { agent, accepted } = dispatchAndAccept(fx, 'review');
    expect(accepted.envelope.status).toBe('OK');
    expect(ledger(fx).map(e => [e.phase, e.event, e.ref])).toEqual([['Verification', 'start', agent.step], ['Verification', 'end', agent.step]]);
  });

  test('the ledger the engine wrote closes into a report segment with no unknown phase', () => {
    const fx = repo();
    fx.trd = TRD;
    dispatchAndAccept(fx, 'build');
    const lr = require('../lib/lifecycle-report');
    const seg = lr.segmentsFromEntries(ledger(fx), 'Implement');
    expect(seg.ok).toBe(true);
    expect(seg.segments).toHaveLength(1);
  });

  test('a role that is not a phase writes no mark', () => {
    const fx = repo();
    fx.trd = TRD;
    dispatchAndAccept(fx, 'prose');
    expect(ledger(fx)).toEqual([]);
  });

  test('accepting the same step twice writes one end, so the phase never reads as an end with no start', () => {
    const fx = repo();
    fx.trd = TRD;
    const { agent } = dispatchAndAccept(fx, 'build');
    const again = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
    expect(again.envelope.data.ACCEPTED).toBe(true);
    expect(ledger(fx).filter(e => e.event === 'end')).toHaveLength(1);
  });

  test('a refused result leaves the start open: no end is invented', () => {
    const fx = repo();
    fx.trd = TRD;
    const out = run(fx, ['fixture', 'build']);
    const agent = out.envelope.data.agents[0];
    const file = path.join(fx.root, agent.outPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...fill(agent.resultTemplate), head: '0'.repeat(40) }));
    const refused = run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
    expect(refused.envelope.ok).toBe(false);
    expect(ledger(fx).map(e => e.event)).toEqual(['start']);
  });

  test('a TRD with no report tag writes nothing and warns nothing: the report cannot be made for it either', () => {
    const fx = repo();
    fx.trd = 'docs/TRD/widget.md';
    const out = run(fx, ['fixture', 'build']);
    expect(out.envelope.status).toBe('NEEDS_AGENT');
    expect(out.envelope.data.lifecycleWarnings).toBeUndefined();
    expect(fs.existsSync(path.join(fx.root, '.ensemble', 'state', 'lifecycle'))).toBe(false);
  });
});

describe('a mark that cannot be written never changes the dispatch', () => {
  test('the hand-off still returns NEEDS_AGENT and says LIFECYCLE MARK FAILED once', () => {
    const fx = repo();
    fx.trd = TRD;
    fs.mkdirSync(path.join(fx.root, '.ensemble', 'state'), { recursive: true });
    fs.writeFileSync(path.join(fx.root, '.ensemble', 'state', 'lifecycle'), 'a file where the ledger directory belongs');
    const out = run(fx, ['fixture', 'build']);
    expect(out.envelope.status).toBe('NEEDS_AGENT');
    expect(out.envelope.data.lifecycleWarnings).toHaveLength(1);
    expect(out.envelope.data.lifecycleWarnings[0]).toMatch(/^LIFECYCLE MARK FAILED: /);
  });
});

describe('closing a span (#679)', () => {
  const ledgerFile = fx => path.join(fx.root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`);
  const implementEntries = fx => fs.readFileSync(ledgerFile(fx), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.phase === 'Implement');
  function handedOff() {
    const fx = repo();
    fx.trd = TRD;
    const out = run(fx, ['fixture', 'build']);
    const agent = out.envelope.data.agents[0];
    const file = path.join(fx.root, agent.outPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fill(agent.resultTemplate)));
    fx.tracker.setStatus('bd-1', 'closed');
    // The builder's own in-wave marks (O1 check at accept): present, so these tests see only the warnings they cause.
    const marks = ['Test', 'Verification'].flatMap(phase => ['start', 'end'].map(event => JSON.stringify({ phase, event, ref: 'TRD-001', ts: new Date().toISOString() })));
    fs.appendFileSync(ledgerFile(fx), `${marks.join('\n')}\n`);
    const accept = () => run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
    return { accept, agent, fx };
  }

  test('an end mark that cannot be written is carried by accept as LIFECYCLE_WARNINGS, and the accept still succeeds', () => {
    const { accept, fx } = handedOff();
    // Appending to a directory fails: the ledger file is replaced by one.
    fs.rmSync(ledgerFile(fx));
    fs.mkdirSync(ledgerFile(fx));
    const out = accept();
    expect(out.envelope.status).toBe('OK');
    expect(out.envelope.data.LIFECYCLE_WARNINGS).toHaveLength(1);
    expect(out.envelope.data.LIFECYCLE_WARNINGS[0]).toMatch(/^LIFECYCLE MARK FAILED: /);
  });

  test('a span record that cannot be rewritten writes no end, so a repeated accept writes exactly one', () => {
    const { accept, agent, fx } = handedOff();
    const dir = path.join(fx.root, '.ensemble', 'state', 'engine', RUN, 'lifecycle');
    fs.chmodSync(dir, 0o500); // the record cannot be replaced
    let first;
    try {
      first = accept();
    } finally {
      fs.chmodSync(dir, 0o700);
    }
    expect(first.envelope.status).toBe('OK');
    expect(first.envelope.data.LIFECYCLE_WARNINGS[0]).toMatch(/^LIFECYCLE MARK FAILED: /);
    expect(implementEntries(fx).map(e => e.event)).toEqual(['start']);
    expect(accept().envelope.status).toBe('OK');
    expect(accept().envelope.status).toBe('OK');
    expect(implementEntries(fx).map(e => `${e.event}:${e.ref}`)).toEqual([`start:${agent.step}`, `end:${agent.step}`]);
  });

  test('an unreadable or malformed span record is carried by accept as LIFECYCLE_WARNINGS, not swallowed (#684)', () => {
    const { accept, agent, fx } = handedOff();
    const file = path.join(fx.root, '.ensemble', 'state', 'engine', RUN, 'lifecycle', `${agent.step}.json`);
    fs.writeFileSync(file, '{not json');
    const out = accept();
    expect(out.envelope.status).toBe('OK');
    expect(out.envelope.data.LIFECYCLE_WARNINGS).toHaveLength(1);
    expect(out.envelope.data.LIFECYCLE_WARNINGS[0]).toMatch(/^LIFECYCLE MARK FAILED: .*unreadable/);
  });

  test('an end mark that fails leaves the record open, so the next accept retries it', () => {
    const { accept, agent, fx } = handedOff();
    const saved = fs.readFileSync(ledgerFile(fx), 'utf8');
    fs.rmSync(ledgerFile(fx));
    fs.mkdirSync(ledgerFile(fx));
    expect(accept().envelope.data.LIFECYCLE_WARNINGS).toHaveLength(1);
    fs.rmSync(ledgerFile(fx), { recursive: true });
    fs.writeFileSync(ledgerFile(fx), saved);
    expect(accept().envelope.data.LIFECYCLE_WARNINGS).toBeUndefined();
    expect(implementEntries(fx).map(e => `${e.event}:${e.ref}`)).toEqual([`start:${agent.step}`, `end:${agent.step}`]);
  });
});

describe('the engine checks the builder wave\'s own Test and Verification marks at accept (#633 O1)', () => {
  const addMarks = (fx, refs) => {
    const dir = path.join(fx.root, '.ensemble', 'state', 'lifecycle');
    fs.mkdirSync(dir, { recursive: true });
    const lines = refs.flatMap(([phase, ref]) => ['start', 'end'].map(event => JSON.stringify({ phase, event, ref, ts: new Date().toISOString() })));
    fs.appendFileSync(path.join(dir, `${TAG}.jsonl`), `${lines.join('\n')}\n`);
  };
  const buildAndAccept = (marks) => {
    const fx = repo();
    fx.trd = TRD;
    const out = run(fx, ['fixture', 'build']);
    const agent = out.envelope.data.agents[0];
    const file = path.join(fx.root, agent.outPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fill(agent.resultTemplate)));
    fx.tracker.setStatus('bd-1', 'closed');
    addMarks(fx, marks);
    return run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
  };

  test('a closed bead with no Test or Verification mark is named in LIFECYCLE_WARNINGS, and the accept still succeeds', () => {
    const out = buildAndAccept([]);
    expect(out.envelope.status).toBe('OK');
    expect(out.envelope.data.LIFECYCLE_WARNINGS).toEqual([
      expect.stringMatching(/^LIFECYCLE MARK MISSING: Test for TRD-001 /),
      expect.stringMatching(/^LIFECYCLE MARK MISSING: Verification for TRD-001 /),
    ]);
  });

  test('only the missing phase is named when the other was marked', () => {
    const out = buildAndAccept([['Test', 'TRD-001']]);
    expect(out.envelope.data.LIFECYCLE_WARNINGS).toEqual([expect.stringMatching(/^LIFECYCLE MARK MISSING: Verification for TRD-001 /)]);
  });

  test('no warning when both were marked for the bead', () => {
    const out = buildAndAccept([['Test', 'TRD-001'], ['Verification', 'TRD-001']]);
    expect(out.envelope.status).toBe('OK');
    expect(out.envelope.data.LIFECYCLE_WARNINGS).toBeUndefined();
  });
});

describe('the span record is written only inside the state directory (#678)', () => {
  test('a symlinked run lifecycle directory is not written through: the hand-off warns and the outside stays empty', () => {
    const fx = repo();
    fx.trd = TRD;
    const outside = fs.mkdtempSync(path.join(path.dirname(fx.root), 'outside-'));
    try {
      const runDir = path.join(fx.root, '.ensemble', 'state', 'engine', RUN);
      fs.mkdirSync(runDir, { recursive: true });
      fs.symlinkSync(outside, path.join(runDir, 'lifecycle'), 'dir');
      const out = run(fx, ['fixture', 'build']);
      expect(out.envelope.status).toBe('NEEDS_AGENT');
      expect(out.envelope.data.lifecycleWarnings.join('\n')).toMatch(/LIFECYCLE MARK FAILED/);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a symlinked span record is replaced, not written through, when the span ends', () => {
    const fx = repo();
    fx.trd = TRD;
    const out = run(fx, ['fixture', 'build']);
    const agent = out.envelope.data.agents[0];
    const record = path.join(fx.root, '.ensemble', 'state', 'engine', RUN, 'lifecycle', `${agent.step}.json`);
    const target = path.join(fx.root, 'victim.txt');
    const open = `${JSON.stringify({ open: true, phase: 'Implement', step: agent.step, tag: TAG })}\n`;
    fs.writeFileSync(target, open);
    fs.rmSync(record);
    fs.symlinkSync(target, record);
    const file = path.join(fx.root, agent.outPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fill(agent.resultTemplate)));
    fx.tracker.setStatus('bd-1', 'closed');
    run(fx, ['implement', 'accept', '--step', agent.step, '--result-file', agent.outPath]);
    expect(fs.readFileSync(target, 'utf8')).toBe(open); // the link's target was never rewritten
    expect(fs.lstatSync(record).isSymbolicLink()).toBe(false); // the link itself was replaced by the closed record
    expect(JSON.parse(fs.readFileSync(record, 'utf8')).open).toBe(false);
  });
});

// That the shipped verbs pass their TRD to the hand-off is proven by driving them: engine-implement-delegate.test.js
// (Implement) and engine-implement-criteria-review.test.js (Verification) each read the ledger after the real verb runs.
