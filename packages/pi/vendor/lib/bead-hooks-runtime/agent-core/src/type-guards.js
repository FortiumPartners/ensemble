// DO NOT EDIT - generated from packages/agent-core/src/type-guards.ts by scripts/generate-bead-hooks-lib.js
"use strict";
/**
 * Shared type guards for agent-core. This package has one canonical
 * `isRecord`; modules import it rather than defining their own.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isRecord = isRecord;
/** Narrows to a plain object. Its fields stay `unknown`; check each one before use. */
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
