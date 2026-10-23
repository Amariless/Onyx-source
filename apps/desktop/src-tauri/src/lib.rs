//! Shell de escritorio de Onyx: expone el núcleo (onyx-core) como comandos
//! IPC tipados y vigila el vault para notificar cambios externos a la UI.
//!
//! Concurrencia: el estado es una única `Session` inmutable detrás de un
//! `Arc`; cada pieza mutable tiene su propio candado y nunca se sostienen dos
//! a la vez (imposible un deadlock). Todos los comandos son async y el trabajo
//! de disco corre en hilos de bloqueo: la UI nunca se congela.

use anyhow::{anyhow, Result};
use notify_debouncer_full::{
    new_debouncer, notify::RecommendedWatcher, Debouncer, RecommendedCache,
};
use onyx_core::facts::{self, NoteFacts, TaskInfo};
use onyx_core::history::{History, Snapshot};
use onyx_core::links::{resolve_markdown, resolve_wiki};
use onyx_core::{
    is_hidden_rel, is_note, note_title, text::plain_text, ChangedNotes, MoveOutcome, NoteContent,
    NoteSummary, Vault, VaultError,
};
use onyx_search::{FileStamp, LinkRow, SearchHit, SearchIndex, TagCount};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct VaultInfo {
    pub root: String,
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
}

/// Archivo de configuración para cada clave de `VaultConfig`.
fn config_file(kind: &str) -> Option<&'static str> {
    match kind {
        "onyx" => Some("_onyx/config.json"),
        "daily_notes" => Some(".obsidian/daily-notes.json"),
        "templates" => Some(".obsidian/templates.json"),
        "templater" => Some(".obsidian/plugins/templater-obsidian/data.json"),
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
            .find_map(|c| c.downcast_ref::<VaultError>())
            .map(VaultError::code)
            .unwrap_or("io");
        CmdError {
            code: code.to_string(),
            message: format!("{e:#}"),
        }
    }
}

type CmdResult<T> = std::result::Result<T, CmdError>;

struct WatcherGuard {
    _debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

/// Un vault abierto con todo lo que cuelga de él.
struct Session {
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
}

impl Session {
    fn refresh_files(&self) {
        if let Ok(files) = self.vault.all_files() {
            *self.files.write().unwrap() = files;
        }
    }

    fn files(&self) -> Vec<String> {
        self.files.read().unwrap().clone()
    }

    fn remember_write(&self, rel: &str) {
        if let Ok(content) = fs::read(self.vault.root().join(rel)) {
            let hash = blake3::hash(&content);
            self.own_writes
                .lock()
                .unwrap()
                .insert(rel.to_string(), hash);
            self.last_written
                .lock()
                .unwrap()
                .insert(rel.to_string(), hash);
        }
    }

    /// Red de seguridad: guarda en el historial lo que había antes de sobrescribir.
    /// Si venía de fuera de la app, se guarda siempre (sin esperar el intervalo).
    fn keep_previous(&self, rel: &str, previous: &str) {
        let external =
            self.last_written.lock().unwrap().get(rel) != Some(&blake3::hash(previous.as_bytes()));
        if let Err(e) = self.history.record_with(rel, previous, external) {
            eprintln!("onyx: no se pudo guardar el historial de {rel}: {e:#}");
        }
    }

    fn index_note(&self, rel: &str) {
        let path = self.vault.root().join(rel);
        let stamp = stamp_of(&path);
        match self.vault.read_note(rel) {
            Ok(note) => {
                let facts = facts::extract(&note.body, &note.frontmatter);
                let _ = self.index.lock().unwrap().update_note(
                    rel,
                    &note_title(rel),
                    &plain_text(&note.body),
                    &facts,
                    stamp,
                );
            }
            Err(_) => {
                let _ = self.index.lock().unwrap().remove_note(rel);
            }
        }
    }

    fn unindex(&self, rel: &str) {
        let _ = self.index.lock().unwrap().remove_note(rel);
    }

    /// Tras mover/renombrar: lista de archivos, índice y marcas de escritura propia.
    fn after_move(&self, outcome: &MoveOutcome) {
        self.refresh_files();
        for m in &outcome.moved {
            if is_note(std::path::Path::new(&m.from)) {
                self.unindex(&m.from);
                self.index_note(&m.to);
            }
            self.remember_write(&m.to);
        }
        for rel in &outcome.updated {
            self.remember_write(rel);
            self.index_note(rel);
        }
    }

