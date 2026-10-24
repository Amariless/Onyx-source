//! Exportar páginas (como «Exportar» de Notion). La app prepara el contenido
//! (Markdown, HTML o el HTML que se imprime como PDF) y aquí se escribe: un
//! archivo suelto o un `.zip` con las subpáginas y sus archivos adjuntos,
//! que se copian del proyecto tal cual.
//!
//! El PDF sale del mismo motor del webview: en Linux, WebKitGTK imprime el
//! HTML a un archivo sin abrir el diálogo de impresión. En el resto de
//! sistemas el comando responde `unsupported` y la app abre el diálogo de
//! imprimir (donde se elige «Guardar como PDF»).

use super::{blocking, AppState, CmdError, CmdResult};
use anyhow::{anyhow, Context, Result};
use serde::Deserialize;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, State};

/// Un archivo del resultado: texto generado o un archivo del proyecto.
#[derive(Deserialize, Debug)]
pub struct ExportEntry {
    /// Ruta dentro del resultado (`Página/imagen.png`)
    pub path: String,
    /// Contenido generado (Markdown, HTML, CSV)
    pub text: Option<String>,
    /// Archivo del proyecto que se copia (ruta relativa al proyecto)
    pub source: Option<String>,
}

/// Escribe la exportación en `out`: un `.zip` con todo o, si es un único
/// archivo, ese archivo.
#[tauri::command]
pub async fn export_save(
    state: State<'_, AppState>,
    entries: Vec<ExportEntry>,
    out: String,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || write_export(s.vault.root(), &entries, Path::new(&out))).await
}

fn write_export(root: &Path, entries: &[ExportEntry], out: &Path) -> Result<()> {
    let is_zip = out
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    if !is_zip {
        let [entry] = entries else {
            return Err(anyhow!(
                "varios archivos solo se pueden exportar en un .zip"
            ));
        };
        let bytes = entry_bytes(root, entry)?;
        std::fs::write(out, bytes)
            .with_context(|| format!("no se pudo escribir {}", out.display()))?;
        return Ok(());
    }
    // primero a un temporal: un fallo a mitad no deja un .zip roto
    let tmp = out.with_extension("zip.part");
    let file = std::fs::File::create(&tmp)
        .with_context(|| format!("no se pudo crear {}", out.display()))?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);
    let mut seen = std::collections::HashSet::new();
    for entry in entries {
        let name = clean_rel(&entry.path)?;
        if !seen.insert(name.clone()) {
            continue;
        }
        let bytes = entry_bytes(root, entry)?;
        zip.start_file(name, opts)?;
        zip.write_all(&bytes)?;
    }
    zip.finish()?;
    std::fs::rename(&tmp, out).with_context(|| format!("no se pudo escribir {}", out.display()))?;
    Ok(())
}

fn entry_bytes(root: &Path, entry: &ExportEntry) -> Result<Vec<u8>> {
    if let Some(text) = &entry.text {
        return Ok(text.as_bytes().to_vec());
    }
    let source = entry
        .source
        .as_deref()
        .ok_or_else(|| anyhow!("entrada sin contenido: {}", entry.path))?;
    let abs = root.join(clean_rel(source)?);
    std::fs::read(&abs).with_context(|| format!("no se pudo leer {source}"))
}

/// Ruta relativa sin `..` ni raíz (con `/` como separador).
fn clean_rel(path: &str) -> Result<String> {
    let p = PathBuf::from(path.replace('\\', "/"));
    let mut parts = Vec::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => parts.push(s.to_string_lossy().to_string()),
            Component::CurDir => {}
            _ => return Err(anyhow!("ruta no válida: {path}")),
        }
    }
    if parts.is_empty() {
        return Err(anyhow!("ruta vacía"));
    }
    Ok(parts.join("/"))
}

/// Imprime `html` a un PDF en `out` (tamaño A4).
#[tauri::command]
pub async fn export_pdf(app: AppHandle, html: String, out: String) -> CmdResult<()> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
        app.run_on_main_thread(move || linux_pdf::print(&html, &out, tx))
            .map_err(|e| CmdError::from(anyhow!("{e}")))?;
        blocking(move || {
            rx.recv_timeout(std::time::Duration::from_secs(180))
                .map_err(|_| anyhow!("el PDF tardó demasiado"))?
                .map_err(|e| anyhow!(e))
        })
        .await
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, html, out);
        Err(CmdError {
            code: "unsupported".into(),
            message: "este sistema imprime el PDF desde el diálogo de impresión".into(),
        })
    }
}

#[cfg(target_os = "linux")]
mod linux_pdf {
    use gtk::prelude::*;
    use std::sync::mpsc::Sender;
    use webkit2gtk::{LoadEvent, PrintOperationExt, SettingsExt, WebViewExt};

