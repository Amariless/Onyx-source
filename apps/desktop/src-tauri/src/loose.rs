//! Archivos `.md` sueltos: los que se abren con Onyx (doble clic, «Abrir con»,
//! `onyx nota.md`, arrastrarlos a la ventana) sin que su carpeta sea un
//! proyecto.
//!
//! Se abre solo ese archivo: su carpeta no se lista, no se indexa y junto a él
//! no se crea nada (ni `.onyx`, ni configuración, ni copias; al guardar, un
//! `.onyx-tmp` dura lo que tarda el cambio de nombre, como en los proyectos).
//! Si hay un proyecto abierto, sigue abierto. Si el archivo es de ese
//! proyecto, se abre dentro de él.
//!
//! Permisos: la interfaz solo puede abrir rutas que llegaron por una acción
//! del usuario (los argumentos del programa, un archivo soltado en la ventana,
//! el diálogo de abrir), nunca una ruta inventada por ella. De ese archivo, el
//! protocolo `onyx://` entrega solo las imágenes, audios, vídeos y PDF que la
//! propia nota enlaza y que están en su carpeta o más abajo: ni el resto de la
//! carpeta ni nada de fuera (`../`, rutas absolutas).
//!
//! Lo que Onyx no entiende se respeta: el frontmatter se guarda tal cual
//! estaba en disco (el editor solo ve el cuerpo), la marca BOM y los finales
//! de línea CRLF se conservan, y abrir y cerrar sin editar no escribe nada.

use crate::watch::{self as quiet, QuietWatcher};
use crate::{changes_content, AppState, CmdError, CmdResult};
use notify::RecursiveMode;
use onyx_core::{facts, frontmatter_len, links::resolve_markdown};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

/// Más grande que esto no se abre en el editor de páginas: medido, 1 MB tarda
/// unos 4 s en abrirse (casi todo en analizar el Markdown) y 2,5 MB deja la
/// ventana sin responder más de 10 s (y casi 2 GB de memoria). Por encima se
/// enseña entero como texto, sin editar.
const EDITOR_MAX: u64 = 2 * 1024 * 1024;
/// Ni como texto: más que esto no cabe con holgura en la memoria del webview.
const TEXT_MAX: u64 = 64 * 1024 * 1024;

/// Extensiones que se abren como archivo suelto.
pub fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// Lo que la nota puede enseñar de su carpeta (y el visor de PDF abrir).
fn is_media(path: &Path) -> bool {
    const EXTS: &[&str] = &[
        "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "mp3", "wav", "ogg",
        "oga", "m4a", "flac", "aac", "opus", "mp4", "webm", "ogv", "mov", "m4v", "pdf",
    ];
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Un archivo suelto (o el aviso de abrirlo dentro del proyecto abierto).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct LooseTarget {
    /// Identificador para los demás comandos (`None`: es del proyecto abierto)
    pub id: Option<u32>,
    /// Ruta dentro del proyecto abierto, si es suyo
    pub vault_rel: Option<String>,
    /// Nombre del archivo
    pub name: String,
    /// Ruta completa (para enseñarla)
    pub path: String,
}

/// Contenido de un archivo suelto para el editor.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct LooseDoc {
    /// Cuerpo, sin frontmatter y con finales de línea `\n`
    pub body: String,
    /// Tiene frontmatter (se conserva tal cual, sin editarlo aquí)
    pub frontmatter: bool,
    /// No se puede escribir (permisos)
    pub readonly: bool,
    /// Huella de lo que hay en disco: guardar comprueba que no cambió
    pub hash: String,
    /// Demasiado grande para el editor: `body` es el archivo entero (con su
    /// frontmatter) y se enseña como texto, sin editar
    pub large: bool,
}

/// Aviso de que el archivo cambió fuera de Onyx (o se borró).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct LooseChanged {
    pub id: u32,
    /// Ya no existe
    pub gone: bool,
}

