//! Archivos que llegan de fuera (arrastrados desde el explorador o pegados
//! como ruta), «Abrir en la carpeta» y la comprobación de versiones nuevas
//! en GitHub (en Android, además, la descarga de la versión nueva).

use super::{blocking, AppState, CmdResult};
use anyhow::anyhow;
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

/// Lo más grande que se copia al proyecto de una vez.
const MAX_IMPORT: u64 = 1024 * 1024 * 1024;

/// Copia un archivo del equipo (ruta absoluta o `file://…`) a los adjuntos
/// del proyecto, con deduplicación por contenido, como al pegarlo.
#[tauri::command]
pub async fn ingest_path(
    state: State<'_, AppState>,
    src: String,
) -> CmdResult<onyx_assets::IngestResult> {
    let s = state.current()?;
    blocking(move || {
        let path = file_path(&src).ok_or_else(|| anyhow!("no es un archivo: {src}"))?;
        let meta = std::fs::metadata(&path)
            .map_err(|e| anyhow!("no se pudo leer {}: {e}", path.display()))?;
        if !meta.is_file() {
            return Err(anyhow!("solo se pueden adjuntar archivos (no carpetas)"));
        }
        if meta.len() > MAX_IMPORT {
            return Err(anyhow!("el archivo es demasiado grande"));
        }
        let bytes = std::fs::read(&path)?;
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "archivo".into());
        let res = onyx_assets::ingest(&s.vault, &bytes, &name)?;
        s.refresh_files();
        if crate::pdf_text::is_pdf(&res.asset.path) {
            crate::index_pdf_later(&s, &res.asset.path);
        }
        Ok(res)
    })
    .await
}

/// Archivos copiados en el explorador. En Linux, WebKitGTK no deja ver sus
/// rutas al pegar (`text/uri-list` llega vacío y sin archivos), así que se
/// leen del portapapeles del sistema; en el resto, el webview los entrega.
#[tauri::command]
pub async fn clipboard_files(app: tauri::AppHandle) -> CmdResult<Vec<String>> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            // GTK solo se usa desde su hilo
            let clip = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            let uris: Vec<String> = clip.wait_for_uris().iter().map(|u| u.to_string()).collect();
            let _ = tx.send(uris);
        })
        .map_err(|e| anyhow!("{e}"))?;
        blocking(move || {
            rx.recv_timeout(Duration::from_secs(3))
                .map_err(|e| anyhow!("portapapeles: {e}"))
        })
        .await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(vec![])
    }
}

/// Copia texto al portapapeles del sistema. En Linux WebKitGTK solo deja
/// escribir dentro del clic que lo pide, y el código de GitHub se copia
/// después de pedirlo a la red; en el resto lo hace el webview (`unsupported`).
#[tauri::command]
pub async fn copy_text(app: tauri::AppHandle, text: String) -> CmdResult<()> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let clip = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            clip.set_text(&text);
            // que siga ahí aunque Onyx se cierre
            clip.store();
            let _ = tx.send(());
        })
        .map_err(|e| anyhow!("{e}"))?;
        blocking(move || {
            rx.recv_timeout(Duration::from_secs(3))
                .map_err(|e| anyhow!("portapapeles: {e}"))
        })
        .await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, text);
        Err(super::CmdError {
            code: "unsupported".into(),
            message: "el webview copia por su cuenta".into(),
        })
    }
}

/// `file:///home/x/Im%C3%A1genes/a.png` o `/home/x/Imágenes/a.png` → ruta.
fn file_path(src: &str) -> Option<PathBuf> {
    let s = src.trim();
    let raw = if let Some(rest) = s.strip_prefix("file://") {
        // file://host/ruta (casi siempre sin host)
        let rest = rest.strip_prefix("localhost").unwrap_or(rest);
        let decoded = onyx_core::links::percent_decode(rest);
        // Windows: file:///C:/…
        if decoded.len() > 3 && decoded.as_bytes()[0] == b'/' && decoded.as_bytes()[2] == b':' {
            decoded[1..].to_string()
        } else {
            decoded
        }
    } else {
        s.to_string()
    };
    let p = PathBuf::from(raw);
    p.is_absolute().then_some(p)
}

