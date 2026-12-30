/**
 * TRD-006-TEST: the skill filter, exercised through the extension entry point (`activate`)
 * against the real generated skill-commands.json and the shipped skills/prompts.
 * PRD REQ-004: AC-004-1, AC-004-2, AC-004-3.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import activate from '../src/extension/skill-command-filter';

const PKG = path.resolve(__dirname, '..');
const manifest: { skills: Record<string, string | null> } = JSON.parse(
  fs.readFileSync(path.join(PKG, 'skill-commands.json'), 'utf8'),
);
const skillDirs = fs
  .readdirSync(path.join(PKG, 'skills'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(PKG, 'skills', d.name, 'SKILL.md')))
  .map((d) => d.name);
const promptNames = fs
  .readdirSync(path.join(PKG, 'prompts'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.slice(0, -3));

/** What Pi lists with enableSkillCommands on: every prompt plus one `skill:<name>` per skill. */
const piListing = [
  ...promptNames.map((n) => ({ value: n, label: n })),
  ...skillDirs.map((n) => ({ value: `skill:${n}`, label: `skill:${n}` })),
];

function fakePi() {
  const handlers: Record<string, (e: unknown, c: any) => unknown> = {};
  const factories: Array<(p: any) => any> = [];
  const pi = { on: (ev: string, h: any) => { handlers[ev] = h; } };
  const ctx = { ui: { addAutocompleteProvider: (f: any) => factories.push(f) } };
  return { pi, ctx, handlers, factories };
}

async function suggestions(manifestPath?: string) {
  const { pi, ctx, handlers, factories } = fakePi();
  if (manifestPath === undefined) activate(pi);
  else activate(pi, manifestPath);
  handlers.session_start?.({}, ctx);
  const base = { getSuggestions: async () => ({ items: piListing, prefix: '/' }) };
  const provider = factories.length ? factories[0](base) : base;
  const res = await provider.getSuggestions([], 0, 1, {});
  return res.items.map((i: any) => i.value as string) as string[];
}

describe('skill command filter through activate (real manifest)', () => {
  it('has skills and commands to filter', () => {
    expect(skillDirs.length).toBeGreaterThan(0);
    expect(promptNames.length).toBeGreaterThan(0);
  });

  it('AC-004-1: no listed shipped skill appears in the command list', async () => {
    const values = await suggestions();
    const hiddenListed = skillDirs.filter((n) => n in manifest.skills);
    expect(hiddenListed.length).toBeGreaterThan(0);
    for (const n of hiddenListed) expect(values).not.toContain(`skill:${n}`);
    expect(values.filter((v) => v.startsWith('skill:'))).toEqual([]);
  });

  it('AC-004-2: skills stay loaded and reachable after the filter', async () => {
    const before = piListing.length;
    await suggestions();
    // the filter only wraps suggestions; the session's own skill listing is never mutated
    expect(piListing).toHaveLength(before);
    expect(piListing.filter((i) => i.value.startsWith('skill:'))).toHaveLength(skillDirs.length);
    for (const n of skillDirs) expect(fs.existsSync(path.join(PKG, 'skills', n, 'SKILL.md'))).toBe(true);
  });

  it('AC-004-3: every command-backed skill appears exactly once, as its command', async () => {
    const values = await suggestions();
    const backed = Object.entries(manifest.skills).filter(([, cmd]) => cmd);
    expect(backed.length).toBeGreaterThan(0);
    // a command shipped by a self-contained package (not in this package's prompts) is
    // listed by that package, so only the prompts this package ships are checked here
    const shipped = backed.filter(([, cmd]) => promptNames.includes(cmd as string));
    expect(shipped.length).toBeGreaterThan(0);
    for (const [skill, cmd] of shipped) {
      expect(values.filter((v) => v === cmd)).toHaveLength(1);
      expect(values).not.toContain(`skill:${skill}`);
    }
  });

  it('fails open: a missing manifest leaves the listing unchanged', async () => {
    const values = await suggestions(path.join(os.tmpdir(), 'no-such-dir', 'skill-commands.json'));
    expect(values).toEqual(piListing.map((i) => i.value));
  });

  it('fails open: a malformed manifest leaves the listing unchanged', async () => {
    const dir = fs.mkdtempSync(path.join(os.homedir(), '.openrig-skill-filter-'));
    try {
      const file = path.join(dir, 'skill-commands.json');
      fs.writeFileSync(file, '{not json');
      expect(await suggestions(file)).toEqual(piListing.map((i) => i.value));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('package.json registers the extension that exports activate', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
    expect(pkg.pi.extensions).toEqual(['./dist/extension/skill-command-filter.js']);
    expect(pkg.files).toContain('skill-commands.json');
    expect(typeof activate).toBe('function');
  });
});
