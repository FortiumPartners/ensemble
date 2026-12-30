'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'validate-json-schema.js');
const ROOT = path.join(__dirname, '..', '..');

function run(...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

describe('validate-json-schema', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-json-schema-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name, value) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  }

  it('exits 0 for the repository marketplace.json against its schema', () => {
    const result = run('schemas/marketplace-schema.json', 'marketplace.json');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/marketplace\.json valid/);
  });

  it('exits 1 and names the missing property when the data is invalid', () => {
    const result = run('schemas/plugin-schema.json', write('bad.json', {}));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/invalid/);
    expect(result.stderr).toMatch(/required property 'name'/);
  });

  it('applies ajv-formats (a malformed format value is rejected)', () => {
    const schema = write('schema.json', {
      type: 'object',
      properties: { when: { type: 'string', format: 'date' } },
      required: ['when'],
    });
    expect(run(schema, write('ok.json', { when: '2026-12-20' })).status).toBe(0);
    expect(run(schema, write('bad.json', { when: 'not-a-date' })).status).toBe(1);
  });

  it('exits 2 on usage errors and on unreadable input', () => {
    expect(run().status).toBe(2);
    expect(run('schemas/plugin-schema.json', path.join(dir, 'missing.json')).status).toBe(2);
    expect(run('schemas/plugin-schema.json', write('broken.json', '{ nope')).status).toBe(2);
  });
});
