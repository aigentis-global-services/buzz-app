# Control de acceso por agente — Plan de pruebas

Matriz de aceptación AC-01 a AC-26. "Colaborador" es una segunda identidad
Nostr (p. ej., Julio); "tercero" es una identidad no autorizada. La columna
**resultado** se completa tras ejecutar las pruebas.

Cobertura: **unit** (Vitest junto al código), **integration** (despacho y
puertas de runtime con eventos firmados), **manual** (app real con dos
identidades).

| ID | Escenario | Cobertura | Test o paso | Resultado |
|---|---|---|---|---|
| AC-01 | Agente nuevo, el propietario envía un DM | integration | DM firmado por el propietario: la puerta acepta con `owner` | ✅ `runtime.test.ts` (claude-code) y `mention-authority.test.ts`: el propietario es `owner` con cualquier lista |
| AC-02 | Agente nuevo, el colaborador envía un DM | integration | Sin campo `access`: `mentionAuthority` rechaza; no se encola turno | ✅ `mention-authority.test.ts`: con `OWNER_ONLY` un tercero recibe `undefined` |
| AC-03 | El propietario habilita la allowlist con la pubkey del colaborador | unit + manual | `revisedAccess` normaliza `npub`/hex y sube `revision`; guardar en ajustes persiste el campo `access` | ✅ unit: `access-policy.test.ts`, `service.test.ts` (guardar y releer del almacenamiento). Manual pendiente |
| AC-04 | El colaborador autorizado envía un DM | integration + manual | DM firmado: verdict `collaborator`; un solo turno | ✅ `mention-authority.test.ts` (verdict `collaborator`) y `runtime.test.ts` (el turno corre). Manual pendiente |
| AC-05 | El colaborador menciona al agente en un canal donde es miembro | integration + manual | Mención real (`addressedTo`): un solo turno | ⚠️ Parcial: misma puerta que AC-04; sin test específico de mención en canal. Manual pendiente |
| AC-06 | Un tercero envía un DM o una mención | integration | Rechazo; sin turno ni efectos | ✅ `runtime.test.ts`: el mensaje de un extraño se ignora |
| AC-07 | El colaborador intenta editar ACL, instrucciones o ajustes | integration + manual | Su turno corre en una sesión restringida sin herramientas de ajustes, agentes ni memoria; usa el modelo configurado | ✅ `runtime.test.ts` (argv real, `settings_set`/`agent_update`/`mem_set` rechazados) y `guest.live.test.ts` (binario `claude` real: Bash, Write, Read y `agent_update` no llegan a ejecutarse) |
| AC-08 | El propietario revoca al colaborador y este envía un DM nuevo | integration | Tras guardar `owner_only`, el DM se rechaza | ✅ `mention-authority.test.ts`: tras revocar, un mensaje nuevo se rechaza |
| AC-09 | Revocación con trabajo del colaborador en cola sin iniciar | integration | La revalidación antes de iniciar el turno lo descarta, también con un job clonado o rehidratado y con un canal quitado | ✅ `mention-authority.test.ts`: revocar, `{...e}`/`structuredClone(e)` y canal quitado devuelven `false` y auditan `revoked` |
| AC-10 | Reiniciar Buzz o reconectar el relay | manual | Tras reiniciar, la política guardada se aplica igual | ⚠️ Parcial: `service.test.ts` relee la política del almacenamiento; reinicio real pendiente (manual) |
| AC-11 | Agente existente sin ACL | unit | `parseAccess(undefined)` devuelve `OWNER_ONLY` | ✅ `access-policy.test.ts`: ausencia de campo = `OWNER_ONLY` |
| AC-12 | Evento falsificado o con firma inválida | integration | Sin `hasEventProof`: no se autoriza aunque la pubkey esté en la lista | ✅ `mention-authority.test.ts` y `runtime.test.ts`: copia sin prueba de firma rechazada |
| AC-13 | Mensaje duplicado o reproducido | integration | El mismo id de evento no genera un segundo turno | ⚠️ Sin test nuevo: la deduplicación del runner es común a propietario y colaborador |
| AC-14 | Dos agentes con ACL distintas | integration | La pubkey autorizada en A se rechaza en B | ⚠️ Sin test específico: la política se lee por agente (`agent.access`) |
| AC-15 | Dos comunidades con usuarios similares | unit + integration | La decisión compara pubkeys canónicas, no nombres; sin autorización cruzada | ✅ La decisión compara pubkeys hex canónicas (`access-policy.test.ts`); sin test multi-comunidad |
| AC-16 | Error al leer la ACL | unit + integration | Valor mal formado o error de lectura: se deniega | ✅ `access-policy.test.ts` (valor mal formado) y `mention-authority.test.ts` (error de lectura): deniega |
| AC-17 | Cambio de ACL desde un cliente no autorizado o API directa | integration | `access` en un agente alojado o desde fuera del servicio local: rechazado | ✅ `service.test.ts`: un agente alojado rechaza `access` |
| AC-18 | Mensaje en canal sin mención real | integration | Texto con el nombre del agente sin destinatario: sin disparador | ⚠️ Sin test nuevo: el despacho (`heard`) no cambió y ya exige destinatario real |
| AC-19 | El colaborador pide una herramienta sensible | integration | La sesión restringida no ofrece herramientas nativas y rechaza toda herramienta Buzz fuera de la allowlist | ✅ `guest.test.ts`, `runtime.test.ts` y `guest.live.test.ts` |
| AC-20 | Activación por catch-up o reintento | integration | El camino de catch-up pasa por la misma puerta y la misma política | ⚠️ Sin test nuevo: catch-up y reintentos pasan por la misma puerta `admitMention` |
| AC-21 | Modo canales: mención en un canal de la lista | integration | Se admite solo si el `h` firmado está en la lista y es el canal entregado; sin `h`, en DM o entregado en otro canal, no | ✅ `mention-authority.test.ts` |
| AC-22 | Interruptor de DMs de cualquiera | unit + integration | Apagado por defecto; activado admite DMs uno a uno y sube `revision`; un valor que no es `true` se lee como apagado | ✅ `access-policy.test.ts`, `mention-authority.test.ts`, `AgentAccess.test.tsx` |
| AC-23 | Runtime sin turnos de invitado (Codex, Goose, Pi, kit) | integration + unit | La puerta rechaza al no propietario con `runtime_unsupported`; la pestaña solo ofrece **Only me** | ✅ `mention-authority.test.ts`, `AgentAccess.test.tsx` |
| AC-24 | Más de 3 pedidos en cola de un no propietario | integration | El cuarto y siguientes se descartan y se auditan `queue_full` | ✅ `service.test.ts` |
| AC-25 | Registro de auditoría persistido | unit | Cada decisión se escribe sin contenido en `agent-access.log`; registros inválidos se rechazan | ✅ `agent-access-log.test.ts` y tests Rust de `agent_access_log` |
| AC-26 | Aviso de instrucciones visibles | unit | La pestaña Access muestra el aviso con cualquier modo que no sea solo propietario o con el interruptor de DMs | ✅ `AgentAccess.test.tsx` |

## Ejecución (2026-11-22)

| Comando | Resultado |
|---|---|
| `bin/pnpm typecheck` | sin errores |
| `bin/pnpm biome lint --error-on-warnings` (30 archivos cambiados) | sin errores ni warnings |
| `bin/pnpm design:check` | OK |
| `bin/pnpm vitest run` sobre los 23 archivos de test tocados o relacionados (runtimes, kit, runner, store, servicio, pestañas) | 23 archivos, 2163 pasan, 1 omitido |

Leyenda: ✅ cubierto por test automatizado · ⚠️ cubierto parcialmente o por
diseño, sin test específico · ⏳ requiere prueba manual.

## Comandos

Ejecutar solo las pruebas enfocadas en los archivos cambiados, por ejemplo:

```sh
pnpm exec vitest run src/features/agents/access-policy.test.ts
```

Los hooks de git ejecutan formato, lint, tipos y pruebas relacionadas; CI
ejecuta la suite completa.

## Limitaciones de la verificación

- AC-10 y AC-19 requieren la app de escritorio con dos identidades reales.
- La política no se sincroniza entre dispositivos del propietario; no se
  prueba sincronización multi-dispositivo.
