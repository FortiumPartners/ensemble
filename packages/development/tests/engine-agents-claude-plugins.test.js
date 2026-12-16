'use strict';

/**
 * The engine's agent discovery under Claude Code.
 *
 * `implement team` refuses a roster whose agents no runtime registered. It looked only in an ensemble checkout
 * (`packages/*\/agents`) and in the OMP runtime's directory, so a Claude Code session outside a checkout found no agent at all
 * and refused every roster with `agent advisor is not registered` (the `implement-trd-tasks` eval on dev). These scenarios pin the
 * plugin tier: the running plugin, `CLAUDE_PLUGIN_ROOT`, and what `~/.claude/plugins` says is installed, and that an
 * installation with no agents anywhere still refuses.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { buildAliasMap, discoverAgents, findPluginRoot } = require('../lib/engine/agents');
const { buildRegistry } = require('../lib/ensemble-cli');
const MESSAGES = require('../lib/engine/messages');
const { makeCtx, makeRoot, runMain } = require('./helpers/engine-run');

const CLI = path.join(__dirname, '..', 'lib', 'ensemble-cli.js');

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** A plugin directory: a manifest and one generated agent file per name. */
function writePlugin(dir, pluginName, agentNames, { nested } = {}) {
  writeFile(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: pluginName }));
  for (const name of agentNames) {
    const rel = nested ? path.join('agents', nested, `${name}.md`) : path.join('agents', `${name}.md`);
    writeFile(path.join(dir, rel), `---\nname: "${name}"\ndescription: "fixture"\n---\n# ${name}\n`);
  }
  return dir;
}

function fixture() {
  const root = makeRoot();
  const home = path.join(root, 'home');
  const project = path.join(root, 'project'); // a user's project: no packages/, no agents of its own
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  return { root, home, project };
}

const idsOf = (entries) => entries.map((e) => e.id).sort();

describe('the plugin tier: where Claude Code keeps a plugin\'s agents', () => {
  it('reads the agents of the plugin the engine runs from', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'plugin'), 'ensemble-development', ['advisor', 'architect']);

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project, pluginRoot: plugin });

    expect(entries).toEqual([
      { id: 'ensemble-development:advisor', name: 'advisor', tier: 'plugin' },
      { id: 'ensemble-development:architect', name: 'architect', tier: 'plugin' },
    ]);
    expect(buildAliasMap(entries).advisor).toBe('ensemble-development:advisor');
  });

  it('finds nothing when no plugin is named and nothing is installed (the case the engine must still refuse)', () => {
    const fx = fixture();

    expect(discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project })).toEqual([]);

    const { envelope } = runMain(
      ['implement', 'team'],
      makeCtx({ cwd: fx.project, env: { HOME: fx.home } })
    );
    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.code).toBe('AGENT_NOT_REGISTERED');
    expect(envelope.error.message).toMatch(/^ERROR: agent [\w-]+ is not registered in this session\./);
  });

  it('reads CLAUDE_PLUGIN_ROOT', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'rooted'), 'ensemble-quality', ['code-reviewer']);

    const entries = discoverAgents({ env: { HOME: fx.home, CLAUDE_PLUGIN_ROOT: plugin }, projectRoot: fx.project });

    expect(idsOf(entries)).toEqual(['ensemble-quality:code-reviewer']);
  });

  it('reads every install installed_plugins.json names, whether an entry is one object or a list', () => {
    const fx = fixture();
    const a = writePlugin(path.join(fx.home, '.claude', 'plugins', 'cache', 'm', 'ensemble-core', '1.0.0'), 'ensemble-core', ['ensemble-orchestrator']);
    const b = writePlugin(path.join(fx.root, 'elsewhere', 'ensemble-quality'), 'ensemble-quality', ['test-runner']);
    writeFile(
      path.join(fx.home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'ensemble-core@m': { scope: 'user', installPath: a, version: '1.0.0' },
          'ensemble-quality@m': [{ scope: 'user', installPath: b }, { scope: 'project', installPath: path.join(fx.root, 'gone') }],
        },
      })
    );

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project });

    expect(idsOf(entries)).toEqual(['ensemble-core:ensemble-orchestrator', 'ensemble-quality:test-runner']);
  });

  it.each([
    ['missing', null],
    ['unreadable', '{ this is not json'],
    ['without a plugins map', JSON.stringify({ version: 2 })],
  ])('falls back to the cache directory when installed_plugins.json is %s', (_label, content) => {
    const fx = fixture();
    writePlugin(path.join(fx.home, '.claude', 'plugins', 'cache', 'ensemble', 'ensemble-full', '10.0.0'), 'ensemble-full', ['advisor']);
    if (content !== null) writeFile(path.join(fx.home, '.claude', 'plugins', 'installed_plugins.json'), content);

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project });

    expect(idsOf(entries)).toEqual(['ensemble-full:advisor']);
  });

  it('trusts installed_plugins.json when it says nothing is installed: a cache left by an uninstalled plugin is not registered', () => {
    const fx = fixture();
    writePlugin(path.join(fx.home, '.claude', 'plugins', 'cache', 'ensemble', 'ensemble-full', '10.0.0'), 'ensemble-full', ['advisor']);
    writeFile(path.join(fx.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {} }));

    expect(discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project })).toEqual([]);
  });

  it('follows the symlinked package directories the ensemble-full bundle nests its agents under', () => {
    const fx = fixture();
    const real = writePlugin(path.join(fx.root, 'dev-pkg'), 'ensemble-development', ['advisor', 'architect']);
    const bundle = path.join(fx.root, 'full');
    writeFile(path.join(bundle, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ensemble-full' }));
    fs.mkdirSync(path.join(bundle, 'agents'), { recursive: true });
    try {
      fs.symlinkSync(path.join(real, 'agents'), path.join(bundle, 'agents', 'development'), 'dir');
    } catch {
      return; // a platform that refuses symlinks cannot build this layout
    }

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project, pluginRoot: bundle });

    expect(idsOf(entries)).toEqual(['ensemble-full:advisor', 'ensemble-full:architect']);
  });

  it('does not loop on a symlink back up the tree', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'loopy'), 'ensemble-loopy', ['advisor']);
    try {
      fs.symlinkSync(path.join(plugin, 'agents'), path.join(plugin, 'agents', 'again'), 'dir');
    } catch {
      return;
    }

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project, pluginRoot: plugin });

    expect(idsOf(entries)).toEqual(['ensemble-loopy:advisor']);
  });

  it('counts only a file that declares its name: a README or a name-less file is not an agent', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'plugin'), 'ensemble-development', ['advisor']);
    writeFile(path.join(plugin, 'agents', 'README.md'), '# Agents\n');
    writeFile(path.join(plugin, 'agents', 'nameless.md'), '---\ndescription: no name\n---\n');
    writeFile(path.join(plugin, 'agents', 'advisor.yaml'), 'metadata:\n  name: from-yaml\n');

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project, pluginRoot: plugin });

    expect(idsOf(entries)).toEqual(['ensemble-development:advisor']);
  });

  it('lists an agent once however many ways its plugin was named', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.home, '.claude', 'plugins', 'cache', 'm', 'ensemble-development', '1.0.0'), 'ensemble-development', ['advisor']);
    writeFile(path.join(fx.home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { x: { installPath: plugin } } }));

    const entries = discoverAgents({
      env: { HOME: fx.home, CLAUDE_PLUGIN_ROOT: plugin },
      projectRoot: fx.project,
      pluginRoot: plugin,
    });

    expect(idsOf(entries)).toEqual(['ensemble-development:advisor']);
  });

  it('does not read past the depth an agents directory is allowed to nest', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'plugin'), 'ensemble-development', ['advisor']);
    writeFile(path.join(plugin, 'agents', 'a', 'b', 'c', 'd', 'e', 'too-deep.md'), '---\nname: too-deep\n---\n');

    const entries = discoverAgents({ env: { HOME: fx.home }, projectRoot: fx.project, pluginRoot: plugin });

    expect(idsOf(entries)).toEqual(['ensemble-development:advisor']);
  });
});

