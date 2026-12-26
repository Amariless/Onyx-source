//! Shell de escritorio de Onyx: expone el núcleo (onyx-core) como comandos
//! IPC tipados y vigila el vault para notificar cambios externos a la UI.
//!
//! Concurrencia: el estado es una única `Session` inmutable detrás de un
//! `Arc`; cada pieza mutable tiene su propio candado y nunca se sostienen dos
//! a la vez (imposible un deadlock). Todos los comandos son async y el trabajo
//! de disco corre en hilos de bloqueo: la UI nunca se congela.

mod ai;
#[cfg(target_os = "linux")]
mod cli;
mod covers;
mod export;
mod link_preview;
mod logs;
mod loose;
mod media;
mod pdf_text;
#[cfg(all(feature = "perfil", target_os = "linux"))]
mod perfil;
mod plugins;
mod sync;
mod system_colors;
mod vault_files;
mod watch;

use anyhow::{anyhow, Result};
use onyx_core::facts::{self, NoteFacts, TaskInfo};
use onyx_core::history::{History, Snapshot};
use onyx_core::links::{resolve_markdown, resolve_wiki, WikiIndex};
use onyx_core::{
    is_hidden_rel, is_note, is_text_file, note_title, text::plain_text, ChangedNotes, MoveOutcome,
    NoteContent, NoteSummary, Vault, VaultError,
};
use onyx_search::{FileStamp, LinkRow, SearchHit, SearchIndex, TagCount};
use parking_lot::{Mutex, RwLock};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct VaultInfo {
    pub root: String,
}

/// Un proyecto (vault) que se abrió alguna vez en este equipo.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct VaultEntry {
    pub root: String,
    /// Nombre del proyecto (`project.name` de su configuración) o de su carpeta
    pub name: String,
    /// La carpeta sigue existiendo
    pub exists: bool,
    /// Icono y color elegidos para el proyecto (como los de las páginas)
    pub icon: Option<String>,
    pub icon_color: Option<String>,
    /// Descripción corta (se ve en la lista de proyectos)
    pub description: Option<String>,
}

/// Lo que un proyecto dice de sí mismo (`_onyx/config.json` → `project`).
#[derive(Default)]
struct ProjectMeta {
    name: Option<String>,
    icon: Option<String>,
    icon_color: Option<String>,
    description: Option<String>,
}

fn project_meta(root: &str) -> ProjectMeta {
    let path = std::path::Path::new(root).join("_onyx/config.json");
    let Some(project) = std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("project").cloned())
    else {
        return ProjectMeta::default();
    };
    let text = |k: &str| {
        project
            .get(k)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    ProjectMeta {
        name: text("name"),
        icon: text("icon"),
        icon_color: text("iconColor"),
        description: text("description"),
    }
}

/// Icono de una página (`icon`/`iconColor` del frontmatter, como Iconize).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct PageIcon {
    pub path: String,
    pub icon: String,
    pub color: Option<String>,
}

/// Notas que enlazan a una nota, con las líneas donde lo hacen.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct Backlink {
    pub path: String,
    pub title: String,
    pub lines: Vec<ContextLine>,
}

#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct ContextLine {
    pub line: u32,
    /// Texto legible de la línea
    pub context: String,
}

/// El título de una nota escrito sin enlace en otra nota.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct MentionHit {
    pub path: String,
    pub title: String,
    pub line: u32,
    pub context: String,
    /// Rango de bytes en el cuerpo (para "enlazar")
    pub start: u32,
    pub end: u32,
}

/// Un adjunto del vault y las notas que lo usan.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct AssetUsage {
    pub path: String,
    pub name: String,
    /// images | audio | video | docs | otros
    pub kind: String,
    #[ts(type = "number")]
    pub size: u64,
    pub used_by: Vec<String>,
}

/// Lo que las consultas (Bases, Dataview) saben de un archivo del vault.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct NoteRecord {
    pub path: String,
    /// Tamaño en bytes
    #[ts(type = "number")]
    pub size: u64,
    /// Creación y última modificación (ms desde 1970)
    #[ts(type = "number")]
    pub ctime: i64,
    #[ts(type = "number")]
    pub mtime: i64,
    #[ts(type = "Record<string, unknown>")]
    pub frontmatter: serde_json::Value,
    /// Campos en línea de Dataview (`clave:: valor`)
    pub fields: Vec<RecordField>,
    pub tags: Vec<String>,
    pub links: Vec<RecordLink>,
}

/// Un campo en línea de Dataview: `clave:: valor`, `[clave:: valor]` o `(clave:: valor)`.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct RecordField {
    pub key: String,
    pub value: String,
    pub line: u32,
}

/// Enlace saliente ya resuelto (`path` es null si no existe).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct RecordLink {
    pub target: String,
    pub path: Option<String>,
    pub embed: bool,
}

/// Un fragmento CSS activo de Obsidian (`.obsidian/snippets/*.css`).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct CssSnippet {
    pub name: String,
    pub css: String,
}

/// Configuración del vault leída de sus archivos: la propia de Onyx
/// (`_onyx/config.json`) y la de Obsidian (diario, plantillas, Templater).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct VaultConfig {
    #[ts(type = "Record<string, unknown> | null")]
    pub onyx: Option<serde_json::Value>,
    #[ts(type = "Record<string, unknown> | null")]
    pub daily_notes: Option<serde_json::Value>,
    #[ts(type = "Record<string, unknown> | null")]
    pub templates: Option<serde_json::Value>,
    #[ts(type = "Record<string, unknown> | null")]
    pub templater: Option<serde_json::Value>,
    /// Tipos de propiedades de Obsidian (`.obsidian/types.json`)
    #[ts(type = "Record<string, unknown> | null")]
    pub types: Option<serde_json::Value>,
    /// Apariencia de Obsidian (fragmentos CSS activos…)
    #[ts(type = "Record<string, unknown> | null")]
    pub appearance: Option<serde_json::Value>,
}

/// Archivo de configuración para cada clave de `VaultConfig`.
fn config_file(kind: &str) -> Option<&'static str> {
    match kind {
        "onyx" => Some("_onyx/config.json"),
        "daily_notes" => Some(".obsidian/daily-notes.json"),
        "templates" => Some(".obsidian/templates.json"),
        "templater" => Some(".obsidian/plugins/templater-obsidian/data.json"),
        "types" => Some(".obsidian/types.json"),
        "appearance" => Some(".obsidian/appearance.json"),
        _ => None,
    }
}

/// Error de un comando: `code` es estable y la UI lo traduce (i18n).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct CmdError {
    /// not_found | exists | invalid_path | no_vault | io
    pub code: String,
    pub message: String,
}

impl From<anyhow::Error> for CmdError {
    fn from(e: anyhow::Error) -> Self {
        let code = e
            .chain()
            .find_map(|c| {
                c.downcast_ref::<VaultError>()
                    .map(VaultError::code)
                    .or_else(|| c.downcast_ref::<onyx_sync::SyncError>().map(|s| s.code()))
            })
            .unwrap_or("io");
        let message = format!("{e:#}");
        // los fallos de disco, al registro (los demás son avisos esperables)
        if code == "io" {
            log::warn!("{message}");
        }
        CmdError {
            code: code.to_string(),
            message,
        }
    }
}

type CmdResult<T> = std::result::Result<T, CmdError>;

struct WatcherGuard {
    _watcher: watch::QuietWatcher,
}

/// Un vault abierto con todo lo que cuelga de él.
struct Session {
    /// La propia sesión, para pasarla a otros hilos (`index_pdf_later`)
    this: std::sync::Weak<Session>,
    vault: Vault,
    index: Mutex<SearchIndex>,
    history: History,
    /// Lista de archivos del vault (resolver enlaces sin recorrer el disco)
    files: RwLock<Vec<String>>,
    /// Hash del contenido que escribió la propia app, por ruta: el watcher
    /// los ignora para no "recargar" lo que acabamos de guardar.
    own_writes: Mutex<HashMap<String, blake3::Hash>>,
    /// Último contenido que esta app escribió en cada nota (permanente): si lo
    /// que hay en disco es distinto, vino de fuera y se guarda en el historial.
    last_written: Mutex<HashMap<String, blake3::Hash>>,
    watcher: Mutex<Option<WatcherGuard>>,
    /// Git del vault (sync) y su candado: una operación de Git a la vez
    git: onyx_sync::GitSync,
    sync_lock: Mutex<()>,
    /// Carpeta de caché del vault (índice, historial, ajustes de sync)
    data_dir: PathBuf,
    /// El indexado inicial terminó (la UI puede preguntarlo si se perdió el evento)
    index_ready: std::sync::atomic::AtomicBool,
}

impl Session {
    fn refresh_files(&self) {
        if let Ok(files) = self.vault.all_files() {
            *self.files.write() = files;
        }
    }

    fn files(&self) -> Vec<String> {
        self.files.read().clone()
    }

    fn remember_write(&self, rel: &str) {
        if let Ok(content) = fs::read(self.vault.root().join(rel)) {
            let hash = blake3::hash(&content);
            self.own_writes.lock().insert(rel.to_string(), hash);
            self.last_written.lock().insert(rel.to_string(), hash);
        }
    }

    /// Red de seguridad: guarda en el historial lo que había antes de sobrescribir.
    /// Si venía de fuera de la app, se guarda siempre (sin esperar el intervalo).
    fn keep_previous(&self, rel: &str, previous: &str) {
        let external =
            self.last_written.lock().get(rel) != Some(&blake3::hash(previous.as_bytes()));
        if let Err(e) = self.history.record_with(rel, previous, external) {
            log::warn!("no se pudo guardar el historial de {rel}: {e:#}");
        }
    }

    fn index_note(&self, rel: &str) {
        let path = self.vault.root().join(rel);
        let stamp = stamp_of(&path);
        match self.vault.read_note(rel) {
            Ok(note) => {
                let facts = facts::extract(&note.body, &note.frontmatter);
                let _ = self.index.lock().update_note(
                    rel,
                    &note_title(rel),
                    &plain_text(&note.body),
                    &facts,
                    stamp,
                );
            }
            Err(_) => {
                let _ = self.index.lock().remove_note(rel);
            }
        }
    }

