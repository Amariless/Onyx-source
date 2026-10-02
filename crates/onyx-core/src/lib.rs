//! Núcleo de Onyx: un vault es una carpeta de notas Markdown en texto plano.
//! Esta caja no conoce Tauri ni la UI: solo archivos, para que pueda reutilizarse
//! en escritorio y móvil.

use anyhow::{bail, Context, Result};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use ts_rs::TS;
use walkdir::WalkDir;

/// Carpeta interna del vault (assets, índices propios…): nunca se lista como notas.
pub const INTERNAL_DIR: &str = "_onyx";

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct NoteSummary {
    /// Ruta relativa al vault con separadores "/", p. ej. "ideas/nota.md"
    pub path: String,
    pub title: String,
    /// Fecha de última modificación en disco (RFC 3339)
    pub updated: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct NoteContent {
    pub path: String,
    /// Frontmatter YAML como objeto libre (vacío si la nota no tiene)
    pub frontmatter: serde_json::Value,
    /// Cuerpo Markdown sin frontmatter
    pub body: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct ChangedNotes {
    pub paths: Vec<String>,
}

pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        if !root.is_dir() {
            bail!(
                "la ruta del vault no existe o no es una carpeta: {}",
                root.display()
            );
        }
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Lista todas las notas `.md` del vault, ignorando carpetas ocultas e internas.
    pub fn list_notes(&self) -> Result<Vec<NoteSummary>> {
        let mut notes = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| !is_ignored_dir(e))
        {
            let entry = entry.context("error recorriendo el vault")?;
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let rel = rel_path(&self.root, path)?;
            let raw = fs::read_to_string(path)
                .with_context(|| format!("no se pudo leer {}", path.display()))?;
            let (frontmatter, body) = split_frontmatter(&raw);
            let updated = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| DateTime::<Utc>::from(t).to_rfc3339());
            notes.push(NoteSummary {
                path: rel,
                title: note_title(&frontmatter, &body, path),
                updated,
            });
        }
        Ok(notes)
    }

    pub fn read_note(&self, rel: &str) -> Result<NoteContent> {
        let path = self.resolve(rel)?;
        let raw = fs::read_to_string(&path).with_context(|| format!("no se pudo leer {rel}"))?;
        let (frontmatter, body) = split_frontmatter(&raw);
        Ok(NoteContent {
            path: rel.to_string(),
            frontmatter,
            body,
        })
    }

    /// Escritura atómica (tmp + rename) para que un corte nunca corrompa la nota.
    pub fn write_note(&self, rel: &str, frontmatter: &serde_json::Value, body: &str) -> Result<()> {
        let path = self.resolve(rel)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = String::new();
        let has_fm = frontmatter.as_object().is_some_and(|m| !m.is_empty());
        if has_fm {
            let yaml = serde_yaml::to_string(frontmatter).context("frontmatter inválido")?;
            out.push_str("---\n");
            out.push_str(&yaml);
            out.push_str("---\n\n");
        }
        out.push_str(body.trim_start_matches('\n'));
        let tmp = path.with_extension("md.tmp");
        fs::write(&tmp, out).with_context(|| format!("no se pudo escribir {rel}"))?;
        fs::rename(&tmp, &path).with_context(|| format!("no se pudo reemplazar {rel}"))?;
        Ok(())
    }

    /// Crea una nota nueva y devuelve su ruta relativa. Nombre único por slug + sufijo.
    pub fn create_note(&self, title: &str) -> Result<String> {
        let slug = slugify(title);
        let base = slug.unwrap_or_else(|| "nota".to_string());
        let mut rel = format!("{base}.md");
        let mut n = 2;
        while self.root.join(&rel).exists() {
            rel = format!("{base}-{n}.md");
            n += 1;
        }
        let frontmatter = serde_json::json!({
            "title": title,
            "created": Utc::now().to_rfc3339(),
        });
        self.write_note(&rel, &frontmatter, "")?;
        Ok(rel)
    }

    /// Resuelve una ruta relativa rechazando escapadas fuera del vault (`..`, absolutas).
    fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let rel_path = Path::new(rel);
        if rel_path.is_absolute() {
            bail!("ruta absoluta no permitida: {rel}");
        }
        for comp in rel_path.components() {
            match comp {
                Component::ParentDir => bail!("ruta con '..' no permitida: {rel}"),
                Component::Normal(_) => {}
                _ => bail!("ruta inválida: {rel}"),
            }
        }
        let full = self.root.join(rel_path);
        if !full.starts_with(&self.root) {
            bail!("ruta fuera del vault: {rel}");
        }
        Ok(full)
    }
}

