'use strict';

/**
 * TRD-008-TEST: the skills INSTRUCT an agent to write phase marks (for the dispatches INSIDE a builder wave, which the skill makes), and the `mark` commands they word work. The assertions
 * read the source SKILL.md files (and the references they point to) and then run the exact `mark` commands they specify
 * against the real CLI in a synthetic temp project.
 *
 * What this does not prove: that a mark is ever written. A skill is prose an agent follows or does not, so these tests
 * would pass if no run ever marked. The engine's own dispatches are proven by `engine-lifecycle-marks.test.js` (a real
 * dispatch, then the ledger) and `engine-implement-verify.test.js`; the report that `ensemble implement close`
 * generates in code is proven in engine-implement-close-report.test.js.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const lr = require('../lib/lifecycle-report');
const cli = require('../lib/lifecycle-report-cli');

const SKILLS = path.join(__dirname, '..', 'skills');
const read = (...p) => fs.readFileSync(path.join(SKILLS, ...p), 'utf8');

const TEXTS = {
  'ensemble-beads-build': read('ensemble-beads-build', 'SKILL.md'),
  'ensemble-beads-build-wave': read('ensemble-beads-build-wave', 'SKILL.md'),
  'ensemble-implement-bead': read('ensemble-implement-bead', 'SKILL.md'),
  'completion-verification': read('completion-verification', 'SKILL.md'),
};
const DISPATCH_REFS = {
  'ensemble-beads-build-wave': read('ensemble-beads-build-wave', 'references', 'phase-2-execute.md'),
  'ensemble-implement-bead': read('ensemble-implement-bead', 'references', 'phase-2-execute.md'),
};

describe('TRD-008-TEST: skill text tells the agent to mark its phase', () => {
  test('the wave skill spells out the full mark command, phases, tag and ref rules', () => {
    const t = TEXTS['ensemble-beads-build-wave'];
    expect(t).toMatch(/lifecycle-report-cli\.js/);
    expect(t).toMatch(/tool-path-resolution/);
    expect(t).toMatch(/mark --tag '<tag>' --phase <Implement\|Test\|Verification> --event <start\|end> --ref '<TRD task id>'/);
    expect(t).toMatch(/`Implement` for the builder \(test authoring too\), `Test` for each test-runner delegation and its fix loop, `Verification` for code review/);
    expect(t).not.toMatch(/`Test` for a `TRD-NNN-TEST` task/);
    expect(t).toMatch(/`Verification` for code review/);
    expect(t).toMatch(/\^\[0-9\]\{4\}-\[0-9a-f\]\{8\}-\[a-z0-9-\]\+\$/);
  });

  test.each(['ensemble-beads-build', 'ensemble-implement-bead'])('%s builds lifecycle_marks per the wave skill', name => {
    const t = TEXTS[name];
    expect(t).toMatch(/build `lifecycle_marks`[^.]*beads-build-wave skill's "Lifecycle marks"/);
    expect(t).toMatch(/`Implement`\), test-runner and fix-loop \(`Test`\) and code-review \(`Verification`\) dispatch/);
    expect(t).not.toMatch(/`Test` for `TRD-NNN-TEST`/);
    expect(t).toMatch(/`Verification`/);
  });

  test('completion-verification marks Verification start and end around its steps', () => {
    const t = TEXTS['completion-verification'];
    expect(t).toMatch(/lifecycle-report-cli\.js/);
    expect(t).toMatch(/mark --tag '<tag>' --phase Verification --event start/);
    expect(t).toMatch(/--event end/);
  });

  test.each(Object.keys(DISPATCH_REFS))('%s carries the marks into the track dispatch payload', name => {
    const r = DISPATCH_REFS[name];
    expect(r).toMatch(/lifecycle_marks/);
    expect(r).toMatch(/lifecycle_marks[^\n]*\{ command: "node '<abs LIFECYCLE_CLI>' mark --tag '<tag>' --phase <PHASE> --event <EVENT> --ref '<TASK_ID>'"/);
    expect(r).toMatch(/Lifecycle marks/);
  });
});

describe('TRD-008-TEST: the actor that dispatches builders and reviewers is told to mark', () => {
  const agent = fs.readFileSync(path.join(__dirname, '..', 'agents', 'tech-lead-orchestrator.yaml'), 'utf8');
  test('the orchestrator definition carries the instruction, phases, events, ref rule and failure rule', () => {
    expect(agent).toMatch(/Lifecycle marks: when the payload's `lifecycle_marks` is non-null, run its `command`/);
    for (const w of ['--event start', '--event end', '--phase Implement', 'including authoring a `TRD-NNN-TEST` task', '--phase Test', 'each test-runner delegation together with the fix loop', '--phase Verification', "--ref '<the bead's TRD task id>'", '[A-Za-z0-9._-]{1,64}']) {
      expect(agent).toContain(w);
    }
    expect(agent).toMatch(/LIFECYCLE MARK FAILED: <message>` once and the build continues/);
    expect(agent).toMatch(/never place other bead, TRD or PRD text on the command\s+line/);
  });
  test('the test-runner delegation and its fix loop are marked Test, and test authoring is not', () => {
    const flat = agent.replace(/\s+/g, ' ');
    expect(flat).toMatch(/each test-runner delegation together with the fix loop it triggers \(`--phase Test`: `start` before the test-runner, `end` once the run passes or the failure is escalated/);
    expect(flat).toMatch(/fix a failing run sit inside that Test span with no Implement marks of their own/);
    expect(flat).not.toMatch(/`Test` for a `TRD-NNN-TEST`/);
  });
  test('the generated agent markdown carries it too', () => {
    const md = fs.readFileSync(path.join(__dirname, '..', 'agents', 'tech-lead-orchestrator.md'), 'utf8');
    expect(md).toMatch(/Lifecycle marks: when the payload's `lifecycle_marks` is non-null/);
    expect(md).toMatch(/each test-runner delegation together with the fix loop/);
  });
  test('no source skill places a TRD-derived value on a lifecycle command line', () => {
    const all = [...Object.values(TEXTS), ...Object.values(DISPATCH_REFS)];
    for (const t of all) {
      expect(t).not.toMatch(/generate[^\n`]*--prd/);
      expect(t).not.toMatch(/lifecycle-report-cli[^\n]*--prd/);
      expect(t).not.toMatch(/mark[^\n`]*--tag "/);
    }
    expect(TEXTS['completion-verification']).toMatch(/never pass `--prd`/);
  });
});

describe('Test is marked as the published definition says (PRD REQ-002)', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'lifecycle-report.json'), 'utf8'));
  const gate = read('ensemble-beads-build', 'references', 'phase-3-quality-gate.md');
  test('the shipped Test definition is running suites and fixing what they find', () => {
    expect(cfg.phases.find(p => p.id === 'Test').activities).toEqual(['Running test suites', 'Fixing what the test runs find']);
  });
  test('the phase quality gate marks its test-runner delegation as Test', () => {
    expect(gate).toMatch(/--phase Test --event start --ref '<STORY_BEAD_ID>'/);
    expect(gate.indexOf('--phase Test --event start')).toBeLessThan(gate.indexOf('delegate to @test-runner'));
    expect(gate).toMatch(/--event end/);
  });
  test('no skill, reference or agent still marks TRD-NNN-TEST authoring as Test', () => {
    const agent = fs.readFileSync(path.join(__dirname, '..', 'agents', 'tech-lead-orchestrator.yaml'), 'utf8');
    for (const t of [...Object.values(TEXTS), ...Object.values(DISPATCH_REFS), gate, agent]) {
      expect(t.replace(/\s+/g, ' ')).not.toMatch(/`Test` for (a )?`TRD-NNN-TEST`/);
    }
  });
  test('the guide and changelog say the same', () => {
    const guide = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'guides', 'lifecycle-report.md'), 'utf8');
    expect(guide).toMatch(/including authoring a test task/);
    expect(guide).toMatch(/marked around each test-runner delegation and the fix loop it triggers/);
  });
});

describe('TRD-008-TEST: a failing mark never stops the skill', () => {
  test.each(Object.keys(TEXTS))('%s states execution continues and prints the notice once', name => {
    const t = TEXTS[name];
    expect(t).toMatch(/LIFECYCLE MARK FAILED: <message>`[^.]*once[^.]*continues/);
  });

  test('the dispatch references defer to that SKILL.md section, which states it', () => {
    for (const r of Object.values(DISPATCH_REFS)) expect(r).toMatch(/SKILL\.md "Lifecycle marks"|per SKILL\.md "Lifecycle marks"/);
  });

  test('the real CLI reports a failing mark as ok:false without throwing', () => {
    const bad = cli.run(['mark', '--tag', 'not a tag', '--phase', 'Implement', '--event', 'start']);
    expect(bad.ok).toBe(false);
  });
});

describe('TRD-008-TEST: the commands the skills word run against the real CLI', () => {
  const TAG = '2026-a3e62a03-demo-feature';
  let root;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-marks-')); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the tag rule in the skills equals deriveTag for a pair', () => {
    const trdPath = `docs/TRD/TRD-${TAG}.md`;
    const fromRule = path.basename(trdPath).replace(/^TRD-/, '').replace(/\.md$/, '');
    expect(fromRule).toBe(lr.deriveTag(`docs/PRD/PRD-${TAG}.md`, trdPath).tag);
    for (const n of ['ensemble-beads-build-wave', 'completion-verification']) expect(TEXTS[n]).toMatch(/dropping the `TRD-` prefix and `\.md`|without the `TRD-` prefix and `\.md`/);
  });

  test('every phase a skill names is accepted by mark, with the task id as ref', () => {
    const phases = new Set();
    for (const t of [...Object.values(TEXTS), ...Object.values(DISPATCH_REFS)]) {
      for (const m of t.matchAll(/--phase (\w+)/g)) phases.add(m[1]);
      for (const m of t.matchAll(/--phase <(\w+(?:\|\w+)+)>/g)) m[1].split('|').forEach(x => phases.add(x));
    }
    expect([...phases].filter(x => x !== 'PHASE').sort()).toEqual(['Implement', 'Test', 'Verification']);
    for (const phase of phases) {
      for (const event of ['start', 'end']) {
        const r = cli.run(['mark', '--tag', TAG, '--phase', phase, '--event', event, '--ref', 'TRD-008-TEST', '--root', root]);
        expect(r.ok).toBe(true);
        expect(r.entry.ref).toBe('TRD-008-TEST');
      }
    }
    const lines = fs.readFileSync(path.join(root, '.ensemble', 'state', 'lifecycle', `${TAG}.jsonl`), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(6);
  });
});
