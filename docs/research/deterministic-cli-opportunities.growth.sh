#!/bin/bash
# words of a skill (SKILL.md + references/*.md) at a git ref
for ref in v6.9.0 v7.0.0 v8.0.0 v9.0.0 v10.0.0 v10.2.0 v10.3.0 origin/dev; do
  printf "%s" "$ref"
  for s in ensemble-implement-trd-tasks ensemble-fix-issue ensemble-feature ensemble-new-feature pr-review-cycle ensemble-pr-merge completion-verification ensemble-create-prd ensemble-create-trd; do
    n=0
    for f in $(git ls-tree -r --name-only $ref -- packages | grep -E "/(skills|commands)/($s)/(SKILL\.md|references/[^/]+\.md)$" | grep -v "^packages/\(pi\|codex\|opencode\|skills\|full\)/"); do
      w=$(git show $ref:$f | wc -w); n=$((n+w))
    done
    printf ",%s" $n
  done
  echo
done
