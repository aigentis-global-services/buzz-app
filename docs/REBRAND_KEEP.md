# Rebrand KEEP list (REQ-001, phase A)

aiGentis - Gentis Global Services, 2026. Phase A changes only what the user
sees: visible text, logos, icons and brand color tokens. Code identifiers,
comments, logs, docs, scripts and test fixtures keep "Buzz" until phase B.

This file lists every place where a user can still see "Buzz", and why.

| Where the user sees it | Source | Reason |
| --- | --- | --- |
| App bundle and executable name: `Buzz.app` in Finder, the Dock and the macOS menu bar; the Windows installer and install folder; the Linux package (`Buzz Foundation`) | `src-tauri/tauri*.conf.json` `productName` | Renaming the bundle changes the packaging scripts, CI release jobs, AppImage repair and updater artifacts (`scripts/`, `.github/`), which phase A excludes. Pending decision. Window titles already say "Colmenis". |
| Release file names `Buzz_<version>_<arch>.dmg`, `.app.tar.gz`, `.exe`, `.deb`, `.AppImage` | `.github/workflows/desktop-build.yml`, `scripts/promote-updater-feed.sh` | Same as above; also the updater feed contract. |
| "Buzzin’" (the high Vibe level in Settings → Appearance) | `src/app/AppearanceSettings.tsx`, `src/shared/theme/settings.ts` | A feature name, not the product name. Needs a new name from product/marketing. |
| `buzz://` links shown or copied in conversations and the Huddle launcher | `src/bundled/huddles/HuddleLauncher.tsx`, link parsing | Deep-link scheme: a persisted, wire identifier (out of scope). |
| The `buzz` command-line tool and `~/.buzz` workspace folder named in Settings and agent setup | CLI and workspace paths | Code identifiers and on-disk paths (phase B). |
| Text that agents read and may repeat: tool descriptions, server instructions and errors of the built-in agent tools | `src/buzz-mcp/` (except tool titles) | Agent-facing, not UI copy; the tool namespace `buzz` is a wire identifier. |

Not visible, so not listed: Nostr kinds and tags, `X-Buzz-*` headers, the
relay's default NIP-11 name `Buzz Relay` (filtered out before display),
`BUZZ_*` variables, storage and keychain keys, the HTTP User-Agent, CSS class
names, file names such as `public/buzz-mark.svg` (its artwork is Colmenis), and
`LICENSE`, `NOTICE.md` and Block copyright lines (kept as required by Apache-2.0).
