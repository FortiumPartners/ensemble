/**
 * ensemble-pi extension: keep skills out of Pi's slash-command list.
 *
 * Pi registers every loaded skill as `/skill:<name>`. A skill that no slash command fronts
 * should not appear in the command list, and one that does should appear once, as that
 * command. This extension stacks an autocomplete provider that drops the `skill:<name>`
 * entries of the skills listed in the generated `skill-commands.json`. Only the suggestion
 * list is filtered: the skills stay loaded, so the agent still finds them and a typed
 * `/skill:<name>` still runs (completion application and submission are delegated untouched).
 *
 * The manifest is read once at activation. Every failure path leaves the list unchanged and
 * throws nothing.
 *
 * @module ensemble-pi/extension/skill-command-filter
 */

import * as fs from 'fs';
import * as path from 'path';

/** Structural subset of pi-tui's AutocompleteItem; the real type is not a dependency here. */
export interface SuggestionItem {
  value: string;
  label?: string;
  [key: string]: unknown;
}

export interface Suggestions {
  items: SuggestionItem[];
  prefix: string;
}

export interface AutocompleteProviderLike {
  getSuggestions(...args: any[]): Promise<Suggestions | null>;
  [key: string]: unknown;
}

const SKILL_PREFIX = 'skill:';

/** Name of the skill an autocomplete item stands for, or null when it is not a skill entry. */
function skillNameOf(item: SuggestionItem): string | null {
  for (const candidate of [item.value, item.label]) {
    if (typeof candidate !== 'string') continue;
    const text = candidate.startsWith('/') ? candidate.slice(1) : candidate;
    if (text.startsWith(SKILL_PREFIX)) return text.slice(SKILL_PREFIX.length).split(/\s/)[0];
  }
  return null;
}

/** Drop the `skill:<name>` items whose name is in `hidden`; everything else is kept in order. */
export function filterSkillItems<T extends SuggestionItem>(items: T[], hidden: ReadonlySet<string>): T[] {
  return items.filter((item) => {
    const name = skillNameOf(item);
    return name === null || !hidden.has(name);
  });
}

/**
 * Read the skill names from `skill-commands.json`. Returns null when the file is missing,
 * unparsable or not the expected shape (`{ skills: { <name>: string | null } }`).
 */
export function loadHiddenSkills(manifestPath: string): Set<string> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const skills = (parsed as { skills?: unknown }).skills;
    if (typeof skills !== 'object' || skills === null || Array.isArray(skills)) return null;
    return new Set(Object.keys(skills));
  } catch {
    return null;
  }
}

/**
 * Wrap `current` so its suggestions no longer list the hidden skills. Everything else is
 * delegated to `current` itself, with methods bound to it, so a provider that keeps state in
 * `#private` fields keeps working (`Object.create(current)` would run its methods against the
 * wrapper, where those fields do not exist, and throw).
 */
export function wrapProvider<P extends AutocompleteProviderLike>(current: P, hidden: ReadonlySet<string>): P {
  const getSuggestions = async (...args: unknown[]) => {
    const result = await current.getSuggestions(...args);
    if (!result || !Array.isArray(result.items)) return result;
    return { ...result, items: filterSkillItems(result.items, hidden) };
  };
  return new Proxy(current, {
    get(target, prop) {
      if (prop === 'getSuggestions') return getSuggestions;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

interface PiLike {
  on?: (event: string, handler: (event: unknown, ctx: any) => unknown) => unknown;
}

/** The manifest sits at the package root, two levels above src/extension and dist/extension. */
const MANIFEST_PATH = path.resolve(__dirname, '..', '..', 'skill-commands.json');

/**
 * Pi extension entry point. The autocomplete hook lives on the UI context, which Pi hands
 * to `session_start`, so the provider is stacked there. Pi clears every stacked provider when
 * the UI resets (a session switch or `/reload`) and `/reload` fires `session_start` again, so
 * the provider is stacked on each `session_start`: a once-only guard would leave the list
 * unfiltered after a reset. A runtime without `addAutocompleteProvider` (or without a UI)
 * is skipped silently.
 */
export function activate(pi: PiLike, manifestPath: string = MANIFEST_PATH): void {
  try {
    if (!pi || typeof pi.on !== 'function') return;
    const hidden = loadHiddenSkills(manifestPath);
    if (!hidden) return;
    pi.on('session_start', (_event, ctx) => {
      try {
        const ui = ctx?.ui;
        if (!ui || typeof ui.addAutocompleteProvider !== 'function') return;
        ui.addAutocompleteProvider((current: AutocompleteProviderLike) => wrapProvider(current, hidden));
      } catch {
        // never break the session over a list filter
      }
    });
  } catch {
    // fail open
  }
}

export default activate;
