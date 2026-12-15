/**
 * Tests for the observational bead lifecycle events: bead.created,
 * bead.started and bead.finished.
 *
 * They cover the payload and its redaction, config validation (including the
 * clear error for an unknown event name), the observational dispatch path (a
 * handler failure never fails or blocks the bead operation), and that a hooks
 * file written before these events existed still loads and behaves the same.
 */

import {
  BEAD_EVENT_NAMES,
  REDACTION_MARKER,
  buildBeadEvent,
  describeHooksForTrust,
  dispatchBeadEvent,
  serializeBeadEvent,
  validateHooksConfig,
} from "../../src/lifecycle-hooks";
import type {
  BeadEventInput,
  Handler,
  HandlerOutcome,
  HandlerRunners,
  HooksConfig,
  ValidateResult,
} from "../../src/lifecycle-hooks";

const PROJECT = "/virtual/project";
const fileExists = (p: string): boolean => p.endsWith("audit.sh") || p.endsWith("review.md");

function validDoc(): Record<string, any> {
  return {
    version: 1,
    hooks: {
      audit: { type: "shell", command: "./scripts/audit.sh", args: [], on_error: "continue" },
      review: { type: "prompt", prompt: "./prompts/review.md", on_error: "continue" },
      gate: { type: "shell", command: "./scripts/audit.sh", args: [], on_error: "block" },
    },
    commands: { "ensemble:create-prd": { start: ["audit"], end: ["review"] } },
    events: { "bead.created": ["audit"], "bead.finished": ["review", "audit"] },
  };
}

function validate(doc: unknown): ValidateResult {
  return validateHooksConfig(doc, { projectRoot: PROJECT, fileExists });
}

function configOf(doc: unknown): HooksConfig {
  const result = validate(doc);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.config;
}

const BASE: BeadEventInput = {
  event: "bead.started",
  bead_id: "ensemble-abc.1",
  title: "Add the thing",
  from_status: "open",
  to_status: "in_progress",
  run_id: "run-1",
  timestamp: "2026-12-15T10:00:00.000Z",
};

describe("buildBeadEvent: payload", () => {
  it("names the three events", () => {
    expect([...BEAD_EVENT_NAMES]).toEqual(["bead.created", "bead.started", "bead.finished"]);
  });

  it("carries the documented fields and omits unset optional ones", () => {
    const event = buildBeadEvent(BASE);
    expect(event).toEqual({
      event: "bead.started",
      bead_id: "ensemble-abc.1",
      title: "Add the thing",
      from_status: "open",
      to_status: "in_progress",
      run_id: "run-1",
      timestamp: "2026-12-15T10:00:00.000Z",
    });
  });

  it("includes parent, epic, story, TRD slug, actor and role when given", () => {
    const event = buildBeadEvent({
      ...BASE,
      parent_id: "ensemble-abc",
      epic_id: "ensemble-epic",
      story_id: "ensemble-story",
      trd_slug: "TRD-2026-abc",
      actor: "dev-build",
      role: "implementer",
    });
    expect(event).toMatchObject({
      parent_id: "ensemble-abc",
      epic_id: "ensemble-epic",
      story_id: "ensemble-story",
      trd_slug: "TRD-2026-abc",
      actor: "dev-build",
      role: "implementer",
    });
  });

  it("defaults the timestamp to now", () => {
    const { timestamp: _omit, ...rest } = BASE;
    expect(Date.parse(buildBeadEvent(rest).timestamp)).not.toBeNaN();
  });

  it("copies only the named fields: a bead body or other extra properties never reach a handler", () => {
    const input = { ...BASE, description: "FULL BODY with notes", design: "secret design", comments: ["x"] };
    const json = serializeBeadEvent(buildBeadEvent(input as BeadEventInput));
    expect(json).not.toContain("FULL BODY");
    expect(json).not.toContain("secret design");
    expect(Object.keys(JSON.parse(json)).sort()).toEqual(
      ["bead_id", "event", "from_status", "run_id", "timestamp", "title", "to_status"].sort(),
    );
  });

  it("redacts secrets in the title and the free-text identity fields", () => {
    const event = buildBeadEvent({
      ...BASE,
      title: "Rotate password=hunter2 and ghp_" + "a".repeat(36),
      actor: "token=abc123",
      trd_slug: "api_key=zzz",
    });
    expect(event.title).toBe(`Rotate password=${REDACTION_MARKER} and ${REDACTION_MARKER}`);
    expect(event.actor).toBe(`token=${REDACTION_MARKER}`);
    expect(event.trd_slug).toBe(`api_key=${REDACTION_MARKER}`);
    expect(serializeBeadEvent(event)).not.toContain("hunter2");
  });

  it("leaves ordinary prose intact", () => {
    expect(buildBeadEvent({ ...BASE, title: "Fix the password reset flow" }).title).toBe("Fix the password reset flow");
  });

  it("collapses a multi-line title to one line and bounds its length", () => {
    const event = buildBeadEvent({ ...BASE, title: "line one\nline two " + "x".repeat(500) });
    expect(event.title).not.toContain("\n");
    expect(event.title.length).toBeLessThanOrEqual(200);
  });

  it("serializes with a fixed key order and no whitespace", () => {
    const json = serializeBeadEvent(buildBeadEvent({ ...BASE, parent_id: "p" }));
    expect(json).toBe(
      '{"event":"bead.started","bead_id":"ensemble-abc.1","title":"Add the thing","from_status":"open",' +
        '"to_status":"in_progress","parent_id":"p","run_id":"run-1","timestamp":"2026-12-15T10:00:00.000Z"}',
    );
  });
});

