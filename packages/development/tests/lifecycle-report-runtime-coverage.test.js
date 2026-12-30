'use strict';

/** TRD-005-TEST: report and bounds for runtime coverage. Synthetic fixtures only (REQ-001, REQ-008, REQ-009). */

const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const cli = require('../lib/lifecycle-report-cli');
const { generateForClose } = require('../lib/engine/lifecycle-report-step');
const { encodeProjectDir } = require('../lib/lifecycle-session-locations');

const TAG = '2026-a3e62a03-demo-feature';
const TRD = `docs/TRD/TRD-${TAG}.md`;
const roots = [];
afterAll(() => roots.forEach(r => fs.rmSync(r, { recursive: true, force: true })));

function setup() {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-rc-')));
  roots.push(top);
  const r = path.join(top, 'proj');
  const wt = path.join(top, 'proj-wt');
  const home = path.join(top, 'home');
  fs.mkdirSync(path.join(r, 'docs', 'PRD'), { recursive: true });
  fs.mkdirSync(path.join(r, 'docs', 'TRD'), { recursive: true });
  fs.writeFileSync(path.join(r, 'docs', 'PRD', `PRD-${TAG}.md`), '# prd\n');
  fs.writeFileSync(path.join(r, TRD), `---\nprd_reference: docs/PRD/PRD-${TAG}.md\n---\n# trd\n`);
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
const args = s => ({ prd: `docs/PRD/PRD-${TAG}.md`, trd: TRD, root: s.r });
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

describe('TRD-005-TEST report and bounds', () => {
  test('body equals block: usage_sources lists the same sources and statuses as the body', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const out = cli.generate(args(s), mkDeps(s));
    expect(out.ok).toBe(true);
    const { fm, body } = parse(out.reportPath);
    expect(fm.usage_sources.length).toBeGreaterThan(1);
    const bodyLines = body.split('\n').filter(l => /^- [^:]+: (read|not read)/.test(l));
    expect(bodyLines.length).toBe(fm.usage_sources.length);
    for (const x of fm.usage_sources) {
      expect(bodyLines).toContain(`- ${x.runtime}: ${x.status === 'read' ? 'read' : 'not read'}${x.reason ? ` (${x.reason})` : ''}`);
    }
  });

  test('bounded: after the budget is gone later locations are not-read with the budget reason, figure not partial', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    fs.writeFileSync(path.join(s.wtDir, 'w.jsonl'), `${rec('09:20', 'r2')}\n`);
    let calls = 0;
    const clock = () => { calls += 1; return calls < 6 ? 0 : 20000; };
    const out = cli.generate(args(s), mkDeps(s, { clock, budgetMs: 10000 }));
    expect(out.ok).toBe(true);
    const { fm, body } = parse(out.reportPath);
    const cc = fm.usage_sources.find(x => x.runtime === 'Claude Code');
    expect(cc.status).toBe('not-read');
    expect(cc.reason).toMatch(/time budget/);
    expect(fm.totals.cost.label).toBe('unknown');
    expect(body).toMatch(/not reached/);
    // never a partial figure: no priced total is shown for the unread location set
    expect(fm.totals.cost.label).not.toMatch(/partial/);
  });

  test('no content: message text and secret-looking strings are absent', () => {
    const s = setup();
    const SECRET = 'sk-ant-SECRET-0123456789abcdef';
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1', `PROMPT-SENTINEL ${SECRET}`)}\n`);
    const out = cli.generate(args(s), mkDeps(s));
    expect(out.ok).toBe(true);
    const { text } = parse(out.reportPath);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('PROMPT-SENTINEL');
  });

  test('no paths: records under a temp config directory leave no absolute path in the report', () => {
    const s = setup();
    const cfg = path.join(s.top, 'cfgdir');
    const dir = path.join(cfg, 'projects', encodeProjectDir(s.r));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'c.jsonl'), `${rec('09:10', 'r1')}\n`);
    const out = cli.generate(args(s), mkDeps(s, { env: { CLAUDE_CONFIG_DIR: cfg } }));
    expect(out.ok).toBe(true);
    const { text, fm } = parse(out.reportPath);
    expect(fm.usage.records).toBe(1);
    expect(text).not.toContain(s.top);
    expect(text).not.toContain(cfg);
    expect(text).not.toContain(s.home);
    expect(text).not.toContain(os.homedir());
    expect(text).not.toMatch(/(^|[\s"'(])\/(Users|home|private|var|tmp)\//m);
  });

  // Required once keying (#672) is on dev: a mark names a session whose transcript is only in a worktree directory, and the
  // report must price that id. Until then generate has no keyed lookup, so there is nothing to assert; the unkeyed
  // worktree case is covered by 'a transcript that exists only in a worktree location is counted' (lifecycle-report-generate-sources).
  test.skip('keyed id in a worktree: a session whose transcript is only in a worktree directory is priced (once #672 is on dev)', () => {});

  test('same verdict: a failing source changes only ok, reportPath and message of the close-time result', () => {
    const s = setup();
    fs.writeFileSync(path.join(s.own, 'a.jsonl'), `${rec('09:10', 'r1')}\n`);
    const gen = extra => (a, d) => cli.generate({ ...a, 'session-dir': s.own }, mkDeps(s, { ...d, ...extra }));
    const pass = generateForClose({ projectRoot: s.r }, { trdPath: TRD }, { generate: gen({}) });
    const failingSource = generateForClose({ projectRoot: s.r }, { trdPath: TRD }, { generate: gen({ sources: [{ runtime: 'Boom', read: () => { throw new Error('x'); } }] }) });
    const failingGenerate = generateForClose({ projectRoot: s.r }, { trdPath: TRD }, { generate: () => { throw new Error('boom'); } });
    expect(pass.ok).toBe(true);
    // A source that fails to read does not change the verdict.
    expect(failingSource).toEqual(pass);
    // Even a wholly failing generate differs only in the three result fields.
    const allowed = new Set(['ok', 'reportPath', 'message']);
    for (const k of [...Object.keys(pass), ...Object.keys(failingGenerate)]) expect(allowed.has(k)).toBe(true);
    expect(failingGenerate.ok).toBe(false);
  });
});
