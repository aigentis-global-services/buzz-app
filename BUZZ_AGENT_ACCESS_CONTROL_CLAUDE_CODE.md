# Especificación de implementación — Buzz Agent Access Control

**Destinatario:** Claude Code, trabajando sobre un fork de `https://github.com/block/buzz`  
**Objetivo:** habilitar de forma segura y comprobable que colaboradores distintos del propietario puedan enviar instrucciones a agentes de Buzz por DM y menciones en canales, sin adquirir privilegios administrativos.  
**Idioma de trabajo:** español para informes y documentación del proyecto; respetar convenciones del código fuente.

> **Importante:** Este documento es una especificación funcional y técnica, no una afirmación de que determinados símbolos, rutas o mecanismos existan en la versión actual. Inspecciona el repositorio real antes de implementar. No inventes APIs, eventos Nostr, campos, rutas ni capacidades.

## 1. Contexto y problema reproducible

- Aplicación: Buzz (repositorio `block/buzz`), cliente macOS; versión utilizada por el solicitante: **1.0.6**.
- El propietario crea y ejecuta agentes conectados a Claude Code.
- Otro miembro de la comunidad/equipo, por ejemplo **Julio**, puede participar en canales como `direccion`, pero sus DMs o menciones dirigidas al agente no provocan ejecución; no aparece actividad del agente. Las instrucciones del propietario sí funcionan.
- En una versión anterior se observó una opción de control de quién puede enviar instrucciones, pero en 1.0.6 no resulta accesible o funcional. Esta observación requiere validación en código e historial.
- Se desea un fork mantenible que resuelva **autorización de ejecución por usuario y por agente**, tanto en DM como en menciones, con trazabilidad.
- Buzz usa identidades Nostr; **la autorización debe basarse en la identidad criptográfica verificada del autor del evento**, nunca en nombres visibles, texto del mensaje o instrucciones de sistema.

### Resultado esperado

El propietario puede abrir la configuración de cada agente y escoger:

1. **Solo propietario** (predeterminado y seguro).
2. **Lista de usuarios autorizados** (allowlist por pubkey Nostr).
3. **Miembros del equipo/comunidad** (solo si la membresía puede verificarse con una fuente confiable; de otro modo no habilitar esta modalidad).

El propietario puede añadir o retirar colaboradores de la allowlist. Los colaboradores autorizados pueden activar al agente mediante DM o mención, pero no pueden cambiar la configuración del agente, modificar la ACL, aprobar permisos, suplantar al propietario ni acceder a herramientas o datos que excedan las políticas del agente y del entorno. Los usuarios no autorizados no generan ejecuciones.

## 2. Instrucciones operativas para Claude Code

1. **Empieza inspeccionando** la estructura del repositorio, `README`, `AGENTS.md`, documentación de arquitectura, configuración de desarrollo, scripts de pruebas y licencia. Verifica la rama, commit y versión de la base. Si hay un `AGENTS.md` relevante, sigue sus instrucciones.
2. Busca referencias reales a los conceptos `owner-only`, `respond_to`, `allowlist`, `getAgentAccessOwnerOnly`, `update_managed_agent`, `managed agent`, `mention`, `DM`, `Nostr`, `pubkey`, `agent settings`, `agent permissions`, `message dispatch`, `execution`, `heartbeat`. **No presupongas que esos símbolos existen**.
3. Reconstruye el flujo extremo a extremo: evento recibido → validación de firma y autor → pertenencia/contexto → resolución del destinatario → decisión de autorización → encolado/invocación → ejecución Claude Code → actividad/auditoría. Distingue cliente, backend local, relay y ejecutor.
4. Identifica cualquier control existente de propietario, feature flag, modalidad `anyone`/`allowlist`, y por qué no aparece o no funciona en la versión objetivo. Reutiliza código existente si es seguro y consistente.
5. Entrega un **diagnóstico breve con rutas y líneas verificables** antes de cambios grandes. Si la implementación requiere decisiones de producto incompatibles con el código, plantea alternativas y escoge la más conservadora documentando la razón.
6. Trabaja en una rama `feature/agent-access-control` del fork. No modifiques el upstream. No hagas push ni publiques releases sin autorización explícita del usuario.
7. Implementa cambios completos, pruebas automatizadas y documentación. No te detengas en un mockup ni en una opción visual sin enforcement real.
8. Ejecuta linters, typecheck, pruebas y compilación disponibles. Reporta los comandos, resultados y bloqueos reales; nunca declares pruebas exitosas sin haberlas ejecutado.
9. No cambies, borres ni reinicies las credenciales locales de Claude Code, Nostr ni los datos del usuario. No leas ni imprimas secretos. No modifiques `~/.claude`, Keychain ni archivos de identidad reales.

