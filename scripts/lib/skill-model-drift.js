'use strict';
/**
 * A skill-backed command (a command YAML with a top-level `skill:` key) is a manifest: its prompt is
 * packages/<pkg>/skills/<skill>/SKILL.md. The tier lives in the manifest's `metadata.model`, but a command
 * manifest of this kind is never rendered, so under Claude Code (ensemble-full ships skills only) the only
 * place a tier can take effect is the skill's own front matter. This finds every skill whose `model:` line
 * disagrees with its manifest's tier: missing, stale, or present when the manifest declares none.
 */

const fs = require('fs');
const path = require('path');
const { resolveModelAlias } = require('./model-tier');

/** The front matter block of a markdown file (text between the first two `---` lines), or ''. */
function frontMatterOf(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : '';
}

/** The skill's top-level `model:` value with quotes removed, or null. Indented keys (metadata) do not count. */
function skillModel(markdown) {
  const match = frontMatterOf(markdown).match(/^model:\s*(.*?)\s*$/m);
  return match ? match[1].replace(/^(['"])(.*)\1$/, '$2') : null;
}

/**
 * @param {string} root repository root
 * @returns {string[]} one message per drifted skill, sorted
 */
function findSkillModelDrift(root) {
  const errors = [];
  const packagesDir = path.join(root, 'packages');
  if (!fs.existsSync(packagesDir)) return errors;
  for (const pkg of fs.readdirSync(packagesDir)) {
    const commandsDir = path.join(packagesDir, pkg, 'commands');
    if (!fs.existsSync(commandsDir) || !fs.statSync(commandsDir).isDirectory()) continue;
    for (const file of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.yaml'))) {
      const manifestPath = path.join(commandsDir, file);
      const yaml = fs.readFileSync(manifestPath, 'utf8');
      const skill = yaml.match(/^skill:\s*(\S+)\s*$/m);
      if (!skill) continue;
      const rel = path.relative(root, manifestPath);
      const skillPath = path.join(packagesDir, pkg, 'skills', skill[1], 'SKILL.md');
      if (!fs.existsSync(skillPath)) {
        errors.push(`${rel}: skill ${skill[1]} has no ${path.relative(root, skillPath)}`);
        continue;
      }
      const tier = (yaml.match(/^ {2}model:\s+(\S+)\s*$/m) || [])[1] || null;
      const expected = tier === null ? null : resolveModelAlias(tier);
      const actual = skillModel(fs.readFileSync(skillPath, 'utf8'));
      if (actual !== expected) {
        const want = expected === null ? 'no model: line (the command declares no tier)' : `model: "${expected}" (command tier ${tier})`;
        errors.push(`${path.relative(root, skillPath)}: has ${actual === null ? 'no model: line' : `model: ${actual}`}, expected ${want}`);
      }
    }
  }
  return errors.sort();
}

module.exports = { findSkillModelDrift, skillModel, frontMatterOf };
