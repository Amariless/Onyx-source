//! Núcleo de Onyx: un vault es una carpeta de notas Markdown en texto plano.
//! Esta caja no conoce Tauri ni la UI: solo archivos, para que pueda reutilizarse
//! en escritorio y móvil.
//!
//! Reglas: el nombre del archivo ES el título (como Obsidian); nunca se
//! reescribe lo que no cambió; toda operación que toca varios archivos es
//! transaccional (si algo falla, se deshace).

mod error;
pub mod history;
pub mod links;
pub mod names;
pub mod text;

pub use error::VaultError;
pub use names::{sanitize_name, unique_name};

use anyhow::{bail, Context, Result};
use chrono::{DateTime, Utc};
use links::{
    apply_edits, dir_of, markdown_dest, resolve_markdown, resolve_wiki, scan_links, wiki_target,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use ts_rs::TS;
use walkdir::WalkDir;

/// Carpeta interna del vault (adjuntos…): nunca se lista como notas.
pub const INTERNAL_DIR: &str = "_onyx";
/// Papelera, con el mismo nombre que usa Obsidian.
pub const TRASH_DIR: &str = ".trash";

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct NoteSummary {
    /// Ruta relativa al vault con separadores "/", p. ej. "ideas/nota.md"
    pub path: String,
    /// Título = nombre del archivo sin `.md`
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

/// Resultado de mover/renombrar: ruta nueva y notas cuyos enlaces se reescribieron.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct MoveOutcome {
    pub path: String,
    pub updated: Vec<String>,
}

#[derive(Clone)]
pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        if !root.is_dir() {
            bail!(VaultError::NotFound(root.display().to_string()));
        }
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Todos los archivos del vault (rutas relativas), sin carpetas ocultas.
    /// Incluye los adjuntos de `_onyx/`.
    pub fn all_files(&self) -> Result<Vec<String>> {
        let mut out = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| !is_hidden(e))
        {
            let entry = entry.context("error recorriendo el vault")?;
            if entry.file_type().is_file() && !is_temp(entry.path()) {
                out.push(rel_path(&self.root, entry.path())?);
            }
        }
        Ok(out)
    }

    /// Lista las notas `.md` (sin leerlas: el título es el nombre del archivo).
    pub fn list_notes(&self) -> Result<Vec<NoteSummary>> {
        let mut notes = Vec::new();
        for entry in WalkDir::new(&self.root)
            .min_depth(1)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| !is_hidden(e) && !(e.depth() == 1 && e.file_name() == INTERNAL_DIR))
        {
            let entry = entry.context("error recorriendo el vault")?;
            if !entry.file_type().is_file() || !is_note(entry.path()) {
                continue;
            }
            let updated = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| DateTime::<Utc>::from(t).to_rfc3339());
            let path = rel_path(&self.root, entry.path())?;
            notes.push(NoteSummary {
                title: note_title(&path),
                path,
                updated,
            });
        }
        Ok(notes)
    }

    pub fn read_note(&self, rel: &str) -> Result<NoteContent> {
        let raw = self.read_raw(rel)?;
        let (frontmatter, body) = split_frontmatter(&raw);
        Ok(NoteContent {
            path: rel.to_string(),
            frontmatter,
            body,
        })
    }

    /// Contenido completo de un archivo del vault.
    pub fn read_raw(&self, rel: &str) -> Result<String> {
        let path = self.resolve(rel)?;
        if !path.is_file() {
            bail!(VaultError::NotFound(rel.to_string()));
        }
        fs::read_to_string(&path).with_context(|| format!("no se pudo leer {rel}"))
    }

    /// Escribe una nota. Si el frontmatter no cambió se conserva su texto
    /// original exacto (orden, comillas, comentarios). Si el resultado es
    /// idéntico a lo que hay en disco no se toca el archivo.
    ///
    /// Devuelve el contenido anterior cuando el archivo cambió (para el historial).
    pub fn write_note(
        &self,
        rel: &str,
        frontmatter: &serde_json::Value,
        body: &str,
    ) -> Result<Option<String>> {
        let path = self.resolve(rel)?;
        if !is_note(&path) {
            bail!(VaultError::InvalidPath(rel.to_string()));
        }
        let previous = fs::read_to_string(&path).ok();
        let has_fm = frontmatter.as_object().is_some_and(|m| !m.is_empty());
        let header = match &previous {
            Some(prev) => {
                let (old_fm, _) = split_frontmatter(prev);
                if &old_fm == frontmatter
                    || (!has_fm && old_fm.as_object().is_some_and(|m| m.is_empty()))
                {
                    Some(frontmatter_header(prev).to_string())
                } else {
                    None
                }
            }
            None => None,
        };
        let header = match header {
            Some(h) => h,
            None if has_fm => {
                let yaml = serde_yaml::to_string(frontmatter).context("frontmatter inválido")?;
                format!("---\n{yaml}---\n\n")
            }
            None => String::new(),
        };
        let out = format!("{header}{body}");
        if previous.as_deref() == Some(out.as_str()) {
            return Ok(None);
        }
        atomic_write(&path, &out).with_context(|| format!("no se pudo escribir {rel}"))?;
        Ok(previous)
    }

    /// Crea una nota vacía en `dir` (relativa, '' = raíz). El nombre es el
    /// título; si existe, se añade " 1", " 2"… Devuelve la ruta relativa.
    pub fn create_note(&self, dir: &str, title: &str, fallback: &str) -> Result<String> {
        let base = sanitize_name(title)
            .or_else(|| sanitize_name(fallback))
            .unwrap_or_else(|| "Untitled".into());
        let dir_path = self.resolve_dir(dir)?;
        fs::create_dir_all(&dir_path)?;
        let name = unique_name(&base, "md", |n| dir_path.join(n).exists());
        let rel = join_rel(dir, &name);
        atomic_write(&self.root.join(&rel), "")?;
        Ok(rel)
    }

    /// Mueve una nota a la papelera del vault (`.trash/`, como Obsidian).
    /// Devuelve la ruta destino relativa. Nada se borra de verdad.
    pub fn delete_note(&self, rel: &str) -> Result<String> {
        let path = self.resolve(rel)?;
        if !path.is_file() {
            bail!(VaultError::NotFound(rel.to_string()));
        }
        let trash = self.root.join(TRASH_DIR);
        fs::create_dir_all(&trash)?;
        let name = links::base_name(rel);
        let stem = name.strip_suffix(".md").unwrap_or(name);
        let dest_name = unique_name(stem, "md", |n| trash.join(n).exists());
        fs::rename(&path, trash.join(&dest_name))
            .with_context(|| format!("no se pudo mover {rel} a la papelera"))?;
        Ok(format!("{TRASH_DIR}/{dest_name}"))
    }

    /// Renombra una nota (mismo directorio) y actualiza todos los enlaces que
    /// apuntan a ella. Falla con `AlreadyExists` si el nombre está ocupado.
    pub fn rename_note(&self, rel: &str, new_title: &str) -> Result<MoveOutcome> {
        let Some(name) = sanitize_name(new_title) else {
            bail!(VaultError::InvalidPath(new_title.to_string()));
        };
        let new_rel = join_rel(dir_of(rel), &format!("{name}.md"));
        self.move_file(rel, &new_rel)
    }

    /// Mueve/renombra cualquier archivo del vault reescribiendo, de forma
    /// transaccional, todas las referencias (`[[wikilinks]]`, `![[embeds]]`,
    /// enlaces e imágenes Markdown) en todas las notas.
    pub fn move_file(&self, old_rel: &str, new_rel: &str) -> Result<MoveOutcome> {
        let old_path = self.resolve(old_rel)?;
        let new_path = self.resolve(new_rel)?;
        if !old_path.is_file() {
            bail!(VaultError::NotFound(old_rel.to_string()));
        }
        if old_rel == new_rel {
            return Ok(MoveOutcome {
                path: new_rel.to_string(),
                updated: vec![],
            });
        }
        let case_only = old_rel.to_lowercase() == new_rel.to_lowercase();
        if new_path.exists() && !case_only {
            bail!(VaultError::AlreadyExists(new_rel.to_string()));
        }

        let files = self.all_files()?;
        let exists: HashSet<&str> = files.iter().map(String::as_str).collect();
        let moved_dir_changed = dir_of(old_rel) != dir_of(new_rel);
        let after_move: Vec<String> = files
            .iter()
            .map(|f| {
                if f == old_rel {
                    new_rel.to_string()
                } else {
                    f.clone()
                }
            })
            .collect();

        // 1. Calcular el contenido nuevo de cada nota afectada (sin escribir nada)
        let mut plan: Vec<(String, String, String)> = Vec::new(); // (ruta final, original, nuevo)
        for note in files.iter().filter(|f| is_note(Path::new(f))) {
            let Ok(content) = fs::read_to_string(self.root.join(note)) else {
                continue;
            };
            let is_self = note == old_rel;
            let location = if is_self { new_rel } else { note.as_str() };
            let mut edits = Vec::new();
            for link in scan_links(&content) {
                let resolved = if link.kind.is_wiki() {
                    resolve_wiki(note, &link.target, &files)
                } else {
                    resolve_markdown(note, &link.target, |p| exists.contains(p))
                };
                let Some(resolved) = resolved else { continue };
                if resolved == old_rel {
                    let text = if link.kind.is_wiki() {
                        // nombre corto si sigue siendo inequívoco; si no, ruta completa
                        let short = wiki_target(new_rel, &link);
                        if resolve_wiki(location, &short, &after_move).as_deref() == Some(new_rel) {
                            short
                        } else {
                            new_rel.strip_suffix(".md").unwrap_or(new_rel).to_string()
                        }
                    } else {
                        markdown_dest(location, new_rel, &link)
                    };
                    edits.push((link.start, link.end, text));
                } else if is_self
                    && moved_dir_changed
                    && !link.kind.is_wiki()
                    && exists.contains(resolved.as_str())
                {
                    // la propia nota cambió de carpeta: sus rutas relativas también
                    edits.push((
                        link.start,
                        link.end,
                        markdown_dest(new_rel, &resolved, &link),
                    ));
                }
            }
            if !edits.is_empty() {
                let updated = apply_edits(&content, edits);
                if updated != content {
                    plan.push((location.to_string(), content, updated));
                }
            }
        }

        // 2. Escribir temporales junto a cada nota (antes de tocar nada visible)
        let tmp_of = |rel: &str| -> PathBuf {
            let current = if rel == new_rel { old_rel } else { rel };
            tmp_path(&self.root.join(current))
        };
        for (rel, _, updated) in &plan {
            if let Err(e) = fs::write(tmp_of(rel), updated) {
                for (r, _, _) in &plan {
                    let _ = fs::remove_file(tmp_of(r));
                }
                return Err(e).context("no se pudieron preparar los cambios");
            }
        }

        // 3. Mover el archivo
        if let Some(parent) = new_path.parent() {
            fs::create_dir_all(parent)?;
        }
        if let Err(e) = fs::rename(&old_path, &new_path) {
            for (r, _, _) in &plan {
                let _ = fs::remove_file(tmp_of(r));
            }
            return Err(e).with_context(|| format!("no se pudo mover {old_rel}"));
        }

        // 4. Confirmar cada nota; si algo falla, deshacer todo lo hecho
        let mut done: Vec<&(String, String, String)> = Vec::new();
        for item in &plan {
            let tmp = if item.0 == new_rel {
                // el temporal de la nota movida quedó junto a su ubicación antigua
                tmp_path(&old_path)
            } else {
                tmp_of(&item.0)
            };
            if let Err(e) = fs::rename(&tmp, self.root.join(&item.0)) {
                for (rel, original, _) in done {
                    let _ = atomic_write(&self.root.join(rel), original);
                }
                let _ = fs::rename(&new_path, &old_path);
                for (r, _, _) in &plan {
                    let _ = fs::remove_file(tmp_of(r));
                }
                let _ = fs::remove_file(tmp_path(&old_path));
                return Err(e).context("no se pudieron aplicar los cambios; se deshizo todo");
            }
            done.push(item);
        }

        Ok(MoveOutcome {
            path: new_rel.to_string(),
            updated: plan.into_iter().map(|(rel, _, _)| rel).collect(),
        })
    }

    /// Resuelve un enlace escrito en `from` (wikilink o Markdown) a una ruta
    /// del vault existente.
    pub fn resolve_link(
        &self,
        from: &str,
        target: &str,
        wiki: bool,
        files: &[String],
    ) -> Option<String> {
        if wiki {
            resolve_wiki(from, target, files)
        } else {
            let set: HashSet<&str> = files.iter().map(String::as_str).collect();
            resolve_markdown(from, target, |p| set.contains(p)).filter(|p| set.contains(p.as_str()))
        }
    }

    /// Ruta relativa → absoluta, rechazando escapadas (`..`, absolutas).
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let rel_path = Path::new(rel);
        if rel.is_empty() || rel_path.is_absolute() {
            bail!(VaultError::InvalidPath(rel.to_string()));
        }
        for comp in rel_path.components() {
            match comp {
                Component::Normal(_) => {}
                _ => bail!(VaultError::InvalidPath(rel.to_string())),
            }
        }
        Ok(self.root.join(rel_path))
    }

    fn resolve_dir(&self, rel: &str) -> Result<PathBuf> {
        if rel.is_empty() {
            Ok(self.root.clone())
        } else {
            self.resolve(rel)
        }
    }

    /// Relativiza una ruta absoluta del sistema (p. ej. del watcher).
    pub fn relativize(&self, abs: &Path) -> Option<String> {
        rel_path(&self.root, abs).ok().filter(|r| !r.is_empty())
    }
}

