# Modifications

This repository is an enterprise fork of Block's `buzz-app`
(Apache-2.0, "Copyright 2026 Block, Inc."). `LICENSE`, `NOTICE.md` and all
upstream copyright headers are unchanged.

Modified by aiGentis - Gentis Global Services, 2026. Changes so far, kept to
configuration and branding so upstream merges stay cheap:

- Application identifier `xyz.block.buzz.desktop` is now `com.colmenis.buzz.desktop`
  (Tauri identifier, keychain service names, development helpers). Data folders
  and keychain entries move with it; no installed base exists to migrate.
- The built-in sign-in server (`src/features/federated-identity/built-in-server.json`)
  and every default that mirrors it point to the Colmenis hosts
  (`builderlab.colmenis.ai`, `*.relay.colmenis.ai`, `apps.colmenis.ai`)
  instead of Block's Builderlab hosts.
- The hosted community suffix is a build input (`BUZZ_COMMUNITY_HOST_SUFFIX`).
- No default Apps control plane (`BUZZ_BUILDERLAB_APPS_CONTROL_PLANE`).
- Window title is "Colmenis". Build profiles live in `config/colmenis/`.
- Key recovery step-up: the restore sign-in sends `purpose=nsec_recovery`, and a
  403 `step_up_required` from recovery asks for a fresh sign-in instead of
  reporting that recovery is not offered (`src-tauri/src/nsec_backup.rs`,
  `crates/nsec-backup`).
- Visible rebrand, phase A (REQ-001): user-visible text says "Colmenis"
  instead of "Buzz" (UI copy, window titles, notifications, dialogs and errors
  shown to the user). Code identifiers, comments, logs, docs, scripts and test
  fixtures are unchanged. Remaining visible "Buzz" is listed in
  `docs/REBRAND_KEEP.md`.
- Desktop bundle name (REQ-001-T4): `productName` is "Colmenis" on every
  platform (was "Buzz", and "Buzz Foundation" on Windows and Linux), with
  `mainBinaryName` `Colmenis` (`colmenis` on Linux). Packages are
  `Colmenis.app`, `Colmenis.exe`, `usr/bin/colmenis` and `usr/lib/Colmenis/`;
  release files are `Colmenis_<version>_*`. The identifier is unchanged, so data
  folders and keychain entries stay. Packaging scripts, CI release jobs, AppImage
  repair and updater feed scripts follow the new names.
- Brand assets from the Colmenis A1 v3.1 kit: desktop icons
  (`src-tauri/icons/`, generated from the app-icon SVG), favicon, touch and app
  icons, the startup and sign-in mark (`public/buzz-mark.svg`,
  `public/buzz-loading-mark.svg`), the onboarding lockup
  (`public/colmenis-lockup*.svg`, replacing the animated Buzz wordmark and its
  shader) and the agent share card mark.
- Brand color tokens: `--brand-navy` `#0A2431`, `--brand-honey` `#DDA04A`,
  `--brand-white` `#FFFFFF`; the onboarding surface uses honey.
- Manual `Desktop dev build` workflow (`.github/workflows/desktop-dev-build.yml`):
  builds of the dev profile for the internal pilot (macOS Apple Silicon and
  Intel, ad-hoc signed; Windows x64 NSIS, unsigned, only on request), with
  automatic key backup to the dev BuilderLab and organization-managed consent
  and no updater. From main it publishes a GitHub pre-release
  `colmenis-pilot-v<version>` (never marked latest) with the installers, one
  `SHA256SUMS` and the Spanish tester guide `docs/pilot-install-guide.es.md`.
