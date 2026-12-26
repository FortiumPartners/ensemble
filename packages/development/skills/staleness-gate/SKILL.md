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

Drift is measured from **commit time, not mtime**. A fresh checkout, clone or added
worktree writes every file at checkout time, so mtime ordering inside a new tree records
the order the checkout wrote files in and says nothing about which content is newer — see
the caveat below.

For each file in the filtered list, take the commit time of the commit that last touched
it. One history walk covers the whole tree; do not run a separate log command per file,
because the tree that reported this bug held 129 of them.

Three details decide whether that walk is correct, each verified against real output
rather than assumed:

| Detail | Why |
|--------|-----|
| Paths relative to the current directory | The tracked-file listing in Step 3 is relative to the current directory, while history output is relative to the repository toplevel. Without aligning them, every clean path misses the walk whenever the project root is not the git root. |
| The initial commit included | It has no parent, and a repository configured not to show root diffs omits its files entirely, so anything last touched when the repository began would have no content time. |
| Newest commit first, first sighting wins | A path appears once per commit that touched it; the earliest record in the walk is its most recent change. |

A path with **uncommitted changes** has no commit time describing what it now holds, so it
uses its mtime instead. In this verb that is the TRD alone: a modified source file is
refused earlier as `WORKTREE_DIRTY`, while the engine's own write to the TRD is forgiven.

```
CONTENT_TIME(file) = mtime(file)            IF file has uncommitted changes
                     commit_time(file)      IF file is clean and in the walk
                     UNKNOWN                otherwise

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

**Cloning or checking out resets file mtimes.** After a clone, a checkout, a pull or an
added worktree, every file receives the current wall-clock time as its mtime, so mtime
ordering in a new tree reflects the checkout rather than the content.

**The drift half no longer depends on mtime** and is unaffected: it compares commit times
(Step 4), which a checkout does not move. A fresh clone no longer reports every file as
newer than the TRD.

**The age half still reads mtime, so in a fresh tree it reads ~0h.** `STALE_AGE` compares
`now - TRD_MTIME` against a 24-hour threshold, and a TRD checked out a moment ago looks
new however old its content is, so the age check cannot fire there. That is a silent false
NEGATIVE — the gate passes a genuinely old TRD rather than refusing a current one.
Tracked at FortiumPartners/ensemble#172; moving it to commit time is a behaviour change
that needs the threshold settled first, because every TRD committed over 24 hours ago
would then refuse until re-refined.

**Do not `touch` the TRD to clear this gate.** It silences the check whether or not the
drift is real, and against commit times it does not clear a real drift at all. A gate that
genuinely refuses means the TRD is behind its code: run `/ensemble:refine-trd <TRD_PATH>`,
which is safe to run even when the TRD is already accurate.
