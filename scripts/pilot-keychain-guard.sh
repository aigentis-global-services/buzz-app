#!/usr/bin/env bash
# Modified by aiGentis - Gentis Global Services, 2026.
# Refuses a pilot build that could touch the installed app's Keychain items or
# shared stores (REQ-005), in two checks: (1) no installed-app service
# (com.colmenis.buzz.desktop.<service>) and no pre-1.0 name
# (dev.local.buzz.foundation.) appears anywhere, even packed into another
# literal; (2) every other name under com.colmenis.buzz.desktop. starts with
# PREFIX's label or an entry of the allowlist below. PREFIX's identity service
# must be present, which shows BUZZ_KEYCHAIN_PREFIX reached the build.
# It reads literals only: a name built at run time from the bare release prefix
# (format!("{}.x", "com.colmenis.buzz.desktop")) would pass unseen. No such name
# exists today; every service comes from buzz_credential_store::keychain.
#
# Usage: pilot-keychain-guard.sh PREFIX FILE...
set -euo pipefail

# The prefix check reads names through perl in a process substitution, where a
# missing perl would find nothing and pass.
command -v perl > /dev/null || { echo '::error::pilot-keychain-guard.sh needs perl' >&2; exit 2; }

prefix=$1
shift
release=com.colmenis.buzz.desktop
label=${prefix#"$release".}
label=${label%%.*}
[[ "$prefix" == "$release".* && -n "$label" ]] ||
  { echo "::error::PREFIX must be under $release: $prefix" >&2; exit 2; }

# Each entry with why the binary may carry it. An entry matches the start of a
# name (see below) unless a dot follows it: no item may live under it.
allowed=(
  # The development app's identifier and data folder: sign_out/legacy_identifier.rs
  # (DEV, which a pilot never moves or seeds) and plugin-manager's default home
  # for debug CLIs. Neither is a Keychain item.
  dev
)

# Every Keychain service the app names (buzz_credential_store::keychain); each
# also covers its .debug form.
services=(identity agents federated-session agent-env agent-env.agent claude-api-key jev-key external-app-pairing.v1)

failed=0
for file in "$@"; do
  # 1. Blocklist: any installed-app service or pre-1.0 name anywhere in the
  # file, as a plain substring, whatever comes before or after it.
  for service in "${services[@]}"; do
    if LC_ALL=C grep -aqF "$release.$service" "$file"; then
      echo "::error::$file blocked: $release.$service, an installed app Keychain item" >&2
      failed=1
    fi
  done
  if LC_ALL=C grep -aqF dev.local.buzz.foundation. "$file"; then
    echo "::error::$file blocked: dev.local.buzz.foundation., a pre-1.0 Keychain item or store" >&2
    failed=1
  fi
  # 2. Every other name under the release prefix must start with this build's
  # label or an allowed entry.
  # Release binaries pack string literals with no separator, so a name runs
  # into the next string (`...desktop.devcom.colmenis...`). Every occurrence of
  # either prefix is read with what follows it, without consuming it, so a
  # name packed after an allowed one is still checked; then judged by how that
  # tail starts.
  while IFS=' ' read -r base tail; do
    if [[ "$base" == dev.local.buzz.foundation ]]; then
      echo "::error::$file names $base.${tail:0:40}, a pre-1.0 Keychain item or store" >&2
      failed=1
      continue
    fi
    [[ "$tail" == "$label"* ]] && continue
    ok=
    for entry in "${allowed[@]}"; do
      if [[ "$tail" == "$entry"* && "$tail" != "$entry."* ]]; then
        echo "allowed: $release.$entry ($file)"
        ok=1
      fi
    done
    if [[ -z "$ok" ]]; then
      echo "::error::$file names $release.${tail:0:40}, an installed app Keychain item or store" >&2
      failed=1
    fi
  done < <(LC_ALL=C perl -0777 -ne 'while (/(com\.colmenis\.buzz\.desktop|dev\.local\.buzz\.foundation)\.(?=([A-Za-z0-9._-]{0,48}))/g) { print "$1 $2\n" }' "$file" | sort -u)
done

if ! LC_ALL=C grep -aqF "$prefix.identity" "$@"; then
  echo "::error::The build does not name $prefix.identity: BUZZ_KEYCHAIN_PREFIX did not reach it" >&2
  failed=1
fi
((failed == 0)) || exit 1
echo "OK: every Keychain name in $# file(s) is under $prefix"
