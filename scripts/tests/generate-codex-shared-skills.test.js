'use strict';
/**
 * Shared skills in the Codex bundle (#527). A command skill points the model at another skill
 * (`skills/tool-path-resolution/SKILL.md`); Codex resolves that from `.codex/`, so the skill has to be
 * there. Before this, the bundle carried the framework and adapter skills only and every such pointer
 * named a file the installed bundle did not have.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { copySharedSkills, sharedSkillNames, sharedSkillPointerRewrite } = require('../generate-codex/index.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PACKAGES = path.join(ROOT, 'packages');
const BUNDLE = path.join(ROOT, 'packages', 'codex', '.codex');

/** Every file below `dir` (symlinks followed; dotfiles, `__tests__` and `node_modules` skipped), relative and `/`-separated. */
function filesBelow(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === '__tests__' || name === 'node_modules') continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) filesBelow(full).forEach((f) => out.push(`${name}/${f}`));
    else out.push(name);
  }
  return out;
}

function sourceDirOf(name) {
  return ['core', 'development'].map((pkg) => path.join(PACKAGES, pkg, 'skills', name)).find((d) => fs.existsSync(path.join(d, 'SKILL.md')));
}

describe('the committed Codex bundle', () => {
  const names = sharedSkillNames();
  const rewrite = sharedSkillPointerRewrite(names);

  test('the shared set is the one the issue names, and nothing else sneaks in', () => {
    expect(names).toEqual(expect.arrayContaining(['tool-path-resolution', 'detect-stack', 'source-issue-reference', 'pr-review-cycle']));
    expect(names.filter((n) => n.startsWith('ensemble-') || n.startsWith('adapter-'))).toEqual([]);
  });

  test.each(names)('%s ships with every file of its source skill', (name) => {
    const source = sourceDirOf(name);
    for (const rel of filesBelow(source)) {
      const shipped = path.join(BUNDLE, 'skills', name, ...rel.split('/'));
      expect(fs.existsSync(shipped)).toBe(true);
      if (rel !== 'SKILL.md') {
        // markdown has its shared-skill pointers rewritten; every other file is a byte copy
        const expected = rel.toLowerCase().endsWith('.md') ? Buffer.from(rewrite(fs.readFileSync(path.join(source, rel), 'utf8'))) : fs.readFileSync(path.join(source, rel));
        expect(fs.readFileSync(shipped).equals(expected)).toBe(true);
      }
    }
    expect(fs.readFileSync(path.join(BUNDLE, 'skills', name, 'SKILL.md'), 'utf8')).toMatch(new RegExp(`^---\\nname: ${name}\\n`));
  });

  /** Every markdown file of the bundle. */
  function bundleMarkdown() {
    const markdown = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.md')) markdown.push(full);
      }
    };
    walk(BUNDLE);
    return markdown;
  }
  const alternation = names.join('|');

  test('no shipped markdown names a shared skill by a path that only exists in the source tree or the plugin', () => {
    const markdown = bundleMarkdown();
    expect(markdown.length).toBeGreaterThan(0);
    // `packages/<pkg>/skills/<name>/` (source tree), a bare `skills/<name>/` and `./skills/<name>/` (plugin-relative): none exists
    // from the project root an installed bundle runs in; both must read `.codex/skills/<name>/`.
    const unresolved = new RegExp(`(?<![\\w./-])(?:packages/[\\w-]+/|\\./)?skills/(?:${alternation})/`);
    const found = markdown.filter((file) => unresolved.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(ROOT, file));
    expect(found).toEqual([]);
  });

  test('every `.codex/skills/<shared>/<path>` pointer in the bundle names a file or directory the bundle has', () => {
    const pointer = new RegExp(`\\.codex/skills/(${alternation})/([\\w./-]*[\\w/])`, 'g');
    const missing = [];
    let checked = 0;
    for (const file of bundleMarkdown()) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(pointer)) {
        checked += 1;
        const target = path.join(BUNDLE, 'skills', match[1], match[2]);
        // a `require('./.codex/skills/x/y')` specifier names y.js; Node adds the extension
        if (!fs.existsSync(target) && !fs.existsSync(`${target}.js`)) missing.push(`${path.relative(ROOT, file)} -> .codex/skills/${match[1]}/${match[2]}`);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  test('after a real bin/install.js copy, the documented `require(\'./skills/detect-stack/detect-stack\')` example runs from the consumer root (#527)', () => {
    const consumer = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-consumer-'));
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'packages', 'codex', 'bin', 'install.js'), consumer], { stdio: 'pipe' });
      const installed = path.join(consumer, '.codex', 'skills', 'detect-stack');
      const documenting = ['SKILL.md', ...['framework', 'tooling', 'cloud-providers'].map((n) => `references/${n}.md`)].map((rel) => path.join(installed, rel));
      let examples = 0;
      for (const file of documenting) {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\('(\.[^']*detect-stack\/detect-stack)'\)/g)) {
          examples += 1;
          // exactly what a reader copies: the specifier as written, evaluated with the consumer root as the working directory
          const out = execFileSync(process.execPath, ['-e', `console.log(typeof require(${JSON.stringify(match[1])}).detect)`], { cwd: consumer, encoding: 'utf8' });
          expect(out.trim()).toBe('function');
        }
      }
      expect(examples).toBeGreaterThanOrEqual(4); // SKILL.md and the three reference files
    } finally {
      fs.rmSync(consumer, { recursive: true, force: true });
    }
  });

  test('a skill\'s own tests are not shipped (jest would otherwise collect them from the bundle)', () => {
    const shipped = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === 'node_modules') shipped.push(path.join(dir, entry.name));
          else walk(path.join(dir, entry.name));
        }
      }
    };
    walk(path.join(BUNDLE, 'skills'));
    expect(shipped).toEqual([]);
  });

  test('after a real bin/install.js copy, the create-trd procedure\'s tool-path-resolution pointer resolves from the consumer root (#527)', () => {
    const consumer = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-consumer-'));
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'packages', 'codex', 'bin', 'install.js'), consumer], { stdio: 'pipe' });
      const procedure = path.join(consumer, '.codex', 'skills', 'commands', 'ensemble-create-trd', 'references', 'phase-1-prd-ingestion-and-validation.md');
      const contents = fs.readFileSync(procedure, 'utf8');
      const pointers = [...contents.matchAll(/\((\.codex\/skills\/tool-path-resolution\/SKILL\.md)\)/g)].map((m) => m[1]);
      expect(pointers.length).toBeGreaterThan(0); // the reported lines 8 and 16
      for (const pointer of pointers) expect(fs.existsSync(path.join(consumer, pointer))).toBe(true);
      expect(contents).not.toMatch(/packages\/development\/skills\/tool-path-resolution/);
    } finally {
      fs.rmSync(consumer, { recursive: true, force: true });
    }
  });
});

