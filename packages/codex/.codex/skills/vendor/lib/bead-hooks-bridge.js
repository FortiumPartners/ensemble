'use strict';

const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

function core() {
  return require('./bead-hooks-runtime/agent-core/src/lifecycle-hooks/index');
}

function warn(options, message) {
  let safe;
  try { safe = core().redactText(String(message)).replace(/[\r\n]+/g, ' ').slice(0, 1000); }
  catch { safe = 'observation runtime unavailable; tracker result retained'; }
  try {
    const text = `Ensemble bead hooks: ${safe}`;
    if (options && options.warn) options.warn(text);
    else process.stderr.write(`${text}\n`);
  } catch { /* Diagnostics cannot change the tracker operation. */ }
}

/** No command selection or host UI is available in a tooling process; explicit digest trust is required. */
function gate(projectRoot, options = {}) {
  if (!fs.existsSync(path.join(projectRoot, '.ensemble/hooks.yaml'))) return null;
  const api = core();
  const loaded = api.loadHooksConfig(projectRoot);
  if (loaded.status === 'absent') return null;
  if (loaded.status === 'invalid') {
    warn(options, `invalid hooks config: ${loaded.errors.map(e => `${e.path}: ${e.message}`).join('; ')}`);
    return null;
  }
  if (!Object.values(loaded.config.events || {}).some(names => names.length)) return null;
  const digest = api.computeHooksDigest(projectRoot, loaded.config);
  if (!api.isTrusted(projectRoot, digest, options.trustOptions)) {
    warn(options, 'bead events selected but hooks are untrusted or changed; review and trust the hooks file first');
    return null;
  }
  return { projectRoot: fs.realpathSync(projectRoot), config: loaded.config, digest, trustOptions: options.trustOptions };
}

async function deliver(selection, event, options = {}) {
  const api = core();
  // Recheck after the tracker write: configuration or code can have changed during the operation.
  const live = gate(selection.projectRoot, { ...options, trustOptions: selection.trustOptions });
  if (!live || live.digest !== selection.digest) return;
  const { createHeadlessPromptEvaluator } = require('./bead-hooks-runtime/pi-extension/src/lifecycle/prompt-evaluator');
  const evaluator = options.promptEvaluator || createHeadlessPromptEvaluator({ cwd: live.projectRoot });
  const runners = options.runners || {
    shell: (name, handler, json) => api.runShellHandler(name, handler, json, { projectRoot: live.projectRoot }),
    prompt: (name, handler, json) => api.runPromptHandler(name, handler, json, evaluator, { projectRoot: live.projectRoot }),
  };
  const result = await api.dispatchBeadEvent({ config: live.config, event, runners });
  for (const message of result.warnings) warn(options, message);
}

function deliverSync(selection, event, options = {}) {
  // Async runners need a live event loop even when the caller uses the synchronous tracker runner.
  const names = selection.config.events[event.event] || [];
  const budget = names.reduce((total, name) => total + selection.config.hooks[name].timeout_ms + 2500, 5000);
  const result = spawnSync(process.execPath, [require('./bead-hooks-dispatch-cli').CLI_PATH], {
    input: JSON.stringify({ selection, event }), encoding: 'utf8', shell: false,
    timeout: Math.min(budget, 2 ** 31 - 1), maxBuffer: 64 * 1024,
    env: { ...process.env, ENSEMBLE_EVENT: event.event },
  });
  if (result.stderr) warn(options, result.stderr);
  if (result.error || result.status !== 0) warn(options, `dispatch bridge failed${result.error ? `: ${result.error.message}` : ''}`);
}

module.exports = { core, gate, warn, deliver, deliverSync };
