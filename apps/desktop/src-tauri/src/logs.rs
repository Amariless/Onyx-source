//! Registro de errores en un archivo. En Windows la app no tiene consola: sin
//! esto, los avisos internos (un índice que se rehace, un proyecto que no se
//! reabre, un fallo de la interfaz) se perderían. Se guarda en la carpeta de
//! registros del sistema (`onyx.log`, con una copia anterior como mucho) y se
//! abre desde *Ajustes › Acerca de*.

use super::{blocking, CmdResult};
use anyhow::anyhow;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

/// Lo más que ocupa el registro antes de empezar uno nuevo.
const MAX_LOG: u128 = 2 * 1024 * 1024;

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir {
                file_name: Some("onyx".into()),
            }),
        ])
        .level(log::LevelFilter::Info)
        // las dependencias, solo si algo va mal
        .level_for("tao", log::LevelFilter::Warn)
        .level_for("wry", log::LevelFilter::Warn)
        .level_for("ureq", log::LevelFilter::Warn)
        .level_for("rustls", log::LevelFilter::Warn)
        .max_file_size(MAX_LOG)
        .rotation_strategy(RotationStrategy::KeepOne)
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .build()
}

/// Al arrancar: versión y sistema (lo primero que hace falta al leer un
/// registro), y los pánicos de Rust también van al archivo.
pub fn start(app: &AppHandle) {
    log::info!(
        "Onyx {} en {} {}",
        app.package_info().version,
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("pánico: {info}");
        prev(info);
    }));
}

/// Un error de la interfaz (excepciones sin capturar, la pantalla de error).
#[tauri::command]
pub fn client_log(level: String, message: String) {
    let message: String = message.chars().take(4000).collect();
    match level.as_str() {
        "error" => log::error!(target: "interfaz", "{message}"),
        "warn" => log::warn!(target: "interfaz", "{message}"),
        _ => log::info!(target: "interfaz", "{message}"),
    }
}

/// Abre la carpeta de los registros en el explorador.
#[tauri::command]
pub async fn open_logs(app: AppHandle) -> CmdResult<()> {
    blocking(move || {
        let dir = app.path().app_log_dir().map_err(|e| anyhow!("{e}"))?;
        std::fs::create_dir_all(&dir)?;
        #[cfg(desktop)]
        tauri_plugin_opener::open_path(&dir, None::<&str>).map_err(|e| anyhow!("{e}"))?;
        Ok(())
    })
    .await
}
