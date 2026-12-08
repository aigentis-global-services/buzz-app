# Control de acceso por agente — Análisis

Diagnóstico de por qué un colaborador (p. ej., Julio) no puede activar un agente
ajeno por DM o mención, con referencias verificadas sobre la rama
`feature/agent-access-control`. Los números de línea son orientativos: el
código cambia en paralelo con este documento.

## Resumen

- El agente solo ejecuta trabajo cuando el autor del evento es su
  **propietario**, un agente hermano atestiguado o un workflow del relay
  delegado por el propietario.
- Esa regla está fijada en código (`mentionAuthority`). No hay ninguna opción
  que la relaje.
- Existió un campo `respond_to` (`owner-only` | `allowlist` | `anyone`) y una
  fila de solo lectura en la UI, pero se eliminaron con los agentes v1.
- Conclusión: no es un fallo de configuración ni una opción oculta; la
  autorización para terceros no existe en la versión actual.

## Arquitectura observada

| Capa | Responsabilidad | Dónde |
|---|---|---|
| Relay | Transporta eventos Nostr firmados; no decide quién instruye a un agente. | — |
| Cliente (app del propietario) | Recibe eventos, verifica firmas y decide qué despierta a cada agente. | `src/features/agents/runner.ts` |
| Runtime local | Ejecuta el harness (Claude Code, Codex, Goose, Pi) en el dispositivo del propietario. | `src/bundled/*/runtime.ts` |
| Registro del agente | Registro público kind 30177 en el relay. | `src/features/agents/relay-removal.ts` |

Un agente local solo funciona mientras la app de escritorio de su propietario
está abierta: la decisión de autorización ocurre en ese dispositivo.

## Flujo de un evento

1. **Recepción y verificación de firma.** `src/features/relay/events.ts`:
   `eventDto` (~58) aplica `verifyEvent` (nostr-tools) y registra el evento
   como admitido; `hasEventProof` (~54) consulta ese registro. Un evento sin
   prueba no se trata como firmado.
2. **Despacho.** `src/features/agents/runner.ts`:
   - `dispatch` (~1334) entrega eventos en vivo y reproducidos (`replay`).
   - `heard()` (~2647) convierte un DM uno a uno (`host.dm`, ~2664) o un
     evento dirigido al agente (`addressedTo`) en un disparador `mention`.
   - Menciones reanudadas: lectura por id filtrada con `hasEventProof` (~1891).
   - Catch-up: eventos perdidos filtrados con `hasEventProof` (~1984) y
     evaluados con `heard()` (~2167).
3. **Autoridad.** `src/features/agents/owner-attestation.ts`:
   - `mentionAuthority` (~159) devuelve `"owner"` si el autor es el
     propietario, un agente cuya etiqueta NIP-OA `auth` atestigua al
     propietario (firma `schnorr` verificada en `verifyAuthTag`, ~54-80), o
     un workflow del relay cuyo creador es el propietario o un hermano
     verificado.
   - `fromOwner` (~149) equivale a `mentionAuthority(...) === "owner"`.
   - Cualquier otro autor devuelve `undefined` (rechazo silencioso).
4. **Puertas del runtime.** Cada harness rechaza un disparador `mention` cuya
   autoridad no sea `"owner"`:

   | Harness | Puerta |
   |---|---|
   | Claude Code | `src/bundled/claude-code/runtime.ts` ~1234 |
   | Codex | `src/bundled/codex/runtime.ts` ~2254 |
   | Goose | `src/bundled/goose/runtime.ts` ~665 |
   | Pi | `src/bundled/pi/runtime.ts` ~743 |
   | Kit de harness | `src/features/agent-harness/kit.ts` ~236 (`fromOwner`) |

5. **Ejecución y actividad.** Solo si la puerta acepta se encola el turno y
   aparece actividad. Hoy no existe un registro de auditoría de la decisión.

## Causa raíz

Las cinco puertas exigen `"owner"`, y `mentionAuthority` no tiene forma de
devolverlo para una persona distinta del propietario. El DM o la mención del
colaborador llega, se verifica y se despacha, pero la puerta lo descarta sin
iniciar sesión ni encolar trabajo. Por eso no aparece actividad.

## Historia

| Commit | Cambio |
|---|---|
| `0957a552` (#103) | Aparece `respond_to` en el controlador nativo de agentes. |
| `01523e2c` (#252) | Pestaña de configuración del propietario; `respond_to` acepta `owner-only`, `allowlist` o `anyone`. |
| `29c36a8b` (#859) | Se eliminan los agentes v1, incluida la fila de solo lectura "Who can send instructions" (`src/bundled/profiles/ProfileRuntime.tsx`). |
| `7400d680` (#865) | Llega `fromOwner`: los agentes responden al propietario y a sus hermanos. |
| `ef824638` (#970) | Se aceptan menciones verificadas de workflows del relay. |
| `2ae84c1d` (#3141) | Motivos de rechazo para menciones ignoradas (`MentionRefusal`). |

Hoy `respond_to: "owner-only"` sobrevive solo como valor fijo del registro
kind 30177 (`publishAgentRecord`, `src/features/agents/relay-removal.ts`
~110-127), porque el parser de otros escritorios lo exige. No se lee para
autorizar.

## Infraestructura reutilizable

- Ajustes sincronizados por relay: `createConfigWriter`
  (`src/features/agents/config-writes.ts` ~96).
- Estado local por agente en el dispositivo: `AgentRecord`
  (`src/features/agents/store.ts` ~141), p. ej. `attentionEnabled`.
- Normalización de claves: `typedPublicKey`
  (`src/shared/identity/public-key`).

Las decisiones construidas sobre este análisis están en
[design.md](design.md).
