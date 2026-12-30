/**
 * skill-commands.json: every skill ensemble-pi and each self-contained package ships appears
 * once, with the command that fronts it or null; output is byte-stable.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildSkillManifest, renderSkillManifest, SKILL_MANIFEST_FILE } from '../src/skill-manifest';
import { generateAll } from '../src/generator';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const PI_ROOT = path.join(REPO_ROOT, 'packages', 'pi');

function dirs(p: string): string[] {
  return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

describe('skill-commands.json (real repo)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PI_ROOT, SKILL_MANIFEST_FILE), 'utf-8'));

  it('lists every shipped skill exactly once', () => {
    const shipped = [
      ...dirs(path.join(PI_ROOT, 'skills')),
      ...dirs(path.join(REPO_ROOT, 'packages', 'assessment', 'skills')),
    ];
    expect(Object.keys(manifest.skills).sort()).toEqual([...new Set(shipped)].sort());
  });

  it('names a fronted skill command once, and null for an unfronted skill', () => {
    expect(manifest.skills['ensemble-fix-issue']).toBe('ensemble-fix-issue');
    expect(manifest.skills['ensemble-assess']).toBe('ensemble-assess');
    expect(manifest.skills['assess-security']).toBeNull();
  });

  it('keeps a hidden command out of the command list', () => {
    expect(manifest.skills['ensemble-beads-build-wave']).toBeNull();
  });

  it('every named command is a prompt in the command list, never a hidden one (AC-004-3)', () => {
    const inList = new Set([
      ...fs.readdirSync(path.join(PI_ROOT, 'prompts')),
      ...fs.readdirSync(path.join(REPO_ROOT, 'packages', 'assessment', 'prompts')),
    ].filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
    const named = Object.values(manifest.skills).filter((c): c is string => c !== null);
    expect(named.length).toBeGreaterThan(0);
    for (const c of named) expect(inList.has(c)).toBe(true);
  });

  it('two builds from the same output are equal (AC-006-1)', () => {
    const a = renderSkillManifest(buildSkillManifest(PI_ROOT, REPO_ROOT));
    const b = renderSkillManifest(buildSkillManifest(PI_ROOT, REPO_ROOT));
    expect(a).toBe(b);
  });

  it('is exactly what the builder renders from the checked-in output', () => {
    expect(fs.readFileSync(path.join(PI_ROOT, SKILL_MANIFEST_FILE), 'utf-8')).toBe(
      renderSkillManifest(buildSkillManifest(PI_ROOT, REPO_ROOT))
    );
  });
});

describe('skill manifest generation (hermetic)', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-manifest-'));
    const cmd = (name: string, extra = '') =>
      [
        'metadata:',
        `  name: "ensemble:${name}"`,
        `  description: "The ${name} command"`,
        '  version: "1.0.0"',
        'mission:',
        `  summary: "Summary of ${name}"`,
        'workflow:',
        '  phases:',
        '    - name: "Do it"',
        '      order: 1',
        '      steps:',
        '        - order: 1',
        '          title: "Step"',
        '          description: "Do the thing"',
        extra,
        '',
      ].join('\n');
    const w = (rel: string, content: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    };
    w('packages/dev/commands/plain.yaml', cmd('plain'));
    w('packages/dev/commands/backed.yaml', cmd('backed', 'skill: backed-skill'));
    w('packages/dev/skills/backed-skill/SKILL.md', '---\nname: backed-skill\ndescription: d\n---\nbody\n');
    w('packages/dev/skills/loose/SKILL.md', '---\nname: loose\ndescription: d\n---\nbody\n');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('writes a stable manifest with each skill once', async () => {
    const outputRoot = path.join(root, 'packages', 'pi');
    fs.mkdirSync(outputRoot, { recursive: true });
    const opts = { sourceRoot: root, outputRoot, dryRun: false, verbose: false, validate: false };
    await generateAll(opts);
    const first = fs.readFileSync(path.join(outputRoot, SKILL_MANIFEST_FILE), 'utf-8');
    await generateAll(opts);
    expect(fs.readFileSync(path.join(outputRoot, SKILL_MANIFEST_FILE), 'utf-8')).toBe(first);
    const skills = JSON.parse(first).skills;
    expect(skills['backed-skill']).toBe('ensemble-backed');
    expect(skills['loose']).toBeNull();
    expect(skills['ensemble-plain']).toBe('ensemble-plain');
  });
});