    /// Lee el texto de un PDF y lo pone en el índice (o lo quita si ya no está).
    pub(crate) fn index_pdf(&self, rel: &str) {
        let path = self.vault.root().join(rel);
        let Some(stamp) = stamp_of(&path) else {
            self.unindex(rel);
            return;
        };
        if self.index.lock().stamp_of(rel).ok().flatten() == Some(stamp) {
            return; // ya está al día
        }
        // sin texto (escaneado, protegido) se indexa igual por el nombre, y
        // así no se intenta leer otra vez mientras no cambie
        let text = pdf_text::extract(&path).unwrap_or_default();
        let _ = self.index.lock().update_note(
            rel,
            &pdf_text::title(rel),
            &text,
            &NoteFacts::default(),
            Some(stamp),
        );
    }

    fn unindex(&self, rel: &str) {
        let _ = self.index.lock().remove_note(rel);
    }

    /// Tras mover/renombrar: lista de archivos, índice y marcas de escritura propia.
    fn after_move(&self, outcome: &MoveOutcome) {
        self.refresh_files();
        for m in &outcome.moved {
            if is_note(std::path::Path::new(&m.from)) {
                self.unindex(&m.from);
                self.index_note(&m.to);
                // el historial va por ruta: se lleva con la nota
                if let Err(e) = self.history.rename(&m.from, &m.to) {
                    log::warn!("historial de {} no movido: {e:#}", m.from);
                }
            }
            if pdf_text::is_pdf(&m.from) {
                self.unindex(&m.from);
                index_pdf_later(self, &m.to);
            }
            self.remember_write(&m.to);
        }
        for rel in &outcome.updated {
            self.remember_write(rel);
            self.index_note(rel);
        }
    }

    /// ¿A qué archivo lleva este enlace guardado en el índice?
    fn resolve_row(&self, row: &LinkRow, wiki: &WikiIndex, set: &HashSet<&str>) -> Option<String> {
        if row.kind == "wiki" || row.kind == "embed" {
            wiki.resolve(&row.src, &row.target)
        } else {
            resolve_markdown(&row.src, &row.target, |p| set.contains(p))
                .filter(|p| set.contains(p.as_str()))
        }
    }

    /// Notas (distintas de `path`) con enlaces que llevan a `path`.
    fn linkers(&self, path: &str, wiki: &WikiIndex, set: &HashSet<&str>) -> Result<Vec<LinkRow>> {
        let rows = self.index.lock().links_with_key(&facts::path_key(path))?;
        Ok(rows
            .into_iter()
            .filter(|r| r.src != path && self.resolve_row(r, wiki, set).as_deref() == Some(path))
            .collect())
    }
}

/// `Session::index_pdf` en otro hilo (leer un PDF grande tarda).
pub(crate) fn index_pdf_later(session: &Session, rel: &str) {
    let Some(session) = session.this.upgrade() else {
        return;
    };
    let rel = rel.to_string();
    std::thread::spawn(move || session.index_pdf(&rel));
}

fn stamp_of(path: &std::path::Path) -> Option<FileStamp> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    Some(FileStamp {
        mtime,
        size: meta.len() as i64,
    })
}

#[derive(Default)]
pub struct AppState {
    session: RwLock<Option<Arc<Session>>>,
    /// Archivos `.md` sueltos abiertos (fuera de cualquier proyecto)
    loose: loose::LooseState,
    /// Colores del escritorio (tema «Colores del escritorio»)
    system_colors: system_colors::SystemColorsState,
    /// Idioma de la interfaz (lo dice ella con `set_ui_lang`)
    ui_lang: RwLock<String>,
}

impl AppState {
    fn current(&self) -> CmdResult<Arc<Session>> {
        self.session.read().clone().ok_or_else(|| CmdError {
            code: "no_vault".into(),
            message: "no hay ningún vault abierto".into(),
        })
    }
}

/// Tamaño y sitio de la ventana antes de mostrarla: la primera vez, el de la
/// configuración sin pasar del área útil de la pantalla; después, el guardado,
/// pero encogido y recolocado si ya no cabe (otra pantalla, otra resolución).
/// Así la barra de título nunca queda fuera de la vista, y el tamaño mínimo
/// tampoco pasa del de la pantalla (portátiles de 1366x768 o menos).
/// Posición y tamaño (lógicos) de la primera vez: 1440×880 o menos, sin
/// pasar del 92 % × 90 % del área útil, y centrada en ella.
#[cfg(desktop)]
fn first_geometry(m: &tauri::Monitor) -> (f64, f64, f64, f64) {
    let scale = m.scale_factor();
    let area = m.work_area();
    let (ax, ay) = (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
    );
    let (aw, ah) = (
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    );
    let (width, height) = (1440f64.min(aw * 0.92), 880f64.min(ah * 0.9));
    (
        ax + (aw - width) / 2.0,
        ay + (ah - height) / 2.0,
        width,
        height,
    )
}

#[cfg(desktop)]
fn fit_window(w: &tauri::WebviewWindow, first_run: bool) {
    let Some(m) = w
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| w.primary_monitor().ok().flatten())
        // sin monitor principal (Wayland, Xvfb, algunos Xwayland): el primero
        .or_else(|| {
            w.available_monitors()
                .ok()
                .and_then(|v| v.into_iter().next())
        })
    else {
        return;
    };
    let scale = m.scale_factor();
    let area = m.work_area();
    let (ax, ay) = (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
    );
    let (aw, ah) = (
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    );
    let _ = w.set_min_size(Some(tauri::LogicalSize::new(
        960f64.min(aw * 0.9),
        600f64.min(ah * 0.9),
    )));
    // aún sin mostrar, GTK dice 0x0: entonces vale el tamaño de la configuración
    let current = w
        .outer_size()
        .ok()
        .filter(|s| s.width > 0 && s.height > 0)
        .map(|s| s.to_logical::<f64>(scale));
    let pos = w.outer_position().map(|p| p.to_logical::<f64>(scale)).ok();
    let (mut width, mut height) = current.map_or((1440.0, 880.0), |s| (s.width, s.height));
    if first_run {
        (_, _, width, height) = first_geometry(&m);
    }
    let fits = width <= aw && height <= ah;
    let visible = pos.is_some_and(|p| {
        p.x >= ax - 8.0
            && p.y >= ay - 8.0
            && p.x + width <= ax + aw + 8.0
            && p.y + height <= ay + ah + 8.0
    });
    if first_run || !fits || !visible {
        width = width.min(aw);
        height = height.min(ah);
        let _ = w.set_size(tauri::LogicalSize::new(width, height));
        // centrada en el área útil (sin `center()`: sin gestor de ventanas
        // calcula con el tamaño viejo y la deja medio fuera)
        let _ = w.set_position(tauri::LogicalPosition::new(
            ax + (aw - width) / 2.0,
            ay + (ah - height) / 2.0,
        ));
    }
}

/// Ejecuta trabajo de disco fuera del hilo de la UI.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T> + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| CmdError::from(anyhow!("tarea interrumpida: {e}")))?
        .map_err(CmdError::from)
}

// ── ajustes y rutas de la app ──────────────────────────────────────────────

fn settings_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| anyhow!("{e}"))?
        .join("onyx.json"))
}

/// `onyx.json`: el proyecto abierto y los que se abrieron antes.
#[derive(Serialize, Deserialize, Default)]
struct AppSettings {
    #[serde(default)]
    vault: Option<String>,
    #[serde(default)]
    recent: Vec<String>,
    /// Carpeta donde se crean y clonan los proyectos (la elegida en la
    /// bienvenida); sin ella, Documentos/Onyx
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vaults_dir: Option<String>,
}

fn load_app_settings(app: &AppHandle) -> AppSettings {
    settings_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_app_settings(app: &AppHandle, settings: &AppSettings) -> Result<()> {
    let path = settings_path(app)?;
    onyx_core::atomic_write(&path, &serde_json::to_string_pretty(settings)?)
}

fn load_settings(app: &AppHandle) -> Option<String> {
    load_app_settings(app).vault
}

/// Recuerda `root` como proyecto abierto. La lista va en el orden que eligió
/// el usuario (arrastrando): abrir un proyecto no lo mueve; uno nuevo entra
/// el primero.
fn save_settings(app: &AppHandle, root: &str) -> Result<()> {
    let mut settings = load_app_settings(app);
    if !settings.recent.iter().any(|r| r == root) {
        settings.recent.insert(0, root.to_string());
    }
    settings.vault = Some(root.to_string());
    write_app_settings(app, &settings)
}

fn folder_name(root: &str) -> String {
    std::path::Path::new(root)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| root.to_string())
}

/// Carpeta de caché propia del vault (índice, historial): uno por vault.
fn vault_data_dir(app: &AppHandle, root: &std::path::Path) -> Result<PathBuf> {
    let id = blake3::hash(root.to_string_lossy().as_bytes()).to_hex();
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| anyhow!("{e}"))?
        .join("vaults")
        .join(&id[..16]))
}

// ── watcher ────────────────────────────────────────────────────────────────