describe('findPluginRoot', () => {
  it('walks up to the nearest directory holding .claude-plugin/plugin.json', () => {
    const fx = fixture();
    const plugin = writePlugin(path.join(fx.root, 'plugin'), 'ensemble-development', ['advisor']);
    fs.mkdirSync(path.join(plugin, 'lib', 'engine'), { recursive: true });

    expect(findPluginRoot(path.join(plugin, 'lib', 'engine'))).toBe(plugin);
    expect(findPluginRoot(plugin)).toBe(plugin);
  });

  it('answers null for a path that is not inside a plugin', () => {
    const fx = fixture();

    expect(findPluginRoot(fx.project)).toBeNull();
  });
});

describe('the process entry supplies the running plugin, so a roster resolves with no checkout and no OMP', () => {
  // A TRD whose team names only agents the development plugin ships.
  const TRD = [
    '# A TRD',
    '',
    '```yaml',
    'team:',
    '  roles:',
    '    - name: lead',
    '      agent: tech-lead-orchestrator',
    '    - name: advisor',
    '      agent: advisor',
    '    - name: builder',
    '      agents: [backend-developer]',
    '```',
    '',
  ].join('\n');

  it('through the real CLI process', () => {
    const fx = fixture();
    writeFile(path.join(fx.project, 'docs', 'TRD', 'TRD-2026-001-team.md'), TRD);

    const run = spawnSync(process.execPath, [CLI, 'implement', 'team', 'docs/TRD/TRD-2026-001-team.md'], {
      cwd: fx.project,
      env: { PATH: process.env.PATH, HOME: fx.home },
      encoding: 'utf8',
    });
    const envelope = JSON.parse(run.stdout);

    expect(envelope.status).toBe('OK');
    expect(envelope.data.AGENT_ALIAS_MAP.advisor).toBe('ensemble-development:advisor');
    expect(envelope.data.AGENT_ALIAS_MAP['backend-developer']).toBe('ensemble-development:backend-developer');
  });

  it('and still refuses, naming the agent, when the roster needs one that no plugin ships', () => {
    const fx = fixture();
    writeFile(path.join(fx.project, 'docs', 'TRD', 'TRD-2026-002-team.md'), TRD.replace('backend-developer', 'nobody-developer'));

    const run = spawnSync(process.execPath, [CLI, 'implement', 'team', 'docs/TRD/TRD-2026-002-team.md'], {
      cwd: fx.project,
      env: { PATH: process.env.PATH, HOME: fx.home },
      encoding: 'utf8',
    });
    const envelope = JSON.parse(run.stdout);

    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.message).toBe(MESSAGES.agentNotRegistered('nobody-developer'));
  });

  it('the default roster of eight is not satisfied by the development plugin alone (quality and product agents are not its)', () => {
    const fx = fixture();

    const run = spawnSync(process.execPath, [CLI, 'implement', 'team'], {
      cwd: fx.project,
      env: { PATH: process.env.PATH, HOME: fx.home },
      encoding: 'utf8',
    });
    const envelope = JSON.parse(run.stdout);

    expect(envelope.status).toBe('REFUSED');
    expect(envelope.error.details.agents).toEqual(expect.arrayContaining(['code-reviewer']));
    expect(envelope.error.details.agents).not.toContain('advisor');
  });

  it('registers the verb through the real registry', () => {
    expect(buildRegistry().get('implement', 'team').name).toBe('team');
  });
});