struct LooseFile {
    /// Ruta real (sin enlaces simbólicos)
    path: PathBuf,
    /// Huella de lo último leído o escrito por Onyx (lo demás vino de fuera)
    hash: Option<blake3::Hash>,
    /// Lo que la nota enlaza y `onyx://` puede servir
    media: HashSet<PathBuf>,
    /// Se leyó como texto (demasiado grande): no se escribe encima
    large: bool,
    _watch: Option<QuietWatcher>,
}

#[derive(Default)]
struct Inner {
    next: u32,
    files: HashMap<u32, LooseFile>,
    /// Rutas que llegaron por una acción del usuario y aún no se abrieron
    offered: HashSet<PathBuf>,
    /// Pedidas al arrancar o desde otra instancia: la interfaz las recoge
    pending: Vec<PathBuf>,
}

#[derive(Default)]
pub struct LooseState {
    inner: Mutex<Inner>,
}

fn err(code: &str, message: impl Into<String>) -> CmdError {
    CmdError {
        code: code.into(),
        message: message.into(),
    }
}

/// Rutas de `.md` en unos argumentos de programa (`nota.md`, rutas con
/// espacios y acentos, `file://` con `%20`), relativas a `cwd`.
#[cfg_attr(mobile, allow(dead_code))] // en Android no llegan por argumentos
pub fn paths_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for arg in args {
        if arg.starts_with('-') {
            continue;
        }
        let path = match arg.strip_prefix("file://") {
            // file:///home/… o file://localhost/home/…
            Some(rest) => {
                let rest = rest.strip_prefix("localhost").unwrap_or(rest);
                let decoded = percent_encoding::percent_decode_str(rest).decode_utf8_lossy();
                // Windows: file:///C:/…
                let decoded =
                    if decoded.starts_with('/') && decoded.as_bytes().get(2) == Some(&b':') {
                        decoded[1..].to_string()
                    } else {
                        decoded.to_string()
                    };
                PathBuf::from(decoded)
            }
            None => PathBuf::from(&arg),
        };
        let path = if path.is_absolute() {
            path
        } else {
            cwd.join(path)
        };
        if !is_markdown(&path) || !path.is_file() {
            continue;
        }
        if let Ok(real) = path.canonicalize() {
            if !out.contains(&real) {
                out.push(real);
            }
        }
    }
    out
}

