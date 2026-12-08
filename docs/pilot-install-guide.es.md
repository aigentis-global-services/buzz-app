# Guía de instalación del piloto interno de Colmenis (macOS)

Esta guía es para las personas del equipo que prueban la app de escritorio de
Colmenis en Mac contra el ambiente de desarrollo (dev). Son builds de prueba:
no están firmados ni notarizados por Apple y no se actualizan solos.

> **Importante**
> - Descarga la app solo desde la página de este pre-release en GitHub, la que
>   te compartió el equipo. No necesitas cuenta de GitHub.
> - Esta versión se conecta a **dev**: no uses información real de clientes.
> - Cada versión nueva se instala a mano encima de la anterior. Tus datos y tu
>   sesión se conservan.
> - Por ahora el piloto es solo para Mac. La versión de Windows llega después.
> - La app del piloto se llama **Colmenis Pilot**. Se instala junto a Colmenis,
>   sin reemplazarla, y guarda aparte sus datos, su sesión y sus llaves.

## 1. Elige el archivo correcto

En la sección **Assets** del pre-release:

| Tu Mac | Archivo |
| --- | --- |
| Chip Apple (M1, M2, M3, M4…) | `Colmenis-dev_<versión>_macos-aarch64.app.zip` |
| Procesador Intel | `Colmenis-dev_<versión>_macos-x64.app.zip` |

¿No sabes qué Mac tienes? Menú  → **Acerca de esta Mac**. Si dice
**Chip Apple M…**, usa `aarch64`; si dice **Procesador Intel**, usa `x64`.

### Verifica el archivo (recomendado)

La huella SHA-256 de cada archivo está en la tabla **Checksums (SHA-256)** de
esta página y en el archivo `SHA256SUMS`. Calcula la de tu descarga en
**Terminal** y compárala; deben ser idénticas:

```sh
shasum -a 256 ~/Downloads/Colmenis-dev_*.app.zip
```

Si no coinciden, no instales, borra el archivo y avísanos.

## 2. Instalar

1. Abre el `.zip` descargado (doble clic). Aparece la app **Colmenis Pilot**.
2. Arrástrala a la carpeta **Aplicaciones**. Si ya tenías una versión anterior
   del piloto, elige **Reemplazar**.
3. La primera vez, macOS bloquea la app porque no está notarizada. Ábrela de
   una de estas dos formas, según tu versión de macOS:
   - **macOS 14 (Sonoma) o anterior:** en **Aplicaciones**, haz **clic
     derecho** (o Control + clic) sobre la app → **Abrir**, y en el aviso
     pulsa **Abrir** otra vez.
   - **macOS 15 (Sequoia) o posterior:** abre la app con doble clic y pulsa
     **Aceptar** en el aviso (no la muevas a la papelera). Ve a
     **Ajustes del Sistema → Privacidad y seguridad**, baja hasta
     **Seguridad** y pulsa **Abrir de todos modos**. Confirma con tu contraseña
     o Touch ID y vuelve a pulsar **Abrir**.
4. Desde ahí la app abre normal con doble clic.

Si macOS dice que la app **"está dañada y no se puede abrir"**, es el bloqueo de
cuarentena de los archivos descargados, no un daño real. En Terminal ejecuta:

```sh
xattr -dr com.apple.quarantine "/Applications/Colmenis Pilot.app"
```

Luego ábrela otra vez.

Al entrar a tu primer huddle, macOS pide permiso de **micrófono**: acéptalo. Si
lo negaste, actívalo en **Ajustes del Sistema → Privacidad y seguridad →
Micrófono**.

## 3. Iniciar sesión

1. Abre **Colmenis Pilot** y pulsa **Sign in with Colmenis**.
2. Se abre tu navegador en la página de inicio de sesión de Colmenis (dev).
   Entra con tu usuario (por ejemplo, `nombre.apellido`) y la contraseña
   temporal que te dieron; la primera vez te pide cambiarla. No es tu cuenta de
   producción.
3. Cuando el navegador lo indique, vuelve a la app: ya tienes sesión.
4. Agrega la dirección de la comunidad que te mandaron (en la app,
   **Join a community**) y entra a sus canales.

**Respaldo de tu llave.** Al iniciar sesión, la app respalda automáticamente tu
llave en Colmenis (dev); no tienes que hacer nada. Gracias a eso, si instalas la
app en otra Mac e inicias sesión con la misma cuenta, recuperas tu identidad.
Para recuperarla, la app te pide iniciar sesión de nuevo como confirmación.

## 4. Qué probar

- Enviar y recibir mensajes en un canal y en un mensaje directo.
- Iniciar un huddle (llamada de voz) y unirte a uno.
- Cerrar y volver a abrir la app: tu sesión y tus mensajes siguen ahí.
- Opcional: instalar en una segunda Mac con la misma cuenta y comprobar que
  recuperas tu identidad.

## 5. Reportar un problema

Reporta cada problema por separado a la persona del equipo que te invitó al
piloto. Incluye:

1. **Qué hacías** y **qué esperabas** que pasara.
2. **Qué pasó** en realidad (texto exacto del error, si hubo).
3. **Pasos para repetirlo**, si los conoces.
4. **Equipo**: modelo de Mac, versión de macOS y el nombre del archivo que
   instalaste (incluye la versión, por ejemplo `Colmenis-dev_0.1.0_…`).
5. **Captura de pantalla** o video corto, si ayuda.
6. **Registros** de la app, si te los pedimos. La app no guarda un archivo de
   registro por su cuenta; para capturarlo:
   1. Cierra **Colmenis Pilot** (menú **Colmenis Pilot → Salir**).
   2. Abre **Terminal** y ejecuta:

      ```sh
      "/Applications/Colmenis Pilot.app/Contents/MacOS/Colmenis" 2>&1 | tee ~/Desktop/colmenis-pilot.log
      ```

   3. Repite lo que falló, cierra la app y envía el archivo
      `colmenis-pilot.log` de tu Escritorio. Antes de enviarlo, revisa que no
      incluya datos que no quieras compartir.

No compartas contraseñas ni códigos de recuperación en los reportes.

> **Si te pedimos usar la terminal:** la app trae una herramienta de línea de
> comandos (`buzzodz`). Úsala solo con la opción `--home` que te indiquemos;
> sin ella abre la carpeta de plugins de Colmenis, no la del piloto.

## 6. Desinstalar

Arrastra **Colmenis Pilot** de **Aplicaciones** a la papelera.
