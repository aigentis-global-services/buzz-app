# Colmenis build profiles

aiGentis - Gentis Global Services, 2026. Build inputs for the three Colmenis
environments. They are plain `KEY=value` files in the same syntax as
`.env.local`; copy one to the repository root:

```sh
cp config/colmenis/dev.conf .env.local     # or prod.conf / local.conf
```

That is enough for the web frontend, but **not for the native app**
(`pnpm tauri build` or `tauri dev`): `src-tauri/build.rs` reads
`BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG` from the process environment only, so a
build from `.env.local` alone signs in to the built-in production server. Also
export the profile before building:

```sh
while IFS= read -r line; do export "$line"; done < <(scripts/build-profile-env.sh config/colmenis/dev.conf)
```

Check the result in the binary: a dev build contains `"id":"colmenis-dev"` and
`relay.dev.colmenis.ai`.

| Profile | BuilderLab (identity origin) | Relay communities | Apps domain |
| --- | --- | --- | --- |
| `prod` (built in) | `https://builderlab.colmenis.ai` | `relay.colmenis.ai`, `<slug>.relay.colmenis.ai` | `apps.colmenis.ai` |
| `dev` | `https://builderlab.dev.colmenis.ai` | `relay.dev.colmenis.ai`, `<slug>.relay.dev.colmenis.ai` | `apps.dev.colmenis.ai` |
| `local` | `https://builderlab.colmenis.localhost` | `relay.colmenis.localhost`, `<slug>.relay.colmenis.localhost` | none |

- `BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG` and `BUZZ_BUILDERLAB_APPS_DOMAIN` are
  documented in `docs/configuration.md`. `BUZZ_COMMUNITY_HOST_SUFFIX` sets the
  suffix shown when creating a hosted community (default `relay.colmenis.ai`).
- The Apps control plane has no default; set `BUZZ_BUILDERLAB_APPS_CONTROL_PLANE`
  (an HTTPS origin) when the host is decided.
- Never set `BUZZ_BUILDERLAB_URL` together with a descriptor: the build fails.
- The local profile needs the mkcert root trusted on the machine and
  `infra/local` running (workspace `infra/local/README.md`).

## Automatic key backup (dev)

Backup inputs are read from the build's process environment only, never from
`.env.local`, so the profiles above do not carry them. The manual
`Desktop dev build` workflow (`.github/workflows/desktop-dev-build.yml`) builds
the dev profile with them set, for macOS (Apple Silicon and Intel, and Windows
x64 when its `windows` input is on), without the updater. Run from `main`, it
publishes the pilot pre-release `colmenis-pilot-v<version>` (never latest) with
every installer, one `SHA256SUMS` and the tester guide
[`docs/pilot-install-guide.es.md`](../../docs/pilot-install-guide.es.md) as its
notes.

| Input | Dev value |
| --- | --- |
| `BUZZ_NSEC_BACKUP_SERVICE_URL` | `https://builderlab.dev.colmenis.ai/api/goose` |
| `BUZZ_NSEC_BACKUP_NAMESPACE` | `buzz` (must equal the dev BuilderLab's `NSEC_BACKUP_NAMESPACE`) |
| `BUZZ_NSEC_BACKUP_CONSENT` | `managed` (dev only; production stays on explicit consent) |

The service URL must share the descriptor's `identityOrigin` and `apiBasePath`.
Changing the namespace makes existing backups unopenable. For a local dev build,
export the same three variables before `pnpm tauri build`.