/// Vigila el vault y emite `vault-changed` con las rutas (relativas) que
/// cambian fuera de la app. Mantiene el índice y la lista de archivos al día.
fn spawn_watcher(app: AppHandle, session: Arc<Session>) -> Result<WatcherGuard> {
    let weak = Arc::downgrade(&session);
    let root = session.vault.root().to_path_buf();
    let watcher = watch::watch(
        &root,
        notify::RecursiveMode::Recursive,
        Duration::from_millis(300),
        "onyx-vigilante",
        move |result| {
            let Some(session) = weak.upgrade() else {
                return;
            };
            let events = match result {
                Ok(events) => events,
                // p. ej. la cola de avisos del sistema se desbordó (una copia
                // enorme): se pudo perder algún cambio, así que se repasa
                // todo; y se sigue vigilando
                Err(errors) => {
                    log::warn!("avisos de archivos perdidos, se repasa el vault: {errors:?}");
                    session.refresh_files();
                    resync_index(&session);
                    let _ = app.emit("vault-changed", ChangedNotes { paths: vec![] });
                    return;
                }
            };
            let mut rels: Vec<String> = events
                .iter()
                .filter(|e| changes_content(&e.kind))
                .flat_map(|e| e.paths.iter())
                .filter_map(|p| session.vault.relativize(p))
                .filter(|rel| !is_hidden_rel(rel))
                .collect();
            rels.sort();
            rels.dedup();
            if rels.is_empty() {
                return;
            }
            session.refresh_files();
            let mut changed = Vec::new();
            for rel in rels {
                let path = session.vault.root().join(&rel);
                let note = is_note(&path);
                if !note && !is_text_file(&path) {
                    if pdf_text::is_pdf(&rel) {
                        index_pdf_later(&session, &rel);
                    }
                    changed.push(rel); // adjuntos: la UI refresca vistas previas
                    continue;
                }
                if !path.exists() {
                    if note {
                        session.unindex(&rel);
                    }
                    changed.push(rel);
                    continue;
                }
                if path.is_dir() {
                    continue;
                }
                let own = fs::read(&path).ok().map(|c| blake3::hash(&c));
                let mut writes = session.own_writes.lock();
                if own.is_some() && writes.get(&rel) == own.as_ref() {
                    writes.remove(&rel);
                    continue;
                }
                drop(writes);
                if note {
                    session.index_note(&rel);
                }
                changed.push(rel);
            }
            if !changed.is_empty() {
                let _ = app.emit("vault-changed", ChangedNotes { paths: changed });
            }
        },
    )?;
    Ok(WatcherGuard { _watcher: watcher })
}

/// ¿El aviso puede significar contenido nuevo? Abrir o leer un archivo no:
/// el propio vigilante (y el índice) leen las notas, y contarlo como cambio
/// lo hacía avisarse a sí mismo sin fin. Cerrar tras escribir sí cuenta.
fn changes_content(kind: &notify::EventKind) -> bool {
    use notify::event::{AccessKind, AccessMode, EventKind};
    match kind {
        EventKind::Access(AccessKind::Close(AccessMode::Write)) => true,
        EventKind::Access(_) => false,
        _ => true,
    }
}

/// El índice es caché desechable: si está dañado (un corte de luz a mitad
/// de escritura), se borra y se rehace desde las notas en vez de dejar el
/// proyecto sin abrir.
fn open_index(db: &std::path::Path) -> Result<SearchIndex> {
    SearchIndex::open(db).or_else(|err| {
        log::warn!("índice dañado, se rehace: {err:#}");
        fresh_index(db)
    })
}

fn fresh_index(db: &std::path::Path) -> Result<SearchIndex> {
    for ext in ["", "-wal", "-shm"] {
        let mut p = db.as_os_str().to_owned();
        p.push(ext);
        let _ = fs::remove_file(PathBuf::from(p));
    }
    SearchIndex::open(db)
}

fn open_session(app: &AppHandle, state: &AppState, root: &str) -> Result<VaultInfo> {
    let vault = Vault::open(root)?;
    let data = vault_data_dir(app, vault.root())?;
    let db_path = data.join("search.db");
    let index = open_index(&db_path)?;
    let session = Arc::new_cyclic(|this| Session {
        this: this.clone(),
        index: Mutex::new(index),
        history: History::new(data.join("history")),
        files: RwLock::new(Vec::new()),
        own_writes: Mutex::new(HashMap::new()),
        last_written: Mutex::new(HashMap::new()),
        watcher: Mutex::new(None),
        git: onyx_sync::GitSync::new(vault.root()),
        sync_lock: Mutex::new(()),
        data_dir: data.clone(),
        index_ready: std::sync::atomic::AtomicBool::new(false),
        vault,
    });
    session.refresh_files();
    // sin vigilancia (p. ej. Linux con el límite de inotify agotado) el
    // proyecto se abre igual: solo no se ven al momento los cambios de fuera
    match spawn_watcher(app.clone(), session.clone()) {
        Ok(w) => *session.watcher.lock() = Some(w),
        Err(e) => log::warn!("no se pueden vigilar los cambios de fuera: {e:#}"),
    }

    // el webview lee los archivos de este proyecto por `onyx://` (vault_files.rs)
    *state.session.write() = Some(session.clone());
    save_settings(app, root)?;

    // indexado incremental en segundo plano: la ventana aparece al instante
    let handle = app.clone();
    std::thread::spawn(move || {
        resync_index(&session);
        session
            .index_ready
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = handle.emit("index-ready", ());
        // temporales de guardado que dejó un cierre a la fuerza (los de hace
        // menos de 10 minutos podrían estar escribiéndose)
        let removed = session.vault.remove_stale_temps(Duration::from_secs(600));
        if removed > 0 {
            log::info!("{removed} temporales de guardado viejos borrados");
        }
    });

    Ok(VaultInfo {
        root: root.to_string(),
    })
}

/// Pone el índice al día con el disco (solo lo cambiado, por fecha y tamaño).
/// Si está dañado por dentro, se rehace desde cero: es solo caché.
fn resync_index(session: &Session) {
    let db_path = session.data_dir.join("search.db");
    {
        let notes = session.vault.list_notes().unwrap_or_default();
        let on_disk: Vec<(String, FileStamp)> = notes
            .iter()
            .filter_map(|n| {
                Some((
                    n.path.clone(),
                    stamp_of(&session.vault.root().join(&n.path))?,
                ))
            })
            .collect();
        // los PDF cuentan como presentes (no se borran del índice) pero se
        // leen aparte, sin tener el índice bloqueado mientras tanto
        let mut on_disk = on_disk;
        on_disk.extend(
            session
                .files()
                .into_iter()
                .filter(|f| pdf_text::is_pdf(f))
                .filter_map(|f| {
                    let stamp = stamp_of(&session.vault.root().join(&f))?;
                    Some((f, stamp))
                }),
        );
        let load = |p: &str| {
            if pdf_text::is_pdf(p) {
                return None;
            }
            let note = session.vault.read_note(p).ok()?;
            let facts: NoteFacts = facts::extract(&note.body, &note.frontmatter);
            Some((note_title(p), plain_text(&note.body), facts))
        };
        let mut index = session.index.lock();
        if let Err(e) = index.sync(&on_disk, load) {
            // dañado por dentro: se rehace desde cero (es solo caché)
            log::warn!("error indexando, se rehace el índice: {e:#}");
            // antes, cerrar el dañado: en Windows un archivo abierto no se puede borrar
            if let Ok(placeholder) = SearchIndex::open(std::path::Path::new(":memory:")) {
                drop(std::mem::replace(&mut *index, placeholder));
            }
            match fresh_index(&db_path).and_then(|fresh| {
                fresh.sync(&on_disk, load)?;
                Ok(fresh)
            }) {
                Ok(fresh) => *index = fresh,
                Err(e) => log::warn!("no se pudo rehacer el índice: {e:#}"),
            }
        }
        drop(index);
        for (rel, _) in on_disk.iter().filter(|(p, _)| pdf_text::is_pdf(p)) {
            session.index_pdf(rel);
        }
    }
}

// ── comandos ───────────────────────────────────────────────────────────────

/// Importa un export de Notion (`.zip` o carpeta) en una carpeta nueva del vault.
#[tauri::command]
async fn import_notion(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    folder: String,
) -> CmdResult<onyx_import::ImportReport> {
    let s = state.current()?;
    blocking(move || {
        let report =
            onyx_import::import_notion(std::path::Path::new(&source), s.vault.root(), &folder)?;
        s.refresh_files();
        // importado en la raíz (proyecto nuevo): todo es nuevo
        let prefix = if report.folder.is_empty() {
            String::new()
        } else {
            format!("{}/", report.folder)
        };
        let added: Vec<String> = s
            .files()
            .into_iter()
            .filter(|f| f.starts_with(&prefix))
            .collect();
        for rel in added.iter().filter(|r| is_note(std::path::Path::new(r))) {
            s.index_note(rel);
        }
        let _ = app.emit("vault-changed", ChangedNotes { paths: added });
        Ok(report)
    })
    .await
}

#[tauri::command]
fn vault_info(state: State<'_, AppState>) -> Option<VaultInfo> {
    state.session.read().as_ref().map(|s| VaultInfo {
        root: s.vault.root().to_string_lossy().to_string(),
    })
}

/// Proyectos conocidos en este equipo, en el orden de la lista.
#[tauri::command]
fn list_vaults(app: AppHandle) -> Vec<VaultEntry> {
    load_app_settings(&app)
        .recent
        .into_iter()
        .map(|root| {
            let meta = project_meta(&root);
            VaultEntry {
                name: meta.name.unwrap_or_else(|| folder_name(&root)),
                exists: std::path::Path::new(&root).is_dir(),
                icon: meta.icon,
                icon_color: meta.icon_color,
                description: meta.description,
                root,
            }
        })
        .collect()
}

/// Nuevo orden de la lista de proyectos (arrastrados en la pantalla de inicio).
#[tauri::command]
fn reorder_vaults(app: AppHandle, roots: Vec<String>) -> CmdResult<Vec<VaultEntry>> {
    let mut settings = load_app_settings(&app);
    let mut order: Vec<String> = roots
        .into_iter()
        .filter(|r| settings.recent.contains(r))
        .collect();
    // los que no venían (por si la lista cambió mientras tanto) van al final
    for r in &settings.recent {
        if !order.contains(r) {
            order.push(r.clone());
        }
    }
    order.dedup();
    settings.recent = order;
    write_app_settings(&app, &settings)?;
    Ok(list_vaults(app))
}

/// Abre la carpeta de un proyecto de la lista en el explorador de archivos.
#[tauri::command]
async fn open_vault_folder(app: AppHandle, root: String) -> CmdResult<()> {
    blocking(move || {
        if !load_app_settings(&app).recent.iter().any(|r| r == &root) {
            return Err(anyhow!("ese proyecto no está en la lista"));
        }
        #[cfg(desktop)]
        tauri_plugin_opener::open_path(&root, None::<&str>).map_err(|e| anyhow!("{e}"))?;
        Ok(())
    })
    .await
}

/// Cierra el proyecto abierto (vuelve a la pantalla de proyectos). La
/// próxima vez la app empieza ahí, sin abrir ninguno.
#[tauri::command]
fn close_vault(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    if let Some(old) = state.session.write().take() {
        // sin vigilante: el proyecto deja de recibir eventos
        old.watcher.lock().take();
    }
    let mut settings = load_app_settings(&app);
    settings.vault = None;
    write_app_settings(&app, &settings)?;
    Ok(())
}

