# Colmenis build profiles

aiGentis - Gentis Global Services, 2026. Build inputs for the three Colmenis
environments. They are plain `KEY=value` files in the same syntax as
`.env.local`; copy one to the repository root:

```sh
cp config/colmenis/dev.conf .env.local     # or prod.conf / local.conf
```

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
