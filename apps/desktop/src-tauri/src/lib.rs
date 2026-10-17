//! Shell de escritorio de Onyx: expone el núcleo (onyx-core) como comandos
//! IPC tipados y vigila el vault para notificar cambios externos a la UI.

use anyhow::{bail, Result};
use notify_debouncer_full::{
    new_debouncer, notify::RecommendedWatcher, Debouncer, RecommendedCache,
};
use onyx_core::{ChangedNotes, NoteContent, NoteSummary, Vault};
use onyx_search::{SearchHit, SearchIndex};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct VaultInfo {
    pub root: String,
}

struct WatcherGuard {
    _debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

pub struct AppState {
    vault: Mutex<Option<Vault>>,
    watcher: Mutex<Option<WatcherGuard>>,
    search: Mutex<Option<SearchIndex>>,
}

/// Título para el índice: frontmatter → primer encabezado → nombre de archivo.
fn note_title_from(frontmatter: &serde_json::Value, body: &str, path: &str) -> String {
    if let Some(t) = frontmatter.get("title").and_then(|v| v.as_str()) {
        if !t.trim().is_empty() {
            return t.trim().to_string();
        }
    }
    if let Some(line) = body.lines().find(|l| l.starts_with("# ")) {
        let t = line[2..].trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn settings_path(app: &AppHandle) -> Result<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| anyhow::anyhow!("sin directorio de configuración: {e}"))?;
    Ok(dir.join("onyx.json"))
}

fn load_settings(app: &AppHandle) -> Option<String> {
    let path = settings_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()?
        .get("vault")?
        .as_str()
        .map(String::from)
}

fn save_settings(app: &AppHandle, root: &str) -> Result<()> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, serde_json::json!({ "vault": root }).to_string())?;
    Ok(())
}

/// Vigila el vault y emite `vault-changed` con las notas .md que cambian en disco.
fn spawn_watcher(app: AppHandle, root: PathBuf) -> Result<WatcherGuard> {
    let (tx, rx) = std::sync::mpsc::channel();
    let mut debouncer = new_debouncer(Duration::from_millis(400), None, move |events| {
        let _ = tx.send(events);
    })?;
    debouncer.watch(&root, notify::RecursiveMode::Recursive)?;
    std::thread::spawn(move || {
        while let Ok(Ok(events)) = rx.recv() {
            let mut paths: Vec<String> = events
                .iter()
                .flat_map(|e| e.paths.iter())
                .filter_map(|p| {
                    if p.extension().and_then(|x| x.to_str()) == Some("md") {
                        Some(p.to_string_lossy().replace('\\', "/"))
                    } else {
                        None
                    }
                })
                .collect();
            paths.sort();
            paths.dedup();
            if !paths.is_empty() {
                // el índice sigue también a los cambios hechos fuera de la app
                let state = app.state::<AppState>();
                let vault_guard = state.vault.lock().unwrap();
                if let Some(vault) = vault_guard.as_ref() {
                    let index_guard = state.search.lock().unwrap();
                    if let Some(index) = index_guard.as_ref() {
                        for p in &paths {
                            match vault.read_note(p) {
                                Ok(note) => {
                                    let title = note_title_from(&note.frontmatter, &note.body, p);
                                    let _ = index.update_note(p, &title, &note.body);
                                }
                                Err(_) => {
                                    let _ = index.remove_note(p);
                                }
                            }
                        }
                    }
                }
                let _ = app.emit("vault-changed", ChangedNotes { paths });
            }
        }
    });
    Ok(WatcherGuard {
        _debouncer: debouncer,
    })
}

