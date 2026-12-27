---
name: staleness-gate
description: "Detect whether a TRD is stale before implementation and run /ensemble:refine-trd to refresh it, halting if refinement fails. Use before implementing a TRD; not after implementation is underway without a resume check."
---

# TRD Staleness Gate

Detect whether a TRD is stale before implementation begins. If stale, invoke
`/ensemble:refine-trd` to refresh it, then proceed. If refinement fails, halt.

---

## Inputs

| Variable    | Type    | Description |
|-------------|---------|-------------|
| `TRD_PATH`  | string  | Absolute or repo-relative path to the TRD `.md` file |
| `IS_RESUME` | boolean | `true` when implementation is resuming an existing scaffold; `false` on first invocation |
| `FLAVOR`    | string  | Calling command name (for diagnostic messages): `implement-trd-tasks` or `beads-build` |

---

## Resume Detection by Flavor

| Flavor | `IS_RESUME = true` when |
|--------|------------------------|
| `implement-trd-tasks` | `ROOT_EPIC_ID` found via `tracker.list` (`node "$TOOLCHAIN_CLI" run tracker.list --run-id "$RUN_ID" --json`) for this TRD slug (Preflight step 7 — Resume Detection) |
| `beads-build --trd` | `ROOT_EPIC_ID` found in Epic Discovery step (Preflight step 4) |

---

## Algorithm

### Step 1 — Resume Check

```
IF IS_RESUME == true:
    print "Staleness check: skipped (resume detected)"
    RETURN
```

Staleness detection does not apply to resuming an existing scaffold. The TRD was
already validated on first invocation; checking it again mid-session would block
legitimate resume operations.

---

### Step 2 — Get TRD mtime

Determine the last-modified time of the TRD file as a Unix epoch integer.

```bash
# macOS
TRD_MTIME=$(stat -f %m "<TRD_PATH>")

# Linux
TRD_MTIME=$(stat -c %Y "<TRD_PATH>")

# Fallback (cross-platform, if stat not available or fails)
TRD_MTIME=$(python3 -c "import os; print(int(os.path.getmtime('<TRD_PATH>')))")
```

Try macOS form first; if it fails (non-zero exit or empty output), try Linux form;
if that fails, try the Python fallback.

```
IF all three methods fail:
    print "WARNING: Cannot determine TRD file age — skipping staleness check."
    RETURN
```

---

### Step 3 — Age Check

```bash
CURRENT_TIME=$(date +%s)
AGE_SECONDS=$(( CURRENT_TIME - TRD_MTIME ))
AGE_HOURS=$(( AGE_SECONDS / 3600 ))
```

```
IF AGE_HOURS > 24:
    STALE_AGE=true
ELSE:
    STALE_AGE=false
```

The threshold is 24 hours. A TRD created more than 24 hours ago may no longer
accurately reflect the current state of the codebase.

---

### Step 4 — Source File Drift Check

**This step ALWAYS runs, even if `STALE_AGE=true`.** Both conditions are evaluated
independently so the staleness message can report both age and drift when both apply.

List all tracked source files (respecting `.gitignore`) and exclude generated
artifacts that do not constitute meaningful code drift:

```bash
git ls-files --exclude-standard \
  | grep -vE "^packages/[^/]+/commands/ensemble/|^packages/pi/prompts/|^packages/codex/\.codex/|^\.beads/"
```

**Exclusion rationale:**

| Excluded pattern | Reason |
|-----------------|--------|
| `packages/*/commands/ensemble/` | Generated markdown command files — updated by `npm run generate` after YAML edits; not meaningful drift |
| `packages/pi/prompts/` | Generated pi prompt files |
| `packages/codex/.codex/` | Generated codex skill files |
| `.beads/` | Tracker export; scaffolding a TRD's beads rewrites it |
| Any path in `.gitignore` | Covered by `--exclude-standard`: `dist/`, `build/`, `node_modules/`, `coverage/`, `.beads.bd/`, `.bv/`, `.ntm/`, `.opencode/`, `.dolt/` |

Drift is measured from **commit time, not mtime**: a fresh checkout, clone or worktree
writes every file at checkout time, so mtime ordering there records the checkout, not which
content is newer.

For each file in the filtered list, take the commit time of the commit that last touched
it. One history walk covers the whole tree; do not run a log command per file — the tree
that reported this bug held 129.

Four details decide whether that walk is correct, each verified against real output:

| Detail | Why |
|--------|-----|
| Paths relative to the current directory | Step 3's listing is relative to the current directory, history output to the repository toplevel. Unaligned, every clean path misses the walk whenever the project root is not the git root. |
| The initial commit included | It has no parent, and a repository configured not to show root diffs omits its files, so anything last touched when the repository began has no content time. |
| Newest commit first, first sighting wins | A path appears once per commit that touched it; the earliest record is its most recent change. |
| First parent only, **for source** | A merge lists no files of its own, and the commits it brings in keep the dates they were authored on. Following first parents instead attributes merged content to the merge that brought it onto this branch, which is what "when did this branch acquire it" means. Source authored before a merge and landed after it then counts as the later date. |