/// Separa frontmatter YAML del cuerpo. Acepta `---\n…\n---\n` al inicio.
pub fn split_frontmatter(raw: &str) -> (serde_json::Value, String) {
    let empty = || serde_json::Value::Object(serde_json::Map::new());
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let after_dashes = if let Some(r) = raw.strip_prefix("---\n") {
        r
    } else if let Some(r) = raw.strip_prefix("---\r\n") {
        r
    } else {
        return (empty(), raw.to_string());
    };
    // Busca la línea de cierre `---` y corta justo antes de ella.
    let mut offset = 0;
    for line in after_dashes.split_inclusive('\n') {
        if line.trim_end() == "---" {
            let yaml = &after_dashes[..offset];
            let body = &after_dashes[offset + line.len()..];
            let parsed = match serde_yaml::from_str::<serde_yaml::Value>(yaml) {
                Ok(serde_yaml::Value::Null) | Err(_) => empty(),
                Ok(v) => yaml_to_json(v).unwrap_or_else(empty),
            };
            return (parsed, body.trim_start_matches('\n').to_string());
        }
        offset += line.len();
    }
    (empty(), raw.to_string())
}

fn yaml_to_json(value: serde_yaml::Value) -> Option<serde_json::Value> {
    serde_json::to_value(value).ok()
}