/// Abre el explorador de archivos con `path` (ruta del proyecto) seleccionado.
#[tauri::command]
pub async fn reveal_path(state: State<'_, AppState>, path: String) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        if path.contains("..") {
            return Err(anyhow!("ruta no válida"));
        }
        let abs = if path.is_empty() {
            s.vault.root().to_path_buf()
        } else {
            s.vault.root().join(&path)
        };
        #[cfg(desktop)]
        tauri_plugin_opener::reveal_item_in_dir(&abs).map_err(|e| anyhow!("{e}"))?;
        #[cfg(not(desktop))]
        let _ = abs;
        Ok(())
    })
    .await
}

/// Abre un archivo del proyecto con la app del sistema (un .docx con el
/// procesador de textos, etc.).
#[tauri::command]
pub async fn open_vault_file(state: State<'_, AppState>, path: String) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        if path.is_empty() || path.split(['/', '\\']).any(|p| p == "..") {
            return Err(anyhow!("ruta no válida"));
        }
        let abs = s.vault.root().join(&path);
        #[cfg(desktop)]
        tauri_plugin_opener::open_path(&abs, None::<&str>).map_err(|e| anyhow!("{e}"))?;
        #[cfg(not(desktop))]
        let _ = abs;
        Ok(())
    })
    .await
}

/// Repositorio público donde se publican las builds (Windows, Linux, Android).
pub const RELEASES_REPO: &str = "Amariless/Onyx-releases";

#[derive(Serialize, Clone, Debug)]
pub struct ReleaseInfo {
    /// Versión publicada (sin la `v`)
    pub version: String,
    /// Página de la versión (para descargarla)
    pub url: String,
    /// Descarga directa para este sistema, si la hay
    pub download: Option<String>,
    pub notes: String,
}

/// Última versión publicada en GitHub (para comparar con la instalada).
#[tauri::command]
pub async fn latest_release() -> CmdResult<ReleaseInfo> {
    blocking(latest).await
}

fn latest() -> anyhow::Result<ReleaseInfo> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .user_agent("Onyx-notes")
        .build();
    let v: serde_json::Value = agent
        .get(&format!(
            "https://api.github.com/repos/{RELEASES_REPO}/releases/latest"
        ))
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| anyhow!("no se pudo consultar GitHub: {e}"))?
        .into_json()?;
    let tag = v["tag_name"].as_str().unwrap_or_default();
    let wanted = if cfg!(target_os = "android") {
        ".apk"
    } else if cfg!(windows) {
        "-setup.exe"
    } else {
        ".AppImage"
    };
    let download = v["assets"].as_array().and_then(|a| {
        a.iter()
            .filter_map(|x| x["browser_download_url"].as_str())
            .find(|u| u.ends_with(wanted))
            .map(String::from)
    });
    Ok(ReleaseInfo {
        version: tag.trim_start_matches('v').to_string(),
        url: v["html_url"].as_str().unwrap_or_default().to_string(),
        download,
        notes: v["body"].as_str().unwrap_or_default().to_string(),
    })
}

/// Nombre fijo en la caché de la app: es el que abre `installUpdate` (MainActivity.kt).
#[cfg(target_os = "android")]
const UPDATE_FILE: &str = "onyx-update.apk";
/// Al lado del APK: qué versión es (para saber si ya se instaló).
#[cfg(target_os = "android")]
const UPDATE_VERSION: &str = "onyx-update.version";

/// ¿`a` es una versión más nueva que `b`? (0.2.10 > 0.2.9)
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| -> Vec<u64> {
        v.split(['.', '-'])
            .map(|x| x.parse().unwrap_or(0))
            .collect()
    };
    parts(a) > parts(b)
}

