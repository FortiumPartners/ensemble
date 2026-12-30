#!/usr/bin/env node
'use strict';
/**
 * Lint script: scans all command and agent YAML files for model: fields
 * and validates them against the supported tier aliases (high/medium/low).
 * The generator maps tiers to Claude Code's portable model aliases
 * (opus/sonnet/haiku) at build time; a pinned model id would 400 on Bedrock.
 * It also validates per-phase `Model: <tier|model-id>` lines in skill markdown
 * (a phase or step may run on a different model from the command; only these
 * lines accept a Claude model id). LINT_MODEL_IDS_ROOT overrides the scanned root (tests).
 * Exit 0 = all clean; Exit 1 = unknown model values found.
 */
const path = require('path');
const fs = require('fs');

const ROOT = process.env.LINT_MODEL_IDS_ROOT ? path.resolve(process.env.LINT_MODEL_IDS_ROOT) : path.resolve(__dirname, '..');
const { findSkillModelDrift } = require('./lib/skill-model-drift');
const { isTier, isValidModelValue, findPhaseModelLines } = require('./lib/model-tier');

function findYamlFiles() {
  const results = [];

  const packagesDir = path.join(ROOT, 'packages');
  if (!fs.existsSync(packagesDir)) {
    return results;
  }

  const packages = fs.readdirSync(packagesDir).filter(name => {
    const stat = fs.statSync(path.join(packagesDir, name));
    return stat.isDirectory();
  });

  for (const pkg of packages) {
    const pkgDir = path.join(packagesDir, pkg);

    // packages/*/agents/*.yaml
    const agentsDir = path.join(pkgDir, 'agents');
    if (fs.existsSync(agentsDir)) {
      const agentFiles = fs.readdirSync(agentsDir).filter(f => f.endsWith('.yaml'));
      for (const f of agentFiles) {
        results.push(path.join(agentsDir, f));
      }
    }

    // packages/*/commands/**/*.yaml (recursive)
    const commandsDir = path.join(pkgDir, 'commands');
    if (fs.existsSync(commandsDir)) {
      collectYamlFiles(commandsDir, results);
    }
  }

  return results;
}

function collectYamlFiles(dir, results) {
  const entries = fs.readdirSync(dir);
  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      collectYamlFiles(fullPath, results);
    } else if (entry.endsWith('.yaml')) {
      results.push(fullPath);
    }
  }
}

function extractModelValue(yamlContent) {
  // Simple regex: match "  model: value" or "model: value" at start of line
  // Return the value string or null if not found
  // Do NOT parse full YAML — just extract the metadata model field
  const match = yamlContent.match(/^ {2}model:\s+(\S+)\s*$/m) || yamlContent.match(/^model:\s+(\S+)\s*$/m);
  return match ? match[1] : null;
}

/** packages/<pkg>/skills/<skill>/SKILL.md and references/*.md, where a `Model:` line may appear. */
function findSkillMarkdownFiles(root) {
  const results = [];
  const packagesDir = path.join(root, 'packages');
  if (!fs.existsSync(packagesDir)) return results;
  for (const pkg of fs.readdirSync(packagesDir)) {
    const skillsDir = path.join(packagesDir, pkg, 'skills');
    if (!fs.existsSync(skillsDir) || !fs.statSync(skillsDir).isDirectory()) continue;
    for (const skill of fs.readdirSync(skillsDir)) {
      const skillDir = path.join(skillsDir, skill);
      if (!fs.statSync(skillDir).isDirectory()) continue;
      const skillFile = path.join(skillDir, 'SKILL.md');
      if (fs.existsSync(skillFile)) results.push(skillFile);
      const refs = path.join(skillDir, 'references');
      if (fs.existsSync(refs) && fs.statSync(refs).isDirectory()) {
        for (const f of fs.readdirSync(refs).filter(n => n.endsWith('.md'))) results.push(path.join(refs, f));
      }
    }
  }
  return results;
}

/** One message per invalid per-phase `Model:` line under root. */
function findPhaseModelErrors(root) {
  const errors = [];
  for (const file of findSkillMarkdownFiles(root)) {
    for (const { line, heading, value } of findPhaseModelLines(fs.readFileSync(file, 'utf8'))) {
      if (!isValidModelValue(value)) {
        errors.push(
          `${path.relative(root, file)}:${line}: Model: ${value} under "${heading}" (not a valid tier or Claude model id — use high, medium, low, or e.g. claude-sonnet-4-6)`
        );
      }
    }
  }
  return errors;
}

function main() {
  const yamlFiles = findYamlFiles();
  const errors = [];

  for (const filePath of yamlFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const modelValue = extractModelValue(content);
    const relPath = path.relative(ROOT, filePath);
    if (!modelValue) {
      // An agent without a tier inherits the parent session's model (often
      // Opus). Commands may omit it; agents may not.
      if (path.basename(path.dirname(filePath)) === 'agents') {
        errors.push(`${relPath}: missing model: (agents must declare high, medium, or low)`);
      }
      continue;
    }
    if (!isTier(modelValue)) {
      errors.push(`${relPath}: model: ${modelValue} (not a valid tier — use high, medium, or low)`);
    }
  }

  errors.push(...findPhaseModelErrors(ROOT));

  // A skill-backed command's tier only takes effect through the skill's own front matter.
  errors.push(...findSkillModelDrift(ROOT));

  if (errors.length > 0) {
    console.error('Model ID lint FAILED:');
    errors.forEach(e => console.error('  ' + e));
    process.exit(1);
  } else {
    console.log(`Model ID lint passed — ${yamlFiles.length} files scanned, all model: values are valid.`);
    process.exit(0);
  }
}

if (require.main === module) main();

module.exports = { extractModelValue, findPhaseModelErrors, findSkillMarkdownFiles };