    /// En el hilo de GTK: una vista web fuera de pantalla carga el HTML y lo
    /// imprime con la impresora virtual «Imprimir a un archivo».
    pub fn print(html: &str, out: &str, tx: Sender<Result<(), String>>) {
        let Some(printer) = file_printer() else {
            let _ = tx.send(Err(
                "no está la impresora «Imprimir a un archivo» de GTK".into()
            ));
            return;
        };
        let win = gtk::OffscreenWindow::new();
        win.set_default_size(820, 1160);
        let view = webkit2gtk::WebView::new();
        // sin GPU (fuera de pantalla no hay contexto GL) y sin scripts: solo se pinta
        if let Some(settings) = WebViewExt::settings(&view) {
            settings
                .set_hardware_acceleration_policy(webkit2gtk::HardwareAccelerationPolicy::Never);
            settings.set_enable_javascript(false);
        }
        win.add(&view);
        win.show_all();
        let uri = format!("file://{}", super::uri_path(out));
        let started = std::cell::Cell::new(false);
        view.connect_load_changed(move |view, ev| {
            if ev != LoadEvent::Finished || started.replace(true) {
                return;
            }
            let settings = gtk::PrintSettings::new();
            settings.set_printer(&printer);
            settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
            settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&uri));
            let setup = gtk::PageSetup::new();
            setup.set_paper_size(&gtk::PaperSize::new(Some(gtk::PAPER_NAME_A4)));
            setup.set_top_margin(16.0, gtk::Unit::Mm);
            setup.set_bottom_margin(16.0, gtk::Unit::Mm);
            setup.set_left_margin(18.0, gtk::Unit::Mm);
            setup.set_right_margin(18.0, gtk::Unit::Mm);
            let op = webkit2gtk::PrintOperation::new(view);
            op.set_print_settings(&settings);
            op.set_page_setup(&setup);
            let failed = std::rc::Rc::new(std::cell::Cell::new(false));
            {
                let tx = tx.clone();
                let failed = failed.clone();
                op.connect_failed(move |_, e| {
                    failed.set(true);
                    let _ = tx.send(Err(e.to_string()));
                });
            }
            let tx = tx.clone();
            let win = win.clone();
            op.connect_finished(move |_| {
                if !failed.get() {
                    let _ = tx.send(Ok(()));
                }
                // SAFETY: la ventana ya no se usa (la impresión terminó)
                unsafe { win.destroy() };
            });
            op.print();
        });
        view.load_html(html, Some("file:///"));
    }

    /// Impresora «Imprimir a un archivo» (su nombre va traducido): la
    /// virtual que acepta PDF. gtk-rs no la expone (es de gtk-unix-print).
    fn file_printer() -> Option<String> {
        use std::ffi::{c_char, c_void, CStr};
        extern "C" {
            fn gtk_enumerate_printers(
                func: unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32,
                data: *mut c_void,
                destroy: Option<unsafe extern "C" fn(*mut c_void)>,
                wait: i32,
            );
            fn gtk_printer_get_name(printer: *mut c_void) -> *const c_char;
            fn gtk_printer_is_virtual(printer: *mut c_void) -> i32;
            fn gtk_printer_accepts_pdf(printer: *mut c_void) -> i32;
        }
        unsafe extern "C" fn each(p: *mut c_void, data: *mut c_void) -> i32 {
            let found = &mut *(data as *mut Option<String>);
            if found.is_none() && gtk_printer_is_virtual(p) != 0 && gtk_printer_accepts_pdf(p) != 0
            {
                *found = Some(
                    CStr::from_ptr(gtk_printer_get_name(p))
                        .to_string_lossy()
                        .to_string(),
                );
            }
            0
        }
        let mut found: Option<String> = None;
        // SAFETY: `wait = 1` hace que GTK recorra las impresoras antes de volver,
        // así que `found` sigue vivo mientras se llama a `each`.
        unsafe { gtk_enumerate_printers(each, &mut found as *mut _ as *mut c_void, None, 1) };
        found
    }
}

/// Ruta absoluta escrita como en una URI `file://` (espacios y acentos escapados).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn uri_path(path: &str) -> String {
    let mut out = String::new();
    for b in path.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rutas_dentro_del_resultado() {
        assert_eq!(clean_rel("Página/img.png").unwrap(), "Página/img.png");
        assert_eq!(clean_rel("./a\\b.md").unwrap(), "a/b.md");
        assert!(clean_rel("../fuera.md").is_err());
        assert!(clean_rel("/etc/passwd").is_err());
        assert_eq!(
            uri_path("/home/a/Mis notas/Programación.pdf"),
            "/home/a/Mis%20notas/Programaci%C3%B3n.pdf"
        );
    }

    #[test]
    fn exporta_un_zip_con_textos_y_adjuntos() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("foto.png"), b"PNG").unwrap();
        let entries = vec![
            ExportEntry {
                path: "Nota.md".into(),
                text: Some("# Nota".into()),
                source: None,
            },
            ExportEntry {
                path: "Nota/foto.png".into(),
                text: None,
                source: Some("foto.png".into()),
            },
        ];
        let out = dir.path().join("salida.zip");
        write_export(dir.path(), &entries, &out).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        assert_eq!(zip.len(), 2);
        let mut s = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("Nota.md").unwrap(), &mut s).unwrap();
        assert_eq!(s, "# Nota");
        // un solo archivo sin zip
        let single = dir.path().join("Nota.md");
        write_export(dir.path(), &entries[..1], &single).unwrap();
        assert_eq!(std::fs::read_to_string(single).unwrap(), "# Nota");
        assert!(write_export(dir.path(), &entries, &dir.path().join("x.md")).is_err());
    }
}
