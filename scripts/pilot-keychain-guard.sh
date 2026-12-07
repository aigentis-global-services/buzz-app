#!/usr/bin/env bash
# Modified by aiGentis - Gentis Global Services, 2026.
# Refuses a pilot build that could touch the installed app's Keychain items or
# shared stores (REQ-005). Every name under the release prefix
# com.colmenis.buzz.desktop.<x> must be under PREFIX, every pre-1.0 name
# dev.local.buzz.foundation.<x> is refused, and PREFIX's identity service must
# be present, which shows BUZZ_KEYCHAIN_PREFIX reached the build. Names that are
# neither Keychain items nor shared stores are allowed only from the list below.
# It reads literals only: a name built at run time from the bare release prefix
# (format!("{}.x", "com.colmenis.buzz.desktop")) would pass unseen. No such name
# exists today; every service comes from buzz_credential_store::keychain.
#
# Usage: pilot-keychain-guard.sh PREFIX FILE...
set -euo pipefail

prefix=$1
shift
release=com.colmenis.buzz.desktop
label=${prefix#"$release".}
label=${label%%.*}
[[ "$prefix" == "$release".* && -n "$label" ]] ||
  { echo "::error::PREFIX must be under $release: $prefix" >&2; exit 2; }

# Each entry with why the binary may carry it.
allowed=(
  # The development app's identifier and data folder: sign_out/legacy_identifier.rs
  # (DEV, which a pilot never moves or seeds) and plugin-manager's default home
  # for debug CLIs. Neither is a Keychain item.
  "$release.dev"
)

failed=0
for file in "$@"; do
  # Rust packs string literals with no separator, so each name is read only up
  # to its first label: what follows the dot may belong to the next string. A
  # name run into the next one reads as an unknown label and fails, never passes.
  while read -r name; do
    [[ -n "$name" ]] || continue
    if [[ "$name" == "$release.$label" ]]; then
      continue
    elif printf '%s\n' "${allowed[@]}" | grep -qxF "$name"; then
      echo "allowed: $name ($file)"
    else
      echo "::error::$file names $name, an installed app Keychain item or store" >&2
      failed=1
    fi
  done < <(LC_ALL=C grep -aoE "(com\.colmenis\.buzz\.desktop|dev\.local\.buzz\.foundation)\.[A-Za-z0-9_-]*" "$file" | sort -u)
done

if ! LC_ALL=C grep -aqF "$prefix.identity" "$@"; then
  echo "::error::The build does not name $prefix.identity: BUZZ_KEYCHAIN_PREFIX did not reach it" >&2
  failed=1
fi
((failed == 0)) || exit 1
echo "OK: every Keychain name in $# file(s) is under $prefix"
