// DO NOT EDIT - generated from packages/agent-core/src/lifecycle-hooks/prompt-runner.ts by scripts/generate-bead-hooks-lib.js
"use strict";
/**
 * Prompt handler runner (REQ-011).
 *
 * Reads the handler's prompt file, hands its text and the exact event JSON to
 * an injected evaluator, and parses the evaluator's raw output against the
 * typed response contract `{ continue, message?, findings? }`.
 *
 * Failure must never look like success: a malformed, non-conforming or missing
 * response, a failed read, a thrown evaluator and a timeout all produce a
 * `failed` / `timed_out` outcome, never `succeeded`, and `run` never throws.
 * The runner only reads the prompt file; it has no way to write a file.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.parsePromptResponse = parsePromptResponse;
exports.runPromptHandler = runPromptHandler;
const node_fs_1 = require("node:fs");
const path = __importStar(require("node:path"));
const type_guards_1 = require("../type-guards");
const RESPONSE_KEYS = ["continue", "message", "findings"];
const SEVERITIES = ["info", "warning", "error"];
/**
 * Returns the source text of every top-level brace-balanced `{...}` span in
 * `text` (string-literal aware), or a reason if a `{` never closes.
 */
function topLevelObjectSpans(text) {
    const spans = [];
    let i = 0;
    while (i < text.length) {
        if (text[i] !== "{") {
            i++;
            continue;
        }
        let depth = 0;
        let inString = false;
        let end = -1;
        for (let j = i; j < text.length; j++) {
            const ch = text[j];
            if (inString) {
                if (ch === "\\")
                    j++;
                else if (ch === '"')
                    inString = false;
            }
            else if (ch === '"') {
                inString = true;
            }
            else if (ch === "{") {
                depth++;
            }
            else if (ch === "}") {
                depth--;
                if (depth === 0) {
                    end = j;
                    break;
                }
            }
        }
        if (end === -1)
            return { error: "response contains an unterminated JSON object" };
        spans.push(text.slice(i, end + 1));
        i = end + 1;
    }
    return { spans };
}
/** Extracts the single JSON object in `text`, tolerating a fence or surrounding prose. */
function extractJsonObject(text) {
    const trimmed = text.trim();
    if (trimmed === "")
        return { error: "response is empty" };
    try {
        return { value: JSON.parse(trimmed) };
    }
    catch {
        // Not bare JSON; look for exactly one object inside a fence or prose.
    }
    const found = topLevelObjectSpans(trimmed);
    if ("error" in found)
        return found;
    const parsed = [];
    for (const span of found.spans) {
        try {
            const value = JSON.parse(span);
            if ((0, type_guards_1.isRecord)(value))
                parsed.push(value);
        }
        catch {
            // Prose braces that are not JSON.
        }
    }
    if (parsed.length === 0)
        return { error: "response contains no JSON object" };
    if (parsed.length > 1)
        return { error: "response contains more than one JSON object" };
    return { value: parsed[0] };
}
function validateFinding(raw, index) {
    const at = `findings[${index}]`;
    if (!(0, type_guards_1.isRecord)(raw))
        return { error: `${at} must be an object` };
    if (typeof raw.message !== "string")
        return { error: `${at}.message must be a string` };
    const finding = { message: raw.message };
    if (raw.severity !== undefined) {
        if (typeof raw.severity !== "string" || !SEVERITIES.includes(raw.severity)) {
            return { error: `${at}.severity must be one of info, warning, error` };
        }
        finding.severity = raw.severity;
    }
    if (raw.path !== undefined) {
        if (typeof raw.path !== "string")
            return { error: `${at}.path must be a string` };
        finding.path = raw.path;
    }
    return { finding };
}
/**
 * Parses a prompt evaluator's raw output. Accepts only
 * `{ continue: boolean, message?: string, findings?: Finding[] }` with no
 * other top-level fields; anything else is `{ ok: false }`.
 */
