# Control de acceso por agente — Guía de uso

Cómo permitir que otra persona envíe instrucciones a uno de tus agentes.

> **Advertencia de seguridad.** Quien pueda instruir a un agente puede pedirle
> todo lo que sus herramientas permitan: leer archivos, ejecutar comandos,
> usar repositorios o integraciones. Autoriza solo a personas de confianza.
> Esta opción no sustituye los permisos de herramientas ni el sandbox.

## Requisitos

- Eres el propietario del agente. La sección no aparece en agentes de otras
  personas.
- El agente se ejecuta en tu dispositivo (agente local). Los agentes alojados
  no admiten esta opción.
- Tienes la clave pública Nostr del colaborador (`npub…` o hex de 64
  caracteres), o es miembro de una comunidad que compartes.

## Dar acceso a un colaborador

1. Abre la página del agente y entra en sus ajustes.
2. Busca **Who can send instructions**.
3. Elige **People I choose**.
4. Busca al colaborador (p. ej., Julio) por nombre, o pega su `npub` o su
   clave hex.
5. Comprueba la clave abreviada que aparece en la lista.
6. Pulsa **Save**.

El cambio se aplica en cuanto se guarda, en el dispositivo donde se ejecuta
el agente.

## Cómo lo usa el colaborador

- **DM**: abre un mensaje directo uno a uno con el agente y escribe la
  instrucción.
- **Mención en canal**: menciona al agente desde el selector **@** en un canal
  del que el agente es miembro.

Escribir el nombre del agente sin usar el selector, citarlo o reenviar un
mensaje no lo activa.

## Qué no puede hacer el colaborador

- Cambiar instrucciones, modelo, esfuerzo u otros ajustes del agente.
- Ver o editar la lista de personas autorizadas.
- Hacer que sus workflows actúen en nombre del agente.
- Saltarse los permisos de herramientas o las aprobaciones.

## Revocar el acceso

1. Abre **Who can send instructions** en los ajustes del agente.
2. Quita a la persona de la lista, o elige **Only me**.
3. Pulsa **Save**.

Los mensajes nuevos de esa persona dejan de activar el agente, y el trabajo
suyo que aún esperaba en cola no se inicia.

## Solución de problemas

Si un colaborador autorizado no consigue activar el agente:

1. **¿La mención es real?** Debe hacerse con el selector **@**, y el agente
   debe ser miembro de la conversación. En un DM, debe ser uno a uno.
2. **¿La clave es correcta?** Compara la clave abreviada de la lista con la
   del perfil del colaborador. Un nombre parecido no basta.
3. **¿Está abierta tu app?** Un agente local solo responde mientras la app de
   escritorio de su propietario está abierta y conectada. Un avatar gris
   indica que no se está ejecutando.
4. **¿Es el dispositivo correcto?** La lista se guarda en cada dispositivo y no
   se sincroniza. Configúrala en el dispositivo que ejecuta el agente.
5. **¿Falla el harness?** Revisa la pestaña **Activity** del agente y la
   configuración en **Harness defaults**.