describe('sharedSkillPointerRewrite', () => {
  const rewrite = sharedSkillPointerRewrite(['tool-path-resolution', 'pr-review-cycle']);

  test('rewrites the source-tree and the plugin-relative spelling to the installed path', () => {
    expect(rewrite('see (packages/development/skills/tool-path-resolution/SKILL.md) and skills/pr-review-cycle/SKILL.md')).toBe(
      'see (.codex/skills/tool-path-resolution/SKILL.md) and .codex/skills/pr-review-cycle/SKILL.md'
    );
  });

  test('rewrites the current-directory spelling of a documented require example and keeps its quotes', () => {
    expect(rewrite("const { detect } = require('./skills/tool-path-resolution/x');")).toBe("const { detect } = require('./.codex/skills/tool-path-resolution/x');");
  });

  test('is idempotent: a rewritten pointer is not rewritten again', () => {
    const once = rewrite('a skills/pr-review-cycle/x, ./skills/pr-review-cycle/y, packages/development/skills/pr-review-cycle/z');
    expect(rewrite(once)).toBe(once);
    expect(once).toBe('a .codex/skills/pr-review-cycle/x, ./.codex/skills/pr-review-cycle/y, .codex/skills/pr-review-cycle/z');
  });

  test('leaves everything else alone: other skills, other packages\' paths, lib paths, a prefixed path, an installed path', () => {
    const untouched = [
      'packages/git/skills/git-town/scripts/validate-git-town.sh',
      'packages/development/lib/toolchain-cli.js',
      'skills/framework-detector/detect-framework.js',
      '.codex/skills/tool-path-resolution/SKILL.md',
      'some/dir/skills/tool-path-resolution/SKILL.md',
      '../skills/tool-path-resolution/SKILL.md',
      'a/./skills/tool-path-resolution/SKILL.md',
      'the tool-path-resolution skill',
    ];
    for (const text of untouched) expect(rewrite(text)).toBe(text);
  });

  test('is a no-op with no shared skills, so a fixture tree is copied as it is', () => {
    expect(sharedSkillPointerRewrite([])('packages/development/skills/tool-path-resolution/SKILL.md')).toBe('packages/development/skills/tool-path-resolution/SKILL.md');
  });
});