fn set_vault(app: &AppHandle, state: &AppState, root: &str) -> Result<VaultInfo> {
    let vault = Vault::open(root)?;
    let guard = spawn_watcher(app.clone(), vault.root().to_path_buf())?;
    // Índice de búsqueda: caché en los datos de la app, reconstruida al abrir.
    let index_path = app
        .path()
        .app_config_dir()
        .map_err(|e| anyhow::anyhow!("sin directorio de configuración: {e}"))?
        .join("onyx-search.db");
    let index = SearchIndex::open(&index_path)?;
    let notes = vault.list_notes()?;
    let mut items = Vec::with_capacity(notes.len());
    for n in &notes {
        if let Ok(content) = vault.read_note(&n.path) {
            items.push((n.path.clone(), n.title.clone(), content.body));
        }
    }
    index.rebuild(items.into_iter())?;
    *state.search.lock().unwrap() = Some(index);
    *state.vault.lock().unwrap() = Some(vault);
    *state.watcher.lock().unwrap() = Some(guard);
    save_settings(app, root)?;
    Ok(VaultInfo {
        root: root.to_string(),
    })
}

fn with_vault<T>(state: &AppState, f: impl FnOnce(&Vault) -> Result<T>) -> Result<T> {
    let guard = state.vault.lock().unwrap();
    let Some(vault) = guard.as_ref() else {
        bail!("no hay ningún vault abierto")
    };
    f(vault)
}

#[tauri::command]
fn vault_info(state: State<'_, AppState>) -> Option<VaultInfo> {
    state.vault.lock().unwrap().as_ref().map(|v| VaultInfo {
        root: v.root().to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn open_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<VaultInfo, String> {
    set_vault(&app, &state, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_notes(state: State<'_, AppState>) -> Result<Vec<NoteSummary>, String> {
    with_vault(&state, |v| v.list_notes()).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_note(state: State<'_, AppState>, path: String) -> Result<NoteContent, String> {
    with_vault(&state, |v| v.read_note(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_note(
    state: State<'_, AppState>,
    path: String,
    frontmatter: serde_json::Value,
    body: String,
) -> Result<(), String> {
    with_vault(&state, |v| v.write_note(&path, &frontmatter, &body)).map_err(|e| e.to_string())?;
    // el índice sigue a la escritura de la app
    if let Some(index) = state.search.lock().unwrap().as_ref() {
        let title = note_title_from(&frontmatter, &body, &path);
        let _ = index.update_note(&path, &title, &body);
    }
    Ok(())
}

#[tauri::command]
fn search_notes(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let guard = state.search.lock().unwrap();
    match guard.as_ref() {
        Some(index) => index.search(&query, limit.unwrap_or(50)).map_err(|e| e.to_string()),
        None => Ok(Vec::new()),
    }
}

#[tauri::command]
fn create_note(state: State<'_, AppState>, title: String) -> Result<String, String> {
    with_vault(&state, |v| v.create_note(&title)).map_err(|e| e.to_string())
}

/// Ingresa un adjunto al vault (bytes en base64 desde el webview).
/// Deduplica por contenido: el mismo archivo nunca se guarda dos veces.
#[tauri::command]
fn ingest_asset(
    state: State<'_, AppState>,
    name: String,
    b64: String,
) -> Result<onyx_assets::IngestResult, String> {
    use base64::Engine;
    with_vault(&state, |v| {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64.as_bytes())
            .map_err(|e| anyhow::anyhow!("base64 inválido: {e}"))?;
        onyx_assets::ingest(v.root(), &bytes, &name)
    })
    .map_err(|e| e.to_string())
}

/// Renombra un asset en contexto: mueve el archivo y reescribe todas las
/// referencias del vault (F2 desde el editor).
#[tauri::command]
fn rename_asset(
    state: State<'_, AppState>,
    old_path: String,
    new_name: String,
) -> Result<onyx_assets::RenameResult, String> {
    with_vault(&state, |v| onyx_assets::rename(v.root(), &old_path, &new_name))
        .map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = AppState {
                vault: Mutex::new(None),
                watcher: Mutex::new(None),
                search: Mutex::new(None),
            };
            app.manage(state);
            if let Some(root) = load_settings(&handle) {
                if let Err(err) = set_vault(&handle, &app.state::<AppState>(), &root) {
                    eprintln!("onyx: no se pudo reabrir el vault guardado: {err}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_info,
            open_vault,
            list_notes,
            read_note,
            write_note,
            create_note,
            search_notes,
            ingest_asset,
            rename_asset
        ])
        .run(tauri::generate_context!())
        .expect("error ejecutando Onyx");
}
