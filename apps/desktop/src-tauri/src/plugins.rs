//! Plugins de Onyx: `<vault>/.onyx/plugins/<id>/` con `manifest.json` y
//! `main.js` (forma parecida a la de Obsidian). Viajan con el vault; cuáles
//! están activados se guarda en `.onyx/plugins.json`. El código se ejecuta en
//! la UI dentro de un Web Worker aislado: aquí solo se leen los archivos.

use super::{blocking, AppState, CmdResult};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    /// vault:read | vault:write | network (no se concede nunca)
    pub permissions: Vec<String>,
    pub enabled: bool,
    /// Manifiesto ilegible o sin `main.js`
    pub error: Option<String>,
}

#[derive(Deserialize, Default)]
struct Manifest {
    #[serde(default)]
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    permissions: Vec<String>,
}

fn plugins_dir(root: &Path) -> PathBuf {
    root.join(".onyx").join("plugins")
}

fn enabled_file(root: &Path) -> PathBuf {
    root.join(".onyx").join("plugins.json")
}

/// Solo `a-z0-9-_`: el id es un nombre de carpeta, nunca una ruta.
fn check_id(id: &str) -> Result<()> {
    if !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        Ok(())
    } else {
        Err(anyhow!("id de plugin no válido: {id}"))
    }
}

fn enabled_ids(root: &Path) -> Vec<String> {
    fs::read_to_string(enabled_file(root))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn list(root: &Path) -> Result<Vec<PluginInfo>> {
    let enabled = enabled_ids(root);
    let Ok(entries) = fs::read_dir(plugins_dir(root)) else {
        return Ok(vec![]);
    };
    let mut out: Vec<PluginInfo> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let id = e.file_name().to_string_lossy().to_string();
            check_id(&id).ok()?;
            let dir = e.path();
            let manifest: Result<Manifest> = fs::read_to_string(dir.join("manifest.json"))
                .map_err(anyhow::Error::from)
                .and_then(|raw| Ok(serde_json::from_str(&raw)?));
            let mut error = None;
            let m = manifest.unwrap_or_else(|e| {
                error = Some(format!("manifest.json: {e}"));
                Manifest::default()
            });
            if error.is_none() && !dir.join("main.js").is_file() {
                error = Some("falta main.js".into());
            }
            Some(PluginInfo {
                name: if m.name.is_empty() {
                    id.clone()
                } else {
                    m.name
                },
                enabled: enabled.contains(&id),
                id,
                version: m.version,
                description: m.description,
                author: m.author,
                permissions: m.permissions,
                error,
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[tauri::command]
pub async fn list_plugins(state: State<'_, AppState>) -> CmdResult<Vec<PluginInfo>> {
    let s = state.current()?;
    blocking(move || list(s.vault.root())).await
}

#[tauri::command]
pub async fn plugin_source(state: State<'_, AppState>, id: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        check_id(&id)?;
        Ok(fs::read_to_string(
            plugins_dir(s.vault.root()).join(&id).join("main.js"),
        )?)
    })
    .await
}

#[tauri::command]
pub async fn set_plugin_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> CmdResult<Vec<PluginInfo>> {
    let s = state.current()?;
    blocking(move || {
        check_id(&id)?;
        let root = s.vault.root();
        let mut ids = enabled_ids(root);
        ids.retain(|x| x != &id);
        if enabled {
            ids.push(id);
        }
        fs::create_dir_all(root.join(".onyx"))?;
        onyx_core::atomic_write(&enabled_file(root), &serde_json::to_string_pretty(&ids)?)?;
        list(root)
    })
    .await
}

/// Datos propios del plugin (`loadData`/`saveData`): `data.json` en su carpeta.
#[tauri::command]
pub async fn plugin_data(
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<Option<serde_json::Value>> {
    let s = state.current()?;
    blocking(move || {
        check_id(&id)?;
        let path = plugins_dir(s.vault.root()).join(&id).join("data.json");
        Ok(fs::read_to_string(path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok()))
    })
    .await
}

#[tauri::command]
pub async fn save_plugin_data(
    state: State<'_, AppState>,
    id: String,
    data: serde_json::Value,
) -> CmdResult<()> {
    let s = state.current()?;
    blocking(move || {
        check_id(&id)?;
        let dir = plugins_dir(s.vault.root()).join(&id);
        if !dir.is_dir() {
            return Err(anyhow!("no existe el plugin {id}"));
        }
        onyx_core::atomic_write(
            &dir.join("data.json"),
            &serde_json::to_string_pretty(&data)?,
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lista_plugins_y_sus_errores() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        let ok = plugins_dir(root).join("hola");
        fs::create_dir_all(&ok).unwrap();
        fs::write(
            ok.join("manifest.json"),
            r#"{"name":"Hola","version":"1.0","permissions":["vault:read"]}"#,
        )
        .unwrap();
        fs::write(ok.join("main.js"), "module.exports = class {}").unwrap();
        let roto = plugins_dir(root).join("roto");
        fs::create_dir_all(&roto).unwrap();
        fs::write(roto.join("manifest.json"), "{").unwrap();
        fs::create_dir_all(plugins_dir(root).join("Mal Id")).unwrap();
        fs::write(enabled_file(root), r#"["hola"]"#).unwrap();

        let all = list(root).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(
            (all[0].id.as_str(), all[0].enabled, all[0].error.is_none()),
            ("hola", true, true)
        );
        assert_eq!(all[0].permissions, vec!["vault:read"]);
        assert!(all[1].error.as_deref().unwrap().contains("manifest.json"));
        assert!(check_id("../x").is_err());
    }
}