/// Carpeta desde la que se lanzó Onyx (para rutas relativas como
/// `onyx nota.md`). Dentro de un AppImage el programa arranca en su propia
/// carpeta: la de verdad llega en `OWD` (o en `PWD`, si se extrajo).
#[cfg_attr(mobile, allow(dead_code))] // en Android no llegan por argumentos
pub fn launch_dir() -> PathBuf {
    if std::env::var_os("APPDIR").is_some() {
        for var in ["OWD", "PWD"] {
            if let Some(d) = std::env::var_os(var).map(PathBuf::from) {
                if d.is_absolute() && d.is_dir() {
                    return d;
                }
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"))
}

impl LooseState {
    /// Archivos pedidos al arrancar o por otra instancia: los recoge la interfaz.
    #[cfg_attr(mobile, allow(dead_code))] // en Android no llegan por argumentos
    pub fn push_pending(&self, paths: Vec<PathBuf>) -> bool {
        let mut inner = self.inner.lock();
        let any = !paths.is_empty();
        for p in paths {
            if !inner.pending.contains(&p) {
                inner.pending.push(p);
            }
        }
        any
    }

    /// Archivos soltados en la ventana: se podrán abrir si la interfaz lo pide.
    pub fn offer(&self, paths: &[PathBuf]) {
        let mut inner = self.inner.lock();
        for p in paths {
            if is_markdown(p) {
                if let Ok(real) = p.canonicalize() {
                    inner.offered.insert(real);
                }
            }
        }
    }

    /// Carpeta del archivo y lo que `onyx://` puede servir de ella.
    pub fn media_scope(&self, id: u32) -> Option<(PathBuf, HashSet<PathBuf>)> {
        let inner = self.inner.lock();
        let f = inner.files.get(&id)?;
        Some((f.path.parent()?.to_path_buf(), f.media.clone()))
    }

    fn path_of(&self, id: u32) -> CmdResult<PathBuf> {
        self.inner
            .lock()
            .files
            .get(&id)
            .map(|f| f.path.clone())
            .ok_or_else(|| err("not_found", "ese archivo ya no está abierto"))
    }
}

/// Abre (o devuelve, si ya lo estaba) un archivo con permiso del usuario.
fn register(app: &AppHandle, state: &AppState, path: PathBuf) -> LooseTarget {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    // Windows: sin el prefijo `\\?\` que añade canonicalize
    let shown = path
        .display()
        .to_string()
        .trim_start_matches(r"\\?\")
        .to_string();
    // del proyecto abierto: se abre dentro de él (con sus enlaces y búsqueda)
    if let Some(session) = state.session.read().clone() {
        if let Ok(root) = session.vault.root().canonicalize() {
            if let Ok(rel) = path.strip_prefix(&root) {
                let rel = rel.to_string_lossy().replace('\\', "/");
                if !onyx_core::is_hidden_rel(&rel) {
                    return LooseTarget {
                        id: None,
                        vault_rel: Some(rel),
                        name,
                        path: shown,
                    };
                }
            }
        }
    }
    let mut inner = state.loose.inner.lock();
    if let Some((id, _)) = inner.files.iter().find(|(_, f)| f.path == path) {
        return LooseTarget {
            id: Some(*id),
            vault_rel: None,
            name,
            path: shown,
        };
    }
    inner.next += 1;
    let id = inner.next;
    let watch = watch(app.clone(), id, &path)
        .map_err(|e| log::warn!("no se vigilan los cambios de {}: {e:#}", path.display()))
        .ok();
    inner.files.insert(
        id,
        LooseFile {
            path,
            hash: None,
            media: HashSet::new(),
            large: false,
            _watch: watch,
        },
    );
    LooseTarget {
        id: Some(id),
        vault_rel: None,
        name,
        path: shown,
    }
}

/// Vigila solo ese archivo (su carpeta sin entrar en subcarpetas: así se ve
/// también cuando otro programa lo sustituye al guardar).
fn watch(app: AppHandle, id: u32, path: &Path) -> anyhow::Result<QuietWatcher> {
    let dir = path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("sin carpeta"))?;
    let target = path.to_path_buf();
    let watcher = quiet::watch(
        dir,
        RecursiveMode::NonRecursive,
        Duration::from_millis(300),
        "onyx-suelto",
        move |res| {
            let Ok(events) = res else { return };
            let touched = events
                .iter()
                .filter(|e| changes_content(&e.kind))
                .any(|e| e.paths.iter().any(|p| p == &target));
            if !touched {
                return;
            }
            let state = app.state::<AppState>();
            let known = match state.loose.inner.lock().files.get(&id) {
                Some(f) => f.hash,
                None => return,
            };
            let now = fs::read(&target).ok().map(|b| blake3::hash(&b));
            if now.is_some() && now == known {
                return; // lo escribió Onyx
            }
            let _ = app.emit(
                "loose-changed",
                LooseChanged {
                    id,
                    gone: now.is_none(),
                },
            );
        },
    )?;
    Ok(watcher)
}

/// Lo que enlaza la nota y puede enseñarse: medios de su carpeta o más abajo.
fn linked_media(path: &Path, body: &str) -> HashSet<PathBuf> {
    let mut out = HashSet::new();
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
        return out;
    };
    let Ok(dir) = dir.canonicalize() else {
        return out;
    };
    let name = name.to_string_lossy();
    let facts = facts::extract(body, &serde_json::Value::Null);
    for link in facts.links {
        let rel = if link.kind == "wiki" || link.kind == "embed" {
            // `![[foto.png]]`: sin proyecto, el nombre se busca junto a la nota
            Some(link.target.clone())
        } else {
            resolve_markdown(&name, &link.target, |p| dir.join(p).is_file())
        };
        let Some(rel) = rel.filter(|r| !r.is_empty()) else {
            continue;
        };
        if Path::new(&rel).is_absolute() {
            continue;
        }
        let Ok(real) = dir.join(&rel).canonicalize() else {
            continue;
        };
        if real.starts_with(&dir) && real.is_file() && is_media(&real) {
            out.insert(real);
        }
    }
    out
}

fn is_readonly(path: &Path) -> bool {
    let meta_ro = fs::metadata(path)
        .map(|m| m.permissions().readonly())
        .unwrap_or(true);
    // abrir para añadir no cambia nada pero dice si se podría escribir (ACL, dueño…)
    meta_ro || fs::OpenOptions::new().append(true).open(path).is_err()
}

/// Separa lo que el editor no toca: BOM y frontmatter.
fn split(raw: &str) -> (&str, &str) {
    let bom = if raw.starts_with('\u{feff}') { 3 } else { 0 };
    let len = frontmatter_len(raw).max(bom);
    raw.split_at(len)
}

fn read_doc(path: &Path) -> CmdResult<(LooseDoc, blake3::Hash, String)> {
    let meta = fs::metadata(path).map_err(|_| err("loose_missing", path.display().to_string()))?;
    if meta.len() > TEXT_MAX {
        return Err(err(
            "loose_too_big",
            format!("{:.1} MB", meta.len() as f64 / (1024.0 * 1024.0)),
        ));
    }
    let bytes = fs::read(path).map_err(|e| err("io", format!("{e}")))?;
    let hash = blake3::hash(&bytes);
    let raw =
        String::from_utf8(bytes).map_err(|_| err("loose_not_text", path.display().to_string()))?;
    let large = meta.len() > EDITOR_MAX;
    let (head, body) = split(&raw);
    let frontmatter = head.trim_start_matches('\u{feff}').starts_with("---");
    // como texto se enseña todo, frontmatter incluido
    let body = if large {
        raw.trim_start_matches('\u{feff}')
    } else {
        body
    }
    .replace("\r\n", "\n");
    Ok((
        LooseDoc {
            frontmatter,
            readonly: is_readonly(path),
            hash: hash.to_hex().to_string(),
            body: body.clone(),
            large,
        },
        hash,
        body,
    ))
}

/// Escribe conservando permisos: primero a un temporal y luego cambio de
/// nombre (un corte no deja el archivo a medias); solo si la carpeta no deja
/// crear el temporal, directamente sobre el archivo. Cualquier otro fallo
/// (disco lleno…) deja el archivo como estaba.
fn write_preserving(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let meta = fs::metadata(path).ok();
    let tmp = onyx_core::tmp_path(path);
    match fs::File::create(&tmp) {
        Ok(mut f) => {
            let written = (|| {
                f.write_all(bytes)?;
                if let Some(m) = &meta {
                    fs::set_permissions(&tmp, m.permissions())?;
                }
                f.sync_all()
            })();
            drop(f);
            let renamed = written.map(|_| fs::rename(&tmp, path));
            match renamed {
                Ok(Ok(())) => return Ok(()),
                // escrito entero pero no se pudo cambiar el nombre (en
                // Windows, otro programa lo tiene abierto): cabe, así que
                // se escribe encima
                Ok(Err(_)) => {
                    let _ = fs::remove_file(&tmp);
                }
                Err(e) => {
                    let _ = fs::remove_file(&tmp);
                    return Err(e);
                }
            }
        }
        Err(e) if e.kind() != std::io::ErrorKind::PermissionDenied => return Err(e),
        Err(_) => {}
    }
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    f.write_all(bytes)?;
    f.sync_all()
}

/// El texto que se escribiría: lo que el editor no ve, tal cual estaba.
fn compose(previous: Option<&str>, body: &str) -> String {
    let (head, old_body) = previous.map(split).unwrap_or(("", ""));
    let crlf = old_body.contains("\r\n") || (old_body.is_empty() && head.contains("\r\n"));
    let body = if crlf {
        body.replace('\n', "\r\n")
    } else {
        body.to_string()
    };
    format!("{head}{body}")
}

// ── comandos ───────────────────────────────────────────────────────────────

/// Los archivos pedidos al arrancar (o desde otra ventana) aún sin abrir.
#[tauri::command]
pub fn loose_pending(app: AppHandle, state: State<'_, AppState>) -> Vec<LooseTarget> {
    let pending = std::mem::take(&mut state.loose.inner.lock().pending);
    pending
        .into_iter()
        .map(|p| register(&app, &state, p))
        .collect()
}

/// Abre archivos soltados en la ventana (solo los que soltó el usuario).
#[tauri::command]
pub fn loose_open_dropped(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Vec<LooseTarget> {
    let allowed: Vec<PathBuf> = {
        let mut inner = state.loose.inner.lock();
        paths
            .iter()
            .filter_map(|p| PathBuf::from(p).canonicalize().ok())
            .filter(|p| inner.offered.remove(p))
            .collect()
    };
    allowed
        .into_iter()
        .map(|p| register(&app, &state, p))
        .collect()
}

/// Elige archivos `.md` con el diálogo del sistema y los abre.
#[cfg(desktop)]
#[tauri::command]
pub async fn loose_pick(app: AppHandle) -> CmdResult<Vec<LooseTarget>> {
    use tauri_plugin_dialog::DialogExt;
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown"])
            .blocking_pick_files()
    })
    .await
    .map_err(|e| err("io", e.to_string()))?
    .unwrap_or_default();
    let paths: Vec<PathBuf> = picked
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .filter(|p| is_markdown(p))
        .filter_map(|p| p.canonicalize().ok())
        .collect();
    let state = app.state::<AppState>();
    Ok(paths
        .into_iter()
        .map(|p| register(&app, &state, p))
        .collect())
}

/// Enseña el archivo en su carpeta (para abrirlo con otro programa).
#[cfg(desktop)]
#[tauri::command]
pub fn loose_reveal(state: State<'_, AppState>, id: u32) -> CmdResult<()> {
    let path = state.loose.path_of(id)?;
    tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| err("io", e.to_string()))
}

