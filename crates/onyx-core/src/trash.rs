//! Papelera del vault: `.trash/`, la misma carpeta que usa Obsidian, más un
//! índice (`.trash/.onyx-trash.json`) con la ruta original de cada cosa para
//! poder restaurarla donde estaba. Lo que otra app mande a `.trash/` también
//! se lista (sin ruta original: se restaura en la raíz).

use super::{dir_of, is_note, join_rel, links, unique_name, Vault, VaultError, TRASH_DIR};
use anyhow::{bail, Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use ts_rs::TS;

/// Índice de la papelera (oculto: empieza por punto).
pub const TRASH_INDEX: &str = ".onyx-trash.json";

/// Algo que está en la papelera.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct TrashEntry {
    /// Nombre dentro de `.trash/`
    pub name: String,
    /// Ruta que tenía en el vault (None si lo borró otra app)
    pub original: Option<String>,
    /// Cuándo se borró (RFC 3339)
    pub deleted: Option<String>,
    pub is_dir: bool,
    /// Lo que se borró a la vez (una página y su carpeta de subpáginas)
    pub group: Option<String>,
    /// Notas Markdown que contiene (1 si es una nota)
    pub notes: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Record {
    name: String,
    original: String,
    deleted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    group: Option<String>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
struct Index {
    #[serde(default)]
    entries: Vec<Record>,
}

impl Vault {
    fn trash_dir(&self) -> std::path::PathBuf {
        self.root.join(TRASH_DIR)
    }

    fn read_trash_index(&self) -> Index {
        fs::read_to_string(self.trash_dir().join(TRASH_INDEX))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn write_trash_index(&self, index: &Index) -> Result<()> {
        let text = serde_json::to_string_pretty(index)?;
        super::atomic_write(&self.trash_dir().join(TRASH_INDEX), &text)
    }

    /// Mueve un archivo o carpeta a `.trash/` (con nombre único) y apunta de
    /// dónde venía. `group` une lo que se borra a la vez.
    pub fn trash_grouped(&self, rel: &str, group: Option<&str>) -> Result<String> {
        let path = self.resolve(rel)?;
        if !path.exists() {
            bail!(VaultError::NotFound(rel.to_string()));
        }
        if super::is_hidden_rel(rel) {
            bail!(VaultError::InvalidPath(rel.to_string()));
        }
        let trash = self.trash_dir();
        fs::create_dir_all(&trash)?;
        let name = links::base_name(rel);
        let dest_name = if path.is_dir() {
            unique_name(name, "", |n| trash.join(n).exists())
        } else {
            let (stem, ext) = split_ext(name);
            unique_name(stem, ext, |n| trash.join(n).exists())
        };
        fs::rename(&path, trash.join(&dest_name))
            .with_context(|| format!("no se pudo mover {rel} a la papelera"))?;
        self.remove_empty_dirs(dir_of(rel));
        let mut index = self.read_trash_index();
        index.entries.retain(|r| r.name != dest_name);
        index.entries.push(Record {
            name: dest_name.clone(),
            original: rel.to_string(),
            deleted: Utc::now().to_rfc3339(),
            group: group.map(str::to_string),
        });
        // el índice es una ayuda: si no se puede escribir, el borrado vale igual
        let _ = self.write_trash_index(&index);
        Ok(format!("{TRASH_DIR}/{dest_name}"))
    }

    /// Lo que hay en la papelera, lo más reciente primero.
    pub fn list_trash(&self) -> Result<Vec<TrashEntry>> {
        let trash = self.trash_dir();
        let Ok(read) = fs::read_dir(&trash) else {
            return Ok(Vec::new());
        };
        let index = self.read_trash_index();
        let mut out: Vec<TrashEntry> = Vec::new();
        for entry in read.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            let record = index.entries.iter().rev().find(|r| r.name == name);
            out.push(TrashEntry {
                notes: count_notes(&path),
                is_dir: path.is_dir(),
                original: record.map(|r| r.original.clone()),
                deleted: record.map(|r| r.deleted.clone()),
                group: record.and_then(|r| r.group.clone()),
                name,
            });
        }
        out.sort_by(|a, b| b.deleted.cmp(&a.deleted).then_with(|| a.name.cmp(&b.name)));
        Ok(out)
    }

    /// Devuelve algo de la papelera a donde estaba (o a la raíz si no se sabe).
    /// Si allí ya hay otra cosa con ese nombre, se restaura como «Nombre 1».
    /// Devuelve su ruta nueva.
    pub fn restore_trash(&self, name: &str) -> Result<String> {
        let from = self.trash_entry(name)?;
        let mut index = self.read_trash_index();
        let original = index
            .entries
            .iter()
            .rev()
            .find(|r| r.name == name)
            .map(|r| r.original.clone())
            .filter(|o| self.resolve(o).is_ok() && !super::is_hidden_rel(o))
            .unwrap_or_else(|| name.to_string());
        let dir = dir_of(&original).to_string();
        let base = links::base_name(&original);
        let free = |n: &str| !self.root.join(join_rel(&dir, n)).exists();
        let target_name = if from.is_dir() {
            unique_name(base, "", |n| !free(n))
        } else {
            let (stem, ext) = split_ext(base);
            unique_name(stem, ext, |n| !free(n))
        };
        let target = join_rel(&dir, &target_name);
        let dest = self.resolve(&target)?;
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&from, &dest).with_context(|| format!("no se pudo restaurar {name}"))?;
        index.entries.retain(|r| r.name != name);
        let _ = self.write_trash_index(&index);
        Ok(target)
    }

    /// Borra para siempre algo de la papelera.
    pub fn purge_trash(&self, name: &str) -> Result<()> {
        let path = self.trash_entry(name)?;
        if path.is_dir() {
            fs::remove_dir_all(&path)?;
        } else {
            fs::remove_file(&path)?;
        }
        let mut index = self.read_trash_index();
        index.entries.retain(|r| r.name != name);
        let _ = self.write_trash_index(&index);
        Ok(())
    }

    /// Vacía la papelera entera.
    pub fn empty_trash(&self) -> Result<()> {
        for entry in self.list_trash()? {
            self.purge_trash(&entry.name)?;
        }
        let _ = fs::remove_file(self.trash_dir().join(TRASH_INDEX));
        Ok(())
    }

    /// Ruta en disco de un elemento de la papelera (solo nombres directos).
    fn trash_entry(&self, name: &str) -> Result<std::path::PathBuf> {
        if name.is_empty() || name.contains(['/', '\\']) || name.starts_with('.') {
            bail!(VaultError::InvalidPath(name.to_string()));
        }
        let path = self.trash_dir().join(name);
        if !path.exists() {
            bail!(VaultError::NotFound(name.to_string()));
        }
        Ok(path)
    }
}

fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i + 1..]),
        _ => (name, ""),
    }
}

fn count_notes(path: &Path) -> u32 {
    if path.is_file() {
        return u32::from(is_note(path));
    }
    walkdir::WalkDir::new(path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file() && is_note(e.path()))
        .count() as u32
}
