/**
 * Serial dispatcher with the error policy (TRD-006). No I/O of its own: the
 * runners are injected, so this module only decides order and what a failure
 * means.
 *
 * Handlers for one event run one at a time, in configured order, each awaited
 * before the next starts. A handler that does not succeed is handled by its
 * own `on_error`: `continue` records it and moves on; `block` (start only)
 * records it as `blocked`, stops the run of handlers and names it. A handler
 * runs at most once: nothing here retries, schedules or recovers a failure.
 * The dispatcher never touches the command's own outcome.
 */

import type { BeadLifecycleEvent, Handler, HandlerOutcome, HooksConfig, PromptHandler, ShellHandler } from "./types";
import { serializeBeadEvent } from "./payload";

/** The two runners the dispatcher calls; both settle with an outcome and should never throw. */
export interface HandlerRunners {
  shell: (name: string, handler: ShellHandler, eventJson: string) => Promise<HandlerOutcome>;
  prompt: (name: string, handler: PromptHandler, eventJson: string) => Promise<HandlerOutcome>;
}

export interface DispatchInput {
  config: HooksConfig;
  command: string;
  event: "start" | "end";
  /** The serialized event every handler receives. */
  eventJson: string;
  runners: HandlerRunners;
}

export interface DispatchResult {
  /** True when a start handler's `block` policy stopped the event. */
  blocked: boolean;
  /** Name of the handler that blocked; set only when `blocked`. */
  blockedBy?: string;
  /** One outcome per handler that ran, in run order. */
  outcomes: HandlerOutcome[];
}

/** Run one handler through its runner, turning a throw or rejection into a `failed` outcome. */
async function runOne(
  name: string,
  config: HooksConfig,
  eventJson: string,
  runners: HandlerRunners,
): Promise<{ handler?: Handler; outcome: HandlerOutcome }> {
  if (!Object.hasOwn(config.hooks, name)) {
    const message = `handler "${name}" is selected but not defined in hooks`;
    return { outcome: { handler: name, status: "failed", duration_ms: 0, message } };
  }
  const handler = config.hooks[name];
  const started = performance.now();
  try {
    const outcome =
      handler.type === "shell"
        ? await runners.shell(name, handler, eventJson)
        : await runners.prompt(name, handler, eventJson);
    return { handler, outcome };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      handler,
      outcome: {
        handler: name,
        status: "failed",
        duration_ms: Math.round(performance.now() - started),
        message: `handler runner threw: ${reason}`,
      },
    };
  }
}

export async function dispatchHandlers(input: DispatchInput): Promise<DispatchResult> {
  const { config, command, event, eventJson, runners } = input;
  const selection = Object.hasOwn(config.commands, command) ? config.commands[command] : undefined;
  const names = selection?.[event] ?? [];
  const outcomes: HandlerOutcome[] = [];

  for (const name of names) {
    const { handler, outcome } = await runOne(name, config, eventJson, runners);
    // An end handler can never block (the validator rejects it); treat it as `continue`.
    if (outcome.status !== "succeeded" && event === "start" && handler?.on_error === "block") {
      outcomes.push({ ...outcome, status: "blocked" });
      return { blocked: true, blockedBy: name, outcomes };
    }
    outcomes.push(outcome);
  }
  return { blocked: false, outcomes };
}

export interface BeadDispatchInput {
  /** The validated hooks, or undefined when the project has none or is untrusted. */
  config: HooksConfig | undefined;
  event: BeadLifecycleEvent;
  runners: HandlerRunners;
}

export interface BeadDispatchResult {
  /** One outcome per handler that ran, in run order. */
  outcomes: HandlerOutcome[];
  /** One line per handler that did not succeed; the caller shows these and carries on. */
  warnings: string[];
}

/**
 * Observational dispatch for a bead event. The caller's bead operation must
 * never depend on this: it does not throw, never reports a block (a handler's
 * `on_error` is ignored here), runs every selected handler in order, and
 * turns each failure into a warning. Nothing is returned that a caller could
 * use to change the operation. Default-deny: no config or no selection runs
 * nothing.
 *
 * "Observational" means handlers never veto, roll back, change or determine
 * the tracker result. It does NOT promise zero caller latency: handlers run
 * serially and are awaited, each up to its own timeout (shell default
 * DEFAULT_SHELL_TIMEOUT_MS, prompt default DEFAULT_PROMPT_TIMEOUT_MS), so the
 * worst-case added delay is the sum of the selected handlers' timeouts. A
 * caller that cannot afford that delay must bound its own wait. Delivery is
 * deliberately not fire-and-forget, so an event is not lost when the process
 * exits. A runtime observer should wrap `buildBeadEvent` and this call in one
 * try/catch so nothing here can fail the bead operation.
 */
export async function dispatchBeadEvent(input: BeadDispatchInput): Promise<BeadDispatchResult> {
  const { config, event, runners } = input;
  const result: BeadDispatchResult = { outcomes: [], warnings: [] };
  try {
    const names = config?.events && Object.hasOwn(config.events, event.event) ? config.events[event.event] ?? [] : [];
    if (!config || names.length === 0) return result;
    const eventJson = serializeBeadEvent(event);
    for (const name of names) {
      const { outcome } = await runOne(name, config, eventJson, runners);
      result.outcomes.push(outcome);
      if (outcome.status !== "succeeded") {
        const detail = outcome.message ? `: ${outcome.message}` : "";
        result.warnings.push(`${event.event} handler "${name}" ${outcome.status}${detail}`);
      }
    }
  } catch (err) {
    result.warnings.push(`${event.event} dispatch error: ${err instanceof Error ? err.message : String(err)}`);
  }
  return result;
}
