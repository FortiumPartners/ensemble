// DO NOT EDIT - generated from packages/agent-core/src/lifecycle-hooks/run-tracker.ts by scripts/generate-bead-hooks-lib.js
"use strict";
/**
 * Command run tracker (TRD-007). Pure state: no I/O, no host types.
 *
 * One tracker lives per session and follows at most one in-flight run, a
 * command that has begun and not yet ended. Every run ends exactly once:
 * the first end signal wins and later ones return `undefined`. A run that
 * never signalled completion is never reported as `succeeded`; it ends as
 * `cancelled` when the next command begins or the session shuts down
 * (AC-021-5). A settled agent loop is not an end (AC-021-4).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandRunTracker = void 0;
const node_crypto_1 = require("node:crypto");
/** Longest run of colliding ids from `newId` tolerated before giving up. */
const MAX_ID_ATTEMPTS = 8;
class CommandRunTracker {
    sessionId;
    now;
    newId;
    usedIds = new Set();
    active;
    constructor(options) {
        this.sessionId = options.sessionId;
        this.now = options.now ?? Date.now;
        this.newId = options.newId ?? node_crypto_1.randomUUID;
    }
    /**
     * Begin a run. A run still in flight is ended first as `cancelled`, naming
     * the missing completion signal, and returned as `superseded` so the caller
     * can run its end handlers. The new id is produced before the old run ends,
     * so an id source that cannot produce a unique id throws with the old run
     * still in flight rather than losing its end.
     */
    begin(input) {
        const runId = this.uniqueId();
        const superseded = this.end("cancelled", {
            reason: `No completion signal was received before the next command (${input.command}) began; the previous run was superseded.`,
        });
        const run = {
            run_id: runId,
            command: input.command,
            arguments: input.arguments,
            cwd: input.cwd,
            session_id: this.sessionId,
            started_at: this.now(),
        };
        this.active = run;
        return superseded ? { run: { ...run }, superseded } : { run: { ...run } };
    }
    /** The command signalled completion (AC-021-2, AC-021-7). */
    complete(input) {
        return this.end(input.outcome, {
            reason: input.reason,
            summary: input.summary,
            artifacts: input.artifacts,
        });
    }
    /** The agent loop ended in an error before completion (AC-021-3). */
    fail(reason) {
        return this.end("failed", { reason });
    }
    /** The agent loop was aborted before completion (AC-021-3). */
    cancel(reason) {
        return this.end("cancelled", { reason });
    }
    /** A start handler blocked the just-begun run (AC-004-5). */
    blockedAtStart(handlerName) {
        return this.end("failed", {
            reason: `Blocked by start handler "${handlerName}".`,
        });
    }
    /** The session is ending with the run still in flight (AC-021-5). */
    shutdown() {
        return this.end("cancelled", {
            reason: "No completion signal was received before the session ended.",
        });
    }
    /** The run in flight, if any. */
    current() {
        return this.active ? { ...this.active } : undefined;
    }
    end(outcome, detail) {
        const run = this.active;
        if (!run)
            return undefined;
        this.active = undefined;
        const result = {
            run_id: run.run_id,
            command: run.command,
            arguments: run.arguments,
            cwd: run.cwd,
            session_id: run.session_id,
            outcome,
            duration_ms: Math.max(0, this.now() - run.started_at),
        };
        if (detail.reason !== undefined)
            result.reason = detail.reason;
        if (detail.summary !== undefined)
            result.summary = detail.summary;
        if (detail.artifacts !== undefined)
            result.artifacts = [...detail.artifacts];
        return result;
    }
    uniqueId() {
        for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
            const id = this.newId();
            if (!this.usedIds.has(id)) {
                this.usedIds.add(id);
                return id;
            }
        }
        throw new Error(`Could not produce a run id unique within session ${this.sessionId} after ${MAX_ID_ATTEMPTS} attempts.`);
    }
}
exports.CommandRunTracker = CommandRunTracker;
