'use strict';

/** TRD-005: generate reads every location through the source registry, names each source, stays bounded. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const cli = require('../lib/lifecycle-report-cli');
const { encodeProjectDir } = require('../lib/lifecycle-session-locations');

const TAG = '2026-a3e62a03-demo-feature';
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function setup() {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-src-')));
  roots.push(top);
  const r = path.join(top, 'proj');
  const wt = path.join(top, 'proj-wt');
  const home = path.join(top, 'home');
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, 'docs', 'TRD', `TRD-${TAG}.md`), '# trd\n');
  const dir = path.join(r, '.ensemble', 'state', 'lifecycle');
  fs.mkdirSync(dir, { recursive: true });
  const L = (phase, event, hm) => JSON.stringify({ phase, event, ref: null, ts: `2026-12-22T${hm}:00.000Z` });
  fs.writeFileSync(path.join(dir, `${TAG}.jsonl`), [L('Implement', 'start', '09:00'), L('Implement', 'end', '10:00')].join('\n') + '\n');
  const own = path.join(home, '.claude', 'projects', encodeProjectDir(r));
  const wtDir = path.join(home, '.claude', 'projects', encodeProjectDir(wt));
  fs.mkdirSync(own, { recursive: true });
  fs.mkdirSync(wtDir, { recursive: true });
  return { top, r, wt, home, own, wtDir };
}
const rec = (hm, id, text) => JSON.stringify({ timestamp: `2026-12-22T${hm}:00.000Z`, requestId: id, message: { model: 'claude-sonnet-4-5', content: [{ type: 'text', text: text || 'x' }], usage: { input_tokens: 1000, output_tokens: 100 } } });
const args = s => ({ prd: `docs/PRD/PRD-${TAG}.md`, trd: `docs/TRD/TRD-${TAG}.md`, root: s.r });
const mkDeps = (s, extra) => ({
  runReader: () => ({ ok: true, run: null }),
  now: () => new Date('2026-12-23T00:00:00.000Z'),
  home: s.home,
  env: {},
  gitExec: () => `worktree ${s.r}\nworktree ${s.wt}\n`,
  ...extra,
});
const parse = file => {
  const text = fs.readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return { text, fm: yaml.load(m[1]), body: m[2] };
};

describe('generate with locations and sources', () => {
  test('body lists the same sources and statuses as the frontmatter', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const out = cli.generate(args(s), mkDeps(s));
    expect(out.ok).toBe(true);
    const { fm, body } = parse(out.reportPath);
    expect(fm.usage_sources.map(x => x.runtime)).toEqual(['Claude Code', 'Codex', 'OpenCode', 'Pi', 'OMP', 'Foreman']);
    expect(fm.usage_sources[0].status).toBe('read');
    for (const x of fm.usage_sources) {
      expect(body).toContain(`- ${x.runtime}: ${x.status === 'read' ? 'read' : 'not read'}${x.reason ? ` (${x.reason})` : ''}`);
    }
    expect(fm.usage_sources.filter(x => x.status === 'not-read').every(x => x.reason)).toBe(true);
  });

  test('a transcript that exists only in a worktree location is counted', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.wtDir, 'w.jsonl'), `${rec('09:10', 'r1')}\n`);
    const out = cli.generate(args(s), mkDeps(s));
    const { fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(1);
    expect(fm.locationsChecked).toBe(2);
  });

  test('no records anywhere names the number of candidate locations resolved', () => {
    const s = setup();
    const out = cli.generate(args(s), mkDeps(s));
    const { fm } = parse(out.reportPath);
    expect(fm.usage_sources[0].status).toBe('not-read');
    expect(fm.usage_sources[0].reason).toBe('no session records found in 2 locations');
  });

  test('a shared source marks the phase and the total cost as including other sessions, also next to Claude Code records', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const shared = { runtime: 'Shared', attribution: 'shared', read: () => ({ ok: true, records: [{ ts: '2026-12-22T09:20:00.000Z', model: 'claude-sonnet-4-5', inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }] }) };
    const out = cli.generate(args(s), mkDeps(s, { sources: [shared] }));
    expect(out.ok).toBe(true);
    const { fm, body } = parse(out.reportPath);
    const impl = fm.phases.find(p => p.phase === 'Implement');
    expect(impl.cost.note).toBe('includes other sessions');
    expect(fm.totals.cost.note).toBe('includes other sessions');
    expect(body).toMatch(/USD \(measured; includes other sessions\)/);
    // Without a shared source neither figure carries the note.
    const plain = parse(cli.generate(args(s), mkDeps(s)).reportPath);
    expect(plain.fm.totals.cost.note).toBeUndefined();
  });

  test('a runtime other than Claude Code names no usage source instead of reading Claude Code locations', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const out = cli.generate({ ...args(s), runtime: 'codex' }, mkDeps(s));
    expect(out.ok).toBe(true);
    const { fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(0);
    expect(fm.totals.cost.label).toBe('unknown');
  });

  test('a request present in two locations is counted once', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'dup-1')}\n${rec('09:11', 'own-2')}\n`);
    fs.writeFileSync(path.join(s.wtDir, 'w.jsonl'), `${rec('09:10', 'dup-1')}\n${rec('09:12', 'wt-3')}\n`);
    const out = cli.generate(args(s), mkDeps(s));
    const { fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(3);
  });

  test('--session-dir reads that one directory only', () => {
    const s = setup();
    const only = path.join(s.top, 'only');
    fs.mkdirSync(only);
    fs.writeFileSync(path.join(only, 'o.jsonl'), `${rec('09:10', 'r1')}\n`);
    fs.writeFileSync(path.join(s.wtDir, 'w.jsonl'), `${rec('09:20', 'r2')}\n`);
    const out = cli.generate({ ...args(s), 'session-dir': only }, mkDeps(s));
    const { fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(1);
    expect(fm.locationsChecked).toBe(1);
  });

  test('locations not reached once the budget is gone are not-read with the budget reason, figure not partial', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    fs.writeFileSync(path.join(s.wtDir, 'w.jsonl'), `${rec('09:20', 'r2')}\n`);
    let calls = 0;
    // The clock reads 0 once (the start of generate) and is past the budget on every later read, so the result does
    // not depend on how many times the generator or the reader consult it.
    const clock = () => { calls += 1; return calls === 1 ? 0 : 20000; };
    const out = cli.generate(args(s), mkDeps(s, { clock, budgetMs: 10000 }));
    expect(out.ok).toBe(true);
    const { fm, body } = parse(out.reportPath);
    const cc = fm.usage_sources.find(x => x.runtime === 'Claude Code');
    expect(cc.status).toBe('not-read');
    expect(cc.reason).toMatch(/time budget/);
    expect(fm.totals.cost.label).toBe('unknown');
    expect(body).toMatch(/not reached/);
  });

  test('message text and secret-looking strings never reach the report; no absolute path or home appears', () => {
    const s = setup();
    const SECRET = 'sk-ant-SECRET-0123456789abcdef';
    // The secret-bearing transcript is in the directory that is actually read (the configured one), so the record is
    // parsed and its message text has every chance to leak.
    const cfg = path.join(s.top, 'cfgdir');
    const cfgProject = path.join(cfg, 'projects', encodeProjectDir(s.r));
    fs.mkdirSync(cfgProject, { recursive: true });
    fs.writeFileSync(path.join(cfgProject, 'w.jsonl'), `${rec('09:10', 'r1', `PROMPT-SENTINEL ${SECRET}`)}\n`);
    const out = cli.generate(args(s), mkDeps(s, { env: { CLAUDE_CONFIG_DIR: cfg } }));
    const { text, fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(1);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('PROMPT-SENTINEL');
    expect(text).not.toContain(s.top);
    expect(text).not.toContain(s.home);
    expect(text).not.toContain(os.homedir());
  });

  test('a source that throws leaves generate returning the same result shape and verdict inputs', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const good = cli.generate(args(s), mkDeps(s));
    const bad = cli.generate(args(s), mkDeps(s, { sources: [{ runtime: 'Boom', read: () => { throw new Error('exploded at /Users/someone/x'); } }] }));
    expect(bad.ok).toBe(true);
    expect(bad.unknownPhases).toEqual(good.unknownPhases);
    const { fm, text } = parse(bad.reportPath);
    expect(fm.usage_sources.find(x => x.runtime === 'Boom').status).toBe('not-read');
    expect(text).not.toContain('/Users/someone');
  });

  test('an invalid configuration directory is reported as not read, never echoed, and generate still succeeds', () => {
    const s = setup();
    const out = cli.generate(args(s), mkDeps(s, { env: { CLAUDE_CONFIG_DIR: 'relative/secret-dir' } }));
    expect(out.ok).toBe(true);
    const { fm, text } = parse(out.reportPath);
    expect(fm.usage_sources[0].status).toBe('not-read');
    expect(text).not.toContain('secret-dir');
  });
});
