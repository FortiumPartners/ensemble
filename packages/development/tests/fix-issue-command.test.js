/**
 * fix-issue: machine contracts only.
 *
 * fix-issue is a skill-backed command: commands/fix-issue.yaml is a manifest (metadata +
 * skill) and the prompt is skills/ensemble-fix-issue/ -- SKILL.md plus one
 * references/phase-N-*.md file per phase. The contract lives in the step descriptions there.
 * Assertions here check that what the descriptions name actually exists in the code and
 * skills they call, and that the gate structure holds -- never exact wording.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { listSkillReferences } = require('../../../scripts/lib/skill-backed-command');

const COMMAND_PATH = path.join(__dirname, '../commands/fix-issue.yaml');
// The workflow reaches the run index through this CLI; the prose is checked against its real surface.
const CLI = require('../lib/issue-run-index-cli');
const { ISSUE_STAGE_ORDER } = require('../lib/run-index/fix-issue/types');
const CORE_JS = fs.readFileSync(path.join(__dirname, '../lib/run-index/run-index-core.js'), 'utf-8');
const SKILL_SRC = fs.readFileSync(path.join(__dirname, '../skills/pr-review-cycle/SKILL.md'), 'utf-8');

const unique = (list) => [...new Set(list)];

// Self-contained on purpose: scripts/ and agent-core/ are all the mutation harness
// (pr-review-cycle-mutation.test.js) mirrors beside this package, so no other package's helpers.
const FRONTMATTER = /^---\n[\s\S]*?\n---\n/;
const PARAMETER = /^- \*\*`([^`]+)`\*\* \(([^,)]+)(?:, (optional|required))?(?:, default: `(.+?)`)?\): (.*)$/;

/** The skill's SKILL.md body (no frontmatter), its file, and its references/*.md files in name order. */
function readSkill(skill) {
  const file = path.join(__dirname, '../skills', skill, 'SKILL.md');
  const body = fs.readFileSync(file, 'utf-8').replace(FRONTMATTER, '');
  const references = listSkillReferences(file).map((reference) => ({ file: reference, text: fs.readFileSync(reference, 'utf-8') }));
  return { file, body, references };
}

/** The `## Arguments` bullets as [{name, type, default, description}]. */
function parseParameters(body) {
  const section = body.slice(body.indexOf('\n## Arguments\n') + '\n## Arguments\n'.length);
  return section
    .slice(0, section.indexOf('\n## '))
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => {
      const [, name, type, , rawDefault, description] = PARAMETER.exec(line);
      return { name, type, default: rawDefault === undefined ? undefined : JSON.parse(rawDefault), description };
    });
}

const PHASE_HEADING = /^### Phase (\d+): (.+)$/;
const STEP_HEADING = /^#### Step (\d+)\.(\d+): (.+)$/;

/**
 * The phases of the skill's reference files as `[{order, name, steps: [{order, title, description}]}]`.
 * A step's description is everything under its `#### Step N.M: <title>` heading (bullets
 * included) up to the next heading, so assertions see the step's whole text.
 */
function parsePhases(references) {
  const phases = [];
  let phase = null;
  let step = null;
  for (const reference of references) {
    for (const line of reference.text.split('\n')) {
      const phaseMatch = PHASE_HEADING.exec(line);
      if (phaseMatch) {
        phase = { order: Number(phaseMatch[1]), name: phaseMatch[2], steps: [] };
        phases.push(phase);
        step = null;
        continue;
      }
      const stepMatch = STEP_HEADING.exec(line);
      if (stepMatch && phase) {
        step = { phaseOrder: Number(stepMatch[1]), order: Number(stepMatch[2]), title: stepMatch[3], lines: [] };
        phase.steps.push(step);
        continue;
      }
      if (step) step.lines.push(line);
    }
  }
  phases.forEach((p) => p.steps.forEach((st) => { st.description = st.lines.join('\n').trim(); }));
  return phases;
}

