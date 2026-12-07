#!/usr/bin/env bash
# Modified by aiGentis - Gentis Global Services, 2026.
# Gathers the Colmenis dev pilot installers that finished building into one
# directory with one SHA256SUMS, so a platform left without a runner does not
# block the others (REQ-005).
#
# Usage: pilot-release-assets.sh PLATFORMS_DIR OUT_DIR VERSION PLATFORM...
#   PLATFORMS_DIR  downloaded artifacts, one directory each with its SHA256SUMS
#   PLATFORM       expected platform keys: macos-aarch64, macos-x64, windows-x64
# Prints each expected platform that has no installer, one per line. Fails when
# a checksum does not match, an updater artifact is present, or nothing built.
set -euo pipefail

platforms=$1 out=$2 version=$3
shift 3

mkdir -p "$out"
shopt -s nullglob
for dir in "$platforms"/*/; do
  (cd "$dir" && shasum -a 256 -c SHA256SUMS >&2)
  find "$dir" -type f ! -name SHA256SUMS -exec cp {} "$out"/ \;
done

# Pilot builds have no updater: refuse any updater feed or signature.
if [[ -n "$(find "$out" \( -name latest.json -o -name '*.sig' \) -print -quit)" ]]; then
  echo '::error::Pilot assets must not include latest.json or .sig files' >&2
  exit 1
fi

installers=("$out"/Colmenis-dev_"$version"_*)
if ((${#installers[@]} == 0)); then
  echo '::error::No platform built an installer' >&2
  exit 1
fi
(cd "$out" && shasum -a 256 ./Colmenis-dev_"$version"_* > SHA256SUMS)

for platform in "$@"; do
  found=("$out"/Colmenis-dev_"$version"_"$platform".* "$out"/Colmenis-dev_"$version"_"$platform"-*)
  ((${#found[@]} > 0)) || echo "$platform"
done
