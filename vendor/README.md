# Dependencias parcheadas

## wry 0.57.0 (Android)

Copia de `wry` 0.57.0 de crates.io con **un solo cambio**, en
`src/android/main_pipe.rs`: la cola de mensajes hacia el hilo principal de
Android pasa de `bounded(8)` a `unbounded`. (Además, `#![allow(warnings)]` en
`src/lib.rs`: cargo trata las dependencias por ruta como código propio y sus
avisos ensuciaban `cargo clippy`.)

Por qué: al recrear la actividad (cambio de configuración que no se puede
declarar en el manifiesto, p. ej. el tema de colores al cambiar el fondo),
`WryActivity.onDestroy` llama a `Rust.onWebviewDestroy` **en el hilo
principal**, que manda un mensaje a esa cola. La cola solo la vacía el hilo
principal; si en ese momento había 8 mensajes pendientes (eventos y scripts
de Rust en el arranque), el hilo principal esperaba para siempre y Android
mostraba «Onyx no responde». Visto en el emulador (Android 15): la traza del
ANR estaba en `Rust.onWebviewDestroy` dentro de `handleRelaunchActivity`.

Se usa con `[patch.crates-io]` en el `Cargo.toml` de la raíz. Al actualizar
Tauri: si la versión nueva de `wry` ya no usa `bounded(8)` ahí, borrar esta
carpeta y el parche; si no, copiar la nueva versión y repetir el cambio
(`examples/` y los `[[example]]` del Cargo.toml se quitan para que pese
menos).