#[tauri::command]
pub async fn loose_read(state: State<'_, AppState>, id: u32) -> CmdResult<LooseDoc> {
    let path = state.loose.path_of(id)?;
    let read = path.clone();
    let (doc, hash, body) = tauri::async_runtime::spawn_blocking(move || read_doc(&read))
        .await
        .map_err(|e| err("io", e.to_string()))??;
    // como texto no se enseña ningún medio: no se abre la puerta a ninguno
    let media = if doc.large {
        HashSet::new()
    } else {
        linked_media(&path, &body)
    };
    if let Some(f) = state.loose.inner.lock().files.get_mut(&id) {
        f.hash = Some(hash);
        f.media = media;
        f.large = doc.large;
    }
    Ok(doc)
}

/// Guarda el cuerpo. Con `base`, solo si el disco sigue como se leyó (si
/// no: `loose_changed` o `loose_missing`); sin él, escribe igualmente.
#[tauri::command]
pub async fn loose_write(
    state: State<'_, AppState>,
    id: u32,
    body: String,
    base: Option<String>,
) -> CmdResult<String> {
    let path = state.loose.path_of(id)?;
    if state
        .loose
        .inner
        .lock()
        .files
        .get(&id)
        .is_some_and(|f| f.large)
    {
        return Err(err("loose_readonly", path.display().to_string()));
    }
    let target = path.clone();
    let written = body.clone();
    let hash = tauri::async_runtime::spawn_blocking(move || -> CmdResult<blake3::Hash> {
        let previous = fs::read(&target).ok();
        if let Some(base) = &base {
            match &previous {
                None => return Err(err("loose_missing", target.display().to_string())),
                Some(b) if blake3::hash(b).to_hex().as_str() != base => {
                    return Err(err("loose_changed", target.display().to_string()))
                }
                _ => {}
            }
        }
        let previous = previous.map(|b| String::from_utf8_lossy(&b).into_owned());
        let out = compose(previous.as_deref(), &written);
        if previous.as_deref() == Some(out.as_str()) {
            return Ok(blake3::hash(out.as_bytes()));
        }
        if previous.is_some() && is_readonly(&target) {
            return Err(err("loose_readonly", target.display().to_string()));
        }
        write_preserving(&target, out.as_bytes()).map_err(|e| err("io", format!("{e}")))?;
        Ok(blake3::hash(out.as_bytes()))
    })
    .await
    .map_err(|e| err("io", e.to_string()))??;
    let media = linked_media(&path, &body);
    if let Some(f) = state.loose.inner.lock().files.get_mut(&id) {
        f.hash = Some(hash);
        f.media = media;
    }
    Ok(hash.to_hex().to_string())
}

