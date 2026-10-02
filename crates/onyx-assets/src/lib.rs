//! Gestor de adjuntos de Onyx.
//!
//! Los archivos viven en carpetas internas por tipo bajo `_onyx/assets/`
//! (ocultas del explorador de notas). El mismo contenido nunca se guarda dos
//! veces: el nombre de cada archivo embebe un hash blake3 del contenido y el
//! ingest con contenido conocido devuelve la referencia al existente.
//!
//! El renombrado es "en contexto": renombra el archivo y reescribe todas las
//! referencias del vault, para que el usuario nunca tenga que abrir la carpeta.

use anyhow::{bail, Context, Result};
use blake3::Hasher;
use onyx_core::slugify;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use ts_rs::TS;
use walkdir::WalkDir;

pub const ASSETS_DIR: &str = "_onyx/assets";

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct AssetInfo {
    /// Ruta relativa al vault con '/', p. ej. "_onyx/assets/images/foto-a1b2….png"
    pub path: String,
    /// blake3 del contenido, hexadecimal
    pub hash: String,
    pub size: u64,
    /// Carpeta de tipo: images | audio | video | docs | otros
    pub kind: String,
    pub original_name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct IngestResult {
    pub asset: AssetInfo,
    /// true si ya existía un archivo con el mismo contenido (no se guardó copia)
    pub deduped: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct RenameResult {
    pub asset: AssetInfo,
    /// Número de notas .md donde se reescribió la referencia
    pub updated_files: usize,
}

/// Clasifica un archivo por extensión en la carpeta interna que le corresponde.
pub fn asset_kind(file_name: &str) -> &'static str {
    let ext = file_name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" => "images",
        "mp3" | "wav" | "ogg" | "oga" | "flac" | "m4a" | "opus" | "aac" => "audio",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "m4v" => "video",
        "pdf" | "doc" | "docx" | "odt" | "xls" | "xlsx" | "ods" | "ppt" | "pptx" | "csv" | "txt" => "docs",
        _ => "otros",
    }
}

pub fn hash_bytes(bytes: &[u8]) -> String {
    let mut hasher = Hasher::new();
    hasher.update(bytes);
    hasher.finalize().to_hex().to_string()
}

fn assets_root(vault_root: &Path) -> PathBuf {
    vault_root.join(ASSETS_DIR)
}

/// Ingresa un archivo al vault: deduplica por contenido y lo archiva en la
/// carpeta de su tipo con nombre `{slug}-{hash12}.{ext}`.
pub fn ingest(vault_root: &Path, bytes: &[u8], original_name: &str) -> Result<IngestResult> {
    let original_name = Path::new(original_name)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "archivo".to_string());
    let hash = hash_bytes(bytes);
    let short = &hash[..12];
    let kind = asset_kind(&original_name);
    let ext = original_name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    let stem = slugify(&original_name).unwrap_or_else(|| "archivo".to_string());
    // el nombre visible conserva el original; el hash garantiza unicidad/dedup
    let file_name = format!("{stem}-{short}.{ext}");

    // dedup por contenido: si ya existe (con cualquier nombre), devolvemos su referencia
    if let Some(existing) = find_by_hash(vault_root, &hash) {
        return Ok(IngestResult {
            asset: existing,
            deduped: true,
        });
    }

    let dir = assets_root(vault_root).join(kind);
    let target = dir.join(&file_name);

    fs::create_dir_all(&dir).context("no se pudo crear la carpeta de assets")?;
    fs::write(&target, bytes).with_context(|| format!("no se pudo escribir {}", target.display()))?;
    Ok(IngestResult {
        asset: AssetInfo {
            path: format!("{ASSETS_DIR}/{kind}/{file_name}"),
            hash,
            size: bytes.len() as u64,
            kind: kind.to_string(),
            original_name,
        },
        deduped: false,
    })
}

/// Busca un asset ya ingresado por su contenido (hash completo).
pub fn find_by_hash(vault_root: &Path, hash: &str) -> Option<AssetInfo> {
    let root = assets_root(vault_root);
    let short = &hash[..hash.len().min(12)];
    for entry in WalkDir::new(&root).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        let stem = name.rsplit_once('.').map(|(s, _)| s).unwrap_or(&name);
        if let Some(pos) = stem.rfind('-') {
            if &stem[pos + 1..] == short {
                let rel = entry
                    .path()
                    .strip_prefix(vault_root)
                    .ok()?
                    .to_string_lossy()
                    .replace('\\', "/");
                let kind = entry
                    .path()
                    .parent()
                    .and_then(|p| p.file_name())
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                let size = entry.metadata().ok().map(|m| m.len()).unwrap_or(0);
                return Some(AssetInfo {
                    path: rel,
                    hash: hash.to_string(),
                    size,
                    kind,
                    original_name: stem[..pos].to_string(),
                });
            }
        }
    }
    None
}