/** Bullets of one `- **\`key\`**:` list under the skill's `## Validation` section. */
function validationList(body, key) {
  const section = body.slice(body.indexOf('\n## Validation\n'));
  const start = section.indexOf(`- **${key}**:\n`);
  if (start === -1) throw new Error(`no ${key} in ## Validation`);
  const items = [];
  for (const line of section.slice(start).split('\n').slice(1)) {
    const match = /^ {2}- (.+)$/.exec(line);
    if (!match) break;
    items.push(match[1]);
  }
  return items;
}

describe('Fix-Issue Command', () => {
  let commandYaml;
  let skill;
  let phases;
  let parameters;
  let steps; // [{ phase, ...step }] in document order
  let descriptionOf; // title (+ optional phase) -> description

  beforeAll(() => {
    commandYaml = yaml.load(fs.readFileSync(COMMAND_PATH, 'utf-8'));
    skill = readSkill(commandYaml.skill);
    phases = parsePhases(skill.references);
    parameters = parseParameters(skill.body);
    steps = phases.flatMap((phase) => phase.steps.map((step) => ({ ...step, phase: phase.name })));
    descriptionOf = (title, phase) =>
      steps.find((s) => s.title === title && (!phase || s.phase === phase)).description;
  });

  const allText = () => steps.map((s) => s.description).join('\n');

  describe('structure', () => {
    test('metadata (manifest) and the 9 parameters (skill)', () => {
      expect(commandYaml.skill).toBe('ensemble-fix-issue');
      expect(commandYaml.metadata.name).toBe('ensemble:fix-issue');
      expect(commandYaml.metadata.output_path).toBe('ensemble/fix-issue.md');
      expect(parameters.map((p) => p.name)).toEqual([
        'description', 'issue', 'branch', 'skip-tests', 'draft-pr', 'interactive', 'foreman', 'status', 'abandon',
      ]);
      const types = Object.fromEntries(parameters.map((p) => [p.name, p.type]));
      expect(types.issue).toBe('number');
      ['skip-tests', 'draft-pr', 'interactive', 'foreman', 'status', 'abandon'].forEach((name) => {
        const param = parameters.find((p) => p.name === name);
        expect({ name, type: param.type, default: param.default }).toEqual({ name, type: 'boolean', default: false });
      });
    });

    test('four phases and every step numbered sequentially', () => {
      expect(phases.map((p) => p.name)).toEqual([
        'Entry Point Resolution', 'Analysis & Planning', 'Execution', 'Validation & Delivery',
      ]);
      phases.forEach((phase, i) => {
        expect(phase.order).toBe(i + 1);
        phase.steps.forEach((step, j) => {
          expect(step.phaseOrder).toBe(i + 1);
          expect(step.order).toBe(j + 1);
        });
      });
    });

    test('Validation & Delivery step order puts the local review before PR creation and the remote review after', () => {
      const vd = phases[3].steps.map((s) => s.title);
      expect(vd).toEqual([
        'Test Validation', 'Local Review and Batch Fix', 'PR Creation', 'Remote Review Disposition', 'Record Stage Checkpoint',
      ]);
    });

    test('the manifest carries no prompt: only metadata and the skill, and the skill index names every phase file', () => {
      expect(Object.keys(commandYaml).sort()).toEqual(['metadata', 'skill']);
      skill.references.forEach((reference) => {
        const relative = path.relative(path.dirname(skill.file), reference.file).split(path.sep).join('/');
        expect({ relative, indexed: skill.body.includes(`\`${relative}\``) }).toEqual({ relative, indexed: true });
      });
      expect(skill.references).toHaveLength(4);
    });

    test('every required agent is a real agent, and delegation targets named in descriptions are required', () => {
      const agentsDir = path.join(__dirname, '../../');
      const known = new Set(
        fs.readdirSync(agentsDir).flatMap((pkg) => {
          const dir = path.join(agentsDir, pkg, 'agents');
          return fs.existsSync(dir)
            ? fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''))
            : [];
        })
      );
      const requiredAgents = validationList(skill.body, 'required_agents');
      requiredAgents.forEach((agent) => expect({ agent, known: known.has(agent) }).toEqual({ agent, known: true }));
      const named = unique(allText().match(/\b[a-z]+(?:-[a-z]+)*-(?:developer|orchestrator|runner)\b/g) || []);
      named.forEach((agent) => expect(requiredAgents).toContain(agent));
    });

    test('SKILL.md stays under the skill word ceiling (the phases live in references/)', () => {
      expect(skill.body.split(/\s+/).length).toBeLessThan(1500);
    });
  });

  describe('store contract', () => {
    test('every ISSUE_RUN_INDEX_CLI subcommand the workflow calls is a real subcommand, and every real one is called', () => {
      const called = unique([...allText().matchAll(/ISSUE_RUN_INDEX_CLI ([a-z][a-z-]*)(?=[ ;,.])/g)].map((m) => m[1]));
      expect(called.sort()).toEqual(['abandon', 'complete', 'create', 'find-active', 'load', 'mutate']);
      called.forEach((sub) => expect({ sub, real: CLI.SUBCOMMANDS.includes(sub) }).toEqual({ sub, real: true }));
      expect([...CLI.SUBCOMMANDS].sort()).toEqual(called);
    });

    // SKILL.md's `## Run Index CLI` section is what the model reads to build payloads.
    const contract = () => skill.body.slice(skill.body.indexOf('## Run Index CLI'), skill.body.indexOf('## Arguments'));
    const parseEntries = (text) =>
      Object.fromEntries(
        text.split(';').map((entry) => {
          const m = /^\s*([A-Za-z][\w-]*)(?: \{([^}]*)\})?\.?\s*$/.exec(entry);
          if (!m) throw new Error(`unparseable contract entry: ${entry}`);
          return [m[1], m[2] ? m[2].split(',').map((k) => k.trim().replace(/\?$/, '')) : []];
        })
      );

    test('the Run Index CLI section lists the CLI subcommands with exactly the payload keys it accepts', () => {
      expect(parseEntries(/Subcommands: (.*?)\. A patch/s.exec(contract())[1])).toEqual(CLI.PAYLOAD_KEYS);
    });

    test('the Run Index CLI section lists the CLI patch ops with exactly the fields each accepts', () => {
      const listed = parseEntries(/timestamps stamped by the CLI: (.*?) \(value is "now" or null\)\. expectedRevision/s.exec(contract())[1]);
      expect(listed).toEqual(CLI.OP_FIELDS);
    });

    test('every patch op a step names is a real op of this CLI, and every real op is named', () => {
      const ops = unique(allText().match(/\b(?:set|append)[A-Z]\w*/g));
      ops.forEach((op) => expect({ op, real: CLI.PATCH_OPS.includes(op) }).toEqual({ op, real: true }));
      // setPrApprovedAt, setStage, setStageOutcome, appendArtifact and appendBeadRef are each used by a step.
      expect(ops.sort()).toEqual([...CLI.PATCH_OPS].sort());
      expect(CLI.PATCH_OPS).not.toContain('setImplementationApprovedAt');
      for (const [, kind] of allText().matchAll(/setStageOutcome kind (\w+)/g)) {
        expect(['success', 'decline', 'failure', 'approval_wait']).toContain(kind);
      }
    });

    test('ISSUE_RUN_INDEX_CLI is resolved through tool-path-resolution, whose cheat sheet lists it with its vendor suffix', () => {
      expect(contract()).toContain('ISSUE_RUN_INDEX_CLI (RELATIVE_PATH packages/development/lib/issue-run-index-cli.js) via tool-path-resolution');
      const sheet = fs.readFileSync(path.join(__dirname, '../skills/tool-path-resolution/SKILL.md'), 'utf-8');
      expect(sheet).toContain('`packages/development/lib/issue-run-index-cli.js` | `vendor/lib/issue-run-index-cli.js`');
    });

    test('no step still names the unreachable TypeScript store API', () => {
      expect(allText() + skill.body).not.toMatch(/IssueRunIndexStore|issue-run-index\.ts|record\.(stage|artifacts|beadRefs)/);
    });

    test('every stage the workflow records or reads is a real stage, and checkpoints advance in the fixed order', () => {
      const real = [...ISSUE_STAGE_ORDER];
      const named = unique(allText().match(/\b(?:analysis_planning|execution|validation_delivery|done)\b/g));
      named.forEach((stage) => expect(real).toContain(stage));

      const checkpoints = steps.filter((s) => s.title === 'Record Stage Checkpoint').map((s) => s.description);
      expect(checkpoints).toHaveLength(3);
      expect(checkpoints[0]).toContain('setStage execution');
      expect(checkpoints[1]).toContain('setStage validation_delivery');
      expect(checkpoints[2]).toContain('ISSUE_RUN_INDEX_CLI complete');
    });

    test('every checkpoint mutate sets stage and outcome in ONE call (a second mutate on one revision conflicts)', () => {
      const [plan, execution] = steps.filter((s) => s.title === 'Record Stage Checkpoint');
      [plan, execution].forEach((s) => {
        expect(s.description.match(/\bmutate with patch\b/g)).toHaveLength(1);
        expect(s.description).toContain('setStageOutcome');
      });
      expect(plan.description).toContain('REVISION_CONFLICT');
    });

    test('create failure code the workflow handles is the one the store throws', () => {
      expect(descriptionOf('Start New Run or Resume Active Run')).toContain('RUN_ALREADY_ACTIVE');
      expect(CORE_JS).toContain('RUN_ALREADY_ACTIVE');
    });
  });

  describe('review gates', () => {
    test('every review status token the workflow names is a status the pr-review-cycle skill defines', () => {
      const named = unique(allText().match(/\b(?:LOCAL_)?REVIEW_(?:COMPLETE|PENDING|BLOCKED)\b/g));
      expect(named.length).toBe(6);
      named.forEach((token) => expect({ token, defined: SKILL_SRC.includes(token) }).toEqual({ token, defined: true }));
    });

    test('both review steps reference the skill by the repo-root path pattern, and that skill exists', () => {
      const pattern = 'packages/development/skills/pr-review-cycle/SKILL.md (via tool-path-resolution)';
      expect(descriptionOf('Local Review and Batch Fix')).toContain(pattern);
      expect(descriptionOf('Remote Review Disposition')).toContain(pattern);
      expect(fs.existsSync(path.join(__dirname, '../skills/pr-review-cycle/SKILL.md'))).toBe(true);
    });

    test('prApprovedAt is set in exactly one step (local review), keyed on LOCAL_REVIEW_COMPLETE, and read by PR Creation', () => {
      const setters = steps.filter((s) => /setPrApprovedAt now/.test(s.description));
      expect(setters.map((s) => s.title)).toEqual(['Local Review and Batch Fix']);
      const local = setters[0].description;
      expect(local.indexOf('LOCAL_REVIEW_COMPLETE')).toBeLessThan(local.indexOf('setPrApprovedAt now'));
      const pr = descriptionOf('PR Creation');
      expect(pr).toContain('prApprovedAt');
      expect(pr).toContain('ISSUE_RUN_INDEX_CLI load');
    });

    test('PR Creation body carries the graded Testing, Risk and How to revert sections and a body gate (REQ-002)', () => {
      const pr = descriptionOf('PR Creation');
      for (const needle of ['Testing', 'Risk', 'How to revert', 'Directed by:', 'Body gate (REQ-002)', 'pr-review-cycle', 'AGENT_AUTHORED=true']) {
        expect(pr).toContain(needle);
      }
    });

    test('publishing capabilities appear only in PR Creation', () => {
      // Only PR Creation RUNS a publishing capability. Branch Creation merely lists the ids on its
      // single toolchain preflight line, and Remote Review mentions host.change-request-create only
      // as the recovery action for a missing PR URL.
      const publishes = /\brun (?:workflow\.(?:commit|push)|host\.change-request-create)\b/;
      const offenders = steps
        .filter((s) => publishes.test(s.description))
        .map((s) => s.title);
      expect(offenders).toEqual(['PR Creation']);
    });

    test('every approval_wait detail the remote step records carries the REVIEW_ prefix the resume gate matches on', () => {
      const remote = descriptionOf('Remote Review Disposition');
      expect(remote).toMatch(/setStageOutcome kind approval_wait, detail `\$\{HALT_STATUS\}:/);
      expect(remote).toMatch(/HALT_STATUS is REVIEW_STATUS when exactly REVIEW_PENDING or REVIEW_BLOCKED, else REVIEW_BLOCKED/);
      const entry = descriptionOf('Start New Run or Resume Active Run');
      expect(entry).toContain('starts with "REVIEW_"');
    });

    test('resume gate branches are tested in order: no run, failure, REVIEW_ approval_wait, anything else', () => {
      const entry = descriptionOf('Start New Run or Resume Active Run');
      const at = (re) => entry.search(re);
      const order = [/No active run/, /"failure"/, /"approval_wait"/, /anything else/].map(at);
      expect(order.every((i) => i > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    test('reviewed tree is carried by tree SHAs: local records reviewedTreeSha, remote passes HEAD_TREE_SHA', () => {
      const local = descriptionOf('Local Review and Batch Fix');
      expect(local).toContain('REVIEWED_TREE_SHA');
      expect(local).toContain('the tree SHA of SNAPSHOT_HEAD');
      const remote = descriptionOf('Remote Review Disposition');
      expect(remote).toContain('HEAD_TREE_SHA');
      expect(remote).toContain('reviewedTreeSha');
    });

    test('Foreman artifact is gated on --foreman and a non-empty FOREMAN_ARTIFACT_PATH in both review steps', () => {
      ['Local Review and Batch Fix', 'Remote Review Disposition'].forEach((title) => {
        const text = descriptionOf(title);
        expect(text).toContain('FOREMAN_ARTIFACT_PATH');
        expect(text).toContain('--foreman');
      });
      expect(parameters.find((p) => p.name === 'foreman').description).toContain('FOREMAN_ARTIFACT_PATH');
    });

    test('only exactly LOCAL_REVIEW_COMPLETE passes the local review gate; every other outcome fails closed', () => {
      const local = descriptionOf('Local Review and Batch Fix');
      const gate = local.match(/Only (LOCAL_PHASE == [^:]*?) proceeds/);
      expect(gate).not.toBeNull();
      expect(gate[1].match(/LOCAL_REVIEW_\w+/g)).toEqual(['LOCAL_REVIEW_COMPLETE']);
      expect(local).toMatch(/EVERY other outcome \(LOCAL_REVIEW_PENDING, LOCAL_REVIEW_BLOCKED, null, unrecognised\) leaves prApprovedAt null/);
    });

    test('the Foreman artifact is written before the pending/blocked halt in Remote Review Disposition', () => {
      const remote = descriptionOf('Remote Review Disposition');
      const artifactAt = remote.search(/write \{ status: REVIEW_STATUS, headSha, ledger \}/);
      const haltAt = remote.indexOf('kind approval_wait');
      expect(artifactAt).toBeGreaterThan(-1);
      expect(haltAt).toBeGreaterThan(-1);
      expect(artifactAt).toBeLessThan(haltAt);
    });
  });

  describe('foreman delivery: an unattended run ends at a PR or is retried, never left waiting on a person', () => {
    // Remote Review Disposition has one paragraph per case of a missing PR URL: --foreman recovers it, an interactive run reports it.
    const paragraphOf = (title, start) => descriptionOf(title).split('\n\n').find((p) => start.test(p));
    const foremanNoUrl = () => paragraphOf('Remote Review Disposition', /^No PR URL under --foreman:/);
    const interactiveNoUrl = () => paragraphOf('Remote Review Disposition', /^Interactive, no PR URL:/);

    test('under --foreman a missing PR URL is looked up by branch, creation is retried once, and only then is the run parked as a failure', () => {
      const rule = foremanNoUrl();
      expect(rule).toBeDefined();
      // lookup, then the single retry, then the failure park, then the halt: in that order
      const order = [
        /host\.change-request-view --arg id=<branch>/,
        /retry host\.change-request-create once/,
        /setStageOutcome kind failure/,
        /\bHALT\b/,
      ].map((re) => rule.search(re));
      expect(order.every((at) => at > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      // a failure kind (Phase 1 retries it), never the approval_wait park whose REVIEW_ resume gate re-halts for want of a URL
      expect(rule).not.toContain('approval_wait');
      // the Foreman artifact is written before that halt
      expect(rule.search(/write the Foreman artifact/)).toBeLessThan(rule.search(/\bHALT\b/));
      // the lookup and the retry are capabilities the command declares
      expect(commandYaml.metadata.capabilities.required).toEqual(
        expect.arrayContaining(['host.change-request-view', 'host.change-request-create'])
      );
    });

    test('an interactive run with no PR URL still stops at REVIEW_BLOCKED for a person, without the foreman recovery', () => {
      const interactive = interactiveNoUrl();
      expect(interactive).toBeDefined();
      expect(interactive).toContain('REVIEW_STATUS is REVIEW_BLOCKED');
      expect(interactive).toContain('take the non-complete path below (detail "REVIEW_BLOCKED: no PR URL recorded")');
      expect(interactive).not.toMatch(/--foreman|kind failure/);
    });

    test('the Phase 1 foreman retry of a "no PR URL" failure resumes at Remote Review Disposition, on the detail that step records', () => {
      const entry = descriptionOf('Start New Run or Resume Active Run');
      const bullet = entry.split('\n').find((line) => /^- stageOutcome\.kind is "failure"/.test(line));
      expect(bullet).toBeDefined();
      const clause = /a detail starting "([^"]+)" resumes at ([A-Z][A-Za-z ]+?)[,.]/.exec(bullet);
      expect(clause).not.toBeNull();
      const [, prefix, target] = clause;
      // the clause sits in the foreman branch, before the interactive question a foreman run must never reach
      expect(clause.index).toBeGreaterThan(bullet.indexOf('When FOREMAN'));
      expect(clause.index).toBeLessThan(bullet.indexOf('Otherwise ask'));
      // it names a real step, and the failure detail that step records starts with the prefix the gate tests for
      expect(steps.map((s) => s.title)).toContain(target);
      expect(/detail "([^"]+)"/.exec(foremanNoUrl())[1].startsWith(prefix)).toBe(true);
    });

    test('under --foreman an existing branch is never asked about: reused from its tip when it belongs to the issue, else a numeric suffix names a free one', () => {
      const branch = descriptionOf('Branch Creation');
      // the interactive question and the convention that decides ownership are unchanged
      expect(branch).toContain('ask the user to switch or pick another name');
      expect(branch).toContain('fix/issue-{number}-{slugified-description} for --issue');
      const rule = /under --foreman never ask: (.+?)\. A new name:/.exec(branch);
      expect(rule).not.toBeNull();
      const text = rule[1];
      expect(text).toMatch(/\breuse it\b.*\bcontinue from its tip\b/);
      expect(text).toContain('belongs to this issue (named fix/issue-{number}-...)');
      expect(text).toContain('can be checked out');
      expect(text).toMatch(/\bnumeric suffix\b/);
      expect(text.indexOf('reuse it')).toBeLessThan(text.indexOf('numeric suffix'));
      // a new (or suffixed) name is still created through the toolchain
      expect(branch.slice(rule.index + rule[0].length)).toContain('workflow.branch-create');
    });
  });
});