/// Escritura atómica (tmp + rename): un corte nunca deja un archivo a medias.
pub fn atomic_write(path: &Path, content: &str) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = tmp_path(path);
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn tmp_path(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(".onyx-tmp");
    path.with_file_name(name)
}

/// Archivos temporales propios (nunca se listan ni disparan recargas).
pub fn is_temp(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|n| n.to_string_lossy().ends_with(".onyx-tmp"))
}

pub fn is_note(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

/// Título de una nota a partir de su ruta: el nombre del archivo.
pub fn note_title(rel: &str) -> String {
    let name = links::base_name(rel);
    name.strip_suffix(".md")
        .or_else(|| name.strip_suffix(".MD"))
        .unwrap_or(name)
        .to_string()
}

/// ¿Es una ruta (relativa) oculta para Onyx? Carpetas que empiezan por punto
/// (`.git`, `.obsidian`, `.trash`) o temporales.
pub fn is_hidden_rel(rel: &str) -> bool {
    rel.split('/').any(|seg| seg.starts_with('.')) || rel.ends_with(".onyx-tmp")
}

fn is_hidden(entry: &walkdir::DirEntry) -> bool {
    entry.depth() > 0 && entry.file_name().to_string_lossy().starts_with('.')
}

fn join_rel(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_string()
    } else {
        format!("{}/{name}", dir.trim_end_matches('/'))
    }
}

