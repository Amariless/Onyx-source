//! Gestor de adjuntos de Onyx.
//!
//! Los archivos viven en carpetas internas por tipo bajo `_onyx/assets/`
//! (ocultas del explorador de notas) con nombres legibles: `Foto playa.png`.
//! El mismo contenido nunca se guarda dos veces: antes de escribir se buscan
//! archivos del mismo tamaño y se compara su hash blake3. No depende del
//! nombre, así que funciona aunque alguien renombre el archivo por fuera.
//!
//! El renombrado es "en contexto": usa la transacción del núcleo, que mueve el
//! archivo y reescribe todas las referencias del vault (o no toca nada).

use anyhow::{bail, Context, Result};
use onyx_core::links::{base_name, dir_of, file_ext};
use onyx_core::{sanitize_name, unique_name, Vault, VaultError};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::Path;
use ts_rs::TS;
use walkdir::WalkDir;

pub const ASSETS_DIR: &str = "_onyx/assets";

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct AssetInfo {
    /// Ruta relativa al vault con '/', p. ej. "_onyx/assets/images/Foto playa.png"
    pub path: String,
    #[ts(type = "number")]
    pub size: u64,
    /// Carpeta de tipo: images | audio | video | docs | otros
    pub kind: String,
    /// Nombre visible (archivo con extensión)
    pub name: String,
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
    /// Notas donde se reescribió la referencia
    pub updated: Vec<String>,
}

/// Clasifica un archivo por extensión en la carpeta interna que le corresponde.
pub fn asset_kind(file_name: &str) -> &'static str {
    let ext = file_ext(file_name).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" | "ico" => "images",
        "mp3" | "wav" | "ogg" | "oga" | "flac" | "m4a" | "opus" | "aac" | "3gp" => "audio",
        "mp4" | "mkv" | "mov" | "avi" | "m4v" | "ogv" | "webm" => "video",
        "pdf" | "doc" | "docx" | "odt" | "xls" | "xlsx" | "ods" | "ppt" | "pptx" | "odp"
        | "csv" | "txt" | "rtf" | "epub" => "docs",
        _ => "otros",
    }
}

pub fn hash_bytes(bytes: &[u8]) -> blake3::Hash {
    blake3::hash(bytes)
}

fn hash_file(path: &Path) -> Result<blake3::Hash> {
    let mut file = fs::File::open(path)?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize())
}

/// Ingresa un archivo al vault: deduplica por contenido y lo archiva en la
/// carpeta de su tipo con su nombre original (saneado, con sufijo si choca).
pub fn ingest(vault: &Vault, bytes: &[u8], original_name: &str) -> Result<IngestResult> {
    let original_name = base_name(&original_name.replace('\\', "/")).to_string();
    let (stem, ext) = split_ext(&original_name);
    let ext = ext.to_ascii_lowercase();
    let kind = asset_kind(&original_name);

    if let Some(existing) = find_duplicate(vault, bytes)? {
        return Ok(IngestResult {
            asset: existing,
            deduped: true,
        });
    }

    let stem = sanitize_name(stem).unwrap_or_else(|| "archivo".to_string());
    let dir = vault.root().join(ASSETS_DIR).join(kind);
    fs::create_dir_all(&dir).context("no se pudo crear la carpeta de assets")?;
    let file_name = unique_name(&stem, &ext, |n| exists_ci(&dir, n));
    let target = dir.join(&file_name);
    let tmp = dir.join(format!("{file_name}.onyx-tmp"));
    fs::write(&tmp, bytes).with_context(|| format!("no se pudo escribir {}", target.display()))?;
    fs::rename(&tmp, &target)?;
    Ok(IngestResult {
        asset: AssetInfo {
            path: format!("{ASSETS_DIR}/{kind}/{file_name}"),
            size: bytes.len() as u64,
            kind: kind.to_string(),
            name: file_name,
        },
        deduped: false,
    })
}