/// Quita un proyecto de la lista (sus archivos no se tocan).
#[tauri::command]
fn forget_vault(app: AppHandle, root: String) -> CmdResult<Vec<VaultEntry>> {
    let mut settings = load_app_settings(&app);
    settings.recent.retain(|r| r != &root);
    write_app_settings(&app, &settings)?;
    Ok(list_vaults(app))
}

/// Borra un proyecto del disco entero (la UI pide antes escribir su nombre):
/// si está abierto se cierra, se borran su carpeta y su caché (índice,
/// historial) y sale de la lista. No se puede deshacer.
#[tauri::command]
async fn delete_vault(app: AppHandle, root: String) -> CmdResult<Vec<VaultEntry>> {
    let state = app.state::<AppState>();
    let open = state
        .session
        .read()
        .as_ref()
        .is_some_and(|s| s.vault.root().to_string_lossy() == root.as_str());
    if open {
        close_vault(app.clone(), state)?;
    }
    let app2 = app.clone();
    blocking(move || {
        let settings = load_app_settings(&app2);
        if !settings.recent.iter().any(|r| r == &root) {
            return Err(anyhow!("ese proyecto no está en la lista"));
        }
        let path = PathBuf::from(&root);
        // nunca una carpeta de sistema ni la del usuario entera
        let home = app2.path().home_dir().ok();
        if !path.is_absolute()
            || path.components().count() < 3
            || home.as_deref() == Some(path.as_path())
        {
            return Err(anyhow!("no se puede borrar esa carpeta"));
        }
        if path.is_dir() {
            fs::remove_dir_all(&path)?;
        }
        if let Ok(data) = vault_data_dir(&app2, &path) {
            let _ = fs::remove_dir_all(data);
        }
        let mut settings = load_app_settings(&app2);
        settings.recent.retain(|r| r != &root);
        if settings.vault.as_deref() == Some(root.as_str()) {
            settings.vault = None;
        }
        write_app_settings(&app2, &settings)?;
        Ok(())
    })
    .await?;
    Ok(list_vaults(app))
}

/// Carpeta libre para un proyecto en `parent`: `name`, o `name 2`, `name 3`…
/// si ya hay algo con ese nombre (nunca se mezclan dos proyectos ni se pisa
/// una carpeta). Con `empty_ok`, una carpeta vacía cuenta como libre; `own`
/// es la del propio proyecto al renombrarlo (cambiar solo mayúsculas vale).
pub(crate) fn free_folder(
    parent: &std::path::Path,
    name: &str,
    empty_ok: bool,
    own: Option<&std::path::Path>,
) -> PathBuf {
    let taken = |p: &std::path::Path| {
        if let Some(own) = own {
            if p == own
                || fs::canonicalize(p)
                    .ok()
                    .is_some_and(|c| fs::canonicalize(own).ok() == Some(c))
            {
                return false;
            }
        }
        if !p.exists() {
            return false;
        }
        !(empty_ok && fs::read_dir(p).is_ok_and(|mut d| d.next().is_none()))
    };
    let first = parent.join(name);
    if !taken(&first) {
        return first;
    }
    (2..)
        .map(|n| parent.join(format!("{name} {n}")))
        .find(|p| !taken(p))
        .expect("siempre hay un número libre")
}

/// Carpeta donde se crean los proyectos nuevos si no se elige otra: en el
/// escritorio `Documentos/Onyx`; en el móvil, el almacenamiento de la app.
fn vaults_home(app: &AppHandle) -> Result<PathBuf> {
    if let Some(dir) = load_app_settings(app)
        .vaults_dir
        .filter(|d| !d.trim().is_empty())
    {
        return Ok(PathBuf::from(dir));
    }
    // Documentos del sistema (la carpeta real, en el idioma que tenga:
    // «Documentos», «Documents», «Dokumente»… según xdg-user-dirs o Windows)
    #[cfg(desktop)]
    if let Ok(docs) = app.path().document_dir() {
        return Ok(docs.join("Onyx"));
    }
    // sin xdg-user-dirs no hay «Documentos» configurado: ~/Documents si
    // existe y, si no, ~/Onyx (a la vista, no escondido en ~/.local/share)
    #[cfg(desktop)]
    if let Ok(home) = app.path().home_dir() {
        let docs = home.join("Documents");
        return Ok(if docs.is_dir() { docs } else { home }.join("Onyx"));
    }
    let lang = app.state::<AppState>().ui_lang.read().clone();
    Ok(projects_folder(
        &app.path().app_data_dir().map_err(|e| anyhow!("{e}"))?,
        &lang,
    ))
}

/// Carpeta de proyectos dentro de `base` (móvil, o escritorio sin carpeta
/// personal): la que ya exista, para no mover ni perder los de nadie; si no
/// hay ninguna, con el nombre en el idioma de la interfaz.
fn projects_folder(base: &Path, lang: &str) -> PathBuf {
    const NAMES: [&str; 2] = ["proyectos", "projects"];
    if let Some(dir) = NAMES.iter().map(|n| base.join(n)).find(|d| d.is_dir()) {
        return dir;
    }
    base.join(if lang.starts_with("es") {
        NAMES[0]
    } else {
        NAMES[1]
    })
}

/// La interfaz dice en qué idioma está (para nombrar lo que se crea de fábrica).
#[tauri::command]
fn set_ui_lang(state: State<'_, AppState>, lang: String) {
    *state.ui_lang.write() = lang.trim().to_lowercase();
}

#[tauri::command]
fn default_vaults_dir(app: AppHandle, lang: Option<String>) -> CmdResult<String> {
    // quien la pide primero (la bienvenida) puede ir antes que `set_ui_lang`
    if let Some(lang) = lang {
        *app.state::<AppState>().ui_lang.write() = lang.trim().to_lowercase();
    }
    Ok(vaults_home(&app)?.to_string_lossy().to_string())
}

/// Cambia la carpeta de los proyectos nuevos (no mueve los que ya hay).
#[tauri::command]
fn set_vaults_dir(app: AppHandle, path: String) -> CmdResult<String> {
    let dir = PathBuf::from(path.trim());
    if !dir.is_absolute() {
        return Err(anyhow!(VaultError::InvalidPath(path)).into());
    }
    fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
    let mut settings = load_app_settings(&app);
    settings.vaults_dir = Some(dir.to_string_lossy().to_string());
    write_app_settings(&app, &settings)?;
    Ok(dir.to_string_lossy().to_string())
}

/// Crea la carpeta de un proyecto nuevo (`parent/name`) y lo abre.
#[tauri::command]
async fn create_vault(app: AppHandle, parent: String, name: String) -> CmdResult<VaultInfo> {
    blocking(move || {
        let name = onyx_core::sanitize_name(name.trim())
            .ok_or_else(|| anyhow!("el proyecto necesita un nombre"))?;
        let parent = if parent.trim().is_empty() {
            vaults_home(&app)?
        } else {
            PathBuf::from(parent)
        };
        // ya hay una carpeta con ese nombre: «Nombre 2» (nunca se mezclan)
        let dest = free_folder(&parent, &name, true, None);
        fs::create_dir_all(&dest)?;
        open_session(&app, &app.state::<AppState>(), &dest.to_string_lossy())
    })
    .await
}

/// Cambia el nombre de la carpeta de un proyecto (al renombrarlo). Si está
/// abierto se cierra, se mueve y se vuelve a abrir; su caché (índice,
/// historial) se va con él y la lista de proyectos apunta a la ruta nueva.
#[tauri::command]
async fn rename_vault(app: AppHandle, root: String, name: String) -> CmdResult<VaultInfo> {
    let state = app.state::<AppState>();
    let open = state
        .session
        .read()
        .as_ref()
        .is_some_and(|s| s.vault.root().to_string_lossy() == root.as_str());
    let old = PathBuf::from(&root);
    let folder = onyx_core::sanitize_name(name.trim())
        .ok_or_else(|| anyhow!("el proyecto necesita un nombre"))?;
    let parent = old
        .parent()
        .ok_or_else(|| anyhow!("la carpeta del proyecto no tiene carpeta padre"))?;
    // ya hay otra carpeta con ese nombre: «Nombre 2» (la otra no se toca);
    // la misma con otras mayúsculas (sistemas que no las distinguen) sí vale
    let dest = free_folder(parent, &folder, false, Some(&old));
    if dest == old {
        return Ok(VaultInfo { root });
    }
    if !load_app_settings(&app).recent.iter().any(|r| r == &root) {
        return Err(anyhow!("ese proyecto no está en la lista").into());
    }
    if open {
        close_vault(app.clone(), state)?;
    }
    blocking(move || {
        let new_root = dest.to_string_lossy().to_string();
        if let Err(err) = fs::rename(&old, &dest) {
            // no se pudo (carpeta en uso, permisos): el proyecto sigue como estaba
            if open {
                open_session(&app, &app.state::<AppState>(), &root)?;
            }
            return Err(anyhow!("no se pudo renombrar la carpeta: {err}"));
        }
        // la caché va por ruta: se lleva a la de la ruta nueva (si no, se rehace)
        if let (Ok(from), Ok(to)) = (vault_data_dir(&app, &old), vault_data_dir(&app, &dest)) {
            if from.is_dir() && !to.exists() {
                let _ = fs::rename(&from, &to);
            }
        }
        let mut settings = load_app_settings(&app);
        for r in settings.recent.iter_mut().filter(|r| **r == root) {
            *r = new_root.clone();
        }
        if settings.vault.as_deref() == Some(root.as_str()) {
            settings.vault = Some(new_root.clone());
        }
        write_app_settings(&app, &settings)?;
        if open {
            open_session(&app, &app.state::<AppState>(), &new_root)
        } else {
            Ok(VaultInfo { root: new_root })
        }
    })
    .await
}

/// ¿Terminó el indexado inicial? (por si la UI se perdió `index-ready`)
#[tauri::command]
fn index_status(state: State<'_, AppState>) -> bool {
    state
        .session
        .read()
        .as_ref()
        .is_none_or(|s| s.index_ready.load(std::sync::atomic::Ordering::SeqCst))
}

