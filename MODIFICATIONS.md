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
  (`builderlab.colmenis.com`, `*.relay.colmenis.com`, `apps.colmenis.com`)
  instead of Block's Builderlab hosts.
- The hosted community suffix is a build input (`BUZZ_COMMUNITY_HOST_SUFFIX`).
- No default Apps control plane (`BUZZ_BUILDERLAB_APPS_CONTROL_PLANE`).
- Window title is "Colmenis". Build profiles live in `config/colmenis/`.
- Key recovery step-up: the restore sign-in sends `purpose=nsec_recovery`, and a
  403 `step_up_required` from recovery asks for a fresh sign-in instead of
  reporting that recovery is not offered (`src-tauri/src/nsec_backup.rs`,
  `crates/nsec-backup`).