describe("buildBeadEvent: robustness for plain JS callers", () => {
  const build = (over: Record<string, unknown>) => buildBeadEvent({ ...BASE, ...over } as unknown as BeadEventInput);

  it("does not throw when a required field is missing, null or undefined: it is empty", () => {
    for (const bad of [undefined, null]) {
      const event = build({ title: bad, from_status: bad, to_status: bad, bead_id: bad });
      expect(event).toMatchObject({ title: "", from_status: "", to_status: "", bead_id: "" });
    }
    const { title: _t, ...noTitle } = BASE;
    expect(() => buildBeadEvent(noTitle as unknown as BeadEventInput)).not.toThrow();
  });

  it("does not throw for a missing input object", () => {
    expect(() => buildBeadEvent(undefined as unknown as BeadEventInput)).not.toThrow();
    expect(() => buildBeadEvent(null as unknown as BeadEventInput)).not.toThrow();
  });

  it("never serializes an object, array or function: a whole bead passed as a field becomes empty", () => {
    const body = { description: "FULL BODY", notes: "secret" };
    const event = build({ title: body, actor: body, role: ["FULL BODY"], parent_id: () => "x", run_id: Symbol("s") });
    expect(event.title).toBe("");
    expect(serializeBeadEvent(event)).not.toContain("FULL BODY");
    expect(event.actor).toBeUndefined();
    expect(event.role).toBeUndefined();
    expect(event.parent_id).toBeUndefined();
    expect(event.run_id).toBeUndefined();
  });

  it("accepts a finite number or boolean as text and drops NaN", () => {
    expect(build({ bead_id: 42 }).bead_id).toBe("42");
    expect(build({ title: Number.NaN }).title).toBe("");
  });

  it("still produces an event that dispatch can serialize when every field is malformed", () => {
    const event = build({ event: undefined, title: {}, timestamp: {} });
    expect(() => serializeBeadEvent(event)).not.toThrow();
  });
});

describe("buildBeadEvent: timestamp policy", () => {
  const build = (timestamp: unknown) => buildBeadEvent({ ...BASE, timestamp } as unknown as BeadEventInput);

  it("keeps a valid ISO 8601 timestamp, normalized to UTC", () => {
    expect(build("2026-12-15T10:00:00.000Z").timestamp).toBe("2026-12-15T10:00:00.000Z");
    expect(build("2026-12-15T11:00:00+01:00").timestamp).toBe("2026-12-15T10:00:00.000Z");
  });

  it("accepts a valid Date", () => {
    expect(build(new Date("2026-12-15T10:00:00.000Z")).timestamp).toBe("2026-12-15T10:00:00.000Z");
  });

  it("never forwards malformed or secret-shaped text under a timestamp claim: it is replaced by now", () => {
    const before = Date.now();
    for (const bad of ["token=abc123", "ghp_" + "a".repeat(36), "2026-12-15 secret=hunter2", "", "yesterday", "2026-13-45T99:99:99Z", {}, 12, null, new Date("nope")]) {
      const out = build(bad).timestamp;
      expect(out).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Date.parse(out)).toBeGreaterThanOrEqual(before);
      expect(out).not.toMatch(/abc123|ghp_|hunter2|yesterday/);
    }
  });
});

