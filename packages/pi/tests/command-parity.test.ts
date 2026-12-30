/**
 * Parity model: claudeCommandSet() / piPromptSet() / checkParity().
 * Fixture trees pair every exclusion with a control so a filter that drops
 * everything (or nothing) fails.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  claudeCommandSet,
  piPromptSet,
  checkParity,
  checkForwarding,
  dispatcherKeywords,
  skillKeywords,
  promptSkill,
} from '../src/command-parity';

function cmdYaml(name: string, visibility = ''): string {
  return [
    'metadata:',
    `  name: "ensemble:${name}"`,
    ...(visibility ? [`  visibility: ${visibility}`] : []),
    '',
  ].join('\n');
}

describe('command parity model', () => {
  let root: string;
  const put = (rel: string, content = 'x'): void => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content, 'utf-8');
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-parity-'));
    put('packages/dev/commands/alpha.yaml', cmdYaml('alpha'));
    put('packages/dev/commands/beta.yaml', cmdYaml('beta'));
    put('packages/dev/commands/secret.yaml', cmdYaml('secret', 'hidden'));
    put('packages/assessment/commands/assess.yaml', cmdYaml('assess'));
    // mirror packages must never contribute
    put('packages/full/commands/mirrored.yaml', cmdYaml('mirrored'));
    put('packages/pi/commands/own.yaml', cmdYaml('own'));
    put('packages/pi/prompts/ensemble-alpha.md');
    put('packages/pi/prompts/ensemble-beta.md');
    put('packages/pi/prompts/_hidden/ensemble-secret.md');
    put('packages/assessment/prompts/ensemble-assess.md');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('claudeCommandSet returns non-hidden commands, none from mirror packages', () => {
    expect(claudeCommandSet(root)).toEqual(['alpha', 'assess', 'beta']);
  });

  it('piPromptSet includes self-contained package prompts and excludes _hidden', () => {
    expect(piPromptSet(root)).toEqual(['alpha', 'assess', 'beta']);
  });

  it('parity holds and a hidden command is not reported missing', () => {
    expect(checkParity(root)).toEqual({ missingInPi: [], extraInPi: [] });
  });

  it('reports a missing Pi prompt by command name', () => {
    fs.rmSync(path.join(root, 'packages/pi/prompts/ensemble-beta.md'));
    expect(checkParity(root).missingInPi).toEqual(['beta']);
  });

  it('reports a missing self-contained prompt (assess)', () => {
    fs.rmSync(path.join(root, 'packages/assessment/prompts/ensemble-assess.md'));
    expect(checkParity(root).missingInPi).toEqual(['assess']);
  });

  it('reports a Pi prompt with no Claude command, and a hidden prompt exposed in the list', () => {
    put('packages/pi/prompts/ensemble-secret.md');
    put('packages/pi/prompts/ensemble-ghost.md');
    expect(checkParity(root).extraInPi).toEqual(['ghost', 'secret']);
  });

  it('real repo: every Claude command has a Pi prompt', () => {
    const repo = path.resolve(__dirname, '..', '..', '..');
    expect(checkParity(repo)).toEqual({ missingInPi: [], extraInPi: [] });
    expect(piPromptSet(repo)).toContain('assess');
  });
});

/** Argument and workflow forwarding (REQ-002). */
describe('command forwarding', () => {
  let root: string;
  const put = (rel: string, content: string): void => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content, 'utf-8');
  };
  const cmd = (name: string, skill: string, hint?: string): string =>
    [
      'metadata:',
      `  name: "ensemble:${name}"`,
      ...(hint ? [`  argument_hint: "${hint}"`] : []),
      `skill: ${skill}`,
      '',
    ].join('\n');
  const prompt = (skill: string, args = '$ARGUMENTS'): string =>
    `<!-- Skill: ${skill} -->\n\nLoad \`skill://${skill}\`. Use this value: ${args}\n`;
  const skillMd = (kws: string[], trailer = ''): string =>
    ['# s', '1. Parse it.', ...kws.map((k) => `- **\`${k}\`** - does ${k}`), '', trailer].join('\n');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-fwd-'));
    put('packages/dev/commands/fix.yaml', cmd('fix', 'ensemble-fix', '[--issue N]'));
    put('packages/pi/prompts/ensemble-fix.md', prompt('ensemble-fix'));
    put('packages/dev/commands/feat.yaml', cmd('feat', 'ensemble-feat', '<new|status> [args...]'));
    put('packages/pi/prompts/ensemble-feat.md', prompt('ensemble-feat'));
    put('packages/pi/skills/ensemble-feat/SKILL.md', skillMd(['new', 'status']));
    put('packages/assessment/commands/assess.yaml', cmd('assess', 'ensemble-assess', '<repo|team>'));
    put('packages/assessment/prompts/ensemble-assess.md', prompt('ensemble-assess'));
    put(
      'packages/assessment/skills/ensemble-assess/SKILL.md',
      ['# a', '1. Parse.', '3. `repo` -> `skill://x` - r', '4. `team` -> `skill://y` - t', '### Step 2', '4. `purpose` -> z'].join('\n')
    );
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('passes when every prompt forwards $ARGUMENTS to its skill and keywords match', () => {
    expect(checkForwarding(root)).toEqual([]);
  });

  it('flags a prompt that drops $ARGUMENTS, naming the command', () => {
    put('packages/pi/prompts/ensemble-fix.md', prompt('ensemble-fix', 'nothing'));
    expect(checkForwarding(root)).toEqual([
      { command: 'fix', problem: 'prompt does not forward $ARGUMENTS' },
    ]);
  });

  it('flags a prompt that names a different skill', () => {
    put('packages/pi/prompts/ensemble-fix.md', prompt('ensemble-other'));
    const issues = checkForwarding(root);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toEqual({
      command: 'fix',
      problem: 'prompt names skill ensemble-other, source names ensemble-fix',
    });
  });

  it('flags a prompt whose header names the skill but whose body does not load it', () => {
    put('packages/pi/prompts/ensemble-fix.md', '<!-- Skill: ensemble-fix -->\n$ARGUMENTS\n');
    expect(checkForwarding(root)[0].problem).toBe('prompt does not load skill://ensemble-fix');
  });

  it('flags a dispatcher whose shipped keywords differ from the source (missing and extra)', () => {
    put('packages/pi/skills/ensemble-feat/SKILL.md', skillMd(['new']));
    expect(checkForwarding(root)[0].problem).toContain('[new] differ from source [new, status]');
    put('packages/pi/skills/ensemble-feat/SKILL.md', skillMd(['new', 'status', 'bogus']));
    expect(checkForwarding(root)[0].problem).toContain('[bogus, new, status] differ');
  });

  it('checks a self-contained dispatcher against its own package skill, ignoring later tables', () => {
    expect(checkForwarding(root)).toEqual([]);
    put('packages/assessment/skills/ensemble-assess/SKILL.md', '# a\n3. `repo` -> `skill://x` - r\n');
    expect(checkForwarding(root)[0].command).toBe('assess');
  });

  it('keyword parsers: only a leading <a|b> hint is a dispatcher', () => {
    expect(dispatcherKeywords('<new|resume|status> [args...]')).toEqual(['new', 'resume', 'status']);
    expect(dispatcherKeywords('[--all | <filter>]')).toEqual([]);
    expect(dispatcherKeywords('--trd <p> [--mode a|b]')).toEqual([]);
    expect(dispatcherKeywords(undefined)).toEqual([]);
    expect(skillKeywords(skillMd(['b', 'a'], '### H\n- **`late`** - x'))).toEqual(['a', 'b']);
    expect(promptSkill('<!-- Skill: s-1 -->')).toBe('s-1');
    expect(promptSkill('none')).toBeUndefined();
  });

  it('real repo: every prompt forwards its arguments to the same skill; dispatchers match', () => {
    const repo = path.resolve(__dirname, '..', '..', '..');
    expect(checkForwarding(repo)).toEqual([]);
    expect(dispatcherKeywords('<new|resume|status|abandon> [args...]')).toHaveLength(4);
  });

  it('real repo: ensemble-fix-issue passes $ARGUMENTS to the ensemble-fix-issue skill (AC-002-1)', () => {
    const repo = path.resolve(__dirname, '..', '..', '..');
    const body = fs.readFileSync(path.join(repo, 'packages/pi/prompts/ensemble-fix-issue.md'), 'utf-8');
    expect(body).toContain('$ARGUMENTS');
    expect(promptSkill(body)).toBe('ensemble-fix-issue');
    expect(body).toContain('skill://ensemble-fix-issue');
  });

  it('real repo: ensemble-feature ships exactly the source dispatcher keywords (AC-002-2)', () => {
    const repo = path.resolve(__dirname, '..', '..', '..');
    const yaml = fs.readFileSync(path.join(repo, 'packages/development/commands/feature.yaml'), 'utf-8');
    const hint = /argument_hint:\s*"?([^"\n]+)"?/.exec(yaml)?.[1];
    const expected = dispatcherKeywords(hint);
    expect(expected.length).toBeGreaterThan(1);
    const skill = fs.readFileSync(path.join(repo, 'packages/pi/skills/ensemble-feature/SKILL.md'), 'utf-8');
    expect(skillKeywords(skill)).toEqual(expected);
  });
});