fn rel_path(root: &Path, path: &Path) -> Result<String> {
    let rel = path
        .strip_prefix(root)
        .with_context(|| format!("ruta fuera del vault: {}", path.display()))?;
    Ok(rel.to_string_lossy().replace('\\', "/"))
}

/// Cabecera de frontmatter tal cual está en disco (incluye las líneas en
/// blanco que la siguen), o "" si no hay.
fn frontmatter_header(raw: &str) -> &str {
    let len = frontmatter_len(raw);
    &raw[..len]
}

fn frontmatter_len(raw: &str) -> usize {
    let bom = if raw.starts_with('\u{feff}') { 3 } else { 0 };
    let rest = &raw[bom..];
    let after = if rest.starts_with("---\n") {
        4
    } else if rest.starts_with("---\r\n") {
        5
    } else {
        return 0;
    };
    let mut offset = bom + after;
    for line in raw[bom + after..].split_inclusive('\n') {
        offset += line.len();
        if line.trim_end() == "---" {
            // las líneas en blanco tras el cierre pertenecen a la cabecera
            for blank in raw[offset..].split_inclusive('\n') {
                if blank.trim().is_empty() && blank.ends_with('\n') {
                    offset += blank.len();
                } else {
                    break;
                }
            }
            return offset;
        }
    }
    0
}