/// Iconos de las páginas (para el árbol, las pestañas y los enlaces).
#[tauri::command]
async fn page_icons(state: State<'_, AppState>) -> CmdResult<Vec<PageIcon>> {
    let s = state.current()?;
    blocking(move || {
        let records = s.index.lock().records()?;
        Ok(records
            .into_iter()
            .filter_map(|n| {
                let own = n.frontmatter.get("icon").and_then(|i| i.as_str());
                let icon = match own.map(str::trim).filter(|i| !i.is_empty()) {
                    Some(icon) => icon.to_string(),
                    // un tablero se distingue de una página sin ponerle icono
                    None => {
                        n.frontmatter.get("kanban-plugin")?;
                        "LiSquareKanban".to_string()
                    }
                };
                let color = n
                    .frontmatter
                    .get("iconColor")
                    .and_then(|c| c.as_str())
                    .map(String::from);
                Some(PageIcon {
                    path: n.path,
                    icon,
                    color,
                })
            })
            .collect())
    })
    .await
}

#[tauri::command]
async fn open_vault(app: AppHandle, path: String) -> CmdResult<VaultInfo> {
    blocking(move || open_session(&app, &app.state::<AppState>(), &path)).await
}

#[tauri::command]
async fn list_notes(state: State<'_, AppState>) -> CmdResult<Vec<NoteSummary>> {
    let s = state.current()?;
    blocking(move || s.vault.list_notes()).await
}

/// Todos los archivos del vault (para resolver enlaces y embeds en la UI).
#[tauri::command]
async fn list_files(state: State<'_, AppState>) -> CmdResult<Vec<String>> {
    Ok(state.current()?.files())
}

#[tauri::command]
async fn read_note(state: State<'_, AppState>, path: String) -> CmdResult<NoteContent> {
    let s = state.current()?;
    blocking(move || s.vault.read_note(&path)).await
}

#[tauri::command]
async fn write_note(
    state: State<'_, AppState>,
    path: String,
    frontmatter: Option<serde_json::Value>,
    body: String,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        if let Some(previous) = s.vault.write_note(&path, frontmatter.as_ref(), &body)? {
            s.keep_previous(&path, &previous);
            s.remember_write(&path);
            s.index_note(&path);
        }
        Ok(())
    })
    .await
}

/// Restaura una versión del historial (la actual también queda guardada).
#[tauri::command]
async fn restore_snapshot(state: State<'_, AppState>, path: String, id: String) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        let content = s.history.read(&path, &id)?;
        let target = s.vault.resolve(&path)?;
        if let Ok(current) = fs::read_to_string(&target) {
            s.history.record_with(&path, &current, true)?;
        }
        onyx_core::atomic_write(&target, &content)?;
        s.remember_write(&path);
        s.refresh_files();
        s.index_note(&path);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn search_notes(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> CmdResult<Vec<SearchHit>> {
    let s = state.current()?;
    blocking(move || s.index.lock().search(&query, limit.unwrap_or(50))).await
}

/// Crea una nota vacía; el nombre del archivo es el título.
#[tauri::command]
async fn create_note(
    state: State<'_, AppState>,
    dir: String,
    title: String,
    fallback: String,
    content: Option<String>,
) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let rel =
            s.vault
                .create_note_with(&dir, &title, &fallback, content.as_deref().unwrap_or(""))?;
        s.remember_write(&rel);
        s.refresh_files();
        s.index_note(&rel);
        Ok(rel)
    })
    .await
}

/// Mueve una nota a la papelera del vault (`.trash/`). `group` une lo que se
/// borra a la vez (la página y su carpeta), para restaurarlo junto.
#[tauri::command]
async fn delete_note(
    state: State<'_, AppState>,
    path: String,
    group: Option<String>,
) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let dest = s.vault.delete_note_grouped(&path, group.as_deref())?;
        s.refresh_files();
        s.unindex(&path);
        Ok(dest)
    })
    .await
}

/// Renombra una nota (= cambia su título) y reescribe los enlaces del vault.
#[tauri::command]
async fn rename_note(
    state: State<'_, AppState>,
    path: String,
    new_title: String,
) -> CmdResult<MoveOutcome> {
    let s = state.current()?;
    blocking(move || {
        let outcome = s.vault.rename_note(&path, &new_title)?;
        s.after_move(&outcome);
        Ok(outcome)
    })
    .await
}

/// Resuelve un enlace (`wiki`: `[[…]]`; si no, destino Markdown) desde una nota.
#[tauri::command]
async fn resolve_link(
    state: State<'_, AppState>,
    from: String,
    target: String,
    wiki: bool,
) -> CmdResult<Option<String>> {
    let s = state.current()?;
    let files = s.files();
    Ok(s.vault.resolve_link(&from, &target, wiki, &files))
}

/// Ingresa un adjunto. Los bytes llegan en crudo (sin base64) y el nombre en
/// la cabecera `x-onyx-name` (codificado con encodeURIComponent).
#[tauri::command]
async fn ingest_asset(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<onyx_assets::IngestResult> {
    let s = state.current()?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(CmdError::from(anyhow!("se esperaban bytes crudos")));
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-onyx-name")
        .and_then(|v| v.to_str().ok())
        .map(onyx_core::links::percent_decode)
        .unwrap_or_else(|| "archivo".into());
    blocking(move || {
        let res = onyx_assets::ingest(&s.vault, &bytes, &name)?;
        s.refresh_files();
        if pdf_text::is_pdf(&res.asset.path) {
            index_pdf_later(&s, &res.asset.path);
        }
        Ok(res)
    })
    .await
}

/// Guarda un icono propio (imagen ya reducida por la UI) en `_onyx/icons/`
/// con un nombre libre y devuelve su ruta en el vault.
#[tauri::command]
async fn save_icon(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<String> {
    let s = state.current()?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(CmdError::from(anyhow!("se esperaban bytes crudos")));
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-onyx-name")
        .and_then(|v| v.to_str().ok())
        .map(onyx_core::links::percent_decode)
        .unwrap_or_else(|| "icono.png".into());
    blocking(move || {
        const EXTS: &[&str] = &["png", "svg", "ico", "jpg", "jpeg", "webp", "gif"];
        let (stem, ext) = name.rsplit_once('.').unwrap_or((name.as_str(), "png"));
        let ext = ext.to_ascii_lowercase();
        if !EXTS.contains(&ext.as_str()) {
            return Err(anyhow!(VaultError::InvalidPath(name.clone())));
        }
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(anyhow!("el icono es demasiado grande (máx. 2 MB)"));
        }
        let stem = onyx_core::sanitize_name(stem).unwrap_or_else(|| "icono".into());
        let dir = s.vault.root().join("_onyx/icons");
        std::fs::create_dir_all(&dir)?;
        let file = onyx_core::unique_name(&stem, &ext, |n| dir.join(n).exists());
        std::fs::write(dir.join(&file), &bytes)?;
        s.refresh_files();
        Ok(format!("_onyx/icons/{file}"))
    })
    .await
}

/// Renombra un adjunto en contexto (F2) reescribiendo todas sus referencias.
#[tauri::command]
async fn rename_asset(
    state: State<'_, AppState>,
    old_path: String,
    new_name: String,
) -> CmdResult<onyx_assets::RenameResult> {
    let s = state.current()?;
    blocking(move || {
        let res = onyx_assets::rename(&s.vault, &old_path, &new_name)?;
        s.after_move(&MoveOutcome {
            path: res.asset.path.clone(),
            updated: res.updated.clone(),
            moved: vec![onyx_core::MovedPath {
                from: old_path.clone(),
                to: res.asset.path.clone(),
            }],
        });
        Ok(res)
    })
    .await
}

/// Versiones anteriores guardadas de una nota.
#[tauri::command]
async fn list_snapshots(state: State<'_, AppState>, path: String) -> CmdResult<Vec<Snapshot>> {
    let s = state.current()?;
    blocking(move || {
        s.vault.resolve(&path)?;
        s.history.list(&path)
    })
    .await
}

#[tauri::command]
async fn read_snapshot(state: State<'_, AppState>, path: String, id: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        s.vault.resolve(&path)?;
        s.history.read(&path, &id)
    })
    .await
}

/// Mueve una página (con su carpeta de subpáginas) dentro de `to_dir`.
#[tauri::command]
async fn move_page(
    state: State<'_, AppState>,
    path: String,
    to_dir: String,
) -> CmdResult<MoveOutcome> {
    let s = state.current()?;
    blocking(move || {
        let outcome = s.vault.move_page(&path, &to_dir)?;
        s.after_move(&outcome);
        Ok(outcome)
    })
    .await
}

/// Mueve varias notas a la vez (reorganizar el diario), reescribiendo los
/// enlaces en una sola operación. Las carpetas que quedan vacías se borran.
#[tauri::command]
async fn relocate_notes(
    state: State<'_, AppState>,
    moves: Vec<(String, String)>,
) -> CmdResult<MoveOutcome> {
    let s = state.current()?;
    blocking(move || {
        let outcome = s.vault.relocate(&moves)?;
        s.after_move(&outcome);
        let root = s.vault.root().to_path_buf();
        let mut dirs: Vec<PathBuf> = moves
            .iter()
            .filter_map(|(from, _)| root.join(from).parent().map(PathBuf::from))
            .collect();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        dirs.dedup();
        for mut dir in dirs {
            // de la más profunda hacia arriba, sin salir del vault
            while dir.starts_with(&root) && dir != root {
                let empty = fs::read_dir(&dir)
                    .map(|mut d| d.next().is_none())
                    .unwrap_or(false);
                if !empty || fs::remove_dir(&dir).is_err() {
                    break;
                }
                dir = match dir.parent() {
                    Some(p) => p.to_path_buf(),
                    None => break,
                };
            }
        }
        s.refresh_files();
        Ok(outcome)
    })
    .await
}

/// Mueve a `.trash/` un archivo cualquiera o una carpeta entera.
#[tauri::command]
async fn trash_path(
    state: State<'_, AppState>,
    path: String,
    group: Option<String>,
) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let notes: Vec<String> = s
            .files()
            .into_iter()
            .filter(|f| f == &path || f.starts_with(&format!("{path}/")))
            .collect();
        let dest = s.vault.trash_grouped(&path, group.as_deref())?;
        s.refresh_files();
        for n in notes {
            s.unindex(&n);
        }
        Ok(dest)
    })
    .await
}

