/**
 * Parity model between Claude Code commands and Pi prompts.
 *
 * Claude offers `/ensemble:<cmd>` for every non-hidden command YAML under
 * packages/<pkg>/commands/ (mirror packages excluded). Pi spells the same
 * command `/ensemble-<cmd>`, one `prompts/ensemble-<cmd>.md` per command, in
 * ensemble-pi (packages/pi) or in a self-contained package. Hidden commands
 * live under prompts/_hidden/ and are excluded from both sides.
 *
 * Both sets are returned as sorted bare command names (no `ensemble:` or
 * `ensemble-` prefix) so they compare directly.
 *
 * @module ensemble-pi/command-parity
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { MIRROR_PACKAGES, SELF_CONTAINED_PI_PACKAGES } from './self-contained-packages';

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function dirsOf(dir: string): string[] {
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

function filesOf(dir: string, ext: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(ext))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Bare names of every non-hidden Claude command; mirror packages are never sources. */
export function claudeCommandSet(sourceRoot: string): string[] {
  const packagesDir = path.join(sourceRoot, 'packages');
  const names = new Set<string>();
  for (const pkg of dirsOf(packagesDir)) {
    if (has(MIRROR_PACKAGES, pkg)) continue;
    const commandsDir = path.join(packagesDir, pkg, 'commands');
    for (const file of filesOf(commandsDir, '.yaml')) {
      const raw = yaml.load(fs.readFileSync(path.join(commandsDir, file), 'utf-8')) as
        | { metadata?: { name?: unknown; visibility?: unknown } }
        | undefined;
      const name = raw?.metadata?.name;
      if (typeof name !== 'string' || name === '') continue;
      if (raw?.metadata?.visibility === 'hidden') continue;
      names.add(name.replace(/^ensemble:/, ''));
    }
  }
  return [...names].sort();
}

/**
 * Bare names of every Pi prompt in the command list: ensemble-pi's own
 * prompts/*.md plus those of each self-contained package. Non-recursive, as
 * Pi's scan is, so prompts/_hidden/ is never counted.
 */
export function piPromptSet(sourceRoot: string): string[] {
  const packagesDir = path.join(sourceRoot, 'packages');
  const promptDirs = [path.join(packagesDir, 'pi', 'prompts')];
  for (const pkg of Object.keys(SELF_CONTAINED_PI_PACKAGES)) {
    promptDirs.push(path.join(packagesDir, pkg, 'prompts'));
  }
  const names = new Set<string>();
  for (const dir of promptDirs) {
    for (const file of filesOf(dir, '.md')) {
      if (!file.startsWith('ensemble-')) continue;
      names.add(file.slice('ensemble-'.length, -'.md'.length));
    }
  }
  return [...names].sort();
}

export interface ParityReport {
  /** Claude commands with no Pi prompt. */
  missingInPi: string[];
  /** Pi prompts in the list with no non-hidden Claude command. */
  extraInPi: string[];
}

export function checkParity(sourceRoot: string): ParityReport {
  const claude = new Set(claudeCommandSet(sourceRoot));
  const pi = new Set(piPromptSet(sourceRoot));
  return {
    missingInPi: [...claude].filter((n) => !pi.has(n)).sort(),
    extraInPi: [...pi].filter((n) => !claude.has(n)).sort(),
  };
}

// ---------------------------------------------------------------------------
// Argument and workflow forwarding (REQ-002)
// ---------------------------------------------------------------------------

interface ClaudeCommandSource {
  skill?: string;
  argumentHint?: string;
}

function claudeCommandSources(sourceRoot: string): Map<string, ClaudeCommandSource> {
  const packagesDir = path.join(sourceRoot, 'packages');
  const out = new Map<string, ClaudeCommandSource>();
  for (const pkg of dirsOf(packagesDir)) {
    if (has(MIRROR_PACKAGES, pkg)) continue;
    const commandsDir = path.join(packagesDir, pkg, 'commands');
    for (const file of filesOf(commandsDir, '.yaml')) {
      const raw = yaml.load(fs.readFileSync(path.join(commandsDir, file), 'utf-8')) as
        | {
            skill?: unknown;
            metadata?: { name?: unknown; visibility?: unknown; argument_hint?: unknown };
          }
        | undefined;
      const name = raw?.metadata?.name;
      if (typeof name !== 'string' || name === '') continue;
      if (raw?.metadata?.visibility === 'hidden') continue;
      out.set(name.replace(/^ensemble:/, ''), {
        skill: typeof raw?.skill === 'string' ? raw.skill : undefined,
        argumentHint:
          typeof raw?.metadata?.argument_hint === 'string' ? raw.metadata.argument_hint : undefined,
      });
    }
  }
  return out;
}

