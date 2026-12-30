/**
 * Leak test (REQ-007): Pi lists every loaded skill as `/skill:<name>`. Drive the shipped
 * extension through its real `activate` entry point against the shipped manifest and fail,
 * naming the skill, when any shipped skill still appears in the command list.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import activate from '../src/extension/skill-command-filter';
import { SELF_CONTAINED_PI_PACKAGES } from '../src/self-contained-packages';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const PI_ROOT = path.join(REPO_ROOT, 'packages', 'pi');
const MANIFEST = path.join(PI_ROOT, 'skill-commands.json');

function dirs(p: string): string[] {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

/** Every skill directory ensemble-pi and each self-contained package ships. */
function shippedSkills(): string[] {
  const names = new Set(dirs(path.join(PI_ROOT, 'skills')));
  for (const pkg of Object.keys(SELF_CONTAINED_PI_PACKAGES)) {
    for (const s of dirs(path.join(REPO_ROOT, 'packages', pkg, 'skills'))) names.add(s);
  }
  return [...names].sort();
}

/** Skills still listed as `skill:<name>` after the extension's autocomplete filter ran. */
async function leakedSkills(manifestPath: string, skills: string[]): Promise<string[]> {
  const handlers: Record<string, (e: unknown, c: any) => unknown> = {};
  const factories: Array<(p: any) => any> = [];
  activate({ on: (ev: string, h: any) => { handlers[ev] = h; } }, manifestPath);
  handlers.session_start?.({}, { ui: { addAutocompleteProvider: (f: any) => factories.push(f) } });
  const items = skills.map((s) => ({ value: `skill:${s}`, label: `skill:${s}` }));
  let provider: any = { getSuggestions: async () => ({ items, prefix: '/' }) };
  for (const f of factories) provider = f(provider);
  const res = await provider.getSuggestions([], 0, 1, {});
  return (res?.items ?? []).map((i: any) => String(i.value).replace(/^skill:/, ''));
}

describe('skill leak into the Pi command list', () => {
  it('finds shipped skills to check', () => {
    expect(shippedSkills().length).toBeGreaterThan(0);
  });

  it('lists no shipped skill as /skill:<name> (names any leaked skill)', async () => {
    const leaked = await leakedSkills(MANIFEST, shippedSkills());
    expect({ leaked }).toEqual({ leaked: [] });
  });

  it('names the skill when one is left out of the hidden set', async () => {
    const skills = shippedSkills();
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as { skills: Record<string, unknown> };
    const victim = skills[0];
    delete manifest.skills[victim];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-leak-'));
    try {
      const file = path.join(dir, 'skill-commands.json');
      fs.writeFileSync(file, JSON.stringify(manifest));
      expect(await leakedSkills(file, skills)).toEqual([victim]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Mutation proof (REQ-007, AC-007-1/AC-007-2). Each case breaks what the leak test guards on a
 * temp copy of the real manifest, and shows the leak check goes red and names the skill.
 */
describe('leak test mutation proof', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-leak-mut-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeManifest = (mutate: (skills: Record<string, unknown>) => void): string => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as { skills: Record<string, unknown> };
    mutate(manifest.skills);
    const file = path.join(dir, 'skill-commands.json');
    fs.writeFileSync(file, JSON.stringify(manifest));
    return file;
  };

  it('control: the unmodified manifest leaks nothing (AC-007-2)', async () => {
    expect(await leakedSkills(writeManifest(() => undefined), shippedSkills())).toEqual([]);
  });

  it('leaving any one shipped skill unfiltered names exactly that skill (AC-007-1)', async () => {
    const skills = shippedSkills();
    for (const victim of skills) {
      const file = writeManifest((s) => delete s[victim]);
      expect(await leakedSkills(file, skills)).toEqual([victim]);
    }
  });

  it('leaving several skills unfiltered names all of them', async () => {
    const skills = shippedSkills();
    const victims = skills.slice(0, Math.min(3, skills.length));
    const file = writeManifest((s) => victims.forEach((v) => delete s[v]));
    expect(await leakedSkills(file, skills)).toEqual(victims);
  });

  it('an empty, unreadable or malformed manifest leaks every skill (the filter fails open)', async () => {
    const skills = shippedSkills();
    expect(await leakedSkills(writeManifest((s) => Object.keys(s).forEach((k) => delete s[k])), skills)).toEqual(skills);
    expect(await leakedSkills(path.join(dir, 'missing.json'), skills)).toEqual(skills);
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{not json');
    expect(await leakedSkills(bad, skills)).toEqual(skills);
  });
});