describe("hooks config: events", () => {
  it("accepts an events section naming bead events and defined handlers", () => {
    const config = configOf(validDoc());
    expect(config.events).toEqual({ "bead.created": ["audit"], "bead.finished": ["review", "audit"] });
  });

  it("is default-deny: no events section means no bead event selects a handler", () => {
    const doc = validDoc();
    delete doc.events;
    expect(configOf(doc).events ?? {}).toEqual({});
  });

  it("refuses an unknown event name with a message that lists the valid ones", () => {
    const doc = validDoc();
    doc.events = { "bead.closed": ["audit"] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].path).toBe("events.bead.closed");
    expect(result.errors[0].message).toContain('unknown event "bead.closed"');
    expect(result.errors[0].message).toContain("bead.created, bead.started, bead.finished");
  });

  it("refuses command events used under events (command.start is selected through commands)", () => {
    const doc = validDoc();
    doc.events = { "command.start": ["audit"] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
  });

  it("refuses a reference to an undefined handler", () => {
    const doc = validDoc();
    doc.events = { "bead.created": ["nope"] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].message).toContain('unknown handler "nope"');
  });

  it("refuses a handler with on_error block: bead events are observational", () => {
    const doc = validDoc();
    doc.events = { "bead.started": ["gate"] };
    const result = validate(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].path).toBe("events.bead.started[0]");
      expect(result.errors[0].message).toContain("observational");
    }
  });

  it("refuses a non-list selection and an empty one", () => {
    for (const bad of ["audit", [], [1]]) {
      const doc = validDoc();
      doc.events = { "bead.created": bad };
      expect(validate(doc).ok).toBe(false);
    }
  });

  it("refuses an events value that is not a mapping", () => {
    const doc = validDoc();
    doc.events = ["bead.created"];
    expect(validate(doc).ok).toBe(false);
  });

  it("allows an events-only file (no commands section)", () => {
    const doc = validDoc();
    delete doc.commands;
    expect(validate(doc).ok).toBe(true);
  });

  it("still requires commands when there is no events section", () => {
    const doc = validDoc();
    delete doc.events;
    delete doc.commands;
    const result = validate(doc);
    expect(result.ok).toBe(false);
  });
});

describe("old hook configuration", () => {
  const OLD = {
    version: 1,
    hooks: { audit: { type: "shell", command: "./scripts/audit.sh", args: ["-q"], on_error: "block" } },
    commands: { "ensemble:create-prd": { start: ["audit"], end: [] } },
  };

  it("validates unchanged and yields the same selections", () => {
    const config = configOf(OLD);
    expect(config.commands).toEqual({ "ensemble:create-prd": { start: ["audit"], end: [] } });
    expect(config.hooks.audit).toMatchObject({ on_error: "block", args: ["-q"] });
    expect(config.events ?? {}).toEqual({});
  });

  it("trust lines for an old config are unchanged (no event lines)", () => {
    const lines = describeHooksForTrust(configOf(OLD));
    expect(lines.some((l) => l.startsWith("event "))).toBe(false);
  });

  it("trust lines list each bead event with its handlers", () => {
    const lines = describeHooksForTrust(configOf(validDoc()));
    expect(lines).toContain("event bead.created: [audit]");
    expect(lines).toContain("event bead.finished: [review, audit]");
  });
});

interface Call {
  name: string;
  eventJson: string;
}

