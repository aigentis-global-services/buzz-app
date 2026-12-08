# Control de acceso por agente — Diseño

Permite que el propietario de un agente autorice a otras personas a pedirle
trabajo: personas concretas por su clave pública Nostr, miembros de canales
elegidos o, con un interruptor aparte, cualquiera que le escriba por DM. Quien
no es el propietario nunca comparte la sesión del propietario ni sus
herramientas: cada turno suyo corre en una sesión restringida aparte. El
análisis previo está en [analysis.md](analysis.md).

## Modelo de amenazas

| Amenaza | Mitigación |
|---|---|
| Suplantar a un autorizado con nombre o avatar | Se compara solo la pubkey del autor de un evento con firma verificada (`hasEventProof`). |
| Evento falsificado, copiado o rehidratado | Sin prueba de firma no se admite; una copia del objeto (`{...e}`, `structuredClone`) pierde la prueba y se rechaza también al revalidar la cola. |
| Mención falsa (texto `@nombre`, cita, reenvío) | Solo cuentan los destinatarios reales del protocolo (`addressedTo`, DM uno a uno). |
| Etiqueta `h` de otro canal | El modo canales exige que el `h` firmado esté en la lista **y** sea el canal donde se entregó y donde se responde. Sin `h`, o en un DM, el modo canales nunca admite. |
| Colaborador que intenta elevar privilegios o cambiar ajustes | Su turno corre en un proceso Claude aparte, sin herramientas nativas (Bash, Write, Edit, Read, Glob, Grep), sin MCP de usuario, plugins, skills ni hooks, y con una allowlist de herramientas Buzz sin ajustes, memoria, agentes ni canvas. Cualquier otra llamada se rechaza antes de llegar al cliente. |
| Exfiltración de otros canales o de la memoria | La sesión restringida no recibe memoria (core ni fría), canvas, equipo, notas ni contexto de otras conversaciones; `read`, `search` y `send` quedan atados al canal admitido, sin `path` ni `files`. |
| Confused deputy entre agentes del mismo dueño | Los posts de un turno invitado no notifican a nadie (sin `p`, sin resolver `@Nombre`, sin `mentions`) y llevan `["buzz:guest", <pubkey del solicitante>]`, que agrega el servidor MCP y no el modelo. Otro agente del dueño juzga ese evento según el solicitante, nunca como dueño, aunque traiga el `auth` del dueño. Si un tercero agrega la etiqueta, se juzga a su autor; con etiquetas ambiguas se deniega. |
| Mezclar el turno con la sesión del propietario | Nunca se reutiliza la sesión ni el handle del propietario y nunca se hace *steering*; el proceso se detiene al terminar el turno. |
| Inundar la cola | Máximo 3 turnos en cola por autor que no es el propietario, por autoría verificada: solo se exime a un agente del dueño con atestación ya verificada; un `auth` o una marca de workflow sin verificar no eximen. El exceso se descarta y se audita (`queue_full`). |
| Trabajo pendiente tras una revocación | Antes de iniciar un turno en cola se vuelve a evaluar la política actual, incluidos canales quitados de la lista. |
| Política corrupta o ilegible | Lectura fail-closed: se interpreta como solo propietario; `dmFromAnyone` solo es verdadero con `true` literal. |
| Runtime sin aislamiento | Codex, Goose, Pi y los harness del kit no admiten a nadie más que al propietario y registran `runtime_unsupported`. |
| Delegación encubierta vía workflow | Las menciones de workflows creados por colaboradores no se delegan. |
| Instrucción en el prompt para saltarse la regla | La decisión y la allowlist de herramientas son código, nunca dependen del modelo. |

## Modelo de política

Módulo: `src/features/agents/access-policy.ts`.

| Campo | Valor |
|---|---|
| `mode` | `owner_only` (predeterminado), `allowlist` (personas) o `channels` |
| `allowed` | Pubkeys hex canónicas, ordenadas, sin duplicados ni el propietario; máximo 500 |
| `channels` | Ids de canal válidos, ordenados, sin duplicados; máximo 500 |
| `dmFromAnyone` | Responder DMs de cualquiera; independiente del modo; `false` por defecto |
| `revision` | Entero que sube con cada cambio guardado, incluido `dmFromAnyone` |

Reglas:

- **Modos exclusivos**: el modo sigue a la lista no vacía; una lista vacía
  guarda `owner_only`.
- **Idempotencia**: guardar la misma política conserva su `revision`.
- **Fail-closed**: `parseAccess` lee como `OWNER_ONLY` un valor ausente,
  desconocido o mal formado; una sola entrada inválida anula la lista.
- **Decisión** (`accessGrant`):
  - `person`: modo `allowlist` con el autor en la lista; vale en cualquier
    canal o DM donde el agente reciba la mención.
  - `dm`: DM uno a uno con `dmFromAnyone` activado.
  - `channel`: modo `channels`, mensaje fuera de DM, con el canal entregado
    en la lista.

## Datos y persistencia

- La política se guarda como campo `access` del `AgentRecord` local
  (`src/features/agents/store.ts`) en el dispositivo del propietario que
  ejecuta el agente. Solo se edita mediante el servicio local del
  propietario (`agents.save(key, { access })`); los agentes alojados rechazan
  el campo.
- **No se publica en el relay.** El registro kind 30177 sigue declarando
  `respond_to: "owner-only"` por compatibilidad.

## Flujo de autorización

1. Llega un evento; `events.ts` verifica la firma.
2. `runner.ts` lo convierte en disparador `mention` si es un DM uno a uno o
   una mención real del agente. Si el autor no es el propietario y ya tiene
   3 turnos en cola, se descarta (`queue_full`).
