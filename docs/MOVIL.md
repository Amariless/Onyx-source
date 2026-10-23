# Onyx en el móvil (Android / iOS)

Onyx es el mismo programa en el móvil (Tauri 2): el núcleo en Rust y la
interfaz React no cambian. Lo que ya está preparado:

- Interfaz adaptable: por debajo de 760 px la barra lateral es un cajón (☰),
  la página usa márgenes estrechos y los objetivos táctiles miden ≥ 40 px.
- `run()` es el punto de entrada móvil (`tauri::mobile_entry_point`).
- Solo escritorio: actualizaciones (`tauri-plugin-updater`) y reinicio
  (`tauri-plugin-process`); en el móvil se actualiza desde la tienda.
- Sin llavero del sistema: el token de GitHub y la clave de la IA van a un
  archivo en los datos privados de la app.
- Git: `git2` compila OpenSSL dentro en Android/iOS (`vendored-openssl`).

## Compilar para Android

Requisitos (una vez): Android Studio con SDK, NDK y Java 17.

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/<versión>"
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
pnpm -C apps/desktop tauri android init     # genera src-tauri/gen/android
pnpm -C apps/desktop tauri android dev      # en un emulador o teléfono conectado
pnpm -C apps/desktop tauri android build --apk
```

## Compilar para iOS (en macOS)

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
pnpm -C apps/desktop tauri ios init
pnpm -C apps/desktop tauri ios dev
```

## Pendiente para una versión móvil publicada

- Elegir carpeta del vault: en Android con almacenamiento de la app (o SAF);
  lo natural en el móvil es **clonar el vault desde GitHub** (ya disponible en
  la pantalla de bienvenida).
- Probar el watcher de archivos y el índice SQLite en un dispositivo real.
