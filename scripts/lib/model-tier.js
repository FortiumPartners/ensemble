/**
 * Model tier mapping shared by the agent and command transformers.
 * Tiers (high/medium/low) map to Claude Code's portable aliases, which resolve
 * per-provider at runtime (Anthropic API, Bedrock, Vertex).
 */

'use strict';

const TIER_TO_ALIAS = { high: 'opus', medium: 'sonnet', low: 'haiku' };

/**
 * Resolve a YAML `model:` value to the alias emitted in generated frontmatter.
 * Non-tier values pass through unchanged for explicit overrides.
 * @param {string} model
 * @returns {string}
 */
function resolveModelAlias(model) {
  return Object.prototype.hasOwnProperty.call(TIER_TO_ALIAS, model) ? TIER_TO_ALIAS[model] : model;
}

/** A Claude model id such as claude-sonnet-4-6, claude-opus-5-5 or claude-haiku-4-5-20251001. */
const MODEL_ID_PATTERN = /^claude-(?:opus|sonnet|haiku|fable)-\d+(?:-\d+)?(?:-\d{8})?$/;

/** True when value is one of the tiers high/medium/low (the only values a command or agent `model:` may take). */
function isTier(value) {
  return Object.prototype.hasOwnProperty.call(TIER_TO_ALIAS, value);
}

/**
 * True when value is a tier (high/medium/low) or a Claude model id. Only per-phase `Model:` lines
 * accept a model id: command and agent `model:` stay tier-only because a pinned first-party id
 * would 400 on Bedrock (see command-transformer.js). The phase's subagent resolves the value at runtime.
 * @param {string} value
 * @returns {boolean}
 */
function isValidModelValue(value) {
  return (
    Object.prototype.hasOwnProperty.call(TIER_TO_ALIAS, value) || MODEL_ID_PATTERN.test(String(value))
  );
}

/**
 * Per-phase model selection. A phase or step in a skill's markdown may declare its own model with a
 * line `Model: <tier|model-id>` directly under its heading (blank lines between are fine). It falls
 * back to the command-level model when absent. This returns every such declaration so the linter can
 * validate it and tooling can read it; code fences are skipped so examples do not count.
 * @param {string} markdown
 * @returns {{line: number, heading: string|null, value: string}[]}
 */
function findPhaseModelLines(markdown) {
  const found = [];
  const lines = String(markdown).split(/\r?\n/);
  let inFence = false;
  let fenceMarker = null;
  let heading = null;
  let headingLine = -1;
  let seenContent = false;
  lines.forEach((text, i) => {
    const fence = text.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      // CommonMark: a fence closes only on the same character, at least as long as the opener.
      if (!inFence) fenceMarker = fence[1];
      else if (fence[1][0] === fenceMarker[0] && fence[1].length >= fenceMarker.length) fenceMarker = null;
      inFence = fenceMarker !== null;
      seenContent = true;
      return;
    }
    if (inFence) return;
    if (/^#{1,6}\s/.test(text)) {
      heading = text.replace(/^#{1,6}\s+/, '').trim();
      headingLine = i;
      seenContent = false;
      return;
    }
    if (text.trim() === '') return;
    const match = text.match(/^Model:\s*(.+?)\s*$/);
    if (match && heading !== null && !seenContent && headingLine >= 0) {
      found.push({ line: i + 1, heading, value: match[1].replace(/^(['"`])(.*)\1$/, '$2') });
    }
    seenContent = true;
  });
  return found;
}

module.exports = { TIER_TO_ALIAS, MODEL_ID_PATTERN, resolveModelAlias, isTier, isValidModelValue, findPhaseModelLines };