/// Lo que hay en la papelera del vault.
#[tauri::command]
async fn list_trash(state: State<'_, AppState>) -> CmdResult<Vec<onyx_core::TrashEntry>> {
    let s = state.current()?;
    blocking(move || s.vault.list_trash()).await
}

/// Restaura de la papelera (a su ruta original) y devuelve las rutas nuevas.
#[tauri::command]
async fn restore_trash(
    app: AppHandle,
    state: State<'_, AppState>,
    names: Vec<String>,
) -> CmdResult<Vec<String>> {
    let s = state.current()?;
    blocking(move || {
        let mut restored = Vec::new();
        for name in &names {
            restored.push(s.vault.restore_trash(name)?);
        }
        s.refresh_files();
        let added: Vec<String> = s
            .files()
            .into_iter()
            .filter(|f| {
                restored
                    .iter()
                    .any(|r| f == r || f.starts_with(&format!("{r}/")))
            })
            .collect();
        for rel in added.iter().filter(|r| is_note(std::path::Path::new(r))) {
            s.index_note(rel);
        }
        let _ = app.emit("vault-changed", ChangedNotes { paths: added });
        Ok(restored)
    })
    .await
}

/// Borra para siempre de la papelera (`names` vacío = vaciarla entera).
#[tauri::command]
async fn purge_trash(state: State<'_, AppState>, names: Vec<String>) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        if names.is_empty() {
            s.vault.empty_trash()?;
        }
        for name in &names {
            s.vault.purge_trash(name)?;
        }
        Ok(())
    })
    .await
}

/// Notas que enlazan a `path`, agrupadas, con el contexto de cada enlace.
#[tauri::command]
async fn backlinks(state: State<'_, AppState>, path: String) -> CmdResult<Vec<Backlink>> {
    let s = state.current()?;
    blocking(move || {
        let files = s.files();
        let set: HashSet<&str> = files.iter().map(String::as_str).collect();
        let wiki = WikiIndex::new(&files);
        let mut out: Vec<Backlink> = Vec::new();
        for row in s.linkers(&path, &wiki, &set)? {
            let line = ContextLine {
                line: row.line,
                context: row.context,
            };
            match out.last_mut() {
                Some(b) if b.path == row.src => {
                    if b.lines.last().map(|l| l.line) != Some(line.line) {
                        b.lines.push(line);
                    }
                }
                _ => out.push(Backlink {
                    title: note_title(&row.src),
                    path: row.src,
                    lines: vec![line],
                }),
            }
        }
        Ok(out)
    })
    .await
}

/// Notas que escriben el título de `path` sin enlazarlo.
#[tauri::command]
async fn unlinked_mentions(state: State<'_, AppState>, path: String) -> CmdResult<Vec<MentionHit>> {
    let s = state.current()?;
    blocking(move || {
        let title = note_title(&path);
        if title.chars().count() < 3 {
            return Ok(Vec::new());
        }
        let candidates = s.index.lock().phrase(&title, 200)?;
        let mut out = Vec::new();
        // (el índice también tiene el texto de los PDF: esos no se enlazan)
        for src in candidates
            .into_iter()
            .filter(|p| p != &path && !pdf_text::is_pdf(p))
        {
            let Ok(note) = s.vault.read_note(&src) else {
                continue;
            };
            for m in facts::find_mentions(&note.body, &title) {
                out.push(MentionHit {
                    path: src.clone(),
                    title: note_title(&src),
                    line: m.line,
                    context: m.context,
                    start: m.start as u32,
                    end: m.end as u32,
                });
                if out.len() >= 100 {
                    return Ok(out);
                }
            }
        }
        Ok(out)
    })
    .await
}

/// Convierte una mención en `[[enlace]]` a `target` (si el texto no cambió).
#[tauri::command]
async fn link_mention(
    state: State<'_, AppState>,
    src: String,
    start: u32,
    end: u32,
    target: String,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        let note = s.vault.read_note(&src)?;
        let (start, end) = (start as usize, end as usize);
        let title = note_title(&target);
        let Some(found) = note.body.get(start..end) else {
            return Err(anyhow!(VaultError::NotFound(src.clone())));
        };
        if found.to_lowercase() != title.to_lowercase() {
            return Err(anyhow!(VaultError::NotFound(src.clone())));
        }
        let files = s.files();
        let name = if resolve_wiki(&src, &title, &files).as_deref() == Some(target.as_str()) {
            title.clone()
        } else {
            format!("/{}", target.strip_suffix(".md").unwrap_or(&target))
        };
        let link = if found == name {
            format!("[[{name}]]")
        } else {
            format!("[[{name}|{found}]]")
        };
        let body = format!("{}{link}{}", &note.body[..start], &note.body[end..]);
        if let Some(previous) = s.vault.write_note(&src, None, &body)? {
            s.keep_previous(&src, &previous);
            s.remember_write(&src);
            s.index_note(&src);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn list_tags(state: State<'_, AppState>) -> CmdResult<Vec<TagCount>> {
    let s = state.current()?;
    blocking(move || s.index.lock().tags()).await
}

#[tauri::command]
async fn notes_with_tag(state: State<'_, AppState>, tag: String) -> CmdResult<Vec<String>> {
    let s = state.current()?;
    blocking(move || s.index.lock().notes_with_tag(&tag)).await
}

#[tauri::command]
async fn list_tasks(state: State<'_, AppState>) -> CmdResult<Vec<TaskInfo>> {
    let s = state.current()?;
    blocking(move || s.index.lock().tasks()).await
}

/// Todos los adjuntos del vault con las notas que los usan (huérfanos = ninguna).
#[tauri::command]
async fn asset_library(state: State<'_, AppState>) -> CmdResult<Vec<AssetUsage>> {
    let s = state.current()?;
    blocking(move || {
        let files = s.files();
        let set: HashSet<&str> = files.iter().map(String::as_str).collect();
        let wiki = WikiIndex::new(&files);
        let mut out = Vec::new();
        let config = config_file("onyx").unwrap_or_default();
        for path in files.iter().filter(|f| {
            let p = std::path::Path::new(f);
            !is_note(p) && !is_text_file(p) && f.as_str() != config
        }) {
            let name = onyx_core::links::base_name(path).to_string();
            let size = fs::metadata(s.vault.root().join(path)).map_or(0, |m| m.len());
            let mut used_by: Vec<String> = s
                .linkers(path, &wiki, &set)?
                .into_iter()
                .map(|r| r.src)
                .collect();
            used_by.dedup();
            out.push(AssetUsage {
                kind: onyx_assets::asset_kind(&name).to_string(),
                path: path.clone(),
                name,
                size,
                used_by,
            });
        }
        Ok(out)
    })
    .await
}

/// Contenido completo de un archivo de texto del vault (plantillas).
#[tauri::command]
async fn read_text(state: State<'_, AppState>, path: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || s.vault.read_raw(&path)).await
}

/// Separa frontmatter y cuerpo de un texto (para insertar plantillas).
#[tauri::command]
fn parse_frontmatter(raw: String) -> NoteContent {
    let (frontmatter, body) = onyx_core::split_frontmatter(&raw);
    NoteContent {
        path: String::new(),
        frontmatter,
        body,
    }
}

#[tauri::command]
async fn read_vault_config(state: State<'_, AppState>) -> CmdResult<VaultConfig> {
    let s = state.current()?;
    blocking(move || {
        let read = |k| config_file(k).and_then(|f| s.vault.read_json(f));
        Ok(VaultConfig {
            onyx: read("onyx"),
            daily_notes: read("daily_notes"),
            templates: read("templates"),
            templater: read("templater"),
            types: read("types"),
            appearance: read("appearance"),
        })
    })
    .await
}

/// Escribe claves en un archivo de configuración (conserva las demás).
#[tauri::command]
async fn write_vault_config(
    state: State<'_, AppState>,
    kind: String,
    patch: serde_json::Value,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        let writable = ["onyx", "daily_notes", "templates", "types"];
        let Some(file) = config_file(&kind).filter(|_| writable.contains(&kind.as_str())) else {
            return Err(anyhow!(VaultError::InvalidPath(kind)));
        };
        s.vault.merge_json(file, &patch)?;
        s.remember_write(file);
        Ok(())
    })
    .await
}

/// Todos los archivos del vault con sus propiedades, etiquetas y enlaces
/// resueltos: la materia prima de las bases de datos y las consultas.
#[tauri::command]
async fn note_records(state: State<'_, AppState>) -> CmdResult<Vec<NoteRecord>> {
    let s = state.current()?;
    blocking(move || {
        let files = s.files();
        let set: HashSet<&str> = files.iter().map(String::as_str).collect();
        let wiki = WikiIndex::new(&files);
        let (notes, links) = {
            let idx = s.index.lock();
            (idx.records()?, idx.all_links()?)
        };
        let mut by_path: HashMap<String, onyx_search::IndexedNote> =
            notes.into_iter().map(|n| (n.path.clone(), n)).collect();
        let mut links_by: HashMap<String, Vec<RecordLink>> = HashMap::new();
        for row in &links {
            let path = s.resolve_row(row, &wiki, &set);
            links_by
                .entry(row.src.clone())
                .or_default()
                .push(RecordLink {
                    target: row.target.clone(),
                    path,
                    embed: row.kind == "embed" || row.kind == "image",
                });
        }
        let ms = |t: Option<SystemTime>| {
            t.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as i64)
        };
        let config = config_file("onyx").unwrap_or_default();
        let mut out = Vec::with_capacity(files.len());
        for path in files.iter().filter(|f| f.as_str() != config) {
            let meta = fs::metadata(s.vault.root().join(path)).ok();
            let mtime = ms(meta.as_ref().and_then(|m| m.modified().ok()));
            let ctime = ms(meta.as_ref().and_then(|m| m.created().ok()));
            let note = by_path.remove(path);
            let (frontmatter, fields, tags) = match note {
                Some(n) => (
                    n.frontmatter,
                    n.fields
                        .into_iter()
                        .map(|f| RecordField {
                            key: f.key,
                            value: f.value,
                            line: f.line,
                        })
                        .collect(),
                    n.tags,
                ),
                None => (serde_json::Value::Null, Vec::new(), Vec::new()),
            };
            out.push(NoteRecord {
                path: path.clone(),
                size: meta.as_ref().map_or(0, |m| m.len()),
                ctime: if ctime == 0 { mtime } else { ctime },
                mtime,
                frontmatter: if frontmatter.is_object() {
                    frontmatter
                } else {
                    serde_json::json!({})
                },
                fields,
                tags,
                links: links_by.remove(path).unwrap_or_default(),
            });
        }
        Ok(out)
    })
    .await
}

