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

module.exports = { TIER_TO_ALIAS, resolveModelAlias };
