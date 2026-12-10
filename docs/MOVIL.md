# Onyx en el móvil (Android)

Onyx es el mismo programa en el móvil (Tauri 2): el núcleo en Rust y la
interfaz React no cambian. Por debajo de 760 px la barra lateral es un cajón
(«Páginas» en la barra de abajo) y los objetivos táctiles miden ≥ 40 px.

## Instalar el APK en el teléfono

El APK está en `dist/Onyx.apk` (arm64, firmado; Android 8.0 o superior). Dos formas:

- **Sin cable**: pásalo al teléfono (Drive, Telegram, USB como archivo…),
  ábrelo y acepta «Instalar apps de origen desconocido» para esa app.
- **Por USB**: activa *Opciones de desarrollador → Depuración USB*, conecta
  el teléfono y ejecuta `scripts/build-android.sh --install` (o
  `adb install -r dist/Onyx.apk`).

Al abrirlo por primera vez:

- **Nuevo proyecto** lo crea en el almacenamiento privado de la app.
- **Clonar desde GitHub** trae un proyecto que ya sincronizas desde el
  ordenador (en el ordenador: barra lateral → *Sincronizar con GitHub*). Pide
  un token personal con permiso `repo` si el repositorio es privado.

## Compilar

Requisitos (ya instalados en este equipo): JDK 17 en `~/.local/opt/jdk-17`,
Android SDK en `~/Android/Sdk` (plataforma 35, build-tools 35, NDK 27) y el
target de Rust `aarch64-linux-android`.

```bash
scripts/build-android.sh            # → dist/Onyx.apk
scripts/build-android.sh --install  # además lo instala por adb
```

La firma sale de `apps/desktop/src-tauri/gen/android/keystore.properties`
(fuera de Git), que apunta a `~/.android/onyx-release.jks`. **Guarda esa
clave**: Android solo deja actualizar la app si la versión nueva está firmada
con la misma.

## Probar en el emulador

```bash
~/Android/Sdk/emulator/emulator -avd onyx35 -port 5570 -no-window -no-audio -gpu swiftshader_indirect &
export ANDROID_SERIAL=emulator-5570   # si hay más emuladores abiertos
adb install -r dist/Onyx.apk
adb shell settings put secure show_ime_with_hard_keyboard 1   # que salga el teclado en pantalla
```

El AVD `onyx35` es Android 15 (x86_64); el APK es solo arm64 y corre con la
traducción de ARM que traen esas imágenes. Capturas: `adb exec-out screencap
-p > captura.png`. La página del WebView se puede inspeccionar por el
protocolo de DevTools: `adb forward tcp:9333
localabstract:webview_devtools_remote_$(adb shell pidof com.onyx.notes)` y
`http://localhost:9333/json`. Atajo: `node scripts/android-eval.mjs
'document.title'` evalúa JavaScript en la página abierta y muestra el
resultado.

## Detalles del móvil

- Actualizar: `tauri-plugin-updater` es solo de escritorio. En Android, la app
  descarga el APK de la última versión (`download_update`, media.rs) y lo
  instala con `PackageInstaller` (`SelfUpdate.kt`). La primera vez Android
  pide confirmarlo; desde entonces Onyx es quien la instaló y, con Android 12
  o más, las versiones nuevas se instalan solas al salir de la app
  (`installOnLeave`, MainActivity.kt).
- Desde fuera de la app: atajos al mantener pulsado el icono
  (`res/xml/shortcuts.xml`), botón «Nueva página» de los ajustes rápidos
  (`NewPageTile.kt`), widget (`QuickWidget.kt`) y «Compartir con Onyx». Todo
  llega a `Launch.kt`, que lo deja para la página (`OnyxAndroid.takeAction()`
  y el evento `onyx-action`); los archivos compartidos se copian antes a la
  caché y de ahí al proyecto.
- El teclado: de borde a borde (Android 15) la ventana ya no encoge sola;
  `MainActivity` la encoge por encima del teclado y le pasa el teclado a cero
  al WebView (`--keyboard` en CSS con su alto). Ver `docs/ANALISIS-MOVIL.md`.
- La actividad declara **todos** los cambios de configuración
  (`configChanges` del manifiesto) para que Android no la recree: al
  recrearla, `wry` podía colgar el hilo principal («Onyx no responde»). Lo
  que no se puede declarar lo cubre el parche de `vendor/wry` (ver
  `vendor/README.md`). El tamaño de letra del sistema lo aplica
  `MainActivity` al WebView (`textZoom`).
- Interfaz propia del móvil: barra de abajo (`MobileNav`), menús como hojas
  desde abajo, buscar a pantalla completa y gestos para el cajón. Análisis y
  pendientes en `docs/ANALISIS-MOVIL.md`.
- Sin llavero del sistema: el token de GitHub y la clave de la IA van a un
  archivo en los datos privados de la app.
- Git: `git2` compila OpenSSL dentro; para HTTPS usa los certificados del
  sistema (`/system/etc/security/cacerts`).
- No hay selector de carpetas: los proyectos viven en el almacenamiento de la
  app (se crean nuevos o se clonan).
- Android 8.0 (API 26) como mínimo: UnRAR (importar `.rar`) usa `lutimes`,
  que llega en esa versión. Su `-lpthread` se satisface con una biblioteca
  vacía que crea `src-tauri/build.rs` (en Android pthread está en la libc).
- UnRAR es C++ y `unrar_sys` no enlaza su biblioteca estándar: `build.rs`
  enlaza `libc++` estática. Sin eso, la 0.2.0 se cerraba al abrirla (Android
  rechazaba la biblioteca nativa por símbolos sin resolver).
  `build-android.sh` comprueba ahora que la biblioteca no necesita nada que
  Android no tenga en la versión mínima, y no deja el APK si falta algo.
- Iconos: `python3 scripts/android-icons.py` (con Pillow) los genera desde
  `src-tauri/icons/icon.png`, con la gema dentro de la zona que Android no
  recorta. `tauri icon` la dejaba tocando los bordes.