/// Cambia (o quita) una propiedad del frontmatter de una nota.
#[tauri::command]
async fn set_property(
    state: State<'_, AppState>,
    path: String,
    key: String,
    value: Option<serde_json::Value>,
    remove: Option<bool>,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        let value = (!remove.unwrap_or(false)).then(|| value.unwrap_or(serde_json::Value::Null));
        if let Some(previous) = s.vault.set_property(&path, &key, value.as_ref())? {
            s.keep_previous(&path, &previous);
            s.remember_write(&path);
            s.index_note(&path);
        }
        Ok(())
    })
    .await
}

/// Escribe un archivo de texto que no es una nota (bases `.base`).
#[tauri::command]
async fn write_text(state: State<'_, AppState>, path: String, content: String) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        let existed = s.vault.resolve(&path)?.exists();
        if let Some(previous) = s.vault.write_text(&path, &content)? {
            s.keep_previous(&path, &previous);
        }
        s.remember_write(&path);
        if !existed {
            s.refresh_files();
        }
        Ok(())
    })
    .await
}

/// Crea un archivo nuevo (`md` o `base`) cuyo nombre es el título.
#[tauri::command]
async fn create_file(
    state: State<'_, AppState>,
    dir: String,
    title: String,
    fallback: String,
    ext: String,
    content: Option<String>,
) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let rel = s.vault.create_file(
            &dir,
            &title,
            &fallback,
            &ext,
            content.as_deref().unwrap_or(""),
        )?;
        s.remember_write(&rel);
        s.refresh_files();
        if is_note(std::path::Path::new(&rel)) {
            s.index_note(&rel);
        }
        Ok(rel)
    })
    .await
}

/// Fragmentos CSS activos de Obsidian (para leer sus callouts personalizados).
#[tauri::command]
async fn css_snippets(state: State<'_, AppState>) -> CmdResult<Vec<CssSnippet>> {
    let s = state.current()?;
    blocking(move || {
        let enabled = s
            .vault
            .read_json(".obsidian/appearance.json")
            .and_then(|a| a.get("enabledCssSnippets").cloned())
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        let mut out = Vec::new();
        for name in enabled.iter().filter_map(|v| v.as_str()) {
            if name.contains(['/', '\\']) || name.starts_with('.') {
                continue;
            }
            if let Ok(css) = s.vault.read_raw(&format!(".obsidian/snippets/{name}.css")) {
                out.push(CssSnippet {
                    name: name.to_string(),
                    css,
                });
            }
        }
        Ok(out)
    })
    .await
}

/// Idiomas del corrector: el del sistema (`es_ES.UTF-8` → `es_ES`) y el
/// inglés. Los que no tienen diccionario instalado se ignoran.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn spell_languages(lang: Option<&str>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(l) = lang
        .and_then(|l| l.split(['.', '@']).next())
        .filter(|l| !l.is_empty() && *l != "C" && *l != "POSIX")
    {
        out.push(l.to_string());
    }
    if !out.iter().any(|l| l.starts_with("en")) {
        out.push("en_US".into());
    }
    out
}

/// Configuración de la app (una sola vez: el macro incrusta toda la interfaz).
fn context() -> tauri::Context {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    if let Some(code) = cli::run(context) {
        std::process::exit(code);
    }
    #[cfg(all(feature = "perfil", target_os = "linux"))]
    perfil::install();
    // Linux: la ventana se presenta como `com.onyx.notes` (el nombre de su
    // lanzador .desktop) y no como el binario (`onyx-desktop`): así docks y
    // barras de tareas la asocian a su icono anclado (si no, ese icono se
    // queda «cargando» para siempre y la ventana sale aparte, sin icono).
    // Va antes de iniciar GTK, que fija con él el app_id de Wayland y la
    // clase de X11.
    #[cfg(target_os = "linux")]
    gtk::glib::set_prgname(Some("com.onyx.notes"));
    // AppImage: el programa arranca en la carpeta del AppImage (WebKit busca
    // allí sus procesos auxiliares). Mientras se mira si ya hay un Onyx
    // abierto, la carpeta es la de verdad, para que `onyx nota.md` con una
    // ruta relativa llegue bien a la ventana que ya está; en `setup` se vuelve.
    #[cfg(target_os = "linux")]
    let appimage_dir = std::env::var_os("APPDIR").and_then(|_| {
        let inside = std::env::current_dir().ok()?;
        std::env::set_current_dir(loose::launch_dir()).ok()?;
        Some(inside)
    });
    let builder = vault_files::register(tauri::Builder::default().plugin(logs::plugin()));
    // Escritorio: una sola ventana de Onyx (abrirlo otra vez trae la que hay:
    // dos procesos escribiendo el mismo proyecto acabarían pisándose), su
    // tamaño y posición se recuerdan, y se actualiza solo (en el móvil, la tienda)
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            // `onyx nota.md` (o «Abrir con») con Onyx ya abierto: a esta ventana
            let files =
                loose::paths_from_args(args.into_iter().skip(1), std::path::Path::new(&cwd));
            if app.state::<AppState>().loose.push_pending(files) {
                let _ = app.emit("loose-open", ());
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::VISIBLE
                        - tauri_plugin_window_state::StateFlags::DECORATIONS,
                )
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    builder
        .manage(AppState::default())
        .manage(ai::AiRuns::default())
        .setup(move |app| {
            #[cfg(target_os = "linux")]
            if let Some(dir) = &appimage_dir {
                let _ = std::env::set_current_dir(dir);
            }
            let handle = app.handle().clone();
            logs::start(&handle);
            // `onyx nota.md`, doble clic o «Abrir con» (Linux y Windows: llega
            // como argumento; macOS, con `RunEvent::Opened`)
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                let files = loose::paths_from_args(std::env::args().skip(1), &loose::launch_dir());
                app.state::<AppState>().loose.push_pending(files);
            }
            // lo que dejó una actualización ya instalada (instalador, APK)
            let leftovers = handle.clone();
            std::thread::spawn(move || media::clean_update_leftovers(&leftovers));
            // tamaño inicial: el de la configuración, sin pasarse de la pantalla
            // (solo la primera vez: luego, el que tenía al cerrarse)
            #[cfg(desktop)]
            let first_run = handle
                .path()
                .app_config_dir()
                .map(|d| !d.join(tauri_plugin_window_state::DEFAULT_FILENAME).exists())
                .unwrap_or(true);
            // la ventana se crea aquí y no desde la configuración: así nace con un
            // tamaño que cabe en la pantalla (sin gestor de ventanas, GTK la
            // mostraba primero con el de la configuración, medio fuera en 1366x768)
            let conf = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or_else(|| anyhow!("falta la ventana en tauri.conf.json"))?;
            #[allow(unused_mut)]
            let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), &conf)?;
            // solo compilaciones de medida en Windows (`--features perfil`): el puerto de
            // depuración de WebView2 por el que scripts/rendimiento/windows.mjs maneja la app
            // (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS no llega en CI); los primeros
            // argumentos son los que pone wry y que esto sustituye
            #[cfg(all(windows, feature = "perfil"))]
            if let Ok(port) = std::env::var("ONYX_PERFIL_PUERTO") {
                window = window.additional_browser_args(&format!(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
                     --remote-debugging-port={port} --remote-allow-origins=*"
                ));
            }
            // se enseña cuando la página ya cargó (con el fondo del tema), o
            // antes si la interfaz lo pide; nunca el recuadro blanco
            #[cfg(desktop)]
            {
                window = window.on_page_load(|w, load| {
                    if load.event() == tauri::webview::PageLoadEvent::Finished {
                        let _ = w.show();
                    }
                });
            }
            #[cfg(desktop)]
            if first_run {
                if let Some(m) = app.primary_monitor().ok().flatten().or_else(|| {
                    app.available_monitors()
                        .ok()
                        .and_then(|v| v.into_iter().next())
                }) {
                    let (x, y, width, height) = first_geometry(&m);
                    window = window.inner_size(width, height).position(x, y);
                }
            }
            let main_window = window.build()?;
            #[cfg(mobile)]
            drop(main_window);
            #[cfg(desktop)]
            {
                let w = main_window;
                fit_window(&w, first_run);
                // la ventana nace oculta y la muestra la interfaz cuando ya pintó
                // (sin el destello blanco); por si la interfaz no llega a hacerlo
                let w = w.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    let _ = w.show();
                });
            }
            // la rueda del ratón desplaza la página con suavidad (no a saltos) y
            // el corrector ortográfico funciona (WebKitGTK lo trae apagado):
            // en el idioma del sistema y en inglés, si están sus diccionarios
            #[cfg(target_os = "linux")]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.with_webview(|wv| {
                    use webkit2gtk::{SettingsExt, WebContextExt, WebViewExt};
                    if let Some(s) = wv.inner().settings() {
                        s.set_enable_smooth_scrolling(true);
                    }
                    if let Some(ctx) = wv.inner().context() {
                        let langs = spell_languages(std::env::var("LANG").ok().as_deref());
                        let langs: Vec<&str> = langs.iter().map(String::as_str).collect();
                        ctx.set_spell_checking_languages(&langs);
                        ctx.set_spell_checking_enabled(true);
                    }
                    // si el proceso web se cae (p. ej. al actualizar el sistema con
                    // Onyx abierto: cambian librerías que tenía cargadas), la
                    // ventana se quedaba gris para siempre: se vuelve a cargar.
                    // Lo escrito ya está guardado (se guarda al teclear). Con más
                    // de 3 caídas en un minuto se deja de insistir.
                    // pellizcar el touchpad ampliaba la ventana entera (zoom de
                    // página de WebKitGTK, sin botón para volver y con los menús
                    // descolocados): se ignora. El zoom de la app va con Ctrl+rueda
                    // o Ctrl + / −, y el grafo, el PDF y el tablero tienen el suyo.
                    {
                        // la señal «event» llega antes que los gestos del widget
                        use gtk::prelude::WidgetExt;
                        wv.inner().connect_event(|_, ev| {
                            if ev.event_type() == gtk::gdk::EventType::TouchpadPinch {
                                gtk::glib::Propagation::Stop
                            } else {
                                gtk::glib::Propagation::Proceed
                            }
                        });
                    }
                    let crashes = std::sync::Mutex::new(Vec::<std::time::Instant>::new());
                    wv.inner()
                        .connect_web_process_terminated(move |view, reason| {
                            log::error!(
                                "el proceso web terminó ({reason:?}); se recarga la ventana"
                            );
                            let mut recent = crashes.lock().unwrap_or_else(|e| e.into_inner());
                            recent.retain(|t| t.elapsed() < std::time::Duration::from_secs(60));
                            recent.push(std::time::Instant::now());
                            if recent.len() <= 3 {
                                view.reload();
                            }
                        });
                });
            }
            onyx_sync::configure_process();
            // Git por HTTPS en Android: certificados raíz del sistema
            #[cfg(target_os = "android")]
            if let Ok(cache) = handle.path().app_cache_dir() {
                if let Err(err) = onyx_sync::use_system_ca_bundle(&cache) {
                    log::warn!("sin certificados para Git: {err:#}");
                }
            }
            if let Some(root) = load_settings(&handle) {
                if let Err(err) = open_session(&handle, &app.state::<AppState>(), &root) {
                    log::warn!("no se pudo reabrir el vault guardado: {err:#}");
                }
            }
            Ok(())
        })
        // archivos soltados en la ventana (Linux): la interfaz solo podrá abrir
        // como archivo suelto lo que el usuario soltó de verdad
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window.state::<AppState>().loose.offer(paths);
            }
            // Windows no avisa de un acento nuevo: se relee al cambiar de
            // tema o al volver a la ventana (en Linux llegan solos)
            #[cfg(windows)]
            if matches!(
                event,
                tauri::WindowEvent::ThemeChanged(_) | tauri::WindowEvent::Focused(true)
            ) {
                system_colors::refresh(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            vault_info,
            loose::loose_pending,
            system_colors::system_colors,
            loose::loose_open_dropped,
            #[cfg(desktop)]
            loose::loose_pick,
            #[cfg(desktop)]
            loose::loose_reveal,
            loose::loose_read,
            loose::loose_write,
            loose::loose_close,
            open_vault,
            list_vaults,
            reorder_vaults,
            open_vault_folder,
            forget_vault,
            delete_vault,
            close_vault,
            default_vaults_dir,
            set_ui_lang,
            set_vaults_dir,
            create_vault,
            rename_vault,
            index_status,
            page_icons,
            list_notes,
            list_files,
            read_note,
            write_note,
            create_note,
            delete_note,
            rename_note,
            resolve_link,
            search_notes,
            ingest_asset,
            rename_asset,
            list_snapshots,
            read_snapshot,
            restore_snapshot,
            move_page,
            relocate_notes,
            trash_path,
            save_icon,
            list_trash,
            restore_trash,
            purge_trash,
            link_preview::link_preview,
            logs::client_log,
            logs::open_logs,
            covers::cover_search,
            covers::cover_download,
            covers::cover_save,
            covers::cover_release,
            media::ingest_path,
            media::reveal_path,
            media::open_vault_file,
            media::clipboard_files,
            media::copy_text,
            media::latest_release,
            #[cfg(target_os = "android")]
            media::download_update,
            export::export_save,
            export::export_pdf,
            backlinks,
            unlinked_mentions,
            link_mention,
            list_tags,
            notes_with_tag,
            list_tasks,
            asset_library,
            read_text,
            parse_frontmatter,
            read_vault_config,
            write_vault_config,
            note_records,
            set_property,
            write_text,
            create_file,
            css_snippets,
            import_notion,
            ai::ai_settings,
            ai::ai_save_settings,
            ai::ai_run,
            ai::ai_cancel,
            plugins::list_plugins,
            plugins::plugin_source,
            plugins::set_plugin_enabled,
            plugins::plugin_data,
            plugins::save_plugin_data,
            sync::sync_info,
            sync::sync_init,
            sync::sync_set_remote,
            sync::sync_remove_remote,
            sync::sync_save_settings,
            sync::sync_now,
            sync::sync_resolve,
            sync::sync_abort,
            sync::github_device_start,
            sync::github_device_poll,
            sync::github_set_token,
            sync::github_logout,
            sync::github_account,
            sync::github_repos,
            sync::github_create_repo,
            sync::clone_vault
        ])
        .build(context())
        .expect("error ejecutando Onyx")
        .run(|_app, _event| {
            // macOS: abrir un .md con Onyx llega como evento, no como argumento
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                let files: Vec<String> = urls.iter().map(|u| u.to_string()).collect();
                let files = loose::paths_from_args(files, std::path::Path::new("/"));
                if _app.state::<AppState>().loose.push_pending(files) {
                    let _ = _app.emit("loose-open", ());
                }
            }
        });
}