#[tauri::command]
pub fn loose_close(state: State<'_, AppState>, id: u32) {
    // fuera del candado: soltar el vigilante espera a su hilo
    let file = state.loose.inner.lock().files.remove(&id);
    drop(file);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rutas_de_los_argumentos() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("Mis notas");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("Canción ñ.md"), "x").unwrap();
        fs::write(sub.join("otra.markdown"), "x").unwrap();
        fs::write(sub.join("foto.png"), "x").unwrap();
        let got = paths_from_args(
            [
                "onyx-desktop".to_string(), // el programa: no existe como archivo
                "--flag".into(),
                "Mis notas/Canción ñ.md".into(),
                format!("file://{}/Mis%20notas/otra.markdown", dir.path().display()),
                "Mis notas/foto.png".into(),
                "no-existe.md".into(),
                "file://é:nota.md".into(), // dirección mal formada: se ignora
            ],
            dir.path(),
        );
        let real = dir.path().canonicalize().unwrap().join("Mis notas");
        assert_eq!(
            got,
            vec![real.join("Canción ñ.md"), real.join("otra.markdown")]
        );
    }

    /// Abrir y guardar sin cambios no toca ni un byte; con cambios, lo que el
    /// editor no ve (BOM, frontmatter, CRLF) queda igual.
    #[test]
    fn lo_que_el_editor_no_ve_se_conserva() {
        let raw = "\u{feff}---\r\ntitle: «x»\r\n# comentario\r\n---\r\n\r\nHola <b>html</b>\r\n";
        let (head, body) = split(raw);
        assert_eq!(
            head,
            "\u{feff}---\r\ntitle: «x»\r\n# comentario\r\n---\r\n\r\n"
        );
        let body = body.replace("\r\n", "\n");
        assert_eq!(compose(Some(raw), &body), raw);
        assert_eq!(
            compose(Some(raw), "Adiós\n"),
            "\u{feff}---\r\ntitle: «x»\r\n# comentario\r\n---\r\n\r\nAdiós\r\n"
        );
        // sin frontmatter ni CRLF
        assert_eq!(compose(Some("a\n"), "b\n"), "b\n");
        assert_eq!(compose(Some("\u{feff}a\n"), "b\n"), "\u{feff}b\n");
        assert_eq!(compose(None, "b\n"), "b\n");
    }

    #[test]
    fn grande_se_lee_entero_como_texto() {
        let dir = tempfile::tempdir().unwrap();
        let small = dir.path().join("p.md");
        fs::write(&small, "---\nt: 1\n---\nHola\r\n").unwrap();
        let (doc, _, _) = read_doc(&small).unwrap();
        assert!(!doc.large);
        assert_eq!(doc.body, "Hola\n");
        // más que el editor aguanta: entero, con su frontmatter, sin cortar
        let big = dir.path().join("g.md");
        let mut raw = String::from("\u{feff}---\nt: 1\n---\n");
        while raw.len() as u64 <= EDITOR_MAX {
            raw.push_str("Una línea de texto bastante normal, con acentos: ñandú.\r\n");
        }
        raw.push_str("FIN");
        fs::write(&big, &raw).unwrap();
        let (doc, _, _) = read_doc(&big).unwrap();
        assert!(doc.large && doc.frontmatter);
        assert!(doc.body.starts_with("---\nt: 1\n---\nUna línea"));
        assert!(doc.body.ends_with("ñandú.\nFIN"));
        assert_eq!(doc.body.len(), raw.len() - 3 - raw.matches("\r\n").count());
    }

    #[test]
    fn solo_los_medios_que_enlaza_y_de_su_carpeta() {
        let dir = tempfile::tempdir().unwrap();
        let notas = dir.path().join("notas");
        fs::create_dir_all(notas.join("img")).unwrap();
        fs::write(notas.join("img/a b.png"), "x").unwrap();
        fs::write(notas.join("c.jpg"), "x").unwrap();
        fs::write(notas.join("vecino.png"), "x").unwrap();
        fs::write(notas.join("secreto.txt"), "x").unwrap();
        fs::write(dir.path().join("fuera.png"), "x").unwrap();
        let note = notas.join("n.md");
        let body =
            "![](img/a%20b.png) ![[c.jpg]] ![](../fuera.png) [t](secreto.txt) ![](/etc/x.png)";
        fs::write(&note, body).unwrap();
        let got = linked_media(&note, body);
        let real = notas.canonicalize().unwrap();
        let want: HashSet<PathBuf> = [real.join("img/a b.png"), real.join("c.jpg")].into();
        assert_eq!(got, want);
    }

    /// Vuelve a lanzar la prueba `name` dentro de un tmpfs diminuto montado en
    /// un espacio de usuario propio (sin sudo). Dentro, `ONYX_DISCO_LLENO`
    /// apunta a esa carpeta. Devuelve `false` si el sistema no lo permite.
    #[cfg(target_os = "linux")]
    fn en_disco_diminuto(name: &str) -> bool {
        let dir = tempfile::tempdir().unwrap();
        let Ok(status) = std::process::Command::new("unshare")
            .args([
                "-rm",
                "sh",
                "-c",
                r#"mount -t tmpfs -o size=256k tmpfs "$0" && exec "$@""#,
            ])
            .arg(dir.path())
            .arg(std::env::current_exe().unwrap())
            .args(["--exact", name, "--test-threads=1"])
            .env("ONYX_DISCO_LLENO", dir.path())
            .status()
        else {
            return false;
        };
        assert!(status.success(), "la prueba falló dentro del disco lleno");
        true
    }

    /// Llena el disco donde está `dir` hasta que no quepa nada más.
    #[cfg(target_os = "linux")]
    fn llenar(dir: &Path) {
        let mut f = fs::File::create(dir.join("relleno")).unwrap();
        while f.write_all(&[0u8; 4096]).is_ok() {}
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn con_el_disco_lleno_no_se_vacia_el_archivo() {
        let Ok(dir) = std::env::var("ONYX_DISCO_LLENO") else {
            if !en_disco_diminuto("loose::tests::con_el_disco_lleno_no_se_vacia_el_archivo") {
                eprintln!("sin unshare: no se puede simular el disco lleno");
            }
            return;
        };
        let p = Path::new(&dir).join("n.md");
        fs::write(&p, "lo que ya había").unwrap();
        llenar(Path::new(&dir));
        let nuevo = "x".repeat(8 * 1024);
        assert!(write_preserving(&p, nuevo.as_bytes()).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), "lo que ya había");
    }

    #[test]
    fn nombre_al_limite_se_guarda_por_un_temporal() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join(format!("{}.md", "🌙".repeat(63)));
        fs::write(&p, "a").unwrap();
        write_preserving(&p, b"b").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "b");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn carpeta_sin_permiso_de_escritura_se_guarda_encima() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("n.md");
        fs::write(&p, "a").unwrap();
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o555)).unwrap();
        let r = write_preserving(&p, b"b");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755)).unwrap();
        r.unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "b");
    }

    #[cfg(unix)]
    #[test]
    fn guardar_conserva_los_permisos() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("n.md");
        fs::write(&p, "a").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
        write_preserving(&p, b"b").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "b");
        assert_eq!(
            fs::metadata(&p).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(!dir.path().join("n.md.onyx-tmp").exists());
    }
}
