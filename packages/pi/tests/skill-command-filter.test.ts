import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import activate, { activate as namedActivate, filterSkillItems } from '../src/extension/skill-command-filter';
import type { AutocompleteProviderLike } from '../src/extension/skill-command-filter';

function manifest(skills: Record<string, string | null>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-filter-'));
  const file = path.join(dir, 'skill-commands.json');
  fs.writeFileSync(file, JSON.stringify({ skills }));
  return file;
}

function fakePi() {
  const handlers: Record<string, (e: unknown, c: any) => unknown> = {};
  const factories: Array<(p: any) => any> = [];
  const pi = { on: (ev: string, h: any) => { handlers[ev] = h; } };
  const ctx = { ui: { addAutocompleteProvider: (f: any) => factories.push(f) } };
  return { pi, ctx, handlers, factories };
}

const items = [
  { value: 'skill:jest', label: 'skill:jest' },
  { value: 'ensemble-fix-issue', label: 'ensemble-fix-issue' },
];
const base = { getSuggestions: async () => ({ items, prefix: '/' }), applyCompletion: () => 'applied' };

describe('skill command filter', () => {
  it('exports activate as named and default', () => {
    expect(namedActivate).toBe(activate);
  });

  it('keeps only the command when a skill entry is hidden', () => {
    const out = filterSkillItems(items, new Set(['jest']));
    expect(out.map((i) => i.value)).toEqual(['ensemble-fix-issue']);
  });

  it('drops hidden skills through the stacked provider', async () => {
    const { pi, ctx, handlers, factories } = fakePi();
    activate(pi, manifest({ jest: null }));
    handlers.session_start({}, ctx);
    const provider = factories[0](base);
    const res = await provider.getSuggestions([], 0, 1, {});
    expect(res.items.map((i: any) => i.value)).toEqual(['ensemble-fix-issue']);
    expect(provider.applyCompletion()).toBe('applied');
  });

  it('keeps a provider with #private state working through the wrapper', async () => {
    class Stateful {
      #applied = 0;
      async getSuggestions() {
        return { items, prefix: '/' };
      }
      applyCompletion() {
        this.#applied += 1;
        return this.#applied;
      }
    }
    const { pi, ctx, handlers, factories } = fakePi();
    activate(pi, manifest({ jest: null }));
    handlers.session_start({}, ctx);
    const provider = factories[0](new Stateful());
    const res = await provider.getSuggestions([], 0, 1, {});
    expect(res.items.map((i: { value: string }) => i.value)).toEqual(['ensemble-fix-issue']);
    expect(provider.applyCompletion()).toBe(1);
    expect(provider.applyCompletion()).toBe(2);
  });

  it('filters again after the host clears its stacked providers and restarts the session', async () => {
    type Wrap = (current: AutocompleteProviderLike) => AutocompleteProviderLike;
    const wrappers: Wrap[] = [];
    const ui = { addAutocompleteProvider: (wrap: Wrap) => wrappers.push(wrap) };
    const { pi, handlers } = fakePi();
    activate(pi, manifest({ jest: null }));
    handlers.session_start({}, { ui });
    wrappers.length = 0; // Pi's resetExtensionUI() on /reload or a session switch
    handlers.session_start({}, { ui });
    const provider = wrappers.reduce<AutocompleteProviderLike>((current, wrap) => wrap(current), base);
    const res = await provider.getSuggestions([], 0, 1, {});
    expect(res?.items.map((i) => i.value)).toEqual(['ensemble-fix-issue']);
  });

  it('leaves the list unchanged and does not throw when the manifest is unresolvable', () => {
    const { pi, handlers, factories } = fakePi();
    expect(() => activate(pi, '/nonexistent/skill-commands.json')).not.toThrow();
    expect(handlers.session_start).toBeUndefined();
    expect(factories).toHaveLength(0);
  });

  it('skips silently without addAutocompleteProvider', () => {
    const { pi, handlers } = fakePi();
    activate(pi, manifest({ jest: null }));
    expect(() => handlers.session_start({}, { ui: {} })).not.toThrow();
    expect(() => handlers.session_start({}, {})).not.toThrow();
    expect(() => activate({} as any, manifest({ jest: null }))).not.toThrow();
  });

  it('only filters the list: a skill not in the manifest is kept', () => {
    expect(filterSkillItems([{ value: 'skill:other' }], new Set(['jest']))).toHaveLength(1);
  });
});
