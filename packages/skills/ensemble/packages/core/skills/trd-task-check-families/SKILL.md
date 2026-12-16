---
name: trd-task-check-families
description: Ask six questions of every TRD task — failure, conflict, order, concurrency, authorization, completeness — and raise a finding for each one the task leaves unstated. Use when refining a TRD, so a task that reads complete but never says what happens when it goes wrong is caught before the TRD locks.
---

# trd-task-check-families

A TRD task usually states the happy path and stops. The defects that reach production
come from what it did not say: the second call failing, two sources disagreeing, two
requests arriving at once. This check asks each task the same six questions and raises a
finding wherever the task has no answer.

## The switch, and why it reads NOT RUN rather than passing

**Default OFF.** The check runs only when `ENSEMBLE_TRD_CHECK_FAMILIES=on`.

When it is off, run none of the six families, add nothing to the document, and report:

```
Check families: NOT RUN ("switch off")
```

**A NOT RUN is never scored as a pass, and it never blocks either.** It contributes nothing
to the Design Readiness scorecard that `refine-trd` re-scores: not a satisfied item, not a
failed one, absent, and named in the report as absent. Both halves are load-bearing. An
unrun check scored as satisfied is this repository's signature defect. An unrun check that
BLOCKED would be worse here, because the switch is off by default: every TRD in the
pipeline would stop on a check nobody turned on. It abstains, visibly.

Report the same shape with its own reason wherever the check cannot run at all — `NOT RUN
("no task list")` when the TRD has no `## Master Task List`, `NOT RUN ("no tasks parsed")`
when the list is there but yields no `TRD-NNN`, and `NOT RUN ("collab mode: synthesis step
skipped")` under `--collab` or `--long-lived`, where the step this check hangs off does not
execute at all. A check that silently reports nothing is indistinguishable from a check that
found nothing, and the second is a claim about the document.

## The six families

Ask all six of every task. Each is a finding when the task's own text leaves it unstated.

1. **Failure, and partial failure.** What happens when this step fails? And when a task
   calls more than one service or writes more than one record, what happens when the first
   succeeds and the second does not? Partial failure is the one most often missing: a task
   saying "on error, return 502" has answered failure and said nothing about the half-done
   state it leaves behind.
2. **Which source wins on conflict.** When a task reads the same fact from two places — a
   cache and a database, a payload and a stored record, two upstream services — which one
   is authoritative when they disagree?
3. **Step order.** When a task names several steps, is their order fixed or incidental?
   State it where the order is load-bearing, which it is whenever one step's output or
   side effect is another's input.
4. **Concurrent calls.** What happens when two of these run at once, for the same subject?
   Name the guard: idempotency key, row lock, unique constraint, queue. "Not expected to
   happen concurrently" is an answer; silence is not.
5. **Who is authorized.** Which caller may invoke this, and what happens to one who may
   not? A task on an internal path still answers it, with "any authenticated caller" or
   "service-internal, no external route" where that is true.
6. **Completeness against a source of record, and sibling parity.** Two halves:
   - Where a task lists the values of an enumeration — states, roles, event types, the
     fields it handles — compare that list against the source of record it comes from (the
     schema, the type, the upstream API's documented set) and raise a finding naming any
     value the source has and the task does not.
   - Where a task states a rule for one path, check its siblings. A rule stated for
     create and not for update, for one of three event types, or for one of two
     directions, is a finding against the siblings that lack it.

   This family is the reason the set is six rather than five: measured on a 15-TRD
   corpus, the first five families caught about 49% of known gaps against a target of
   50%, and adding this one took it to about 81%.

## Applying a finding

A finding is applied to the document, not just reported. Add the missing rule to the task
it belongs to, in the task's own voice and at the same level of detail as its existing
text. Where the rule cannot be inferred from the TRD, the PRD or the repository's
constitution, insert `[NEEDS CLARIFICATION: <the question>]` at the point it belongs
rather than guessing — an invented concurrency guard is worse than a marked gap, because
it reads as a decision somebody made.

Never widen the task's scope to carry the rule. If answering a family would change what
the task builds, that is a finding about the task's boundary and it goes to the author as
a question.

## What the report says

Per run, one line naming how many tasks were checked and how many findings came out, so a
run that checked nothing cannot read like a run that found nothing:

```
Check families: ran on 14 tasks, 9 findings (families 1,2,4,6)
```

**A task that states all six needs no finding, and the report still records that it was
checked.** That is the whole difference between this check and a reviewer's impression:
the count of checked tasks is evidence the check ran over the document, and a task absent
from that count was never examined.
