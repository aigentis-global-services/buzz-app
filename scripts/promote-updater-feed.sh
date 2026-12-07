#!/usr/bin/env bash
# Serves a published Colmenis desktop release on its updater feed
# (desktop-stable-feed.yml), hosted on S3 + CloudFront at updates.colmenis.ai:
#   desktop/stable/latest.json      stable releases (X.Y.Z)
#   desktop/preview/latest.json     betas (X.Y.Z-beta.N)
#   desktop/releases/<version>/...  the release's updater artifacts and .sig files
# Artifacts are taken from the published colmenis-v<version> GitHub release,
# verified by scripts/preview-feed.mjs (signatures and embedded updater
# configuration) and written once; an existing object must be byte-identical.
# scripts/feed-version-guard.mjs refuses any version not newer than the one the
# feed serves (downgrade). latest.json is replaced last, CloudFront is
# invalidated, and the object is read back.
# Needs GH_TOKEN, GH_REPO, RUNNER_TEMP, BUZZ_UPDATER_PUBLIC_KEY, FEED_BUCKET,
# FEED_DISTRIBUTION_ID and AWS credentials for the feed role.
set -euo pipefail

[[ "$#" -eq 1 ]] || { echo "usage: $0 VERSION" >&2; exit 1; }
VERSION="$1"
: "${BUZZ_UPDATER_PUBLIC_KEY:?Set BUZZ_UPDATER_PUBLIC_KEY}"
: "${FEED_BUCKET:?Set FEED_BUCKET}"
: "${FEED_DISTRIBUTION_ID:?Set FEED_DISTRIBUTION_ID}"
host=https://updates.colmenis.ai
# Validate the version before using it in object keys and paths.
if [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+-beta\.[1-9][0-9]*$ ]]; then
  channel=preview
  prerelease=true
elif [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  channel=stable
  prerelease=false
else
  echo "::error::$VERSION is neither X.Y.Z nor X.Y.Z-beta.N"
  exit 1
fi
feed_key="desktop/$channel/latest.json"
release_prefix="desktop/releases/$VERSION"
export BUZZ_UPDATER_PUBLIC_KEY
export BUZZ_UPDATER_ENDPOINT="$host/$feed_key"
export BUZZ_UPDATER_ASSET_BASE_URL="$host/$release_prefix"

tag="colmenis-v$VERSION"
candidate="$RUNNER_TEMP/candidate"
mkdir -p "$candidate" "$RUNNER_TEMP/current" "$RUNNER_TEMP/served"
# A failed publication can leave a draft; only a published release is served.
state=$(gh release view "$tag" --json isDraft,isPrerelease --jq '"\(.isDraft) \(.isPrerelease)"')
[[ "$state" == "false $prerelease" ]] || { echo "::error::$tag is not a published $channel release ($state)"; exit 1; }
assets=(
  "Colmenis_${VERSION}_aarch64.app.tar.gz"
  "Colmenis_${VERSION}_x64.app.tar.gz"
  "Colmenis_${VERSION}_x64_unsigned.exe"
  "Colmenis_${VERSION}_amd64.deb"
  "Colmenis_${VERSION}_x86_64.AppImage"
)
for asset in "${assets[@]}"; do
  gh release download "$tag" --pattern "$asset" --pattern "$asset.sig" --dir "$candidate"
  [[ -s "$candidate/$asset" && -s "$candidate/$asset.sig" ]]
done
# The bundle name follows productName (Buzz.app until the REQ-001 rename lands).
app_binary=$(tar -tzf "$candidate/${assets[0]}" | grep -E '^[^/]+\.app/Contents/MacOS/[^/]+$' | head -n 1)
[[ -n "$app_binary" ]] || { echo "::error::${assets[0]} contains no app executable"; exit 1; }
tar -xOzf "$candidate/${assets[0]}" "$app_binary" > "$candidate/app-binary"
test -s "$candidate/app-binary"

current=''
if aws s3api get-object --bucket "$FEED_BUCKET" --key "$feed_key" "$RUNNER_TEMP/current/latest.json" >/dev/null 2>"$RUNNER_TEMP/current/error"; then
  current="$RUNNER_TEMP/current/latest.json"
elif ! grep -q NoSuchKey "$RUNNER_TEMP/current/error"; then
  cat "$RUNNER_TEMP/current/error" >&2
  echo "::error::Could not read the current $channel feed"
  exit 1
fi
node scripts/feed-version-guard.mjs "$VERSION" ${current:+"$current"}
node scripts/preview-feed.mjs generate "$VERSION" "$candidate" "$candidate/latest.json" "$candidate/app-binary" ${current:+"$current"}
node scripts/preview-feed.mjs verify "$VERSION" "$candidate" "$candidate/latest.json" "$candidate/app-binary" ${current:+"$current"}

# Release objects are write-once; a retry may find them, so require identical bytes.
for file in "${assets[@]}" "${assets[@]/%/.sig}"; do
  key="$release_prefix/$file"
  if ! aws s3api put-object --bucket "$FEED_BUCKET" --key "$key" --body "$candidate/$file" \
      --if-none-match '*' --cache-control 'public, max-age=31536000, immutable' >/dev/null 2>"$RUNNER_TEMP/put-error"; then
    grep -q PreconditionFailed "$RUNNER_TEMP/put-error" || { cat "$RUNNER_TEMP/put-error" >&2; exit 1; }
    aws s3api get-object --bucket "$FEED_BUCKET" --key "$key" "$RUNNER_TEMP/existing" >/dev/null
    cmp -s "$RUNNER_TEMP/existing" "$candidate/$file" || { echo "::error::$key already exists with different content"; exit 1; }
  fi
done
# The manifest goes last, only after every object it references exists.
aws s3api put-object --bucket "$FEED_BUCKET" --key "$feed_key" --body "$candidate/latest.json" \
  --content-type application/json --cache-control 'no-cache' >/dev/null
invalidation=$(aws cloudfront create-invalidation --distribution-id "$FEED_DISTRIBUTION_ID" \
  --paths "/$feed_key" --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$FEED_DISTRIBUTION_ID" --id "$invalidation"
aws s3api get-object --bucket "$FEED_BUCKET" --key "$feed_key" "$RUNNER_TEMP/served/latest.json" >/dev/null
cmp "$candidate/latest.json" "$RUNNER_TEMP/served/latest.json"
echo "Serving $VERSION at $BUZZ_UPDATER_ENDPOINT"
