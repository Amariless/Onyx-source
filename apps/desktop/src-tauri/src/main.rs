// Evita la consola extra en release en Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    linux_webkit_workarounds();
    onyx_desktop_lib::run()
}

/// WebKitGTK con drivers NVIDIA en Wayland cierra la ventana al arrancar
/// ("Error 71 (Error de protocolo) dispatching to Wayland display"). Desactivar
/// el renderizador DMA-BUF lo evita. Solo se aplica si el usuario no lo fijó.
/// Debe ejecutarse antes de crear cualquier hilo.
fn linux_webkit_workarounds() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
        && std::path::Path::new("/proc/driver/nvidia/version").exists()
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}