function runnersWith(script: Record<string, "ok" | "fail" | "timeout" | "throw" | "reject">): {
  runners: HandlerRunners;
  calls: Call[];
} {
  const calls: Call[] = [];
  const run = async (name: string, _h: Handler, eventJson: string): Promise<HandlerOutcome> => {
    calls.push({ name, eventJson });
    const mode = script[name] ?? "ok";
    if (mode === "throw") throw new Error("runner exploded");
    if (mode === "reject") return Promise.reject("plain string");
    if (mode === "fail") return { handler: name, status: "failed", duration_ms: 1, exit_code: 3, message: "boom" };
    if (mode === "timeout") return { handler: name, status: "timed_out", duration_ms: 5000 };
    return { handler: name, status: "succeeded", duration_ms: 1 };
  };
  return {
    calls,
    runners: { shell: (n, h, j) => run(n, h, j), prompt: (n, h, j) => run(n, h, j) },
  };
}

describe("dispatchBeadEvent: observational", () => {
  const config = configOf(validDoc());

  it("runs the handlers selected for the event, in order, with the serialized event", async () => {
    const { runners, calls } = runnersWith({});
    const event = buildBeadEvent({ ...BASE, event: "bead.finished" });
    const result = await dispatchBeadEvent({ config, event, runners });
    expect(calls.map((c) => c.name)).toEqual(["review", "audit"]);
    expect(calls[0].eventJson).toBe(serializeBeadEvent(event));
    expect(result.outcomes.map((o) => o.status)).toEqual(["succeeded", "succeeded"]);
    expect(result.warnings).toEqual([]);
  });

  it("runs nothing for an event the config does not select (default-deny)", async () => {
    const { runners, calls } = runnersWith({});
    const result = await dispatchBeadEvent({ config, event: buildBeadEvent(BASE), runners });
    expect(calls).toEqual([]);
    expect(result).toEqual({ outcomes: [], warnings: [] });
  });

  it("runs nothing when there is no config at all", async () => {
    const { runners, calls } = runnersWith({});
    const result = await dispatchBeadEvent({ config: undefined, event: buildBeadEvent(BASE), runners });
    expect(calls).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("a failing or timed-out handler becomes a warning and the next handler still runs", async () => {
    const { runners, calls } = runnersWith({ review: "fail", audit: "timeout" });
    const result = await dispatchBeadEvent({
      config,
      event: buildBeadEvent({ ...BASE, event: "bead.finished" }),
      runners,
    });
    expect(calls.map((c) => c.name)).toEqual(["review", "audit"]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toContain('bead.finished handler "review" failed');
    expect(result.warnings[0]).toContain("boom");
    expect(result.warnings[1]).toContain('handler "audit" timed_out');
  });

  it("a runner that throws or rejects never makes dispatch throw", async () => {
    const { runners } = runnersWith({ review: "throw", audit: "reject" });
    await expect(
      dispatchBeadEvent({ config, event: buildBeadEvent({ ...BASE, event: "bead.finished" }), runners }),
    ).resolves.toMatchObject({ warnings: [expect.stringContaining("review"), expect.stringContaining("audit")] });
  });

  it("never reports a block, even when a handler is configured on_error block elsewhere", async () => {
    // Hand-built config that bypasses the validator.
    const forced: HooksConfig = {
      version: 1,
      hooks: { gate: { type: "shell", command: "gate", args: [], timeout_ms: 1000, on_error: "block" } },
      commands: {},
      events: { "bead.created": ["gate"] },
    };
    const { runners } = runnersWith({ gate: "fail" });
    const result = await dispatchBeadEvent({ config: forced, event: buildBeadEvent({ ...BASE, event: "bead.created" }), runners });
    expect(result).not.toHaveProperty("blocked");
    expect(result.outcomes[0].status).toBe("failed");
    expect(result.warnings).toHaveLength(1);
  });

  it("warns for a selected handler that is not defined instead of throwing", async () => {
    const forced: HooksConfig = { version: 1, hooks: {}, commands: {}, events: { "bead.created": ["ghost"] } };
    const { runners } = runnersWith({});
    const result = await dispatchBeadEvent({ config: forced, event: buildBeadEvent({ ...BASE, event: "bead.created" }), runners });
    expect(result.warnings[0]).toContain("ghost");
  });
});
