# Control de acceso por agente — Diseño

Permite que el propietario de un agente autorice a personas concretas, por su
clave pública Nostr, a enviarle instrucciones por DM o mención. El colaborador
no obtiene privilegios administrativos. El análisis previo está en
[analysis.md](analysis.md).

## Modelo de amenazas

| Amenaza | Mitigación |
|---|---|
| Suplantar a un autorizado con nombre o avatar | Se compara solo la pubkey del autor de un evento con firma verificada (`hasEventProof`). |
| Evento falsificado o con firma inválida | No obtiene prueba de admisión y no llega a la puerta. |
| Mención falsa (texto `@nombre`, cita, reenvío) | Solo cuentan los destinatarios reales del protocolo (`addressedTo`, DM uno a uno). |
| Colaborador que intenta elevar privilegios | La política se edita solo desde el servicio local del propietario; los colaboradores no eligen modelo, esfuerzo ni ajustes. |
| Trabajo pendiente tras una revocación | La política se vuelve a comprobar justo antes de iniciar un turno en cola. |
| Política corrupta o ilegible | Lectura fail-closed: se interpreta como solo propietario. |
| Delegación encubierta vía workflow | Las menciones de workflows creados por colaboradores no se delegan. |
| Instrucción en el prompt para saltarse la regla | La decisión es código, nunca depende de que el modelo interprete instrucciones. |

Fuera de alcance: la ACL **no** sustituye el sandbox, los permisos de
herramientas ni las aprobaciones humanas. Un colaborador puede pedir al agente
todo lo que sus herramientas permitan.

## Modelo de política

Módulo: `src/features/agents/access-policy.ts`.

| Campo | Valor |
|---|---|
| `mode` | `owner_only` (predeterminado) o `allowlist` |
| `allowed` | Pubkeys hex en minúsculas, ordenadas, sin duplicados, sin el propietario; máximo `MAX_ALLOWED` = 500 |
| `revision` | Entero que sube con cada cambio guardado; identifica la política usada en cada decisión |

Reglas:

- **Normalización**: `normalizePubkey` acepta hex o `npub` y devuelve hex
  canónico; cualquier otra cosa se rechaza con un mensaje para el usuario.
- **Allowlist vacía = `owner_only`**: `revisedAccess` guarda una lista vacía
  como solo propietario.
- **Idempotencia**: guardar la misma política conserva su `revision`.
- **Fail-closed**: `parseAccess` lee como `OWNER_ONLY` un valor ausente,
  desconocido o mal formado; una sola clave no canónica anula la lista.
- **Decisión**: `allowsCollaborator(access, author)` solo es verdadera en modo
  `allowlist` con el autor en la lista. El propietario se decide aparte.

## Datos y persistencia

- La política se guarda como campo `access` del `AgentRecord` local
  (`src/features/agents/store.ts`) en el dispositivo del propietario que
  ejecuta el agente. Es un campo propiedad del host.
- Solo se edita mediante el servicio local del propietario:
  `agents.save(key, { access })`. Los agentes alojados (hosted) rechazan el
  campo.
- **No se publica en el relay.** El registro kind 30177 sigue declarando
  `respond_to: "owner-only"` por compatibilidad con el parser de otros
  escritorios; la allowlist no se divulga públicamente.

## Flujo de autorización

1. Llega un evento; `events.ts` verifica la firma.
2. `runner.ts` lo convierte en disparador `mention` si es un DM uno a uno o
   una mención real del agente (vivo, replay, catch-up o reanudado).
3. `mentionAuthority` devuelve:
   - `"owner"`: propietario, hermano atestiguado o workflow delegado;
   - `"collaborator"`: evento con prueba de firma cuyo autor está en la
     política **actual** del agente;
   - rechazo en cualquier otro caso, incluido cualquier error.
4. Las cinco puertas (Claude Code, Codex, Goose, Pi y el kit de harness)
   aceptan `owner` o `collaborator`.
5. Antes de iniciar un turno en cola se vuelve a leer la política; una
   revocación detiene el trabajo pendiente.
6. Se registra la decisión en auditoría.

### Separación de privilegios

| Capacidad | Propietario | Colaborador | Otros |
|---|:-:|:-:|:-:|
| Enviar instrucciones por DM o mención | Sí | Sí | No |
| Elegir modelo o esfuerzo para un turno | Sí | No | No |
| Editar ajustes, instrucciones o la ACL | Sí | No | No |
| Que sus workflows deleguen en el agente | Sí | No | No |
| Herramientas y sandbox | Según política de herramientas | Igual que el propietario | No |

### Auditoría

Cada decisión registra, **sin contenido del mensaje**: agente, pubkey del
autor, origen (`dm` o `channel_mention`), decisión (`allowed`/`denied`),
código de motivo, id del evento y `revision` de la política.

## Migración

- Agentes existentes, importados o nuevos sin campo `access`: `parseAccess`
  devuelve `owner_only`. El comportamiento no cambia.
- No se reescriben instrucciones, identidad, modelo ni historial.
- Rollback: una versión anterior ignora el campo `access`, y el agente vuelve
  a responder solo a su propietario.

## Decisiones y alternativas descartadas

| Alternativa | Decisión | Motivo |
|---|---|---|
| Modo `anyone` | Descartado | Concede ejecución a cualquiera con acceso al canal; demasiado riesgo para agentes con terminal o archivos. |
| Modo `team_members` | No implementado | No hay una fuente de membresía robusta ligada a la autoridad del agente; la membresía de comunidad la controla el relay, no el propietario. Se elige la opción conservadora. |
| ACL publicada en el relay | Descartado por ahora | Divulga la lista públicamente y exige un nuevo evento firmado con reglas de precedencia; el registro 30177 actual no la soporta sin romper parsers. |
| ACL en el registro sincronizado (`createConfigWriter`) | Descartado | Sincroniza ajustes visibles para otros dispositivos y clientes; la ACL debe quedar bajo control exclusivo del host que ejecuta el agente. |
| Interpretar la ACL en el prompt | Descartado | La autorización no puede depender del modelo. |

## Limitaciones

- La política **no se sincroniza** entre los dispositivos del propietario: cada
  dispositivo que ejecuta el agente guarda la suya.
- Si la app del propietario está cerrada, un agente local no responde a nadie.
- La ACL controla quién instruye, no qué puede hacer el agente.
- Los nombres de la UI son solo presentación; la identidad es la pubkey.

## Trabajo futuro

- Registro de política firmado por el propietario y sincronizado entre sus
  dispositivos, con precedencia por `revision` y rechazo de eventos antiguos.
- Modo por membresía de equipo cuando exista una fuente verificable.
