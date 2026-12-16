---
name: jira
description: Jira issue management using the jira CLI with JSON output. Use for creating, viewing, updating, searching issues, fetching complete hierarchies, and managing sprints.
---

# Jira Integration Skill

**Purpose**: Issue management for Jira Cloud using the `jira` command with JSON output optimized for LLM agents.

**Tool**: the `jira` command the `full` bundle ships (`packages/full/bin/jira`) -- a
dependency-free Node script over the Jira Cloud REST v3 API (node builtins plus global
`fetch`, no npm dependencies). Only the `full` bundle ships it, and it is on PATH only where the
host adds an installed plugin's `bin/` to PATH (Claude Code does); the Pi and Codex bundles ship
no `bin/`, so there a client whose `--version` prints `ensemble-client` must be put on PATH.

**Bundled command coverage**: `issues read|list|create|update`, `comments create|list` and
`--version` -- exactly the command set the `tracker` adapter invokes
(`packages/infrastructure/skills/adapter-tracker-jira/adapter.yaml`). The wider command list
below (`issues search`, `issues fetch`, `issues transitions`, `projects list`, `users list`)
is not implemented by the bundled command.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Decision Tree](#decision-tree)
3. [Quick Command Reference](#quick-command-reference)
4. [Pattern Recognition - Auto-Invocation](#pattern-recognition---auto-invocation)
5. [Comparison: Quick Read vs Fetch](#comparison-quick-read-vs-fetch)
6. Reference files (read on demand): `references/workflow-examples.md` (worked examples for creating, checking, updating and implementing from an epic), `references/error-handling.md` (error table and `jq` parsing of the JSON output), `references/version-history.md`

---

## Prerequisites

### Verify Installation

```bash
# Check the bundled command is on PATH (the marker shows it is this client, not another one)
jira --version  # Expects: jira 1.0.0 (ensemble-client)
```

### Authentication

Jira Cloud REST v3 basic auth through the environment:

```env
JIRA_BASE_URL=https://your-site.atlassian.net
JIRA_EMAIL=you@domain.com
JIRA_API_TOKEN=your-api-token
JIRA_PROJECT_KEY=VA   # optional: default project for `jira issues create`
```

Get an API token from: https://id.atlassian.com/manage-profile/security/api-tokens

`JIRA_BASE_URL` must be `https` (no embedded credentials). Legacy `ATLASSIAN_SITE_URL` and
`ATLASSIAN_AUTH_TOKEN` (`email:token`) are fallbacks when the `JIRA_*` variable is unset.

---

## Decision Tree

### Issue Operations

```
User wants to...
├── View issue details
│   └── jira issues read <ISSUE-KEY>
├── List recent issues
│   └── jira issues list [--limit N] [--project KEY]
├── Search issues
│   └── jira issues search "query" [--project KEY]
├── Create new issue
│   └── jira issues create "Title" --project KEY [options]
├── Update existing issue
│   └── jira issues update <ISSUE-KEY> [--status|--assignee|--priority]
├── Fetch complete hierarchy
│   └── jira issues fetch <ISSUE-KEY> --output ./spec
└── Get available transitions
    └── jira issues transitions <ISSUE-KEY>
```

### Metadata Operations

```
User wants to...
├── List projects
│   └── jira projects list
└── List users
    └── jira users list [--query NAME]
```

### Comments

```
├── Add comment
│   └── jira comments create <ISSUE-KEY> --body "Comment text"
└── List comments
    └── jira comments list <ISSUE-KEY>
```

---

## Quick Command Reference

### Issues CRUD

| Operation | Command | Example |
|-----------|---------|---------|
| **Read** | `jira issues read <KEY>` | `jira issues read VA-2228` |
| **List** | `jira issues list` | `jira issues list --limit 10 --project VA` |
| **Search** | `jira issues search "query"` | `jira issues search "auth bug"` |
| **Create** | `jira issues create "Title"` | `jira issues create "Fix login" --project VA --type Bug` |
| **Update** | `jira issues update <KEY>` | `jira issues update VA-123 --status "In Review"` |
| **Fetch** | `jira issues fetch <KEY>` | `jira issues fetch VA-123 --output ./spec` |

### Create Issue Options

```bash
jira issues create "Title" \
  --project VA \
  --type Story \
  --description "Detailed description" \
  --assignee "account-id" \
  --priority High \
  --labels "Bug,Critical" \
  --parent VA-100
```

**Issue types**: Epic, Story, Task, Bug, Sub-task
**Priority values**: Highest, High, Medium, Low, Lowest

### Update Issue Options

```bash
jira issues update VA-123 \
  --status "In Review" \
  --assignee "account-id" \
  --priority High \
  --labels "Bug,P1" \
  --summary "New title"
```

### Fetch (Comprehensive Hierarchy)

```bash
# Fetch epic with ALL children + linked Confluence pages
jira issues fetch VA-2522 --output ./spec

# Output structure:
# ./spec/
# ├── jira/
# │   ├── VA-2522.json
# │   ├── VA-2522.md
# │   ├── VA-2228.json  (child)
# │   └── ...
# ├── confluence/
# │   ├── 12345678.json
# │   └── ...
# └── summary.json
```

**When to use `fetch`**:
- Implementing a feature from Jira epic/story
- Need complete requirements with all children
- Building offline reference materials
- Want all linked Confluence pages automatically

### Metadata Queries

```bash
# Projects
jira projects list

# Users
jira users list
jira users list --query "john"
```

### Comments

```bash
# Add comment
jira comments create VA-123 --body "This is a comment"

# List comments
jira comments list VA-123
```

---

## Pattern Recognition - Auto-Invocation

### High Confidence Triggers (invoke immediately)

```yaml
Issue Operations:
  - "Create a Jira issue for..."
  - "Open a ticket in Jira..."
  - "Log this as a Jira bug..."
  - "Check Jira issue VA-123"
  - "What's the status of VA-123?"
  - "Update VA-123 to..."
  - "Move VA-123 to In Review"
  - "Assign VA-123 to..."
  - "Search Jira for..."
  - "Find issues about..."

Fetch Operations (comprehensive):
  - "Fetch VA-2228"
  - "Pull down VA-2522"
  - "Get complete data for VA-2228"
  - "Implement from VA-2228"
  - "Get requirements for VA-2228"

Metadata:
  - "List Jira projects"
  - "Who can I assign this to?"
```

### Issue ID Detection

```regex
# Jira issue ID pattern
[A-Z]{2,10}-\d+

# Examples: VA-123, DEV-456, BACKEND-789
```

---

## Comparison: Quick Read vs Fetch

| Need | Use `read` | Use `fetch` |
|------|-----------|-------------|
| Quick status check | **Yes** | No |
| Get single issue | **Yes** | Overkill |
| Get issue + ALL children | No | **Yes** |
| Get linked Confluence | No | **Yes (automatic)** |
| Offline reference | No | **Yes** |
| Implementation context | No | **Yes** |
| Real-time current data | **Yes** | Snapshot |

---
