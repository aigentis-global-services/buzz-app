#!/usr/bin/env bash
# Serves a published Colmenis desktop release on its rolling updater feed:
# stable releases (X.Y.Z) on stable-feed, betas (X.Y.Z-beta.N) on preview-feed
# (desktop-stable-feed.yml). scripts/feed-version-guard.mjs refuses any version
# that is not newer than the one the feed serves (downgrade); scripts/preview-feed.mjs
# verifies every signature and the embedded updater configuration before the
# manifest is replaced; it is then read back.
# Needs GH_TOKEN, GH_REPO, GITHUB_SHA, RUNNER_TEMP, BUZZ_UPDATER_PUBLIC_KEY
# and BUZZ_UPDATER_ENDPOINT.
set -euo pipefail

[[ "$#" -eq 2 ]] || { echo "usage: $0 preview-feed|stable-feed VERSION" >&2; exit 1; }
feed="$1"
VERSION="$2"
: "${BUZZ_UPDATER_PUBLIC_KEY:?Set BUZZ_UPDATER_PUBLIC_KEY}"
: "${BUZZ_UPDATER_ENDPOINT:?Set BUZZ_UPDATER_ENDPOINT}"
export BUZZ_UPDATER_PUBLIC_KEY BUZZ_UPDATER_ENDPOINT
# Validate the version before using it in release asset paths.
case "$feed" in
  preview-feed)
    [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+-beta\.[1-9][0-9]*$ ]] || { echo "::error::$VERSION is not a beta version"; exit 1; }
    prerelease=true
    title='Colmenis preview updater feed'
    notes='Rolling manifest for Colmenis desktop betas. Not the stable channel.' ;;
  stable-feed)
    [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::$VERSION is not a stable version"; exit 1; }
    prerelease=false
    title='Colmenis stable updater feed'
    notes='Rolling manifest for stable Colmenis desktop releases.' ;;
  *) echo "::error::Unknown feed $feed"; exit 1 ;;
esac

tag="colmenis-v$VERSION"
archive="Colmenis_${VERSION}_aarch64.app.tar.gz"
mkdir -p "$RUNNER_TEMP/candidate" "$RUNNER_TEMP/current" "$RUNNER_TEMP/served"
# A failed publication can leave a draft whose asset URLs 404 for the public.
state=$(gh release view "$tag" --json isDraft,isPrerelease --jq '"\(.isDraft) \(.isPrerelease)"')
[[ "$state" == "false $prerelease" ]] || { echo "::error::$tag is not a published $feed release ($state)"; exit 1; }
for asset in "$archive" "Colmenis_${VERSION}_x64.app.tar.gz" "Colmenis_${VERSION}_x64_unsigned.exe" "Colmenis_${VERSION}_amd64.deb" "Colmenis_${VERSION}_x86_64.AppImage"; do
  gh release download "$tag" --pattern "$asset" --pattern "$asset.sig" --dir "$RUNNER_TEMP/candidate"
  [[ -s "$RUNNER_TEMP/candidate/$asset" && -s "$RUNNER_TEMP/candidate/$asset.sig" ]]
done
# The bundle name follows productName (Buzz.app until the REQ-001 rename lands).
app_binary=$(tar -tzf "$RUNNER_TEMP/candidate/$archive" | grep -E '^[^/]+\.app/Contents/MacOS/[^/]+$' | head -n 1)
[[ -n "$app_binary" ]] || { echo "::error::$archive contains no app executable"; exit 1; }
tar -xOzf "$RUNNER_TEMP/candidate/$archive" "$app_binary" > "$RUNNER_TEMP/candidate/app-binary"
test -s "$RUNNER_TEMP/candidate/app-binary"
current=''
if gh release view "$feed" >/dev/null 2>&1; then
  gh release download "$feed" --pattern latest.json --dir "$RUNNER_TEMP/current"
  current="$RUNNER_TEMP/current/latest.json"
fi
node scripts/feed-version-guard.mjs "$VERSION" ${current:+"$current"}
node scripts/preview-feed.mjs generate "$VERSION" "$RUNNER_TEMP/candidate" "$RUNNER_TEMP/candidate/latest.json" "$RUNNER_TEMP/candidate/app-binary" ${current:+"$current"}
node scripts/preview-feed.mjs verify "$VERSION" "$RUNNER_TEMP/candidate" "$RUNNER_TEMP/candidate/latest.json" "$RUNNER_TEMP/candidate/app-binary" ${current:+"$current"}
if [[ -z "$current" ]]; then
  # A prerelease, so a feed never becomes the repository's Latest release.
  gh release create "$feed" "$RUNNER_TEMP/candidate/latest.json" \
    --target "$GITHUB_SHA" --prerelease --latest=false \
    --title "$title" \
    --notes "$notes"
else
  gh release upload "$feed" "$RUNNER_TEMP/candidate/latest.json" --clobber
fi
gh release download "$feed" --pattern latest.json --dir "$RUNNER_TEMP/served"
cmp "$RUNNER_TEMP/candidate/latest.json" "$RUNNER_TEMP/served/latest.json"