    /// ¿A qué archivo lleva este enlace guardado en el índice?
    fn resolve_row(&self, row: &LinkRow, files: &[String], set: &HashSet<&str>) -> Option<String> {
        if row.kind == "wiki" || row.kind == "embed" {
            resolve_wiki(&row.src, &row.target, files)
        } else {
            resolve_markdown(&row.src, &row.target, |p| set.contains(p))
                .filter(|p| set.contains(p.as_str()))
        }
    }

    /// Notas (distintas de `path`) con enlaces que llevan a `path`.
    fn linkers(&self, path: &str, files: &[String], set: &HashSet<&str>) -> Result<Vec<LinkRow>> {
        let rows = self
            .index
            .lock()
            .unwrap()
            .links_with_key(&facts::path_key(path))?;
        Ok(rows
            .into_iter()
            .filter(|r| r.src != path && self.resolve_row(r, files, set).as_deref() == Some(path))
            .collect())
    }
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
}

impl AppState {
    fn current(&self) -> CmdResult<Arc<Session>> {
        self.session
            .read()
            .unwrap()
            .clone()
            .ok_or_else(|| CmdError {
                code: "no_vault".into(),
                message: "no hay ningún vault abierto".into(),
            })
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

fn load_settings(app: &AppHandle) -> Option<String> {
    let raw = fs::read_to_string(settings_path(app).ok()?).ok()?;
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()?
        .get("vault")?
        .as_str()
        .map(String::from)
}

fn save_settings(app: &AppHandle, root: &str) -> Result<()> {
    let path = settings_path(app)?;
    onyx_core::atomic_write(&path, &serde_json::json!({ "vault": root }).to_string())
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
    let (tx, rx) = std::sync::mpsc::channel();
    let mut debouncer = new_debouncer(Duration::from_millis(300), None, move |events| {
        let _ = tx.send(events);
    })?;
    debouncer.watch(session.vault.root(), notify::RecursiveMode::Recursive)?;
    let weak = Arc::downgrade(&session);
    std::thread::spawn(move || {
        while let Ok(Ok(events)) = rx.recv() {
            let Some(session) = weak.upgrade() else { break };
            let mut rels: Vec<String> = events
                .iter()
                .flat_map(|e| e.paths.iter())
                .filter_map(|p| session.vault.relativize(p))
                .filter(|rel| !is_hidden_rel(rel))
                .collect();
            rels.sort();
            rels.dedup();
            if rels.is_empty() {
                continue;
            }
            session.refresh_files();
            let mut changed = Vec::new();
            for rel in rels {
                let path = session.vault.root().join(&rel);
                if !is_note(&path) {
                    changed.push(rel); // adjuntos: la UI refresca vistas previas
                    continue;
                }
                if !path.exists() {
                    session.unindex(&rel);
                    changed.push(rel);
                    continue;
                }
                if path.is_dir() {
                    continue;
                }
                let own = fs::read(&path).ok().map(|c| blake3::hash(&c));
                let mut writes = session.own_writes.lock().unwrap();
                if own.is_some() && writes.get(&rel) == own.as_ref() {
                    writes.remove(&rel);
                    continue;
                }
                drop(writes);
                session.index_note(&rel);
                changed.push(rel);
            }
            if !changed.is_empty() {
                let _ = app.emit("vault-changed", ChangedNotes { paths: changed });
            }
        }
    });
    Ok(WatcherGuard {
        _debouncer: debouncer,
    })
}

fn open_session(app: &AppHandle, state: &AppState, root: &str) -> Result<VaultInfo> {
    let vault = Vault::open(root)?;
    let data = vault_data_dir(app, vault.root())?;
    let index = SearchIndex::open(&data.join("search.db"))?;
    let session = Arc::new(Session {
        index: Mutex::new(index),
        history: History::new(data.join("history")),
        files: RwLock::new(Vec::new()),
        own_writes: Mutex::new(HashMap::new()),
        last_written: Mutex::new(HashMap::new()),
        watcher: Mutex::new(None),
        vault,
    });
    session.refresh_files();
    *session.watcher.lock().unwrap() = Some(spawn_watcher(app.clone(), session.clone())?);

    // el webview solo puede leer archivos de ESTE vault
    let scope = app.asset_protocol_scope();
    if let Some(old) = state.session.read().unwrap().as_ref() {
        let _ = scope.forbid_directory(old.vault.root(), true);
    }
    scope.allow_directory(session.vault.root(), true)?;

    *state.session.write().unwrap() = Some(session.clone());
    save_settings(app, root)?;

    // indexado incremental en segundo plano: la ventana aparece al instante
    let handle = app.clone();
    std::thread::spawn(move || {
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
        let result = session.index.lock().unwrap().sync(&on_disk, |p| {
            let note = session.vault.read_note(p).ok()?;
            let facts: NoteFacts = facts::extract(&note.body, &note.frontmatter);
            Some((note_title(p), plain_text(&note.body), facts))
        });
        if let Err(e) = result {
            eprintln!("onyx: error indexando: {e:#}");
        }
        let _ = handle.emit("index-ready", ());
    });

    Ok(VaultInfo {
        root: root.to_string(),
    })
}

// ── comandos ───────────────────────────────────────────────────────────────

#[tauri::command]
fn vault_info(state: State<'_, AppState>) -> Option<VaultInfo> {
    state.session.read().unwrap().as_ref().map(|s| VaultInfo {
        root: s.vault.root().to_string_lossy().to_string(),
    })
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
    frontmatter: serde_json::Value,
    body: String,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        if let Some(previous) = s.vault.write_note(&path, &frontmatter, &body)? {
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
    blocking(move || s.index.lock().unwrap().search(&query, limit.unwrap_or(50))).await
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

/// Mueve una nota a la papelera del vault (`.trash/`).
#[tauri::command]
async fn delete_note(state: State<'_, AppState>, path: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let dest = s.vault.delete_note(&path)?;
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
        Ok(res)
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

/// Mueve a `.trash/` un archivo cualquiera o una carpeta entera.
#[tauri::command]
async fn trash_path(state: State<'_, AppState>, path: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        let notes: Vec<String> = s
            .files()
            .into_iter()
            .filter(|f| f == &path || f.starts_with(&format!("{path}/")))
            .collect();
        let dest = s.vault.trash(&path)?;
        s.refresh_files();
        for n in notes {
            s.unindex(&n);
        }
        Ok(dest)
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
        let mut out: Vec<Backlink> = Vec::new();
        for row in s.linkers(&path, &files, &set)? {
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
        let candidates = s.index.lock().unwrap().phrase(&title, 200)?;
        let mut out = Vec::new();
        for src in candidates.into_iter().filter(|p| p != &path) {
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
        if let Some(previous) = s.vault.write_note(&src, &note.frontmatter, &body)? {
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
    blocking(move || s.index.lock().unwrap().tags()).await
}

#[tauri::command]
async fn notes_with_tag(state: State<'_, AppState>, tag: String) -> CmdResult<Vec<String>> {
    let s = state.current()?;
    blocking(move || s.index.lock().unwrap().notes_with_tag(&tag)).await
}

#[tauri::command]
async fn list_tasks(state: State<'_, AppState>) -> CmdResult<Vec<TaskInfo>> {
    let s = state.current()?;
    blocking(move || s.index.lock().unwrap().tasks()).await
}

/// Todos los adjuntos del vault con las notas que los usan (huérfanos = ninguna).
#[tauri::command]
async fn asset_library(state: State<'_, AppState>) -> CmdResult<Vec<AssetUsage>> {
    let s = state.current()?;
    blocking(move || {
        let files = s.files();
        let set: HashSet<&str> = files.iter().map(String::as_str).collect();
        let mut out = Vec::new();
        let config = config_file("onyx").unwrap_or_default();
        for path in files
            .iter()
            .filter(|f| !is_note(std::path::Path::new(f)) && f.as_str() != config)
        {
            let name = onyx_core::links::base_name(path).to_string();
            let size = fs::metadata(s.vault.root().join(path)).map_or(0, |m| m.len());
            let mut used_by: Vec<String> = s
                .linkers(path, &files, &set)?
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
        let Some(file) = config_file(&kind).filter(|_| kind != "templater") else {
            return Err(anyhow!(VaultError::InvalidPath(kind)));
        };
        s.vault.merge_json(file, &patch)?;
        s.remember_write(file);
        Ok(())
    })
    .await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            if let Some(root) = load_settings(&handle) {
                if let Err(err) = open_session(&handle, &app.state::<AppState>(), &root) {
                    eprintln!("onyx: no se pudo reabrir el vault guardado: {err:#}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_info,
            open_vault,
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
            trash_path,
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
            write_vault_config
        ])
        .run(tauri::generate_context!())
        .expect("error ejecutando Onyx");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_codigo_de_error_sobrevive_al_contexto() {
        let e = anyhow::Error::new(VaultError::AlreadyExists("x".into())).context("al renombrar");
        assert_eq!(CmdError::from(e).code, "exists");
        assert_eq!(CmdError::from(anyhow!("otra cosa")).code, "io");
    }

    #[test]
    fn exportar_bindings_ts() {
        VaultInfo::export_all().unwrap();
        CmdError::export_all().unwrap();
        Backlink::export_all().unwrap();
        MentionHit::export_all().unwrap();
        AssetUsage::export_all().unwrap();
        VaultConfig::export_all().unwrap();
    }
}