/// Al abrir Onyx: borra lo que dejó una actualización ya instalada.
/// - Windows: el actualizador deja el instalador en `%TEMP%\Onyx-<versión>-updater-…`
///   (la app se cierra para instalar y nadie lo borra).
/// - Android: el APK descargado, una vez instalado (o si lleva días ahí).
/// - Linux: la AppImage se cambia en su sitio y la copia de seguridad se borra
///   sola; no queda nada.
pub fn clean_update_leftovers(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        let prefix = format!("{}-", app.package_info().name);
        if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.starts_with(&prefix) && name.contains("-updater-") && e.path().is_dir() {
                    // si el instalador aún se está cerrando, la próxima vez
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Ok(dir) = app.path().app_cache_dir() else {
            return;
        };
        let _ = std::fs::remove_file(dir.join(format!("{UPDATE_FILE}.part")));
        let apk = dir.join(UPDATE_FILE);
        let Ok(meta) = std::fs::metadata(&apk) else {
            return;
        };
        let pending = std::fs::read_to_string(dir.join(UPDATE_VERSION)).unwrap_or_default();
        let installed = !newer(pending.trim(), &app.package_info().version.to_string());
        let stale = meta
            .modified()
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > Duration::from_secs(2 * 24 * 3600));
        if installed || stale {
            let _ = std::fs::remove_file(&apk);
            let _ = std::fs::remove_file(dir.join(UPDATE_VERSION));
        }
    }
    #[cfg(not(any(windows, target_os = "android")))]
    let _ = app;
}

/// Android: descarga la última versión publicada a la caché de la app. La
/// dirección sale siempre del repositorio oficial. Avisa del progreso (0 a 1).
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn download_update(
    app: tauri::AppHandle,
    on_progress: tauri::ipc::Channel<f64>,
) -> CmdResult<()> {
    use std::io::{Read, Write};
    use tauri::Manager;
    let dir = app.path().app_cache_dir().map_err(anyhow::Error::from)?;
    blocking(move || {
        let release = latest()?;
        let url = release
            .download
            .ok_or_else(|| anyhow!("esta versión no tiene instalador para Android"))?;
        let res = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(30))
            .user_agent("Onyx-notes")
            .build()
            .get(&url)
            .call()
            .map_err(|e| anyhow!("no se pudo descargar la versión nueva: {e}"))?;
        let total: u64 = res
            .header("Content-Length")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        std::fs::create_dir_all(&dir)?;
        let part = dir.join(format!("{UPDATE_FILE}.part"));
        let mut out = std::fs::File::create(&part)?;
        let mut body = res.into_reader();
        let mut buf = vec![0u8; 256 * 1024];
        let mut done = 0u64;
        loop {
            let n = body.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            done += n as u64;
            if total > 0 {
                let _ = on_progress.send(done as f64 / total as f64);
            }
        }
        if total > 0 && done != total {
            return Err(anyhow!("la descarga se cortó a medias: prueba otra vez"));
        }
        out.sync_all()?;
        std::fs::rename(&part, dir.join(UPDATE_FILE))?;
        std::fs::write(dir.join(UPDATE_VERSION), &release.version)?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compara_versiones() {
        assert!(newer("0.3.0", "0.2.0"));
        assert!(newer("0.2.10", "0.2.9"));
        assert!(!newer("0.3.0", "0.3.0"));
        assert!(!newer("", "0.3.0"));
    }

    #[test]
    fn rutas_de_archivos_soltados() {
        assert_eq!(
            file_path("file:///home/a/Im%C3%A1genes/Captura%20de%20pantalla.png"),
            Some(PathBuf::from("/home/a/Imágenes/Captura de pantalla.png"))
        );
        assert_eq!(
            file_path(" /home/a/x.png\n"),
            Some(PathBuf::from("/home/a/x.png"))
        );
        assert_eq!(file_path("relativa/x.png"), None);
    }
}