/**
 * Mutation proof (REQ-008, AC-008-1/AC-008-2). Works on a copy of the real command YAMLs and
 * Pi prompts, so the Claude command set is derived from the sources and nothing here lists
 * command names by hand.
 */
describe('parity mutation proof on a copy of the real sources', () => {
  const repo = path.resolve(__dirname, '..', '..', '..');
  let copy: string;

  const copyDir = (rel: string): void => {
    const from = path.join(repo, rel);
    if (!fs.existsSync(from)) return;
    fs.cpSync(from, path.join(copy, rel), { recursive: true });
  };

  beforeEach(() => {
    copy = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-parity-mut-'));
    for (const pkg of fs.readdirSync(path.join(repo, 'packages'))) {
      copyDir(path.join('packages', pkg, 'commands'));
      copyDir(path.join('packages', pkg, 'prompts'));
    }
  });
  afterEach(() => fs.rmSync(copy, { recursive: true, force: true }));

  it('the unmodified copy is in parity (control)', () => {
    expect(claudeCommandSet(copy).length).toBeGreaterThan(30);
    expect(checkParity(copy)).toEqual({ missingInPi: [], extraInPi: [] });
  });

  it('removing the Pi prompt of any one command fails and names that command (AC-008-1)', () => {
    for (const name of claudeCommandSet(copy)) {
      const removed: string[] = [];
      for (const pkg of fs.readdirSync(path.join(copy, 'packages'))) {
        const f = path.join(copy, 'packages', pkg, 'prompts', `ensemble-${name}.md`);
        if (fs.existsSync(f)) {
          fs.renameSync(f, `${f}.removed`);
          removed.push(f);
        }
      }
      expect(removed.length).toBeGreaterThan(0);
      expect(checkParity(copy).missingInPi).toEqual([name]);
      for (const f of removed) fs.renameSync(`${f}.removed`, f);
    }
    expect(checkParity(copy)).toEqual({ missingInPi: [], extraInPi: [] });
  });

  it('a new command with its generated prompt passes with no edit to the check (AC-008-2)', () => {
    const put = (rel: string, content: string): void => {
      const f = path.join(copy, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, content, 'utf-8');
    };
    put('packages/development/commands/brand-new.yaml', cmdYaml('brand-new'));
    expect(checkParity(copy).missingInPi).toEqual(['brand-new']);
    put('packages/pi/prompts/ensemble-brand-new.md', 'x');
    expect(claudeCommandSet(copy)).toContain('brand-new');
    expect(checkParity(copy)).toEqual({ missingInPi: [], extraInPi: [] });
  });
});
