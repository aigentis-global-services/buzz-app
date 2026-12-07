#!/usr/bin/env bash
# One-time repository settings the Colmenis desktop release workflows require
# (REQ-004). Run by a human with admin rights on aigentis-global-services/buzz-app,
# after the REQ-004-T2 Terraform apply and the updater key generation.
# Prints every call by default; pass --apply to execute. Idempotent.
#
# Required environment:
#   REVIEWERS                       Comma-separated GitHub logins that approve key reads
#                                   and feed promotions (Moisés, and Ricardo's human delegate).
#   COLMENIS_RELEASE_SIGNING_ROLE_ARN   T2 output: role trusted by environment colmenis-desktop-release.
#   COLMENIS_UPDATER_KEY_SECRET_ID      T2 output: Secrets Manager id of the private key.
#   COLMENIS_UPDATER_PASSWORD_SECRET_ID T2 output: Secrets Manager id of the key password.
#   COLMENIS_UPDATER_PUBLIC_KEY         Public key (base64, as `tauri signer generate` prints it).
#   COLMENIS_FEED_ROLE_ARN              T2 output: role trusted by environment colmenis-desktop-feed.
#   COLMENIS_FEED_BUCKET                T2 output: feed bucket behind updates.colmenis.ai.
#   COLMENIS_FEED_DISTRIBUTION_ID       T2 output: CloudFront distribution id.
# None of these values is secret; never pass the private key or its password here.
set -euo pipefail

repo=aigentis-global-services/buzz-app
apply=false
[[ "${1:-}" == --apply ]] && apply=true
run() {
  printf '+ %q' "$@"; printf '\n'
  if [[ "$apply" == true ]]; then "$@"; fi
}

: "${REVIEWERS:?Set REVIEWERS to comma-separated GitHub logins}"
variables=(
  COLMENIS_RELEASE_SIGNING_ROLE_ARN COLMENIS_UPDATER_KEY_SECRET_ID COLMENIS_UPDATER_PASSWORD_SECRET_ID
  COLMENIS_UPDATER_PUBLIC_KEY COLMENIS_FEED_ROLE_ARN COLMENIS_FEED_BUCKET COLMENIS_FEED_DISTRIBUTION_ID
)
for name in "${variables[@]}"; do
  [[ -n "${!name:-}" ]] || { echo "Set $name" >&2; exit 1; }
done
# The upstream signing secrets must never exist in the fork (AC1).
for secret in TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD; do
  if [[ "$(gh secret list -R "$repo" --json name --jq "[.[] | select(.name == \"$secret\")] | length")" != 0 ]]; then
    echo "Repository secret $secret exists; delete it before continuing" >&2
    exit 1
  fi
done

reviewers_json=$(
  IFS=, read -ra logins <<< "$REVIEWERS"
  for login in "${logins[@]}"; do
    id=$(gh api "users/$login" --jq .id)
    printf '{"type":"User","id":%s}\n' "$id"
  done | jq -s .
)

# environment NAME POLICY_TYPE POLICY_NAME
environment() {
  local body
  body=$(jq -n --argjson reviewers "$reviewers_json" '{
    reviewers: $reviewers,
    prevent_self_review: true,
    can_admins_bypass: false,
    deployment_branch_policy: {protected_branches: false, custom_branch_policies: true}
  }')
  run gh api -X PUT "repos/$repo/environments/$1" --input - <<< "$body"
  local policies=''
  [[ "$apply" == true ]] && policies=$(gh api "repos/$repo/environments/$1/deployment-branch-policies" \
      --jq '[.branch_policies[] | "\(.type):\(.name)"] | join(",")')
  if [[ ",$policies," == *",$2:$3,"* ]]; then
    echo "  $1 already deploys from $2:$3"
  else
    run gh api -X POST "repos/$repo/environments/$1/deployment-branch-policies" -f "name=$3" -f "type=$2"
  fi
}

# Key reads: only from protected colmenis-v* tags, after approval.
environment colmenis-desktop-release tag 'colmenis-v*'
# Feed promotions: only from main, after approval.
environment colmenis-desktop-feed branch main

# Only repository admins create, move or delete colmenis-v* tags. A "creation"
# rule with no bypass actor would forbid every tag, so the admin role (id 5) is
# the single bypass actor; desktop-stable.yml refuses any other bypass list.
ruleset=$(jq -n '{
  name: "colmenis-release-tags",
  target: "tag",
  enforcement: "active",
  conditions: {ref_name: {include: ["refs/tags/colmenis-v*"], exclude: []}},
  rules: [{type: "creation"}, {type: "update"}, {type: "deletion"}, {type: "non_fast_forward"}],
  bypass_actors: [{actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always"}]
}')
existing=$(gh api "repos/$repo/rulesets" --jq '.[] | select(.name == "colmenis-release-tags") | .id')
if [[ -n "$existing" ]]; then
  run gh api -X PUT "repos/$repo/rulesets/$existing" --input - <<< "$ruleset"
else
  run gh api -X POST "repos/$repo/rulesets" --input - <<< "$ruleset"
fi

for name in "${variables[@]}"; do
  run gh variable set "$name" -R "$repo" --body "${!name}"
done
[[ "$apply" == true ]] || echo "Dry run only; re-run with --apply to change $repo."
