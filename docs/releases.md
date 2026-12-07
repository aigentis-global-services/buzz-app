# Desktop releases

Colmenis ships on two channels. **Stable** releases (`X.Y.Z`) and **betas**
(`X.Y.Z-beta.N`) are cut by an admin from a tag, and reach installed apps only
after a second, approved step promotes them to their updater feed. Betas use
the preview feed; there are no daily preview builds.

Public builds use one compiled updater feed. Distributors can also supply
[selectable channels](#distributor-channel-selection). Without that setting,
the installed build decides which feed Colmenis uses.

Colmenis builds trust only the Colmenis updater key and the feeds below.
Builds of upstream Buzz verify a different key, so they can never update to
Colmenis and Colmenis can never update to them; see
[moving from Buzz](migrating-from-buzz.md).

| What | URL |
| --- | --- |
| Stable feed | `https://updates.colmenis.ai/desktop/stable/latest.json` |
| Preview (beta) feed | `https://updates.colmenis.ai/desktop/preview/latest.json` |
| Release assets | `https://updates.colmenis.ai/desktop/releases/<version>/Colmenis_<version>_<asset>` |

Each build embeds its feed URL at compile time, and an installed build can't be
repointed, so these URLs must never change. GitHub Releases is only the
internal source for promotion; no feed entry points to GitHub.

Every release builds the same assets through `desktop-build.yml`: an
ad-hoc-signed (not notarized) DMG and updater archive for Apple Silicon and
Intel macOS, an unsigned Windows x64 NSIS installer, an Ubuntu 24.04 `.deb`
and AppImage, each updater file's `.sig`, plus `SOURCE_COMMIT` and
`SHA256SUMS`. Assets are named `Colmenis_<version>_*`. A failed platform
blocks the whole release; nothing publishes partially.

## Join or leave betas

- **Join:** install a `Colmenis X.Y.Z-beta.N` build. It then updates to each
  newer beta or stable release promoted to the preview feed.
- **Leave:** install the latest stable release. This installs an older version
  over a newer one, and a beta may have changed local data in a way the older
  build can't read.

## Distributor channel selection

A distributor can opt into channel selection with the native release-build
process variable `BUZZ_UPDATER_CHANNELS`. For example:

```json
[
  { "id": "stable", "label": "Stable", "endpoint": "https://updates.example.org/stable/latest.json" },
  { "id": "beta", "label": "Beta", "endpoint": "https://updates.example.org/beta/latest.json" }
]
```

Supply the existing `BUZZ_UPDATER_PUBLIC_KEY` and `BUZZ_UPDATER_ENDPOINT` inputs
and matching `plugins.updater` configuration too. The endpoint must match one
entry; that entry is the default when no choice has been saved. All channels
must serve builds with the same app/data identity and updater signing key.
Keep channel IDs stable across releases. Each destination build must retain the
channel list to keep offering the choice. No public release workflow enables
this setting automatically.

Settings → Software updates shows **Update channel** for configured builds.
The choice is saved in this app's local WebView storage on this device, across
restarts and updates. It is not an account or community setting. Changing it
discards an update ready from the previous channel. It does not start a check,
install, or restart. Use **Check for updates**, or wait for the next hourly check.
The choice is unavailable during download or installation. Checks already in
flight cannot offer an update from the old channel after a switch.

Only versions newer than the running version are offered. Switching from a
beta to stable therefore waits until the stable feed has a newer version;
it does not downgrade the app or its local data. An unsupported saved channel
or unreadable choice pauses checks until the user selects a supported channel.
A failed save leaves the active choice unchanged and shows an error.
Builds without `BUZZ_UPDATER_CHANNELS` continue to use their fixed endpoint and
ignore any saved choice.

## Cut a stable or beta release

1. **Tag a commit in `main` and push the tag with Git.** Don't create it from
   the Releases page: that creates the release first, and the workflow then
   fails.

   ```sh
   git fetch origin main
   git tag -a colmenis-v1.2.0 -m 'Colmenis 1.2.0' <commit-sha>
   git push origin refs/tags/colmenis-v1.2.0
   ```

   Use `colmenis-vX.Y.Z` for stable and `colmenis-vX.Y.Z-beta.N` for a beta.
   Never push upstream `v*` tags to this repository. **Desktop stable
   release** (`desktop-stable.yml`) builds it at the tag's version and publishes
   it: stable as **Latest**, beta as a prerelease. It refuses tags that aren't
   in `main`, aren't in that exact format, or aren't covered by the tag ruleset.

2. **Promote it to installed apps.** Publishing changes nothing for installed
   apps until you run **Desktop updater feed** (`desktop-stable-feed.yml`) and a
   reviewer approves it in the `colmenis-desktop-feed` environment. Stable
   versions go to the stable feed and betas to the preview feed:

   ```sh
   gh workflow run desktop-stable-feed.yml --repo aigentis-global-services/buzz-app --ref main \
     -f version=1.2.0
   ```

   It copies the release's verified assets to
   `https://updates.colmenis.ai/desktop/releases/<version>/` (write-once),
   replaces the feed's `latest.json`, and invalidates it in CloudFront.

If a platform job fails, use **Re-run all jobs**. Never move or reuse a
published tag; cut a new version instead.

## How promotion protects the feeds

Both feeds go through `scripts/promote-updater-feed.sh`. It refuses any
version that isn't newer than the one the feed serves
(`scripts/feed-version-guard.mjs`). `scripts/preview-feed.mjs` then checks
every updater archive and signature against the key the release build embeds
(`BUZZ_UPDATER_PUBLIC_KEY`), checks the macOS app embeds that key and the feed
URL for the version's channel, and points every entry at
`updates.colmenis.ai`. `latest.json` is replaced last, so a failed check
leaves the feed unchanged. Only the feed role, in the `colmenis-desktop-feed`
environment, can write the feed; it can't read the signing key.

**Known gap:** signatures don't include the version, so someone who controls a
feed response could serve an older signed build under a higher version number.
That makes write access to the feed bucket part of the updater's trust
boundary.
Closing it needs a signing migration (sign with `--app-version`, then enable
`requireSignedVersion` in the client). Don't enable the client flag on its own:
every existing signature would fail.

**Recovery:** you can't roll back an update someone already installed. Fix a
bad feed by promoting a newer, tested build. If the updater key is lost or
clients break, people need to install a new build by hand.

## External release tags

Builds outside GitHub Actions use separate `desktop-vX.Y.Z` (or
`desktop-vX.Y.Z-beta.N`) tags, which never start a workflow. Create one with
**Desktop release tag** from `main`, giving the version and a full commit SHA
in `main`. Until the release GitHub App is set up, an admin tags by hand the same
way as above, with a `desktop-v` prefix.

## One-time setup

A repository admin does these before the first release
(`scripts/colmenis-release-admin-setup.sh` lists the exact settings):

- **Updater signing key:** the Tauri updater private key and its password are
  two separate AWS Secrets Manager secrets, never GitHub secrets. Only the
  signing job reads them, through GitHub OIDC in the `colmenis-desktop-release`
  environment (required reviewers, no admin bypass), using the role in
  `COLMENIS_RELEASE_SIGNING_ROLE_ARN` and the secret IDs in
  `COLMENIS_UPDATER_KEY_SECRET_ID` and `COLMENIS_UPDATER_PASSWORD_SECRET_ID`.
  The public key is the `COLMENIS_UPDATER_PUBLIC_KEY` variable. A person
  generates the key once, by the procedure security approved, never in CI or an
  agent session. Losing or rotating it strands every installed app, so rotate
  only with a plan to reinstall by hand.
- **Platform code signing:** Colmenis has no Apple Developer ID or Windows
  code-signing certificate yet, so macOS builds are not notarized and Windows
  installers are unsigned. This is separate from the updater key.
- **Feed hosting:** a private, versioned S3 bucket behind CloudFront at
  `updates.colmenis.ai`. Promotion writes it through GitHub OIDC with its own
  role (`COLMENIS_FEED_ROLE_ARN`), which can't read the signing key, using
  `COLMENIS_FEED_BUCKET` and `COLMENIS_FEED_DISTRIBUTION_ID`.
- **Release tag ruleset:** include `refs/tags/colmenis-v*`, restrict create,
  update and delete, block force pushes, and allow only the admin role to
  bypass. Don't add GitHub Actions as a bypass actor; any workflow could then
  create a release tag. Activate the ruleset before any `colmenis-v*` tag
  exists.
- **`desktop-v*` ruleset:** a separate one with no exclusions, restricting
  create, update, delete and non-fast-forward, with the release App as its only
  bypass actor. The workflow can't see the bypass list, so check it by hand.
- **Environments:** `colmenis-desktop-release` (signing) and
  `colmenis-desktop-feed` (promotion), each with required reviewers, prevent
  self-review and no admin bypass; the first deploys only from `colmenis-v*`
  tags, the second only from `main`; `desktop-release-tag`, also `main` only, holding the
  `BUZZ_RELEASE_TAGGER_CLIENT_ID` variable and `BUZZ_RELEASE_TAGGER_PRIVATE_KEY`
  secret.
- **Sign-in servers:** builds sign in to `https://builderlab.colmenis.ai`. A
  nonempty `BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG` Actions variable adds more
  (see [configuration](configuration.md#federated-identity-build-input)).

## Bundled tools

**goose-acp.** Every package ships the upstream Goose release pinned in
`runtime/goose-acp.json`. To update it:
1. Verify each target's archive:
   ```sh
   gh attestation verify <archive> --repo aaif-goose/goose \
     --signer-workflow aaif-goose/goose/.github/workflows/release.yml \
     --source-ref refs/tags/<tag> --source-digest <commit> \
     --cert-oidc-issuer https://token.actions.githubusercontent.com \
     --deny-self-hosted-runners
   ```
2. Update the version, source revision, asset URLs and SHA-256 values together,
   and review upstream license changes. Never resolve `latest` at build time.
3. Move the Buzz Security plugin's protected Goose pin to the same revision
   before the release ships.
4. Check provider sessions, HTTP MCP, steering and cancellation, and session
   history. One check is known to fail upstream in every version so far: Goose
   saves the MCP server's URL and bearer header in session data.

For a local Goose rig, `GOOSE_ACP_BIN=/abs/path/goose-acp just desktop` stages
that executable instead, with the same macOS system-library check. Only `--dev`
runs accept it; a package build refuses it. The next run without it restores the
pinned bytes.

**buzz CLI.** Every package ships `buzz` at
`Colmenis.app/Contents/Resources/bin/buzz` (`bin\buzz.exe` on Windows). It's built
from the `buzz-audio-client` revision in `src-tauri/Cargo.toml`, so bumping that
pin updates both. On macOS and Linux (except the AppImage), the app links it to
`~/.local/bin/buzz` each time it starts; the Windows installer adds it to
`PATH`.

It updates only with the app, so a newer relay can accept protocol changes the
bundled CLI doesn't know.

## Windows and Linux

To build installers from a branch without signing or publishing:

```sh
gh workflow run release.yml --repo aigentis-global-services/buzz-app \
  --ref <branch> -f candidates=true
```

Download the `windows-x64-candidate` and `linux-x64-candidates` artifacts
within seven days. They have no updater. Windows installs are unsigned and
per-user; Linux deb updates ask for an administrator password.

Don't change the Windows `bundle.publisher` (`local`). Updates find the
existing install folder by it.

Before accepting a Windows or Linux build, test it on a disposable Windows 11
or Ubuntu 24.04 GNOME account with a throwaway key:
1. Install and launch without developer tools. Linux needs a working Secret
   Service session.
2. Create or import an identity, quit and relaunch with the same key, join a
   community, send and receive, and reconnect.
3. Open `buzz://` links cold and warm, install a newer preview over the old one
   and check the identity and settings survive, and note what uninstall leaves.
4. Have a person repeat install, messaging and restart.
