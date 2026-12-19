'use strict';
/**
 * The "CLI not found" halt message (#74). It was written for Claude Code and told someone with a broken Pi/OMP
 * install to check `ensemble-development`, the Claude Code plugin; under Pi the CLI ships in
 * `@sunstone-partners/ensemble-pi`. A caller's message must name the bundle each runtime actually has.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** The source skill and each runtime's generated copy of it. */
const copiesOf = (rel) => [
  `packages/development/skills/${rel}`,
  `packages/pi/skills/${rel}`,
  `packages/skills/ensemble/packages/development/skills/${rel}`,
];

describe('halt message when the TRD or complexity CLI cannot be found (#74)', () => {
  const callers = ['ensemble-analyze-complexity/SKILL.md', 'completion-verification/SKILL.md'];

  test.each(callers)('no copy of %s tells the reader to check only the Claude Code plugin', (rel) => {
    const codexCopy = rel.startsWith('ensemble-')
      ? `packages/codex/.codex/skills/commands/${rel}`
      : `packages/codex/.codex/skills/${rel}`;
    for (const file of [...copiesOf(rel), codexCopy]) {
      expect({ file, text: /ensemble-development plugin is\s+present/.test(read(file)) }).toEqual({ file, text: false });
    }
  });

  test('analyze-complexity names the bundle that carries the complexity analyzer in each runtime that ships it', () => {
    const shipsIt = {
      'packages/pi/vendor/lib/complexity-analyzer.js': '@sunstone-partners/ensemble-pi',
      'packages/codex/.codex/skills/vendor/lib/complexity-analyzer.js': 'ensemble-codex',
      'packages/development/lib/complexity-analyzer.js': 'ensemble-development',
    };
    for (const [library, bundle] of Object.entries(shipsIt)) {
      expect({ library, exists: fs.existsSync(path.join(ROOT, library)) }).toEqual({ library, exists: true });
      for (const file of copiesOf('ensemble-analyze-complexity/SKILL.md')) {
        expect({ file, bundle, named: read(file).includes(`\`${bundle}\``) }).toEqual({ file, bundle, named: true });
      }
    }
  });

  test('completion-verification quotes the same TRD CLI message as create-trd and refine-trd, which name both bundles', () => {
    const message = 'Ensure Node.js is installed and the ensemble-development or ensemble-pi plugin bundle is present.';
    const flat = (text) => text.replace(/\s+/g, ' ');
    expect(flat(read('packages/development/skills/completion-verification/SKILL.md'))).toContain(message);
    expect(flat(read('packages/development/skills/ensemble-create-trd/references/phase-1-prd-ingestion-and-validation.md'))).toContain(message);
    expect(flat(read('packages/development/skills/ensemble-refine-trd/references/phase-3-enhancement.md'))).toContain(message);
  });
});
