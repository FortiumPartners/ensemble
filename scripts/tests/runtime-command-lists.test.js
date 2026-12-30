'use strict';
/**
 * TRD-008 audit guard (PRD REQ-005, AC-005-1): in every runtime that lists skills as commands, no skill
 * without a slash command appears in the command list.
 *
 * Audit finding (see the commit message): neither Codex nor OpenCode registers every shipped skill as a
 * command the way Pi's `/skill:<name>` does. Codex keeps command skills under `.codex/skills/commands/`
 * and its other skills elsewhere; OpenCode builds `opencode.json#command` and `.opencode/commands/` from
 * the command YAML only. So there is no leak to fix, and these tests keep it that way. The expected
 * command set is derived from the sources (`packages/*\/commands/*.yaml`), never from a hand-kept list.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');
const { MIRROR_PACKAGES } = require('../lib/mirror-packages');

const ROOT = path.resolve(__dirname, '..', '..');
const PACKAGES = path.join(ROOT, 'packages');

/** Bare names of every command defined in the sources (mirror packages repeat them, so they are skipped). */
function sourceCommandNames() {
  const names = [];
  for (const pkg of fs.readdirSync(PACKAGES)) {
    if (MIRROR_PACKAGES.has(pkg)) continue;
    const dir = path.join(PACKAGES, pkg, 'commands');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.yaml')) continue;
      const data = yaml.load(fs.readFileSync(path.join(dir, f), 'utf-8'));
      names.push(String(data.metadata.name).replace(/^ensemble:/, ''));
    }
  }
  return names.sort();
}

/** Names of every non-command skill the sources ship (framework, adapter and shared skills). */
function sourceNonCommandSkills(commandNames) {
  const commandSkillNames = new Set(commandNames.map((n) => `ensemble-${n}`));
  const names = new Set();
  for (const pkg of fs.readdirSync(PACKAGES)) {
    if (MIRROR_PACKAGES.has(pkg)) continue;
    const dir = path.join(PACKAGES, pkg, 'skills');
    if (!fs.existsSync(dir)) continue;
    for (const s of fs.readdirSync(dir, { withFileTypes: true })) {
      if (s.isDirectory() && fs.existsSync(path.join(dir, s.name, 'SKILL.md'))) names.add(s.name);
    }
  }
  return [...names].filter((n) => !commandSkillNames.has(n)).sort();
}

const COMMANDS = sourceCommandNames();
const NON_COMMAND_SKILLS = sourceNonCommandSkills(COMMANDS);

describe('runtime command lists leave out skills without a slash command (REQ-005)', () => {
  it('the sources define commands and non-command skills to tell apart', () => {
    expect(COMMANDS.length).toBeGreaterThan(30);
    expect(NON_COMMAND_SKILLS).toEqual(expect.arrayContaining(['react', 'jest', 'tool-path-resolution']));
  });

  describe('Codex', () => {
    const commandsDir = path.join(ROOT, 'packages', 'codex', '.codex', 'skills', 'commands');

    it('lists exactly one command skill per command and no other skill', () => {
      const listed = fs.readdirSync(commandsDir).sort();
      expect(listed).toEqual(COMMANDS.map((n) => `ensemble-${n}`).sort());
    });

    it('lists no non-command skill among its commands', () => {
      const listed = new Set(fs.readdirSync(commandsDir));
      expect(NON_COMMAND_SKILLS.filter((n) => listed.has(n))).toEqual([]);
    });

    it('its AGENTS.md command count matches the commands and its command glob names only command skills', () => {
      const agentsMd = fs.readFileSync(path.join(ROOT, 'packages', 'codex', 'AGENTS.md'), 'utf-8');
      expect(agentsMd).toContain(`${COMMANDS.length} command skills`);
      expect(agentsMd).toContain('.codex/skills/commands/ensemble-*/SKILL.md');
    });
  });

  describe('OpenCode', () => {
    let outDir;
    let configCommands;
    let commandFiles;

    beforeAll(() => {
      outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-oc-cmds-'));
      execFileSync(
        process.execPath,
        [path.join(ROOT, 'scripts', 'generate-opencode', 'index.js'), '--force', '--output-dir', outDir],
        { cwd: ROOT, stdio: 'pipe' }
      );
      const config = JSON.parse(fs.readFileSync(path.join(outDir, 'opencode.json'), 'utf-8'));
      configCommands = Object.keys(config.command || {}).sort();
      commandFiles = fs
        .readdirSync(path.join(outDir, '.opencode', 'commands', 'ensemble'))
        .filter((f) => f.endsWith('.md'))
        .map((f) => f.replace(/\.md$/, ''))
        .sort();
    });

    afterAll(() => {
      fs.rmSync(outDir, { recursive: true, force: true });
    });

    it('lists exactly the commands in opencode.json and in .opencode/commands', () => {
      expect(configCommands).toEqual(COMMANDS.map((n) => `ensemble:${n}`).sort());
      expect(commandFiles).toEqual(COMMANDS);
    });

    it('lists no entry that is not a command in the sources (a skill sharing a command name is not a leak)', () => {
      // `reqnroll` is both a framework skill and the command `ensemble:reqnroll`; only the command is listed.
      const notCommands = (names) => names.filter((n) => !COMMANDS.includes(n));
      expect(notCommands(configCommands.map((c) => c.replace(/^ensemble:/, '')))).toEqual([]);
      expect(notCommands(commandFiles)).toEqual([]);
      expect(configCommands.filter((c) => !c.startsWith('ensemble:'))).toEqual([]);
    });
  });
});
