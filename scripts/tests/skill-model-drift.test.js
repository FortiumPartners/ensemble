'use strict';
/**
 * A skill-backed command's tier (#541): the manifest's `metadata.model` must reach the skill's own front matter,
 * because ensemble-full ships skills only and Claude Code reads `model:` from a skill, not from the manifest.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { findSkillModelDrift, skillModel } = require('../lib/skill-model-drift');

const REPO = path.resolve(__dirname, '../..');

describe('skillModel', () => {
  test('reads a quoted or bare top-level model line', () => {
    expect(skillModel('---\nname: a\nmodel: "opus"\n---\nbody')).toBe('opus');
    expect(skillModel('---\nname: a\nmodel: sonnet\n---\nbody')).toBe('sonnet');
  });
  test('ignores an indented model key under metadata, and text after the front matter', () => {
    expect(skillModel('---\nname: a\nmetadata:\n  model: opus\n---\nmodel: haiku\n')).toBeNull();
  });
});

describe('findSkillModelDrift on a fixture', () => {
  let root;
  const write = (rel, text) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const manifest = (name, tier) =>
    write(`packages/p/commands/${name}.yaml`, `metadata:\n  name: ${name}\n${tier ? `  model: ${tier}\n` : ''}\nskill: ensemble-${name}\n`);
  const skill = (name, model) =>
    write(`packages/p/skills/ensemble-${name}/SKILL.md`, `---\nname: ensemble-${name}\n${model ? `model: "${model}"\n` : ''}metadata:\n  version: "1.0.0"\n---\nbody\n`);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-model-drift-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('each tier maps to its alias and a matching skill is clean', () => {
    manifest('hi', 'high'); skill('hi', 'opus');
    manifest('mid', 'medium'); skill('mid', 'sonnet');
    manifest('lo', 'low'); skill('lo', 'haiku');
    manifest('none', null); skill('none', null);
    expect(findSkillModelDrift(root)).toEqual([]);
  });

  test('a skill that lost its tier is reported (the #541 failure)', () => {
    manifest('hi', 'high'); skill('hi', null);
    expect(findSkillModelDrift(root)).toEqual([
      'packages/p/skills/ensemble-hi/SKILL.md: has no model: line, expected model: "opus" (command tier high)',
    ]);
  });

  test('a wrong alias, and a pin the manifest does not declare, are reported', () => {
    manifest('mid', 'medium'); skill('mid', 'opus');
    manifest('none', null); skill('none', 'haiku');
    const errors = findSkillModelDrift(root);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/ensemble-mid.*has model: opus, expected model: "sonnet"/);
    expect(errors[1]).toMatch(/ensemble-none.*has model: haiku, expected no model: line/);
  });

  test('a manifest naming a skill that does not exist is reported, and a plain command is ignored', () => {
    manifest('gone', 'high');
    write('packages/p/commands/plain.yaml', 'metadata:\n  name: plain\n  model: high\n');
    expect(findSkillModelDrift(root)).toEqual([expect.stringMatching(/skill ensemble-gone has no packages\/p\/skills\/ensemble-gone\/SKILL.md/)]);
  });
});

describe('this repository', () => {
  test('every skill-backed command\'s skill carries its command tier', () => {
    expect(findSkillModelDrift(REPO)).toEqual([]);
  });
});