fn is_ignored_dir(entry: &walkdir::DirEntry) -> bool {
    if entry.depth() == 0 {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    name.starts_with('.') || name == INTERNAL_DIR
}

fn rel_path(root: &Path, path: &Path) -> Result<String> {
    let rel = path
        .strip_prefix(root)
        .with_context(|| format!("ruta fuera del vault: {}", path.display()))?;
    Ok(rel.to_string_lossy().replace('\\', "/"))
}

fn note_title(frontmatter: &serde_json::Value, body: &str, path: &Path) -> String {
    if let Some(title) = frontmatter.get("title").and_then(|t| t.as_str()) {
        if !title.trim().is_empty() {
            return title.trim().to_string();
        }
    }
    if let Some(heading) = body.lines().find(|l| l.starts_with("# ")) {
        let t = heading.trim_start_matches("# ").trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    path.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// Slug simple para nombres de archivo (ascii, sin espacios, conserva acentos transliterados).
pub fn slugify(text: &str) -> Option<String> {
    let mut out = String::new();
    let mut last_was_sep = true;
    for ch in text.trim().chars() {
        let mapped = match ch {
            'a'..='z' | '0'..='9' => Some(ch),
            'A'..='Z' => Some(ch.to_ascii_lowercase()),
            'á' | 'à' | 'ä' | 'â' => Some('a'),
            'é' | 'è' | 'ë' | 'ê' => Some('e'),
            'í' | 'ì' | 'ï' | 'î' => Some('i'),
            'ó' | 'ò' | 'ö' | 'ô' => Some('o'),
            'ú' | 'ù' | 'ü' | 'û' => Some('u'),
            'ñ' => Some('n'),
            'ç' => Some('c'),
            _ if ch.is_ascii_whitespace() || ch == '-' || ch == '_' || ch == '/' || ch == '.' => {
                None
            }
            _ => continue,
        };
        match mapped {
            Some(c) => {
                out.push(c);
                last_was_sep = false;
            }
            None => {
                if !last_was_sep && !out.is_empty() {
                    out.push('-');
                    last_was_sep = true;
                }
            }
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_frontmatter_basico() {
        let raw = "---\ntitle: Mi nota\ntags:\n  - rust\n  - onyx\n---\n\n# Cuerpo\n";
        let (fm, body) = split_frontmatter(raw);
        assert_eq!(fm["title"], "Mi nota");
        assert_eq!(fm["tags"][0], "rust");
        assert!(body.starts_with("# Cuerpo"));
    }

    #[test]
    fn split_frontmatter_sin_frontmatter() {
        let (fm, body) = split_frontmatter("# Solo cuerpo\n");
        assert!(fm.as_object().unwrap().is_empty());
        assert_eq!(body, "# Solo cuerpo\n");
    }

    #[test]
    fn split_frontmatter_malformado_no_pierde_nada() {
        let raw = "---\ntitle: [roto\n---\ncuerpo";
        let (fm, body) = split_frontmatter(raw);
        assert!(
            fm.as_object().unwrap().is_empty(),
            "yaml roto degrada a vacío"
        );
        assert!(body.contains("cuerpo"), "el cuerpo se conserva");
    }

    #[test]
    fn vault_roundtrip_completo() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();

        let rel = vault.create_note("Ideas Nuevas").unwrap();
        assert_eq!(rel, "ideas-nuevas.md");

        // Existe en el listado con el título del frontmatter
        let notes = vault.list_notes().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].path, "ideas-nuevas.md");
        assert_eq!(notes[0].title, "Ideas Nuevas");
        assert!(notes[0].updated.is_some());

        // Leer → escribir → leer de nuevo conserva frontmatter y cuerpo
        let note = vault.read_note(&rel).unwrap();
        assert_eq!(note.frontmatter["title"], "Ideas Nuevas");
        let mut fm = note.frontmatter.clone();
        fm["tags"] = serde_json::json!(["prueba"]);
        vault
            .write_note(&rel, &fm, "# Título\ntexto con **negrita**")
            .unwrap();
        let note2 = vault.read_note(&rel).unwrap();
        assert_eq!(note2.frontmatter["tags"][0], "prueba");
        assert!(note2.body.contains("**negrita**"));
    }

    #[test]
    fn vault_ignora_carpetas_internas_y_ocultas() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        fs::write(tmp.path().join("visible.md"), "# Visible").unwrap();
        fs::create_dir_all(tmp.path().join("_onyx/assets/images")).unwrap();
        fs::write(tmp.path().join("_onyx/assets/images/foto.png"), "bin").unwrap();
        fs::write(tmp.path().join("_onyx/indice.md"), "# interno").unwrap();
        fs::create_dir(tmp.path().join(".git")).unwrap();
        fs::write(tmp.path().join(".git/config.md"), "x").unwrap();
        fs::create_dir(tmp.path().join("sub")).unwrap();
        fs::write(tmp.path().join("sub/anidada.md"), "# Anidada").unwrap();

        let notes = vault.list_notes().unwrap();
        let paths: Vec<&str> = notes.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(paths, vec!["sub/anidada.md", "visible.md"]);
        // Título desde primer heading cuando no hay frontmatter
        assert_eq!(
            notes.iter().find(|n| n.path == "visible.md").unwrap().title,
            "Visible"
        );
    }

    #[test]
    fn rutas_maliciosas_se_rechazan() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        assert!(vault.read_note("../fuera.md").is_err());
        assert!(vault.read_note("/etc/passwd").is_err());
        assert!(vault
            .write_note("a/../../fuera.md", &serde_json::json!({}), "x")
            .is_err());
    }

    #[test]
    fn create_note_titulo_repetido_obtiene_sufijo() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::open(tmp.path()).unwrap();
        let a = vault.create_note("Igual").unwrap();
        let b = vault.create_note("Igual").unwrap();
        assert_eq!(a, "igual.md");
        assert_eq!(b, "igual-2.md");
    }

    #[test]
    fn slugify_maneja_espanol() {
        assert_eq!(
            slugify("Diseño y más ideas"),
            Some("diseno-y-mas-ideas".to_string())
        );
        assert_eq!(slugify("   "), None);
    }

    #[test]
    fn exportar_bindings_ts() {
        NoteSummary::export_all().unwrap();
        NoteContent::export_all().unwrap();
        ChangedNotes::export_all().unwrap();
    }
}