function parsePromptResponse(text) {
    if (typeof text !== "string")
        return { ok: false, reason: "response is not text" };
    const extracted = extractJsonObject(text);
    if ("error" in extracted)
        return { ok: false, reason: extracted.error };
    const value = extracted.value;
    if (!(0, type_guards_1.isRecord)(value))
        return { ok: false, reason: "response is not a JSON object" };
    const extras = Object.keys(value).filter((key) => !RESPONSE_KEYS.includes(key));
    if (extras.length > 0) {
        return { ok: false, reason: `response has unexpected field(s): ${extras.join(", ")}` };
    }
    if (typeof value.continue !== "boolean") {
        return { ok: false, reason: 'response field "continue" must be a boolean' };
    }
    if (value.message !== undefined && typeof value.message !== "string") {
        return { ok: false, reason: 'response field "message" must be a string' };
    }
    const response = { continue: value.continue };
    if (value.message !== undefined)
        response.message = value.message;
    if (value.findings !== undefined) {
        if (!Array.isArray(value.findings)) {
            return { ok: false, reason: 'response field "findings" must be an array' };
        }
        const findings = [];
        for (let i = 0; i < value.findings.length; i++) {
            const result = validateFinding(value.findings[i], i);
            if ("error" in result)
                return { ok: false, reason: result.error };
            findings.push(result.finding);
        }
        response.findings = findings;
    }
    return { ok: true, response };
}
/** Sentinel the timeout timer settles with, so it cannot be confused with an evaluator result. */
const TIMED_OUT = Symbol("prompt-evaluator-timed-out");
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
/**
 * Runs one prompt handler. Never throws: every failure is reported as a
 * `failed` or `timed_out` outcome. `continue: false` is a `failed` outcome so
 * the dispatcher applies the handler's `on_error`.
 */
async function runPromptHandler(name, handler, eventJson, evaluator, options = {}) {
    const started = Date.now();
    const outcome = (fields) => ({
        handler: name,
        duration_ms: Date.now() - started,
        ...fields,
    });
    const projectRoot = options.projectRoot ?? process.cwd();
    const readFile = options.readFile ?? ((file) => node_fs_1.promises.readFile(file, "utf8"));
    let prompt;
    try {
        prompt = await readFile(path.resolve(projectRoot, handler.prompt));
    }
    catch (error) {
        return outcome({ status: "failed", message: `could not read prompt file ${handler.prompt}: ${errorText(error)}` });
    }
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
            controller.abort();
            resolve(TIMED_OUT);
        }, handler.timeout_ms);
    });
    let raw;
    try {
        // Promise.resolve().then also turns a synchronous throw from the evaluator into a rejection.
        const evaluation = Promise.resolve().then(() => evaluator({ prompt, eventJson, timeoutMs: handler.timeout_ms, signal: controller.signal }));
        // The timeout may win the race; a later rejection must not become an unhandled one.
        evaluation.catch(() => undefined);
        raw = await Promise.race([evaluation, timeout]);
    }
    catch (error) {
        return outcome({ status: "failed", message: `prompt evaluation failed: ${errorText(error)}` });
    }
    finally {
        clearTimeout(timer);
    }
    if (raw === TIMED_OUT) {
        return outcome({ status: "timed_out", message: `prompt handler exceeded its ${handler.timeout_ms}ms timeout` });
    }
    const parsed = parsePromptResponse(raw);
    if (!parsed.ok) {
        return outcome({ status: "failed", message: `malformed prompt response: ${parsed.reason}` });
    }
    const { response } = parsed;
    const fields = {
        status: response.continue ? "succeeded" : "failed",
    };
    if (response.message !== undefined)
        fields.message = response.message;
    else if (!response.continue)
        fields.message = "prompt handler responded continue: false";
    if (response.findings !== undefined)
        fields.findings = response.findings;
    return outcome(fields);
}