/// Busca un asset con el mismo contenido: solo se hashean los del mismo tamaño.
pub fn find_duplicate(vault: &Vault, bytes: &[u8]) -> Result<Option<AssetInfo>> {
    let root = vault.root().join(ASSETS_DIR);
    if !root.is_dir() {
        return Ok(None);
    }
    let size = bytes.len() as u64;
    let mut wanted: Option<blake3::Hash> = None;
    for entry in WalkDir::new(&root).into_iter().flatten() {
        if !entry.file_type().is_file() || onyx_core::is_temp(entry.path()) {
            continue;
        }
        if entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX) != size {
            continue;
        }
        let hash = *wanted.get_or_insert_with(|| hash_bytes(bytes));
        if hash_file(entry.path()).ok() == Some(hash) {
            let rel = vault
                .relativize(entry.path())
                .context("asset fuera del vault")?;
            return Ok(Some(info_for(&rel, size)));
        }
    }
    Ok(None)
}

fn info_for(rel: &str, size: u64) -> AssetInfo {
    let kind = base_name(dir_of(rel)).to_string();
    AssetInfo {
        path: rel.to_string(),
        size,
        kind,
        name: base_name(rel).to_string(),
    }
}

/// Renombra un asset en contexto (F2): conserva carpeta y extensión, y
/// reescribe todas las referencias del vault en una sola transacción.
pub fn rename(vault: &Vault, old_rel: &str, new_name: &str) -> Result<RenameResult> {
    if !old_rel.starts_with(&format!("{ASSETS_DIR}/")) {
        bail!(VaultError::InvalidPath(old_rel.to_string()));
    }
    let old_path = vault.resolve(old_rel)?;
    if !old_path.is_file() {
        bail!(VaultError::NotFound(old_rel.to_string()));
    }
    let (_, ext) = split_ext(base_name(old_rel));
    // si el usuario escribe la extensión, no se duplica
    let typed = new_name.trim();
    let typed = match split_ext(typed) {
        (stem, e) if !e.is_empty() && e.eq_ignore_ascii_case(ext) => stem,
        _ => typed,
    };
    let Some(stem) = sanitize_name(typed) else {
        bail!(VaultError::InvalidPath(new_name.to_string()));
    };
    let dir = dir_of(old_rel);
    let file_name = if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    };
    let new_rel = format!("{dir}/{file_name}");
    let outcome = vault.move_file(old_rel, &new_rel)?;
    let size = fs::metadata(vault.root().join(&outcome.path))
        .map(|m| m.len())
        .unwrap_or(0);
    Ok(RenameResult {
        asset: info_for(&outcome.path, size),
        updated: outcome.updated,
    })
}

fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i + 1..]),
        _ => (name, ""),
    }
}