/// Separa frontmatter YAML del cuerpo. Acepta `---\n…\n---\n` al inicio.
pub fn split_frontmatter(raw: &str) -> (serde_json::Value, String) {
    let empty = || serde_json::Value::Object(serde_json::Map::new());
    let len = frontmatter_len(raw);
    if len == 0 {
        let body = raw.strip_prefix('\u{feff}').unwrap_or(raw);
        return (empty(), body.to_string());
    }
    let header = raw[..len].trim_start_matches('\u{feff}');
    let inner = header
        .trim_end()
        .trim_start_matches("---")
        .trim_end_matches("---")
        .trim_matches(['\r', '\n']);
    let parsed = match serde_yaml::from_str::<serde_yaml::Value>(inner) {
        Ok(serde_yaml::Value::Null) | Err(_) => empty(),
        Ok(v) => serde_json::to_value(v).unwrap_or_else(|_| empty()),
    };
    (parsed, raw[len..].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let tmp = tempfile::tempdir().unwrap();
        let v = Vault::open(tmp.path()).unwrap();
        (tmp, v)
    }

    fn put(v: &Vault, rel: &str, content: &str) {
        atomic_write(&v.root.join(rel), content).unwrap();
    }

    fn get(v: &Vault, rel: &str) -> String {
        fs::read_to_string(v.root.join(rel)).unwrap()
    }

    #[test]
    fn split_frontmatter_basico() {
        let raw = "---\ntitle: Mi nota\ntags:\n  - rust\n  - onyx\n---\n\n# Cuerpo\n";
        let (fm, body) = split_frontmatter(raw);
        assert_eq!(fm["title"], "Mi nota");
        assert_eq!(fm["tags"][0], "rust");
        assert_eq!(body, "# Cuerpo\n");
    }

    #[test]
    fn split_frontmatter_sin_frontmatter() {
        let (fm, body) = split_frontmatter("# Solo cuerpo\n");
        assert!(fm.as_object().unwrap().is_empty());
        assert_eq!(body, "# Solo cuerpo\n");
    }

    #[test]
    fn split_frontmatter_malformado_no_pierde_nada() {
        let (fm, body) = split_frontmatter("---\ntitle: [roto\n---\ncuerpo");
        assert!(
            fm.as_object().unwrap().is_empty(),
            "yaml roto degrada a vacío"
        );
        assert_eq!(body, "cuerpo");
    }

    #[test]
    fn frontmatter_sin_cambios_se_conserva_byte_a_byte() {
        let (_t, v) = vault();
        let raw = "---\nzeta: 1   # comentario\nalfa: 'x'\n---\ncuerpo\n";
        put(&v, "n.md", raw);
        let note = v.read_note("n.md").unwrap();
        v.write_note("n.md", &note.frontmatter, "cuerpo editado\n")
            .unwrap();
        assert_eq!(
            get(&v, "n.md"),
            "---\nzeta: 1   # comentario\nalfa: 'x'\n---\ncuerpo editado\n"
        );
    }

    #[test]
    fn frontmatter_modificado_conserva_el_orden_de_claves() {
        let (_t, v) = vault();
        put(&v, "n.md", "---\nzeta: 1\nalfa: 2\n---\n\nx");
        let mut fm = v.read_note("n.md").unwrap().frontmatter;
        fm["alfa"] = serde_json::json!(3);
        v.write_note("n.md", &fm, "x").unwrap();
        assert_eq!(get(&v, "n.md"), "---\nzeta: 1\nalfa: 3\n---\n\nx");
    }

    #[test]
    fn escribir_lo_mismo_no_toca_el_archivo() {
        let (_t, v) = vault();
        put(&v, "n.md", "hola\n");
        assert_eq!(
            v.write_note("n.md", &serde_json::json!({}), "hola\n")
                .unwrap(),
            None
        );
        assert_eq!(
            v.write_note("n.md", &serde_json::json!({}), "adiós\n")
                .unwrap()
                .as_deref(),
            Some("hola\n")
        );
    }

    #[test]
    fn crear_nota_usa_el_titulo_como_nombre() {
        let (_t, v) = vault();
        assert_eq!(
            v.create_note("", "Ideas Nuevas", "Sin título").unwrap(),
            "Ideas Nuevas.md"
        );
        assert_eq!(
            v.create_note("", "Ideas Nuevas", "Sin título").unwrap(),
            "Ideas Nuevas 1.md"
        );
        assert_eq!(
            v.create_note("", "", "Sin título").unwrap(),
            "Sin título.md"
        );
        assert_eq!(v.create_note("sub", "a/b", "x").unwrap(), "sub/a b.md");
        assert_eq!(get(&v, "Ideas Nuevas.md"), "", "sin frontmatter de relleno");
        let notes = v.list_notes().unwrap();
        assert!(notes
            .iter()
            .any(|n| n.title == "Ideas Nuevas" && n.updated.is_some()));
    }

    #[test]
    fn listado_ignora_internas_ocultas_y_temporales() {
        let (_t, v) = vault();
        put(&v, "visible.md", "# Visible");
        put(&v, "_onyx/assets/images/foto.png", "bin");
        put(&v, "_onyx/indice.md", "# interno");
        put(&v, ".git/config.md", "x");
        put(&v, ".trash/borrada.md", "x");
        put(&v, "sub/anidada.md", "# Anidada");
        put(&v, "sub/_onyx/no-interna.md", "x");
        fs::write(v.root.join("a.md.onyx-tmp"), "x").unwrap();
        let paths: Vec<String> = v
            .list_notes()
            .unwrap()
            .into_iter()
            .map(|n| n.path)
            .collect();
        assert_eq!(
            paths,
            vec!["sub/_onyx/no-interna.md", "sub/anidada.md", "visible.md"]
        );
        assert!(v
            .all_files()
            .unwrap()
            .contains(&"_onyx/assets/images/foto.png".to_string()));
    }

    #[test]
    fn rutas_maliciosas_se_rechazan() {
        let (_t, v) = vault();
        assert!(v.read_note("../fuera.md").is_err());
        assert!(v.read_note("/etc/passwd").is_err());
        assert!(v
            .write_note("a/../../fuera.md", &serde_json::json!({}), "x")
            .is_err());
        assert!(
            v.write_note("nota.exe", &serde_json::json!({}), "x")
                .is_err(),
            "solo .md"
        );
        let err = v.read_note("../x.md").unwrap_err();
        assert_eq!(
            err.downcast_ref::<VaultError>().map(VaultError::code),
            Some("invalid_path")
        );
    }

    #[test]
    fn borrar_mueve_a_trash_como_obsidian() {
        let (_t, v) = vault();
        let rel = v.create_note("", "Para borrar", "x").unwrap();
        assert_eq!(v.delete_note(&rel).unwrap(), ".trash/Para borrar.md");
        let rel = v.create_note("", "Para borrar", "x").unwrap();
        assert_eq!(v.delete_note(&rel).unwrap(), ".trash/Para borrar 1.md");
        assert!(v.list_notes().unwrap().is_empty());
        let err = v.delete_note("no-existe.md").unwrap_err();
        assert_eq!(
            err.downcast_ref::<VaultError>().map(VaultError::code),
            Some("not_found")
        );
    }

    #[test]
    fn renombrar_reescribe_wikilinks_y_enlaces_markdown() {
        let (_t, v) = vault();
        put(&v, "Vieja.md", "auto [[Vieja#a]]");
        put(
            &v,
            "a.md",
            "[[Vieja]], [[vieja|alias]], [[Vieja#Sección]], ![[Vieja]] y `[[Vieja]]`",
        );
        put(
            &v,
            "sub/b.md",
            "[x](../Vieja.md) y [y](<../Vieja.md>) y [[Otra]]",
        );
        put(&v, "c.md", "nada que ver");
        let out = v.rename_note("Vieja.md", "Nueva nota").unwrap();
        assert_eq!(out.path, "Nueva nota.md");
        let mut updated = out.updated.clone();
        updated.sort();
        assert_eq!(updated, vec!["Nueva nota.md", "a.md", "sub/b.md"]);
        assert_eq!(
            get(&v, "a.md"),
            "[[Nueva nota]], [[Nueva nota|alias]], [[Nueva nota#Sección]], ![[Nueva nota]] y `[[Vieja]]`"
        );
        assert_eq!(
            get(&v, "sub/b.md"),
            "[x](../Nueva%20nota.md) y [y](<../Nueva nota.md>) y [[Otra]]"
        );
        assert_eq!(get(&v, "Nueva nota.md"), "auto [[Nueva nota#a]]");
        assert_eq!(get(&v, "c.md"), "nada que ver");
        assert!(!v.root.join("Vieja.md").exists());
    }

    #[test]
    fn renombrar_a_nombre_ocupado_falla_sin_tocar_nada() {
        let (_t, v) = vault();
        put(&v, "A.md", "[[B]]");
        put(&v, "B.md", "b");
        let err = v.rename_note("A.md", "B").unwrap_err();
        assert_eq!(
            err.downcast_ref::<VaultError>().map(VaultError::code),
            Some("exists")
        );
        assert_eq!(get(&v, "A.md"), "[[B]]");
    }

    #[test]
    fn renombrar_solo_mayusculas_funciona() {
        let (_t, v) = vault();
        put(&v, "nota.md", "x");
        put(&v, "o.md", "[[nota]]");
        let out = v.rename_note("nota.md", "Nota").unwrap();
        assert_eq!(out.path, "Nota.md");
        assert_eq!(get(&v, "o.md"), "[[Nota]]");
    }

    #[test]
    fn nombre_ambiguo_tras_renombrar_usa_ruta() {
        let (_t, v) = vault();
        put(&v, "a/X.md", "x");
        put(&v, "b/Y.md", "y");
        put(&v, "n.md", "[[Y]]");
        v.rename_note("b/Y.md", "X").unwrap();
        assert_eq!(get(&v, "n.md"), "[[b/X]]");
    }

    #[test]
    fn mover_a_otra_carpeta_ajusta_rutas_relativas_propias() {
        let (_t, v) = vault();
        put(&v, "_onyx/assets/images/f.png", "x");
        put(&v, "n.md", "![](_onyx/assets/images/f.png)");
        put(&v, "o.md", "[ir](n.md)");
        let out = v.move_file("n.md", "sub/n.md").unwrap();
        assert_eq!(get(&v, "sub/n.md"), "![](../_onyx/assets/images/f.png)");
        assert_eq!(get(&v, "o.md"), "[ir](sub/n.md)");
        assert_eq!(out.updated.len(), 2);
    }

    #[test]
    fn exportar_bindings_ts() {
        NoteSummary::export_all().unwrap();
        NoteContent::export_all().unwrap();
        ChangedNotes::export_all().unwrap();
        MoveOutcome::export_all().unwrap();
        history::Snapshot::export_all().unwrap();
    }
}
