/**
 * Skill-to-command manifest (`skill-commands.json`).
 *
 * Pi registers every loaded skill as `/skill:<name>`. The ensemble-pi extension hides the
 * ones that no slash command fronts, so it needs to know, for every skill the package ships,
 * which command (if any) fronts it. This module derives that from the generated output:
 *
 *   - skills: every directory under `skills/` of ensemble-pi and of each self-contained
 *     Pi package (SELF_CONTAINED_PI_PACKAGES), each once;
 *   - command: the Pi spelling (`ensemble-<cmd>`) of the non-hidden prompt that fronts the
 *     skill, or `null`. A prompt fronts a skill when it is the stub of a skill-backed command
 *     (its `Skill:` header names the skill) or when the skill is that prompt's own
 *     command-wrapper skill (same stem, see isCommandWrapperSkill). Prompts under
 *     `prompts/_hidden/` are not in the command list and front nothing.
 *
 * The output is deterministic: keys sorted, two-space JSON, one trailing newline.
 *
 * @module ensemble-pi/skill-manifest
 */

import * as fs from 'fs';
import * as path from 'path';
import { skillOfPrompt } from './generated-marker';
import { isCommandWrapperSkill } from './transformers/command-skill-transformer';
import { SELF_CONTAINED_PI_PACKAGES } from './self-contained-packages';

export const SKILL_MANIFEST_FILE = 'skill-commands.json';

export interface SkillManifest {
  /** Skill directory name -> command (`ensemble-<cmd>`) fronting it, or null. */
  skills: Record<string, string | null>;
}

function subdirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function promptFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Build the manifest from the generated output of ensemble-pi (`piRoot`) and of each
 * self-contained package under `<sourceRoot>/packages/<name>`.
 * Throws when one skill name is shipped by two packages with different commands, since
 * the extension keys on the name alone.
 */
export function buildSkillManifest(piRoot: string, sourceRoot: string): SkillManifest {
  const roots = [piRoot];
  for (const pkg of Object.keys(SELF_CONTAINED_PI_PACKAGES)) {
    roots.push(path.join(sourceRoot, 'packages', pkg));
  }

  // Which skill each command in the command list fronts.
  const fronted = new Map<string, string>(); // skill -> command
  const claim = (skill: string, command: string): void => {
    const prior = fronted.get(skill);
    if (prior !== undefined && prior !== command) {
      throw new Error(`skill "${skill}" is fronted by both "${prior}" and "${command}"`);
    }
    fronted.set(skill, command);
  };

  const skills = new Set<string>();
  for (const root of roots) {
    for (const file of promptFiles(path.join(root, 'prompts'))) {
      const command = file.slice(0, -'.md'.length);
      const content = fs.readFileSync(path.join(root, 'prompts', file), 'utf-8');
      const backing = skillOfPrompt(content);
      if (backing !== undefined) claim(backing, command);
    }
    for (const skill of subdirs(path.join(root, 'skills'))) {
      skills.add(skill);
      const skillFile = path.join(root, 'skills', skill, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const prompt = path.join(root, 'prompts', `${skill}.md`);
      if (fs.existsSync(prompt) && isCommandWrapperSkill(skill, fs.readFileSync(skillFile, 'utf-8'))) {
        claim(skill, skill);
      }
    }
  }

  const out: Record<string, string | null> = {};
  for (const skill of [...skills].sort()) out[skill] = fronted.get(skill) ?? null;
  return { skills: out };
}

/** Deterministic text of a manifest: sorted keys, two-space indent, trailing newline. */
export function renderSkillManifest(manifest: SkillManifest): string {
  const sorted: Record<string, string | null> = {};
  for (const k of Object.keys(manifest.skills).sort()) sorted[k] = manifest.skills[k];
  return `${JSON.stringify({ skills: sorted }, null, 2)}\n`;
}

/** Write `<piRoot>/skill-commands.json` unless it already holds the same bytes. */
export function writeSkillManifest(piRoot: string, sourceRoot: string): string {
  const target = path.join(piRoot, SKILL_MANIFEST_FILE);
  const content = renderSkillManifest(buildSkillManifest(piRoot, sourceRoot));
  let current: string | undefined;
  try {
    current = fs.readFileSync(target, 'utf-8');
  } catch {
    current = undefined;
  }
  if (current !== content) fs.writeFileSync(target, content, 'utf-8');
  return target;
}
