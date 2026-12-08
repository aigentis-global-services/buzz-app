# Control de acceso por agente — Guía de uso

Cómo permitir que otras personas le pidan trabajo a uno de tus agentes.

> **Advertencia.** Las instrucciones del agente son visibles para quienes
> autorices. No pongas secretos, rutas internas ni datos de clientes en las
> instrucciones.

## Qué puede hacer quien autorices

Cada pedido de una persona autorizada corre en una conversación restringida
aparte, nunca en la tuya. En ella el agente solo puede leer y responder en el
canal o DM donde se lo pidieron. No puede ejecutar comandos, leer ni escribir
archivos, usar su memoria, ver otros canales ni cambiar sus ajustes,
instrucciones, modelo o esta lista.

## Requisitos

- Eres el propietario del agente y se ejecuta en tu dispositivo. Los agentes
  alojados y los de otras personas no muestran esta opción.
- El agente es de tipo **Claude Code**. Los demás tipos (Codex, Goose, Pi y
  harness de plugins) solo atienden a su propietario; la pestaña lo indica.

## Elegir quién puede pedir trabajo

1. Abre la página del agente y entra en la pestaña **Access**.
2. En **Who can send instructions**, elige:
   - **Only me**: solo tú (predeterminado).
   - **Me and people I choose**: busca a cada persona por nombre o pega su
     `npub` o clave hex. Puede pedirle trabajo en cualquier canal o DM donde
     mencione al agente.
   - **Members of channels I choose**: elige canales de los que el agente es
     miembro. Quien escriba en esos canales puede pedirle trabajo solo ahí.
3. Opcional: activa **Answer DMs from anyone** para que cualquiera pueda
   pedirle trabajo por DM. Úsalo con cuidado: cualquiera que pueda escribirle
   al agente podrá hacerlo.
4. Pulsa **Save**. El cambio se aplica al guardar.

## Cómo lo usa la persona autorizada

- **DM**: un mensaje directo uno a uno con el agente.
- **Mención en canal**: menciona al agente con el selector **@** en un canal
  del que el agente es miembro.

Escribir el nombre sin el selector, citarlo o reenviar un mensaje no lo
activa. Cada persona puede tener como máximo 3 pedidos en espera; los demás se
descartan.

## Revocar el acceso

Quita a la persona o el canal de la lista, o elige **Only me**, y pulsa
**Save**. Los mensajes nuevos dejan de activar el agente y los pedidos que
aún esperaban en cola no se inician.

## Registro de accesos

Cada decisión (aceptada o rechazada) queda en `agent-access.log`, sin el
contenido de los mensajes. En macOS está en
`~/Library/Logs/<identificador de la app>/agent-access.log`.

## Solución de problemas

1. **¿La mención es real?** Debe hacerse con el selector **@**, en una
   conversación donde el agente es miembro.
2. **¿El canal es el correcto?** En modo canales, el pedido debe hacerse
   dentro de un canal de la lista.
3. **¿La clave es correcta?** Compara la clave abreviada de la lista con la
   del perfil de la persona.
4. **¿El tipo de agente lo admite?** Solo Claude Code atiende a personas
   autorizadas. El registro muestra `runtime_unsupported` en los demás.
5. **¿Está abierta tu app y es el dispositivo correcto?** La lista se guarda
   en cada dispositivo y no se sincroniza.