describe('copySharedSkills on a fixture', () => {
  let tmp;
  const write = (rel, body) => {
    const file = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  const run = () => copySharedSkills({ dryRun: false, verbose: false, packagesDir: path.join(tmp, 'packages'), outputDir: path.join(tmp, 'out') });

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-shared-'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  test('copies a shared skill whole, skips wrappers, adapters, framework skills, other packages and dotfiles', () => {
    write('packages/core/skills/shared-one/SKILL.md', '---\nname: shared-one\ndescription: d\n---\n\nBody.\n');
    write('packages/core/skills/shared-one/scripts/run.js', 'console.log(1);\n');
    write('packages/core/skills/shared-one/references/a.md', '# a\n');
    write('packages/core/skills/shared-one/.DS_Store', 'junk');
    write('packages/core/skills/shared-one/__tests__/a.test.js', 'test();\n');
    write('packages/core/skills/ensemble-wrapper/SKILL.md', '---\nname: ensemble-wrapper\n---\nx\n');
    write('packages/core/skills/adapter-thing/SKILL.md', '---\nname: adapter-thing\n---\nx\n');
    write('packages/core/skills/react/SKILL.md', '---\nname: react\n---\nx\n');
    write('packages/product/skills/other/SKILL.md', '---\nname: other\n---\nx\n');
    write('packages/development/skills/shared-two/SKILL.md', '---\nname: shared-two\ndescription: d2\n---\n\nTwo.\n');

    expect(run()).toBe(2);
    const out = (rel) => path.join(tmp, 'out', 'skills', rel);
    expect(fs.readFileSync(out('shared-one/scripts/run.js'), 'utf8')).toBe('console.log(1);\n');
    expect(fs.existsSync(out('shared-one/references/a.md'))).toBe(true);
    expect(fs.existsSync(out('shared-one/.DS_Store'))).toBe(false);
    expect(fs.existsSync(out('shared-one/__tests__'))).toBe(false);
    expect(fs.existsSync(out('shared-two/SKILL.md'))).toBe(true);
    for (const skipped of ['ensemble-wrapper', 'adapter-thing', 'react', 'other']) expect(fs.existsSync(out(skipped))).toBe(false);
  });

  test('a name shipped by both packages fails loudly instead of letting one win', () => {
    write('packages/core/skills/dup/SKILL.md', '---\nname: dup\n---\na\n');
    write('packages/development/skills/dup/SKILL.md', '---\nname: dup\n---\nb\n');
    expect(run).toThrow(/Shared skill name collision: "dup"/);
  });
});