/// Existe sin distinguir mayúsculas (Windows y macOS no distinguen).
fn exists_ci(dir: &Path, name: &str) -> bool {
    let lower = name.to_lowercase();
    fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .any(|e| e.file_name().to_string_lossy().to_lowercase() == lower)
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let tmp = tempfile::tempdir().unwrap();
        let v = Vault::open(tmp.path()).unwrap();
        (tmp, v)
    }

    fn write_note(v: &Vault, rel: &str, content: &str) {
        onyx_core::atomic_write(&v.root().join(rel), content).unwrap();
    }

    fn read(v: &Vault, rel: &str) -> String {
        fs::read_to_string(v.root().join(rel)).unwrap()
    }

    #[test]
    fn ingest_clasifica_con_nombre_legible_y_deduplica() {
        let (_t, v) = vault();
        let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 1, 2, 3];

        let a = ingest(&v, &png, "Foto de vacaciones.PNG").unwrap();
        assert!(!a.deduped);
        assert_eq!(a.asset.path, "_onyx/assets/images/Foto de vacaciones.png");
        assert!(v.root().join(&a.asset.path).is_file());

        // el mismo contenido otra vez → referencia al existente, sin copia nueva
        let b = ingest(&v, &png, "otro nombre distinto.png").unwrap();
        assert!(b.deduped);
        assert_eq!(a.asset.path, b.asset.path);

        // mismo nombre, contenido diferente → sufijo
        let c = ingest(&v, &[9, 9, 9, 9, 9, 9, 9], "Foto de vacaciones.png").unwrap();
        assert!(!c.deduped);
        assert_eq!(c.asset.path, "_onyx/assets/images/Foto de vacaciones 1.png");

        assert_eq!(ingest(&v, &[1], "cancion.mp3").unwrap().asset.kind, "audio");
        assert_eq!(ingest(&v, &[2], "clip.mp4").unwrap().asset.kind, "video");
        assert_eq!(ingest(&v, &[3], "tesis.pdf").unwrap().asset.kind, "docs");
        assert_eq!(ingest(&v, &[4], "cosa.raro").unwrap().asset.kind, "otros");
        assert_eq!(
            ingest(&v, &[5], "../../malo:nombre?.png")
                .unwrap()
                .asset
                .path,
            "_onyx/assets/images/malo nombre.png"
        );
    }

    #[test]
    fn dedup_sobrevive_a_renombrados_externos() {
        let (_t, v) = vault();
        let bytes = b"contenido binario".to_vec();
        let a = ingest(&v, &bytes, "doc.pdf").unwrap();
        fs::rename(
            v.root().join(&a.asset.path),
            v.root().join("_onyx/assets/docs/renombrado a mano.pdf"),
        )
        .unwrap();
        let b = ingest(&v, &bytes, "doc.pdf").unwrap();
        assert!(b.deduped);
        assert_eq!(b.asset.path, "_onyx/assets/docs/renombrado a mano.pdf");
    }

    #[test]
    fn rename_reescribe_referencias_en_todo_el_vault() {
        let (_t, v) = vault();
        let a = ingest(&v, &[1, 2, 3, 4, 5], "IMG 2026.png").unwrap();
        write_note(
            &v,
            "nota1.md",
            "mirá ![](<_onyx/assets/images/IMG 2026.png>) esto",
        );
        write_note(
            &v,
            "sub/nota2.md",
            "otra ![x](../_onyx/assets/images/IMG%202026.png) y ![[IMG 2026.png|200]]",
        );
        write_note(
            &v,
            "nota3.md",
            "sin referencias, solo el texto IMG 2026.png",
        );

        let res = rename(&v, &a.asset.path, "Vacaciones en la playa").unwrap();
        assert_eq!(
            res.asset.path,
            "_onyx/assets/images/Vacaciones en la playa.png"
        );
        let mut updated = res.updated.clone();
        updated.sort();
        assert_eq!(updated, vec!["nota1.md", "sub/nota2.md"]);
        assert!(!v.root().join(&a.asset.path).exists());
        assert!(v.root().join(&res.asset.path).is_file());
        assert_eq!(
            read(&v, "nota1.md"),
            "mirá ![](<_onyx/assets/images/Vacaciones en la playa.png>) esto"
        );
        assert_eq!(
            read(&v, "sub/nota2.md"),
            "otra ![x](../_onyx/assets/images/Vacaciones%20en%20la%20playa.png) y ![[Vacaciones en la playa.png|200]]"
        );
        assert_eq!(
            read(&v, "nota3.md"),
            "sin referencias, solo el texto IMG 2026.png",
            "el texto suelto no se toca"
        );
    }

    #[test]
    fn rename_con_extension_escrita_y_nombre_ocupado() {
        let (_t, v) = vault();
        let a = ingest(&v, &[1], "a.png").unwrap();
        ingest(&v, &[2], "b.png").unwrap();
        assert_eq!(
            rename(&v, &a.asset.path, "c.png").unwrap().asset.path,
            "_onyx/assets/images/c.png"
        );
        let err = rename(&v, "_onyx/assets/images/c.png", "b").unwrap_err();
        assert_eq!(
            err.downcast_ref::<VaultError>().map(VaultError::code),
            Some("exists")
        );
    }

    #[test]
    fn rename_rechaza_rutas_fuera_de_assets() {
        let (_t, v) = vault();
        write_note(&v, "nota.md", "x");
        assert!(rename(&v, "nota.md", "nuevo").is_err());
        assert!(rename(&v, "_onyx/assets/../../etc/passwd", "nuevo").is_err());
    }

    #[test]
    fn exportar_bindings_ts() {
        AssetInfo::export_all().unwrap();
        IngestResult::export_all().unwrap();
        RenameResult::export_all().unwrap();
    }
}
