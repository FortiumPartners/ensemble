# Ensemble engine

The engine moves repeatable TRD workflow mechanics into a command protocol. The
model implements product requirements, reviews code, writes PR prose and resolves
choices. The engine discovers adapters, checks preconditions, runs gates, validates
handoffs and derives the next action from repository and tracker evidence.

The `/ensemble:implement-trd-tasks` skill drives this protocol. Commands own no
independent workflow state: tracker records, Git, review artifacts and validated
result files remain the evidence. Policy thresholds, rosters and strategy tables
belong in policy files; review criteria and tone belong in skills.

## When to convert a step

1. A pure computation over files, tracker state, Git state and policy flags belongs
   in an engine verb.
2. Generation or judgment belongs in a model slot with a schema-validated handoff.
3. A value the user may reasonably tune belongs in policy or skill text.
4. Enforcement boundaries, including gates, preconditions and refusals, belong in
   the engine. A prompt reminder cannot enforce them.

## Entry points and discovery

From an installed development package, invoke `ensemble`. In a source checkout:

```sh
node packages/development/lib/ensemble-cli.js --describe
node packages/development/lib/ensemble-cli.js engine verbs
node packages/development/lib/ensemble-cli.js engine schema implement.next
node packages/development/lib/ensemble-cli.js implement plan docs/TRD/example.md
node packages/development/lib/ensemble-cli.js implement next docs/TRD/example.md
```

Use `--help` or `--describe` for the current input schemas. Native commands accept
operands, declared flags and a JSON object on stdin with `--stdin`. Common flags
include `--project-root`, `--run-id` and `--non-interactive`. Paths must stay within
the selected project. Unknown flags and invalid inputs are rejected before work.

| Group | Purpose |
| --- | --- |
| `engine` | Verb, schema, policy and doctor discovery |
| `implement` | Environment, resume, checkout, scaffold, delegation, acceptance, gates, close, checkbox sync, PR, plan and next |
| `review` | Real local review preparation and collection |
| `trd` | Mounted legacy TRD commands |
| `tool` | Mounted legacy toolchain commands |

`implement plan` returns the ordered graph. `implement next` evaluates evidence and
returns an ACTION or a terminal state. Execute ACTION with its exact JSON arguments
through the declared verb and `--stdin`; resupply branch and backend intent on later
`next` calls. Do not infer a successful gate or COMPLETE from a model summary.

## Native envelope and exits

Native verbs emit one JSON envelope on stdout; diagnostics go to stderr. The
envelope identifies `verb`, `status`, `ok`, `data` and `next`; errors include a code,
message and details. `ok: true` can still require work: inspect status and exit code.

| Status | Exit | Caller action |
| --- | --- | --- |
| `OK` | 0 | Consume data; inspect returned workflow state |
| `REFUSED` | 1 | Resolve the failed precondition or gate |
| `INVALID_INPUT` | 2 | Correct arguments, schema or path |
| `NEEDS_AGENT` | 3 | Complete the published model handoff |
| `NEEDS_CHOICE` | 4 | Select a published option and rerun with its flag |
| `UNAVAILABLE` | 5 | Restore the required tool or service; do not treat it as empty data |
| `INTERNAL` | 6 | Diagnose the engine failure |

For example, a failing test gate returns `REFUSED` with `TESTS_FAILED`; malformed
agent JSON returns `INVALID_INPUT` with `SCHEMA_VIOLATION`. Non-interactive callers
must handle choices explicitly. Mounted legacy commands keep their own output and
exit conventions, including their historical `--json` behavior.

## Advancing mechanical steps

`implement next` answers one step at a time, and a model that runs each returned
action itself spends two turns per step, each re-reading the whole context. With
`--advance`, `next` runs the mechanical steps itself: for each step it runs the
step's verb in process, through the same input check and leaving the same audit
record as a call you made yourself, then asks the same question again of the new
live state. It stops at the first answer that needs you: a step that hands an agent
out (`NEEDS_AGENT`, with `data.advanced` listing the steps that ran), a choice, `EXIT`,
`COMPLETE`, or a refusal. A refusal comes back as the step's own answer, exactly as if
you had run the step. A step that ran and is still the next one is handed back as a
`STEP`, never run again, so a step that does not take cannot loop. Plain `STEP`,
`COMPLETE` and `EXIT` answers list what ran in `ADVANCED`. Without the flag nothing
runs and `next` only reads.

## Model handoffs

A `NEEDS_AGENT` manifest supplies agent roles, brief paths, result paths and
continuation calls. Read each brief, perform the requested work, and write exactly
the role's published result schema. Follow every `next.calls` continuation, including
acceptance and review collection, before asking `implement next` again. Never
substitute a fabricated review report for the local review runner.

Run each agent in the foreground (`run_in_background: false` on the Agent or Task
call): the default can be asynchronous, and the tool then returns a launch receipt,
not the result. A headless run (`claude -p`) ends with the model's turn and abandons
any agent still working, so never end the turn before `implement accept` has
returned. Every continuation call carries `--wait-seconds 100`: if the result file
is not there yet, `accept` waits for it (up to 540 seconds when you pass a larger
value) and, when it still is not, answers `NEEDS_AGENT` with `pending: true` and
the same call again. That means keep waiting, not that the result is malformed;
run it again. The hand-off's `dispatch` field repeats this rule.

Results bind the role and step to the dispatch `head`. For an explicitly delegated
builder wave, preserve that immutable dispatch `head`, report the live
`ending_head`, and commit the work. Acceptance verifies the ending head matches Git
and descends from the dispatch head, along with scoped closure and completion
evidence. Other roles and non-delegated builders require an unchanged HEAD. A stale
result must be regenerated against its actual brief; editing its head to pass a
check is not a valid retry.

Local completion review runs through `review run`, which wraps the existing prepare
and collect runner. It executes tests and checks review coverage. Model findings
remain schema-bound inputs; the engine owns the final gate decision. PR prose uses
the same handoff discipline, including risk and how-to-revert text.

## Adding a verb

1. Read the neighboring verb and reuse existing tracker, policy, strategy, closure,
   PR-plan and result helpers. Keep durable state in its established owner.
2. Export a specification with `group`, `name`, `summary`, a declared `sideEffect`
   (`read` or `write`), `inputSchema`, `outputSchema`, `policyKeys`,
   `exitCodes` and `handler`. Use drivable native input schemas and declare project
   paths with the existing path schema conventions.
3. Register the specification in its group under
   `packages/development/lib/engine/groups/`. New groups also enter
   `buildRegistry()` in `lib/ensemble-cli.js`; discovery reads this same registry.
4. Return data for success or use `result.js` helpers for refusal, unavailability,
   choice or agent work. Preserve toolchain refusals and never replace an outage
   with an empty list. Use existing validation and redaction boundaries.
5. Test through `main(argv, ctx)` and `buildRegistry()` against real Git fixtures.
   Prove both the consumer effect and a meaningful refusal. Run the narrow tests,
   then the engine suite. After development library changes, run
   `npm run generate:pi` and commit the generated vendor output with its sources.

## Supported legacy CLIs

These remain supported directly, with unchanged output and exit codes:

```sh
node packages/development/lib/trd-cli.js --help
node packages/development/lib/toolchain-cli.js --help
node packages/development/lib/review-run-cli.js --help
```

`ensemble trd <verb>` and `ensemble tool <verb>` mount the first two CLIs without
rewriting their protocol. `ensemble review run` wraps the third; native envelopes
apply to the wrapper, not to direct legacy calls. Existing scripts can continue
using the direct entry points.