/** Directory of the package that ships `prompts/ensemble-<name>.md`, or undefined. */
function promptPackageDir(sourceRoot: string, name: string): string | undefined {
  const packagesDir = path.join(sourceRoot, 'packages');
  const pkgs = ['pi', ...Object.keys(SELF_CONTAINED_PI_PACKAGES)];
  for (const pkg of pkgs) {
    const dir = path.join(packagesDir, pkg);
    if (fs.existsSync(path.join(dir, 'prompts', `ensemble-${name}.md`))) return dir;
  }
  return undefined;
}

/**
 * Keywords of a dispatcher command: the leading `<a|b|c>` group of its
 * argument_hint. A hint without that group (flags, optional paths) is not a
 * dispatcher and yields [].
 */
export function dispatcherKeywords(argumentHint: string | undefined): string[] {
  const m = /^\s*<([a-z][a-z0-9-]*(?:\|[a-z][a-z0-9-]*)+)>/.exec(argumentHint ?? '');
  return m ? m[1].split('|').sort() : [];
}

/**
 * Keywords a shipped dispatcher skill routes on: its keyword list, one entry per
 * line as "- **`kw`** -" or "N. `kw` ->". Reading starts at the first such line
 * and stops at the next heading, so later tables (for example assess's
 * `--only` dimensions) are not counted.
 */
export function skillKeywords(skillMarkdown: string): string[] {
  const entry = /^\s*(?:-\s+\*\*`([a-z][a-z0-9-]*)`\*\*|\d+\.\s+`([a-z][a-z0-9-]*)`)\s+(?:-|->)/;
  const found: string[] = [];
  let started = false;
  for (const line of skillMarkdown.split('\n')) {
    const m = entry.exec(line);
    if (m) {
      started = true;
      found.push(m[1] ?? m[2]);
    } else if (started && /^#{1,6}\s/.test(line)) {
      break;
    }
  }
  return [...new Set(found)].sort();
}

/** Skill a Pi prompt names in its `<!-- Skill: x -->` header, or undefined. */
export function promptSkill(promptMarkdown: string): string | undefined {
  return /^<!--\s*Skill:\s*(\S+)\s*-->/m.exec(promptMarkdown)?.[1];
}

export interface ForwardingIssue {
  command: string;
  problem: string;
}

/**
 * For every command present on both sides: the Pi prompt forwards `$ARGUMENTS`,
 * names the same skill as the Claude command and loads it as `skill://<skill>`;
 * for a dispatcher (leading `<a|b>` argument_hint) the keywords of the skill the
 * prompt ships equal those of the YAML source.
 */
export function checkForwarding(sourceRoot: string): ForwardingIssue[] {
  const issues: ForwardingIssue[] = [];
  const sources = claudeCommandSources(sourceRoot);
  for (const name of [...sources.keys()].sort()) {
    const pkgDir = promptPackageDir(sourceRoot, name);
    if (!pkgDir) continue; // a missing prompt is checkParity's finding
    const src = sources.get(name) as ClaudeCommandSource;
    const prompt = fs.readFileSync(path.join(pkgDir, 'prompts', `ensemble-${name}.md`), 'utf-8');
    if (!prompt.includes('$ARGUMENTS')) {
      issues.push({ command: name, problem: 'prompt does not forward $ARGUMENTS' });
    }
    if (src.skill !== undefined) {
      const named = promptSkill(prompt);
      if (named !== src.skill) {
        issues.push({
          command: name,
          problem: `prompt names skill ${named ?? '(none)'}, source names ${src.skill}`,
        });
      } else if (!prompt.includes(`skill://${src.skill}`)) {
        issues.push({ command: name, problem: `prompt does not load skill://${src.skill}` });
      }
    }
    const expected = dispatcherKeywords(src.argumentHint);
    if (expected.length > 0 && src.skill !== undefined) {
      const skillFile = path.join(pkgDir, 'skills', src.skill, 'SKILL.md');
      const actual = fs.existsSync(skillFile)
        ? skillKeywords(fs.readFileSync(skillFile, 'utf-8'))
        : [];
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        issues.push({
          command: name,
          problem: `dispatcher keywords [${actual.join(', ')}] differ from source [${expected.join(', ')}]`,
        });
      }
    }
  }
  return issues;
}
