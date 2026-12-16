// DO NOT EDIT - generated from packages/agent-core/src/lifecycle-hooks/types.ts by scripts/generate-bead-hooks-lib.js
"use strict";
/**
 * Types for command lifecycle hooks. See
 * docs/TRD/TRD-2026-f08a2a09-command-lifecycle-hooks.md (Interface contract)
 * and docs/PRD/PRD-2026-f08a2a09-command-lifecycle-hooks.md.
 *
 * These types are harness-neutral: nothing here names a harness event. An
 * adapter (packages/pi-extension/src/lifecycle) connects them to a host.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_PROMPT_TIMEOUT_MS = exports.DEFAULT_SHELL_TIMEOUT_MS = exports.BEAD_EVENT_NAMES = void 0;
/**
 * The bead lifecycle events. Unlike the command events they are
 * observational: a handler can neither block nor change the bead operation.
 */
exports.BEAD_EVENT_NAMES = ["bead.created", "bead.started", "bead.finished"];
/** Default timeouts, applied when a handler states none (AC-009-5, AC-011-5). */
exports.DEFAULT_SHELL_TIMEOUT_MS = 5000;
exports.DEFAULT_PROMPT_TIMEOUT_MS = 30000;
