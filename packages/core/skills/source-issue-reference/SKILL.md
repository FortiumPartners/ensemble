---
name: source-issue-reference
description: Resolve the tracker issue(s) a PRD or TRD answers and emit them as a frontmatter `Source:` line. Use when creating or refining a PRD or TRD, so the document records what it came from and grooming can count it as a pick-up stage.
---

# source-issue-reference

A PRD or TRD that answers a tracker issue says so on one frontmatter line:

```
Source: acme/platform#183
```

Grooming tools read that line to count "PRD written" and "TRD written" as pick-up stages
instead of waiting for a pull request to open. A document without it is invisible to
everything but a human reading the file.

## The line

- Key spelled exactly `Source`, on its own frontmatter line beside `Document ID`. This holds in
  every mode. Where the surrounding metadata is rendered bold (`**Document ID**`), the `Source`
  key is still a plain `Source: <value>` frontmatter line, never `**Source**:` — a grooming tool
  matches the key, so the bold form is not counted.
- Value is one or more normalized references, in the order found, deduplicated, joined `, `.
- `<owner>/<repo>#<N>` names another repository. A bare `#<N>` means **this** repository.
- Example, several: `Source: acme/platform#183, #184`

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

Two restrictions, both load-bearing:

- **A bare `#<N>` counts only in a context that marks it as an issue reference.** Three such
  contexts, and nothing else: the scanned text consists only of issue references; or the number
  follows `issue`, `issues`, `fixes`, `closes` or `resolves` (case-insensitive, with any
  punctuation or whitespace between, so `Closes: #12` and `fixes #12` both count); or it
  continues a run of references already counted under one of those, separated only by `,`,
  `and` or whitespace — which is what makes `Fixes #183 and #184` resolve to both. A number
  anywhere else is prose, and a product description is full of numbers.
- **A `/pull/<N>` URL is a pull request, not an issue.** Never accept it.

## When nothing matches

SOURCE_ISSUES is empty, and **the `Source:` line is omitted entirely**.

Never emit `Source:` carrying a placeholder, `none`, `TBD` or an empty value, and never infer
the reference from the branch name, git history, the repository's open issues or a
plausible-looking number. A reader and a parser both take that line as fact, so an invented one
is a false fact. An absent line is correctly read as "not known"; a wrong one is not read as
anything but true.

## A TRD copies, it does not re-derive

A TRD answers the same issue(s) as the PRD it was built from, so copy the source PRD's
frontmatter `Source:` value **verbatim** — do not re-derive, reformat or extend it. The PRD is
the authority. Two documents in one effort disagreeing about what they answer is the defect
this rule exists to prevent.

**A PRD with no `Source:` key gives the TRD none.** Omit the line and resolve nothing of your
own: the PRD omits the key precisely when its own scan found nothing, so a TRD that then went
looking would be reaching a conclusion the PRD declined to reach, from a narrower set of inputs
than the PRD scanned. That is the disagreement this section exists to prevent, arrived at from
the other direction. To give an existing PRD a `Source:` line, add it to the PRD and rebuild the
TRD from it.

## Not this line

A provenance note that is not a tracker reference — "drafted from the 2026-07-13 planning
meeting", for instance — belongs in the document **body**, not in the frontmatter `Source:`
key. That key is reserved for issue references, and prose placed in it is read as one.

So a PRD drafted from a meeting summary records the meeting in its body, naming the meeting
title and date when the input carried them, and leaves `Source:` for the tracker issue. Both
can appear on one document, each in its own place.