3. La puerta `admitMention` (en todos los runtimes) devuelve `owner` para el
   propietario, un hermano atestiguado o un workflow delegado; `collaborator`
   si la política actual lo concede y el runtime admite turnos de invitado;
   rechazo en cualquier otro caso.
4. Claude Code ejecuta un turno `collaborator` en una **sesión restringida**
   (`src/bundled/claude-code/guest.ts`). Los demás runtimes nunca devuelven
   `collaborator`.
5. Antes de iniciar un turno en cola, `stillAdmitted` vuelve a evaluar la
   política sobre el evento original; una revocación o un canal quitado lo
   descarta (`revoked`).
6. Cada decisión se audita.

### Sesión restringida (Claude Code)

Un proceso `claude` propio por turno, que se detiene al terminar:

- `--tools ""`: sin herramientas nativas.
- `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands`:
  sin ajustes, MCP de usuario, plugins, skills ni hooks.
- `--permission-mode default` y `--allowedTools` con solo las herramientas
  Buzz permitidas; sin `bypassPermissions`.
- `--no-session-persistence`, directorio de trabajo `/`, sin memoria
  automática ni `CLAUDE.md`.
- Sin las variables de entorno guardadas del dispositivo ni del agente
  (`agent-env`): solo lo necesario para que Claude se autentique.
- Hilo: el del solicitante solo si su raíz está en el canal del turno; si
  no, el propio mensaje es la raíz y no se lee nada de otro canal.
- `--system-prompt` propio: nombre del agente, sus `<agent-instructions>`,
  reglas de confianza para invitados (`trust.guest.md`) y cómo responder.
- Modelo configurado del agente, nunca uno elegido en el mensaje.

Herramientas Buzz permitidas (`src/buzz-mcp/guest.ts`, denegación por
defecto):

| Herramienta | Límite |
|---|---|
| `send` | Solo el canal del turno, en su hilo; sin `path`, `files`, `reply` ni `mentions`; no notifica a nadie y lleva `buzz:guest` |
| `read` | Solo el canal del turno |
| `search` | `in` obligatorio e igual al canal del turno |
| `users` | Perfiles públicos |
| `buzz_help` | Ayuda del producto |

Las instrucciones del agente **sí** entran en la sesión: quien esté
autorizado puede llegar a leerlas. La pestaña Access lo advierte.

### Separación de privilegios

| Capacidad | Propietario | Autorizado | Otros |
|---|:-:|:-:|:-:|
| Pedir trabajo por DM o mención | Sí | Sí, según la política | No |
| Herramientas nativas, archivos, terminal | Sí | No | No |
| Memoria, canvas, otros canales | Sí | No | No |
| Elegir modelo o esfuerzo | Sí | No | No |
| Editar ajustes, instrucciones o la ACL | Sí | No | No |
| Que sus workflows deleguen en el agente | Sí | No | No |

### Auditoría

Cada decisión se registra **sin contenido del mensaje**: agente, pubkey del
autor, id del evento, origen (`dm`, `channel_mention`, `queue` o `unknown`,
según el tipo de canal), canal, decisión, motivo, concesión y `revision`.

Se persiste en JSON-lines en `agent-access.log`, dentro del directorio de
logs de la app (en macOS `~/Library/Logs/<identificador de la app>/`), con
permisos 0600 y rotación a `agent-access.log.1` al superar 1 MiB. Comando
Tauri: `agent_access_log_append` (`src-tauri/src/agent_access_log.rs`), que
valida cada registro y rechaza campos desconocidos.

## Migración

- Agentes sin campo `access`: `parseAccess` devuelve `owner_only`. El
  comportamiento no cambia.
- Rollback: una versión anterior ignora el campo `access` y el agente vuelve
  a responder solo a su propietario.

## Decisiones

| Alternativa | Decisión | Motivo |
|---|---|---|
| Modo por canales | Adoptado | Con sesión aislada y herramientas atadas al canal, el riesgo queda acotado a ese canal. |
| DMs de cualquiera | Adoptado como interruptor aparte, apagado por defecto | Mismo aislamiento; la UI muestra el riesgo. |
| Compartir la sesión del propietario con bloqueo de herramientas | Descartado | El agente corre con permisos amplios; una lista de bloqueo no cierra todas las vías. |
| Turnos de invitado en Codex, Goose, Pi o kit | No soportado | Sin aislamiento por sesión equivalente; quedan solo para el propietario. |
| ACL publicada en el relay | Descartado por ahora | Divulga la lista y exige un evento firmado nuevo. |
| Interpretar la ACL en el prompt | Descartado | La autorización no puede depender del modelo. |

## Limitaciones

- La política **no se sincroniza** entre dispositivos del propietario.
- Si la app del propietario está cerrada, un agente local no responde.
- Una persona del modo personas es admitida en cualquier canal o DM donde
  mencione al agente.
- Si la autenticación de Claude depende de variables guardadas en
  `agent-env` (proxy o proveedor propio), los turnos invitados no se
  autentican.
- El registro valida cada línea por separado: un registro inválido se
  descarta solo, no el lote.

## Seguimiento (no bloquea el merge)

- `can_use_tool` aprueba automáticamente en la sesión invitada; restringirlo
  a la allowlist.
- Falta un tope global de turnos invitados simultáneos.
- La rotación del log (1 MiB, una copia) se puede vaciar con spam de
  menciones denegadas.
- Un turno invitado que ya corre no se detiene al revocar el acceso.
- `mentionAuthority` (entrada heredada) fija `guests=true`.
- `requesterRole` del clasificador no compara el `h` con el canal de
  entrega.
