# Rebrand KEEP list (REQ-001, phase A)

aiGentis - Gentis Global Services, 2026. Phase A changes only what the user
sees: visible text, logos, icons and brand color tokens. Code identifiers,
comments, logs, docs, scripts and test fixtures keep "Buzz" until phase B.

This file lists every place where a user can still see "Buzz", and why.

| Where the user sees it | Source | Reason |
| --- | --- | --- |
| App bundle and executable name: `Buzz.app` in Finder, the Dock and the macOS menu bar; the Windows installer and install folder; the Linux package (`Buzz Foundation`) | `src-tauri/tauri*.conf.json` `productName` | Renaming the bundle changes the packaging scripts, CI release jobs, AppImage repair and updater artifacts (`scripts/`, `.github/`), which phase A excludes. Pending decision. Window titles already say "Colmenis". |
| Release file names `Buzz_<version>_<arch>.dmg`, `.app.tar.gz`, `.exe`, `.deb`, `.AppImage` | `.github/workflows/desktop-build.yml`, `scripts/promote-updater-feed.sh` | Same as above; also the updater feed contract. |
| `buzz://` links shown or copied in conversations and the Huddle launcher | `src/bundled/huddles/HuddleLauncher.tsx`, link parsing | Deep-link scheme: a persisted, wire identifier (out of scope). |
| The `buzz` command-line tool and `~/.buzz` workspace folder named in Settings and agent setup | CLI and workspace paths | Code identifiers and on-disk paths (phase B). |
| Text that agents read and may repeat: base instructions, harness prompts (Claude, Codex, Goose, Pi, Bestie), plugin-development agent tools, and descriptions and errors of the built-in agent tools | `src/features/agent-harness/`, `src/bundled/*/prompt.ts`, `src/bundled/codex/`, `src/bundled/bestie/features.ts`, `src/features/plugin-development/agent-tools.ts`, `src/buzz-mcp/` (except tool titles) | Agent-facing, not UI copy; it must stay consistent with the `buzz_*` tool names, which are wire identifiers. |

Not visible, so not listed: Nostr kinds and tags, the Huddle room descriptor
`Buzz Huddle (buzz.huddles/v1)` (parsed by desktop and mobile to find Huddle rooms), `X-Buzz-*` headers, the
relay's default NIP-11 name `Buzz Relay` (filtered out before display),
`BUZZ_*` variables, storage and keychain keys, the HTTP User-Agent, CSS class
names, file names such as `public/buzz-mark.svg` (its artwork is Colmenis), and
`LICENSE`, `NOTICE.md` and Block copyright lines (kept as required by Apache-2.0).