## 3. Alcance funcional — MVP obligatorio

### 3.1 Política por agente

- Política independiente para cada agente, sin alterar otros agentes.
- Valores mínimos: `owner_only` y `allowlist`; `team_members` opcional condicionado a verificación robusta de membresía.
- Política predeterminada para agentes nuevos y migrados: `owner_only`.
- El propietario siempre conserva el acceso administrativo salvo que la arquitectura exija una recuperación equivalente documentada.
- La allowlist usa **pubkeys Nostr canónicas** (normalización y validación); los nombres y avatares son solo presentación.
- Añadir y quitar entradas; deduplicación; validación de identidad; cambios idempotentes.
- Definir explícitamente si una allowlist vacía equivale a `owner_only` (recomendado) y probarlo.
- Las actualizaciones deben ser atómicas y estar autorizadas exclusivamente para propietario/administrador legítimo según el modelo real del proyecto.

### 3.2 Interfaz

En el perfil/configuración del agente, añadir una sección **Acceso / Quién puede enviar instrucciones**:

- Selector: `Solo propietario` / `Usuarios autorizados` / `Miembros del equipo` si aplica.
- Buscador de miembros existentes del equipo, si existe una fuente confiable, y opción de introducir/pegar una pubkey Nostr válida.
- Lista de autorizados con nombre de presentación, pubkey abreviada y acción de revocación.
- Guardar, cancelar, estados de carga/error y confirmación de persistencia.
- Solo el propietario o rol administrativo permitido ve controles de edición. Otros usuarios pueden ver como máximo un resumen no sensible, si la política de privacidad lo permite.
- Mensajes claros para falta de permisos y para identidad no verificable; sin filtrar detalles de configuración privada.
- Localización coherente con la interfaz existente.

### 3.3 DM y menciones

- **DM:** el agente responde/ejecuta solo si el remitente autenticado está autorizado y el DM se dirige inequívocamente al agente.
- **Mención en canal:** el agente responde/ejecuta solo si el remitente está autorizado, el agente es destinatario real de la mención y tiene acceso legítimo al canal.
- No ejecutar por coincidencias de texto con el nombre del agente, `@` falso, contenido reenviado o menciones citadas si el protocolo no las considera destinatarios.
- Si el mensaje es de un usuario no autorizado: no iniciar sesión Claude, no encolar trabajo, no producir herramientas ni efectos secundarios. Registrar denegación de forma prudente.
- Aplicar la misma decisión de autorización a **todos los caminos de activación**: eventos nuevos, sincronización/catch-up, reintentos, replays, cola de trabajos, comandos de wake/heartbeat y cualquier ruta API equivalente. Evitar bypasses.
- Definir tratamiento de mensajes anteriores a un cambio de ACL. Recomendación: **verificar la autorización otra vez inmediatamente antes de ejecutar**; revocar permisos debe impedir trabajos pendientes aún no iniciados.
- La política de autorización no debe depender de que Claude interprete instrucciones del prompt.

### 3.4 Administración y separación de privilegios

Distinguir al menos estas capacidades:

| Capacidad | Propietario | Colaborador autorizado | No autorizado |
|---|---:|---:|---:|
| Enviar instrucción al agente | Sí | Sí | No |
| Ver respuesta en contexto donde tiene acceso | Sí | Sí | Según visibilidad legítima del canal |
| Editar prompt/modelo/configuración | Sí | No | No |
| Añadir/revocar autorizados | Sí | No | No |
| Administrar credenciales/herramientas | Sí, sujeto a política | No | No |
| Activar acciones sensibles sin aprobación adicional | Según política de herramientas | Según política de herramientas | No |

**Advertencia de seguridad:** autorizar a una persona a enviar prompts a un agente con acceso a archivos, terminal, repositorios o integraciones puede permitirle provocar acciones de alto impacto. La ACL de remitentes **no sustituye** el sandbox, los permisos de herramientas, las aprobaciones humanas, el aislamiento de workspace ni las restricciones de datos. Documenta esta limitación en la UI y en el README.

### 3.5 Auditoría y diagnóstico

Registrar para cada intento, según las convenciones y política de privacidad del proyecto:

