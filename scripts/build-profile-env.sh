#!/usr/bin/env bash
# Modified by aiGentis - Gentis Global Services, 2026.
# Prints a Colmenis build profile (config/colmenis/*.conf) as KEY=value lines
# for $GITHUB_ENV. The native build reads the sign-in descriptor
# (BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG) only from the process environment, so
# copying a profile to .env.local is not enough for `tauri build` (REQ-005).
# Only BUZZ_* build inputs pass; updater, Keychain prefix and backup inputs
# never come from a profile.
#
# Usage: build-profile-env.sh PROFILE
set -euo pipefail

while IFS= read -r line || [[ -n "$line" ]]; do
  line=${line%$'\r'}
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  line=${line#export }
  if [[ ! "$line" =~ ^(BUZZ_[A-Z0-9_]+)=(.*)$ ]]; then
    echo "::error::$1: not a BUZZ_ build input: ${line%%=*}" >&2
    exit 1
  fi
  key=${BASH_REMATCH[1]} value=${BASH_REMATCH[2]}
  case "$key" in
    BUZZ_UPDATER_* | BUZZ_KEYCHAIN_PREFIX | BUZZ_NSEC_BACKUP_*)
      echo "::error::$1 must not set $key" >&2
      exit 1
      ;;
  esac
  if [[ "$value" =~ ^\'(.*)\'$ || "$value" =~ ^\"(.*)\"$ ]]; then
    value=${BASH_REMATCH[1]}
  fi
  printf '%s=%s\n' "$key" "$value"
done < "$1"