**The TRD is the exception to that last row.** First parents move a time FORWARD to the
merge that carried it. For source that reports more drift, the safe direction; for the TRD
it reports **less**, so a TRD its source has outrun still looks current. TRDs usually arrive
by merge, so this is ordinary: one real TRD last edited 28 November was attributed to a 20
December merge, hiding 21 days of source commits. Take the TRD's time from **its own
last-touching commit, walking all parents**; take source from the first-parent walk.

**Refuse on a shallow clone.** A truncated history attributes every file to the one commit
present, so all paths tie and drift can never fire — success reported over nothing measured.
Return `SHALLOW_HISTORY` unavailable.

An **untracked** or **uncommitted** path has no commit time for what it holds, so it uses
mtime. Both reach here as the TRD alone: a modified or new source file is refused earlier as
`WORKTREE_DIRTY`, while the engine's own TRD write and an untracked plan document are
forgiven. An untracked TRD is ordinary — `create-trd` leaves one — never unreadable.

```
CONTENT_TIME(file) = mtime(file)            IF file is untracked or has uncommitted changes
                     commit_time(file)      IF file is clean and in the first-parent walk
                     UNKNOWN                otherwise

CONTENT_TIME(TRD_PATH) = mtime(TRD)         IF the TRD is untracked or modified
                         own_last_commit(TRD)  OTHERWISE, walking all parents

NEWER_FILES = [ file for file in filtered_list
                if CONTENT_TIME(file) is not UNKNOWN
                and CONTENT_TIME(file) > CONTENT_TIME(TRD_PATH) ]
NEWER_COUNT = len(NEWER_FILES)

IF NEWER_COUNT > 0:
    STALE_DRIFT=true
ELSE:
    STALE_DRIFT=false
```

A clean file missing from the walk is **UNKNOWN and excluded**, never treated as newly
modified: falling back to its mtime would reintroduce the fresh-checkout false fire for
exactly the paths the walk failed to cover. A TRD whose own content time cannot be
determined is `TRD_CONTENT_TIME_UNREADABLE`, not a guess.

The comparison is a strict `>`, so a TRD committed in the **same commit** as its source is
current. Under commit times that tie is the common case, because one commit stamps every
path it touches identically.

`TRD_MTIME` from Step 2 is still the clock for `STALE_AGE`. The two halves run on two
different clocks deliberately: comparing files with each other needs a clock that
describes content, while the age of the document against a wall clock does not.

---

### Step 5 — Gate Decision

```
STALE = (STALE_AGE OR STALE_DRIFT)
```

**If not stale:**

```
print "Staleness check: TRD is current"
RETURN
```

**If stale:** build a combined diagnostic message and invoke refinement.

Message construction:

```
MESSAGE = ""

IF STALE_AGE:
    MESSAGE += "TRD is ${AGE_HOURS}h old (threshold: 24h).\n"

IF STALE_DRIFT:
    MESSAGE += "${NEWER_COUNT} source file(s) are newer than the TRD:\n"
    FOR file IN NEWER_FILES[0:10]:
        MESSAGE += "  - ${file}\n"
    IF NEWER_COUNT > 10:
        MESSAGE += "  (and ${NEWER_COUNT - 10} more)\n"

MESSAGE += "Running /ensemble:refine-trd before implementation."
```

Print the message, then invoke:

```
/ensemble:refine-trd <TRD_PATH>
```

---

### Step 6 — Post-Refinement Decision

```
IF refine-trd exits 0:
    print "Staleness gate satisfied — TRD refreshed. Proceeding with implementation."
    RETURN
    # No re-check: the refinement is trusted. A second staleness check would create
    # an infinite loop if the refine-trd command itself touches source files.

IF refine-trd exits non-zero:
    print "STALENESS GATE FAILURE: TRD refinement failed. Fix the TRD manually and re-run."
    HALT
```

**RETURN** means: resume execution at the next Preflight step in the calling command.  
**HALT** means: do not proceed with any implementation. The calling command stops.

---

## Known Limitation

**Cloning or checking out resets file mtimes** to the current wall-clock time, so mtime
ordering in a new tree reflects the checkout, not the content.

**The drift half is unaffected**: it compares commit times (Step 4), which a checkout does
not move.

**The age half still reads mtime, so in a fresh tree it reads ~0h** and cannot fire — a
silent false NEGATIVE, passing a genuinely old TRD. Tracked at
FortiumPartners/ensemble#172; moving it to commit time needs the threshold settled first,
since every TRD committed over 24 hours ago would then refuse until re-refined.

**Do not `touch` the TRD to clear this gate.** It silences the check whether or not the
drift is real, and against commit times it clears nothing. A refusal means the TRD is behind
its code: run `/ensemble:refine-trd <TRD_PATH>`, safe even when the TRD is accurate.
