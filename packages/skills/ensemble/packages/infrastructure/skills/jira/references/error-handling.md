# Jira error handling and JSON output

| Error | Cause | Resolution |
|-------|-------|------------|
| `command not found: jira` | Bundle `bin/` not on PATH | Install the `full` bundle (it ships `bin/jira`) |
| `missing configuration: set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN` | No credentials | Export the three variables above |
| `HTTP 401` | Invalid token | Regenerate API token |
| `Resource not found` | Invalid issue key | Verify issue exists |
| `Status not available` / `no Jira transition to status "X"` | Workflow forbids the transition | Use a status the workflow allows, or extend `adapters.jira.statusNames` in `.ensemble/toolchain.yaml` |
| `Rate limited` | Too many requests | Retry with backoff |

## JSON output handling

All commands output JSON. Parse with jq:

```bash
# Get issue title
jira issues read VA-123 | jq -r '.summary'

# Get issue status
jira issues read VA-123 | jq -r '.status'

# List issue keys and titles
jira issues list --limit 10 | jq -r '.[] | "\(.key): \(.summary)"'

# Get created issue key
jira issues create "Title" --project VA | jq -r '.key'
```