- Identificador del agente.
- Pubkey del autor (o identificador protegido apropiado).
- Tipo de origen (`dm`, `channel_mention`, etc.).
- Decisión `allowed` / `denied` y código de motivo no sensible.
- Identificador del evento, timestamp, versión/revisión de ACL usada.
- Identificador de ejecución si se autorizó.

No guardar secretos, tokens, texto privado de DMs ni prompts completos en logs de autorización. Permitir diagnosticar por qué un colaborador autorizado no activó el agente, distinguiendo recepción, mención, ACL y fallo de runtime.

## 4. Diseño técnico y persistencia

**No imponer un esquema hasta estudiar el sistema actual.** Elegir el mecanismo nativo de configuración y sincronización del repositorio. Si utiliza eventos Nostr firmados, mantener su modelo de autoridad y validación; no confiar en JSON local editable como fuente de verdad.

Propuesta conceptual (NO copiar literalmente como contrato si el código existente usa otro esquema):

```json
{
  "accessPolicy": {
    "mode": "allowlist",
    "allowedPubkeys": ["<pubkey-nostr-canónica>"],
    "revision": 1
  }
}
```

Requisitos de persistencia:

- Actualizaciones firmadas/autorizadas por el propietario de acuerdo con el protocolo real.
- No aceptar eventos falsificados, antiguos o de emisores no autorizados para modificar ACL.
- Definir precedencia de versiones, resolución de conflictos y comportamiento offline/reconexión.
- Cache local coherente con fuente de verdad; invalidación tras revocación.
- Migración compatible con agentes existentes; ausencia de campo => `owner_only`.
- Evitar sobrescribir prompts, identidad Nostr, settings de modelo, historial y estado de agentes al migrar.
- Compatibilidad de serialización/deserialización y tolerancia a versiones desconocidas.
- Si hay API/IPC/Tauri commands, validar permisos también en backend; nunca confiar únicamente en el control visual.

## 5. Seguridad — condiciones no negociables

- Verificar la autenticidad de la identidad Nostr con los mecanismos del proyecto antes de autorizar.
- Comparar pubkeys normalizadas; no confiar en display names, perfiles no verificados, texto del mensaje ni campos suministrados por el cliente sin validación.
- Enforcement en el punto de decisión previo al despacho y, si existen varios caminos, en un servicio de autorización central reutilizado por todos.
- **Fail closed:** errores de lectura de ACL, sincronización o identidad no verificada no otorgan acceso.
- Solo el propietario puede cambiar ACL; probar que un colaborador autorizado **no** puede elevar sus privilegios.
- Protección contra replay, duplicados, cambios concurrentes y eventos atrasados conforme al diseño Nostr existente.
- Revocación efectiva sobre nuevos mensajes y trabajos pendientes.
- Sin exposición de secretos en UI, logs, fixtures o commits.
- Sin permisos globales por defecto; no activar `anyone` salvo decisión explícita, justificación y protecciones adicionales.
- Probar aislamiento entre equipos, comunidades, relays y agentes.
- No modificar el funcionamiento de Claude Code, sus credenciales o autenticación; limitar cambios al control de acceso de Buzz.

## 6. Plan de implementación recomendado

### Fase A — Investigación

1. Leer arquitectura, guías de contribución, tests y código del flujo de mensajes.
2. Mapear dónde se filtran actualmente eventos de no propietarios.
3. Buscar UI y políticas existentes y determinar si una feature flag restringe el acceso.
4. Establecer prueba de regresión que reproduzca: propietario activa, Julio no activa.
5. Proponer el mínimo cambio seguro reutilizando infraestructura existente.

**Entregable:** `docs/agent-access-control/analysis.md` con hallazgos, referencias de código y decisiones.

### Fase B — Dominio y enforcement

1. Introducir/extender el tipo de política de acceso y su validación.
2. Implementar `canInvokeAgent(...)` o equivalente idiomático, centralizado y probado.
3. Integrarlo en DM, menciones y demás entradas reales.
4. Proteger actualizaciones de ACL en el backend/IPC/eventos.
5. Implementar persistencia, migración, invalidación y revocación.

**Entregable:** autorización funcional incluso si la UI se manipula o no se utiliza.

### Fase C — Interfaz

1. Pantalla de acceso por agente.
2. Selector de política y gestión de pubkeys/miembros.
3. Estados de guardado, errores, permisos de edición y mensajes explicativos.
4. Accesibilidad y estilo consistentes.

### Fase D — Pruebas y entrega

