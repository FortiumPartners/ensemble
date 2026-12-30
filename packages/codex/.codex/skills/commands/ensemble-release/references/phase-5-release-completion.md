### Phase 5: Release Completion

#### Step 5.1: Create Pull Request

Create release PR via git-workflow

- Create PR with changelog in description
- Add labels (release, version)
- Request reviews from tech-lead
- Link to release artifacts

**Delegation:** @git-workflow
Release branch, main branch, changelog

#### Step 5.2: Create GitHub Release

Publish GitHub release with notes

- Create GitHub release with tag
- Attach release notes
- Mark as draft if --draft flag provided

**Delegation:** @git-workflow
Release version, changelog, release notes

#### Step 5.3: Generate Release Report

Create comprehensive release report

- Compile test execution history
- Include smoke test results
- Add deployment timeline
- Summarize quality gate metrics

#### Step 5.4: Append Audit Log

Record release in audit log

- Append audit log entry with test tracking
- Include approval history
- Record deployment events
- Add release artifacts links

#### Step 5.5: Update Tickets

Update Linear/Jira tickets with release info

- Update ticket status to deployed
- Attach release report
- Link to PR and GitHub release
- Add deployment timestamp

#### Step 5.6: Close Fixed Issues

Close the GitHub issues this release fixed, only once it is confirmed complete: published (not --draft or --dry-run), neither failed nor rolled back; otherwise close nothing

- PREVIOUS is the highest vX.Y.Z tag below this version, ignoring vX.Y.Z-rollback tags and the releases they undid; with none, close nothing and say so
- Release PRs: gh pr list `--state merged --limit 1000 --json number,body,mergeCommit`, keeping only PRs whose `mergeCommit.oid` is in git rev-list `PREVIOUS..v<version>` (after git fetch --tags; never a date window)
- Closing references: Fixes, Closes or Resolves #N in a kept PR's body (any case; a bare #N never counts)
- Keep only numbers listed by gh issue list `--state open --limit 1000 --json number` (open issues, never PRs), so a re-run closes nothing twice
- Close each with gh issue close N `--comment "Released in <version>: fixed by PR #<P>"`
- Print the issues closed with their PRs, or none; a gh failure is reported, never failing the release