#[cfg(test)]
mod tests {

    #[test]
    fn carpeta_de_proyectos_en_el_idioma_sin_mover_la_que_ya_hay() {
        let base = tempfile::tempdir().unwrap();
        let b = base.path();
        // instalación nueva: el nombre sigue el idioma de la interfaz
        assert_eq!(projects_folder(b, "en"), b.join("projects"));
        assert_eq!(projects_folder(b, ""), b.join("projects"));
        assert_eq!(projects_folder(b, "es"), b.join("proyectos"));
        // quien ya tiene «proyectos» la conserva aunque la interfaz esté en inglés
        std::fs::create_dir(b.join("proyectos")).unwrap();
        assert_eq!(projects_folder(b, "en"), b.join("proyectos"));
        // y al revés
        let otra = tempfile::tempdir().unwrap();
        std::fs::create_dir(otra.path().join("projects")).unwrap();
        assert_eq!(
            projects_folder(otra.path(), "es"),
            otra.path().join("projects")
        );
    }

    /// Leer las notas no es cambiarlas: el vigilante las relee al recibir un
    /// aviso, y si esa lectura contara como cambio se avisaba a sí mismo sin
    /// fin (CPU al 100 % en reposo, más con miles de notas).
    #[test]
    fn leer_una_nota_no_cuenta_como_cambio() {
        use notify::RecursiveMode;
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("Nota.md");
        fs::write(&note, "# hola").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _w = watch::watch(
            dir.path(),
            RecursiveMode::Recursive,
            Duration::from_millis(50),
            "prueba",
            move |r| {
                let _ = tx.send(r);
            },
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let relevant = |rx: &std::sync::mpsc::Receiver<watch::Batch>| {
            let mut n = 0;
            while let Ok(Ok(events)) = rx.recv_timeout(Duration::from_millis(400)) {
                n += events.iter().filter(|e| changes_content(&e.kind)).count();
            }
            n
        };
        for _ in 0..3 {
            let _ = fs::read(&note).unwrap();
        }
        assert_eq!(relevant(&rx), 0, "leer no debe avisar de cambios");
        fs::write(&note, "# adiós").unwrap();
        assert!(relevant(&rx) > 0, "escribir sí");
    }
    use super::*;

    #[test]
    fn el_codigo_de_error_sobrevive_al_contexto() {
        let e = anyhow::Error::new(VaultError::AlreadyExists("x".into())).context("al renombrar");
        assert_eq!(CmdError::from(e).code, "exists");
        assert_eq!(CmdError::from(anyhow!("otra cosa")).code, "io");
    }

    #[test]
    fn carpeta_libre_para_nombres_repetidos() {
        let dir = std::env::temp_dir().join(format!("onyx-free-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("Notas")).unwrap();
        // vacía: vale al crear, no al renombrar
        assert_eq!(free_folder(&dir, "Notas", true, None), dir.join("Notas"));
        assert_eq!(free_folder(&dir, "Notas", false, None), dir.join("Notas 2"));
        fs::write(dir.join("Notas/a.md"), "a").unwrap();
        fs::create_dir_all(dir.join("Notas 2")).unwrap();
        fs::write(dir.join("Notas 2/b.md"), "b").unwrap();
        assert_eq!(free_folder(&dir, "Notas", true, None), dir.join("Notas 3"));
        // la propia carpeta no cuenta como ocupada
        assert_eq!(
            free_folder(&dir, "Notas", false, Some(&dir.join("Notas"))),
            dir.join("Notas")
        );
        assert_eq!(free_folder(&dir, "Libre", false, None), dir.join("Libre"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn idiomas_del_corrector() {
        assert_eq!(spell_languages(Some("es_ES.UTF-8")), ["es_ES", "en_US"]);
        assert_eq!(spell_languages(Some("en_GB.UTF-8")), ["en_GB"]);
        assert_eq!(spell_languages(Some("C")), ["en_US"]);
        assert_eq!(spell_languages(None), ["en_US"]);
    }

    #[test]
    fn exportar_bindings_ts() {
        VaultInfo::export_all().unwrap();
        VaultEntry::export_all().unwrap();
        PageIcon::export_all().unwrap();
        CmdError::export_all().unwrap();
        Backlink::export_all().unwrap();
        MentionHit::export_all().unwrap();
        AssetUsage::export_all().unwrap();
        VaultConfig::export_all().unwrap();
        NoteRecord::export_all().unwrap();
        CssSnippet::export_all().unwrap();
        sync::SyncInfo::export_all().unwrap();
        loose::LooseTarget::export_all().unwrap();
        loose::LooseDoc::export_all().unwrap();
        loose::LooseChanged::export_all().unwrap();
        system_colors::SystemColors::export_all().unwrap();
        plugins::PluginInfo::export_all().unwrap();
        ai::AiSettings::export_all().unwrap();
        ai::AiMessage::export_all().unwrap();
        ai::AiEvent::export_all().unwrap();
    }
}