1. Unitarias de política y normalización.
2. Integración de recepción de eventos, dispatch y ejecución.
3. E2E con dos identidades Nostr distintas y un agente; incluir DM y canal.
4. Tests de revocación, replay, reconexión y migración.
5. Typecheck, lint, build y empaquetado macOS si el entorno lo permite.
6. Documentar instalación del fork, configuración y rollback.

## 7. Matriz mínima de pruebas / criterios de aceptación

| ID | Escenario | Resultado requerido |
|---|---|---|
| AC-01 | Agente nuevo, propietario envía DM | Ejecuta |
| AC-02 | Agente nuevo, Julio envía DM | No ejecuta |
| AC-03 | Propietario habilita allowlist e incorpora pubkey de Julio | Cambio autorizado y persistente |
| AC-04 | Julio envía DM al agente autorizado | Ejecuta una vez |
| AC-05 | Julio menciona al agente en `direccion` con acceso válido al canal | Ejecuta una vez |
| AC-06 | Usuario ajeno envía DM o mención | No ejecuta |
| AC-07 | Julio intenta editar ACL, prompt o configuración administrativa | Denegado |
| AC-08 | Propietario revoca a Julio; Julio envía nuevo DM | No ejecuta |
| AC-09 | Se revoca a Julio con un trabajo pendiente sin iniciar | No se ejecuta tras revalidación |
| AC-10 | Reiniciar Buzz/reconectar relay | ACL persiste y se aplica |
| AC-11 | Agente migrado sin ACL | Sigue en `owner_only` |
| AC-12 | Evento falsificado o firma inválida | No ejecuta |
| AC-13 | Mensaje duplicado/replay | No genera doble ejecución |
| AC-14 | Dos agentes con ACL distintas | Sin contaminación cruzada |
| AC-15 | Dos comunidades/equipos con usuarios similares | Sin autorización cruzada |
| AC-16 | Error de lectura/sync de ACL | Deniega, no concede |
| AC-17 | Cambio de ACL desde cliente no autorizado o API directa | Denegado por backend |
| AC-18 | Mensaje sin mención real en canal | No activa el agente |
| AC-19 | Usuario autorizado solicita herramienta sensible | Sigue sujeto a permisos/aprobaciones de herramientas |
| AC-20 | Activación mediante catch-up/reintento | Misma política y sin bypass |

**Definición de terminado:** no basta con que aparezca una opción en Settings. Debe demostrarse que Julio activa el agente por DM y mención, que un tercero no puede hacerlo, que Julio no puede cambiar permisos, y que la revocación funciona tras reiniciar y reconectar.

## 8. Documentación y entregables obligatorios

Crear o actualizar en el fork:

- `docs/agent-access-control/analysis.md`: arquitectura observada, raíz del problema y referencias reales.
- `docs/agent-access-control/design.md`: modelo de amenazas, política, datos, flujo, migración y decisiones.
- `docs/agent-access-control/user-guide.md`: cómo dar permiso a Julio por su pubkey, usar DM/mención y revocar.
- `docs/agent-access-control/test-plan.md`: matriz ejecutada, comandos, resultados y limitaciones.
- Código, pruebas y cambios de UI necesarios.
- Resumen final con archivos modificados, comandos ejecutados, resultados, riesgos, pasos de instalación en macOS y rollback.

No introducir dependencias nuevas si las existentes resuelven el problema. No cambiar protocolos públicos sin necesidad; si es inevitable, documentar compatibilidad y migración. Mantener los commits pequeños y descriptivos.

## 9. Guía de arranque para el repositorio

Desde el fork ya clonado:

```bash
pwd
git status --short
git branch --show-current
find . -name AGENTS.md -print
rg -n 'getAgentAccessOwnerOnly|update_managed_agent|respond_to|allowlist|owner.only|agent.*permission|agent.*instruction' .
```

Adapta las búsquedas a los nombres reales encontrados. No ejecutes scripts de borrado ni cambies identidades del sistema. Consulta al usuario **solo** si falta una decisión imprescindible que no pueda resolverse de forma segura; en lo demás, continúa autónomamente hasta completar la funcionalidad y las pruebas.

## 10. Formato de reporte de progreso

Al terminar cada fase, informar concisamente:

1. **Hallazgo verificado** (archivo/símbolo/flujo real).
2. **Cambios realizados** (archivos y comportamiento).
3. **Pruebas ejecutadas** (comando + resultado).
4. **Riesgos o bloqueos** (sin ocultar limitaciones).
5. **Siguiente paso**.

**Prioridad máxima:** autorización real, segura y comprobable en el punto de ejecución. La interfaz es secundaria frente a la seguridad y el funcionamiento de DM/menciones.
