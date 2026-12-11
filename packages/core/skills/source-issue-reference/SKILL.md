---
name: source-issue-reference
description: Resolve the tracker issue(s) a PRD or TRD answers and emit them as a frontmatter `Source-Issue:` line. Use when creating or refining a PRD or TRD, so the document records what it came from and grooming can count it as a pick-up stage.
---

# source-issue-reference

A PRD or TRD that answers a tracker issue says so on one frontmatter line:

```
Source-Issue: acme/platform#183
```

Grooming tools read that line to count "PRD written" and "TRD written" as pick-up stages
instead of waiting for a pull request to open. A document without it is invisible to
everything but a human reading the file.

## The line

- Key spelled exactly `Source-Issue`, on its own frontmatter line beside `Document ID`. This holds
  in every mode. Where the surrounding metadata is rendered bold (`**Document ID**`), the
  `Source-Issue` key is still a plain `Source-Issue: <value>` frontmatter line, never
  `**Source-Issue**:` — a grooming tool matches the key, so the bold form is not counted.
- Value is one or more normalized references, in the order found, deduplicated, joined `, `.
- `<owner>/<repo>#<N>` names another repository. A bare `#<N>` means **this** repository.
- Example, several: `Source-Issue: acme/platform#183, #184`

**The key is `Source-Issue`, never `Source`, and that is not cosmetic.** `Source` already means
something else in `create-prd`: under `--from-meeting` it carries the meeting a PRD was drafted
from. Two writers on one key give a parser prose where it expects `<owner>/<repo>#<N>`, and every
meeting-sourced PRD written before this skill existed already holds such prose. A distinct key is
the only form that can be parsed without a guess about which writer produced the value.

## Resolving it (SOURCE_ISSUES)

Scan these in order and stop at the first that yields a match:

1. `$ARGUMENTS`, with the command's recognized flags removed
2. `FOREMAN_TASK_TITLE`
3. `FOREMAN_TASK_DESCRIPTION`

Recognize three spellings:

| Spelling | Example | Normalizes to |
|---|---|---|
| Issue URL | `https://github.com/acme/platform/issues/183` | `acme/platform#183` |
| Qualified | `acme/platform#183` | unchanged |
| Bare | `#183` | unchanged (means this repository) |

Three restrictions, all load-bearing:

- **A bare `#<N>` counts only in a context that marks it as an issue reference.** Three such
  contexts, and nothing else: the scanned text consists only of issue references; or the number
  follows `issue`, `issues`, `fixes`, `closes` or `resolves` (case-insensitive, with any
  punctuation or whitespace between, so `Closes: #12` and `fixes #12` both count); or it
  continues a run of references already counted under one of those, separated only by `,`,
  `and` or whitespace — which is what makes `Fixes #183 and #184` resolve to both. A number
  anywhere else is prose, and a product description is full of numbers.
- **A `/pull/<N>` URL is a pull request, not an issue.** Never accept it.
- **Under `--from-meeting`, resolve nothing: skip the scan and omit `Source-Issue:`.** There
  `$ARGUMENTS` is the meeting summary or its path, so it is a transcript of what people said,
  not a statement of what this PRD answers. A summary recording `we discussed issue #12`
  satisfies the `issue`-prefix context above, and a pasted issue URL satisfies the URL spelling
  with no context needed at all, so scanning it would emit a `Source-Issue:` for an issue the
  meeting merely mentioned — the invented reference this skill forbids below, reached by a
  different route. The other two steps cannot stand in: `--from-meeting` HALTs if combined with
  `--foreman`, so `FOREMAN_TASK_TITLE` and `FOREMAN_TASK_DESCRIPTION` are never set on this path.
  A meeting-sourced PRD therefore records the meeting on its own `Source` line and carries no
  `Source-Issue:` at all, which is the correct outcome rather than a gap.

## When nothing matches

SOURCE_ISSUES is empty, and **the `Source-Issue:` line is omitted entirely**.

Never emit `Source-Issue:` carrying a placeholder, `none`, `TBD` or an empty value, and never
infer the reference from the branch name, git history, the repository's open issues or a
plausible-looking number. A reader and a parser both take that line as fact, so an invented one
is a false fact. An absent line is correctly read as "not known"; a wrong one is not read as
anything but true.

## A TRD copies, it does not re-derive

A TRD answers the same issue(s) as the PRD it was built from, so copy the source PRD's
frontmatter `Source-Issue:` value **verbatim** — do not re-derive, reformat or extend it. The PRD
is the authority. Two documents in one effort disagreeing about what they answer is the defect
this rule exists to prevent.

**A PRD with no `Source-Issue:` key gives the TRD none.** Omit the line and resolve nothing of
your own: the PRD omits the key precisely when its own scan found nothing, so a TRD that then went
looking would be reaching a conclusion the PRD declined to reach, from a narrower set of inputs
than the PRD scanned. That is the disagreement this section exists to prevent, arrived at from
the other direction. To give an existing PRD a `Source-Issue:` line, add it to the PRD and rebuild
the TRD from it.

## Not this line

A provenance note that is not a tracker reference — "drafted from the 2026-07-13 planning
meeting", for instance — never goes in `Source-Issue:`. That key holds issue references only, and
prose placed in it is read as one.

Meeting provenance has its own home already, and this skill does not move it: `create-prd`
`--from-meeting` writes its own `Source` line naming the meeting title and date. Both lines can
appear on one document, each parsed by whoever owns it, which is the whole reason the keys are
spelled differently.