/// Renombra un asset en contexto: mueve el archivo y reescribe TODAS las
/// referencias (ruta relativa) en las notas .md del vault.
pub fn rename(vault_root: &Path, old_rel: &str, new_name: &str) -> Result<RenameResult> {
    let old_path = vault_root.join(old_rel);
    if !old_path.starts_with(assets_root(vault_root)) {
        bail!("la ruta no es un asset de Onyx: {old_rel}");
    }
    if !old_path.is_file() {
        bail!("el asset no existe: {old_rel}");
    }
    let hash = {
        let bytes = fs::read(&old_path).context("no se pudo leer el asset")?;
        hash_bytes(&bytes)
    };
    let size = old_path.metadata().map(|m| m.len()).unwrap_or(0);

    let ext = old_path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let stem = slugify(new_name).unwrap_or_else(|| "archivo".to_string());
    let short = &hash[..12];
    let dir = old_path.parent().unwrap().to_path_buf();

    // nombre único dentro de la carpeta (el hash evita colisiones con otros)
    let mut file_name = format!("{stem}-{short}.{ext}");
    let mut n = 2;
    while dir.join(&file_name).exists() && dir.join(&file_name) != old_path {
        file_name = format!("{stem}-{n}-{short}.{ext}");
        n += 1;
    }
    let new_path = dir.join(&file_name);
    let kind = dir
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let new_rel = format!("{ASSETS_DIR}/{kind}/{file_name}");

    if new_path != old_path {
        fs::rename(&old_path, &new_path).context("no se pudo renombrar el asset")?;
    }

    // reescritura de referencias en todas las notas
    let mut updated_files = 0;
    for entry in WalkDir::new(vault_root)
        .min_depth(1)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0 || (!name.starts_with('.') && name != onyx_core::INTERNAL_DIR)
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let Ok(raw) = fs::read_to_string(path) else {
            continue;
        };
        if raw.contains(old_rel) {
            let updated = raw.replace(old_rel, &new_rel);
            let tmp = path.with_extension("md.tmp");
            fs::write(&tmp, updated).with_context(|| format!("no se pudo reescribir {}", path.display()))?;
            fs::rename(&tmp, path)?;
            updated_files += 1;
        }
    }

    Ok(RenameResult {
        asset: AssetInfo {
            path: new_rel,
            hash,
            size,
            kind,
            original_name: stem,
        },
        updated_files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_note(vault: &Path, rel: &str, content: &str) {
        let path = vault.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    #[test]
    fn ingest_clasifica_y_deduplica() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path();
        let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 1, 2, 3];

        let a = ingest(vault, &png, "Foto de vacaciones.png").unwrap();
        assert!(!a.deduped);
        assert_eq!(a.asset.kind, "images");
        assert!(a.asset.path.starts_with("_onyx/assets/images/foto-de-vacaciones-"));
        assert!(a.asset.path.ends_with(".png"));
        assert!(vault.join(&a.asset.path).is_file());

        // el mismo contenido otra vez → referencia al existente, sin copia nueva
        let b = ingest(vault, &png, "otro nombre distinto.png").unwrap();
        assert!(b.deduped);
        assert_eq!(a.asset.path, b.asset.path);
        assert_eq!(b.asset.hash, a.asset.hash);

        // contenido diferente → archivo nuevo
        let c = ingest(vault, &[9, 9, 9], "Foto de vacaciones.png").unwrap();
        assert!(!c.deduped);
        assert_ne!(a.asset.path, c.asset.path);

        // tipos (contenido distinto para cada uno: el dedup es por hash)
        assert_eq!(ingest(vault, &[1], "cancion.mp3").unwrap().asset.kind, "audio");
        assert_eq!(ingest(vault, &[2], "clip.mp4").unwrap().asset.kind, "video");
        assert_eq!(ingest(vault, &[3], "tesis.pdf").unwrap().asset.kind, "docs");
        assert_eq!(ingest(vault, &[4], "cosa.raro").unwrap().asset.kind, "otros");
    }

    #[test]
    fn find_by_hash_encuentra_el_ingestado() {
        let tmp = tempfile::tempdir().unwrap();
        let bytes = b"contenido binario".to_vec();
        let res = ingest(tmp.path(), &bytes, "doc.pdf").unwrap();
        let found = find_by_hash(tmp.path(), &res.asset.hash).unwrap();
        assert_eq!(found.path, res.asset.path);
    }

    #[test]
    fn rename_reescribe_referencias_en_todo_el_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path();
        let png: Vec<u8> = vec![1, 2, 3, 4, 5];
        let a = ingest(vault, &png, "IMG 2026.png").unwrap();

        write_note(vault, "nota1.md", &format!("mirá ![]({}) esto", a.asset.path));
        write_note(vault, "sub/nota2.md", &format!("otra vez {} en texto", a.asset.path));
        write_note(vault, "nota3.md", "sin referencias");

        let res = rename(vault, &a.asset.path, "Vacaciones en la playa").unwrap();
        assert_eq!(res.updated_files, 2);
        assert!(res.asset.path.starts_with("_onyx/assets/images/vacaciones-en-la-playa-"));
        assert!(res.asset.path.ends_with(".png"));

        // el archivo físico se movió
        assert!(!vault.join(&a.asset.path).exists());
        assert!(vault.join(&res.asset.path).is_file());

        // las notas apuntan al nombre nuevo
        assert!(fs::read_to_string(vault.join("nota1.md")).unwrap().contains(&res.asset.path));
        assert!(fs::read_to_string(vault.join("sub/nota2.md")).unwrap().contains(&res.asset.path));
        assert!(!fs::read_to_string(vault.join("nota1.md")).unwrap().contains(&a.asset.path));
    }

    #[test]
    fn rename_rechaza_rutas_fuera_de_assets() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("nota.md"), "x").unwrap();
        assert!(rename(tmp.path(), "nota.md", "nuevo").is_err());
        assert!(rename(tmp.path(), "../../etc/passwd", "nuevo").is_err());
    }

    #[test]
    fn exportar_bindings_ts() {
        AssetInfo::export_all().unwrap();
        IngestResult::export_all().unwrap();
        RenameResult::export_all().unwrap();
    }
}
