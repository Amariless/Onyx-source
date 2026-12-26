//! Núcleo de Onyx: un vault es una carpeta de notas Markdown en texto plano.
//! Esta caja no conoce Tauri ni la UI: solo archivos, para que pueda reutilizarse
//! en escritorio y móvil.
//!
//! Reglas: el nombre del archivo ES el título (como Obsidian); nunca se
//! reescribe lo que no cambió; toda operación que toca varios archivos es
//! transaccional (si algo falla, se deshace).

mod error;
pub mod facts;
pub mod history;
pub mod links;
pub mod names;
pub mod text;
mod trash;

pub use error::VaultError;
pub use names::{sanitize_name, unique_name};
pub use trash::{TrashEntry, TRASH_INDEX};

use anyhow::{bail, Context, Result};
use chrono::{DateTime, Utc};
use links::{
    apply_edits, dir_of, markdown_dest, resolve_markdown, resolve_wiki, scan_links, wiki_target,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use ts_rs::TS;
use walkdir::WalkDir;

/// Carpeta interna del vault (adjuntos…): nunca se lista como notas.
pub const INTERNAL_DIR: &str = "_onyx";
/// Archivos de texto que Onyx edita además de las notas (bases de Obsidian).
pub const TEXT_EXTS: &[&str] = &["base"];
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
    #[ts(type = "Record<string, unknown>")]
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
    /// Todos los archivos que cambiaron de ruta (una página arrastra su carpeta)
    pub moved: Vec<MovedPath>,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct MovedPath {
    pub from: String,
    pub to: String,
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
            // una carpeta sin permiso (System Volume Information en la raíz
            // de un disco, una de root…) no deja el vault vacío: se salta
            let Some(entry) = walk_entry(entry)? else {
                continue;
            };
            if entry.file_type().is_file() && !is_temp(entry.path()) {
                out.push(rel_path(&self.root, entry.path())?);
            }
        }
        Ok(out)
    }

    /// Borra los temporales de guardado que quedaron de un corte (la app
    /// cerrada a la fuerza a mitad de escribir) y que tienen más de
    /// `older_than`: uno reciente puede estar escribiéndose. Devuelve cuántos.
    pub fn remove_stale_temps(&self, older_than: std::time::Duration) -> usize {
        let now = std::time::SystemTime::now();
        WalkDir::new(&self.root)
            .min_depth(1)
            .into_iter()
            .filter_entry(|e| e.file_name() != ".git")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_file() && is_temp(e.path()))
            .filter(|e| {
                e.metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|m| now.duration_since(m).ok())
                    .is_some_and(|age| age >= older_than)
            })
            .filter(|e| fs::remove_file(e.path()).is_ok())
            .count()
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
            // una carpeta sin permiso (System Volume Information en la raíz
            // de un disco, una de root…) no deja el vault vacío: se salta
            let Some(entry) = walk_entry(entry)? else {
                continue;
            };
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
        let bytes = fs::read(&path).with_context(|| format!("no se pudo leer {rel}"))?;
        String::from_utf8(bytes).map_err(|_| VaultError::NotText(rel.to_string()).into())
    }

    /// Escribe una nota. `frontmatter: None` deja las propiedades de disco
    /// tal cual (el editor solo envía el cuerpo). Si cambian, solo se
    /// reescriben las claves modificadas: el resto conserva su texto exacto
    /// (orden, comillas, comentarios). Si el resultado es idéntico a lo que
    /// hay en disco no se toca el archivo.
    ///
    /// Devuelve el contenido anterior cuando el archivo cambió (para el historial).
    pub fn write_note(
        &self,
        rel: &str,
        frontmatter: Option<&serde_json::Value>,
        body: &str,
    ) -> Result<Option<String>> {
        let path = self.resolve(rel)?;
        if !is_note(&path) {
            bail!(VaultError::InvalidPath(rel.to_string()));
        }
        let previous = read_existing(&path, rel)?;
        ensure_writable(&path, rel)?;
        let header = match (frontmatter, &previous) {
            (None, Some(prev)) => frontmatter_header(prev).to_string(),
            (None, None) => String::new(),
            (Some(fm), prev) => {
                let has_fm = fm.as_object().is_some_and(|m| !m.is_empty());
                let old = prev
                    .as_deref()
                    .map(|p| (split_frontmatter(p).0, frontmatter_header(p)));
                match old {
                    Some((old_fm, header))
                        if &old_fm == fm
                            || (!has_fm && old_fm.as_object().is_some_and(|m| m.is_empty())) =>
                    {
                        header.to_string()
                    }
                    _ if !has_fm => String::new(),
                    Some((old_fm, header)) if !header.is_empty() => {
                        match patch_frontmatter(header, &old_fm, fm) {
                            Some(h) => h,
                            None => full_frontmatter(fm)?,
                        }
                    }
                    _ => full_frontmatter(fm)?,
                }
            }
        };
        let out = format!("{header}{body}");
        if previous.as_deref() == Some(out.as_str()) {
            return Ok(None);
        }
        atomic_write(&path, &out).with_context(|| format!("no se pudo escribir {rel}"))?;
        Ok(previous)
    }

    /// Cambia (o quita, con `None`) una propiedad del frontmatter sin tocar
    /// el cuerpo ni las demás propiedades. Devuelve el contenido anterior.
    pub fn set_property(
        &self,
        rel: &str,
        key: &str,
        value: Option<&serde_json::Value>,
    ) -> Result<Option<String>> {
        let note = self.read_note(rel)?;
        let mut fm = match note.frontmatter {
            serde_json::Value::Object(m) => m,
            _ => serde_json::Map::new(),
        };
        match value {
            Some(v) => {
                fm.insert(key.to_string(), v.clone());
            }
            None => {
                fm.shift_remove(key);
            }
        }
        self.write_note(rel, Some(&serde_json::Value::Object(fm)), &note.body)
    }

    /// Escribe un archivo de texto del vault que no es una nota (bases `.base`).
    /// Devuelve el contenido anterior si existía y cambió.
    pub fn write_text(&self, rel: &str, content: &str) -> Result<Option<String>> {
        let path = self.resolve(rel)?;
        if !is_text_file(&path) || is_hidden_rel(rel) {
            bail!(VaultError::InvalidPath(rel.to_string()));
        }
        let previous = read_existing(&path, rel)?;
        if previous.as_deref() == Some(content) {
            return Ok(None);
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        atomic_write(&path, content).with_context(|| format!("no se pudo escribir {rel}"))?;
        Ok(previous)
    }

    /// Crea una nota vacía en `dir` (relativa, '' = raíz). El nombre es el
    /// título; si existe, se añade " 1", " 2"… Devuelve la ruta relativa.
    pub fn create_note(&self, dir: &str, title: &str, fallback: &str) -> Result<String> {
        self.create_note_with(dir, title, fallback, "")
    }

    /// Como `create_note`, con contenido inicial (plantillas, notas diarias).
    pub fn create_note_with(
        &self,
        dir: &str,
        title: &str,
        fallback: &str,
        content: &str,
    ) -> Result<String> {
        self.create_file(dir, title, fallback, "md", content)
    }

    /// Crea un archivo nuevo (`md` o `base`) cuyo nombre es el título.
    pub fn create_file(
        &self,
        dir: &str,
        title: &str,
        fallback: &str,
        ext: &str,
        content: &str,
    ) -> Result<String> {
        if ext != "md" && !TEXT_EXTS.contains(&ext) {
            bail!(VaultError::InvalidPath(format!("{title}.{ext}")));
        }
        let base = sanitize_name(title)
            .or_else(|| sanitize_name(fallback))
            .unwrap_or_else(|| "Untitled".into());
        let dir_path = self.resolve_dir(dir)?;
        fs::create_dir_all(&dir_path)?;
        let name = unique_name(&base, ext, |n| taken_ci(&dir_path.join(n)));
        let rel = join_rel(dir, &name);
        atomic_write(&self.root.join(&rel), content)?;
        Ok(rel)
    }

    /// Mueve una nota a la papelera del vault (`.trash/`, como Obsidian).
    /// Devuelve la ruta destino relativa. Nada se borra de verdad.
    pub fn delete_note(&self, rel: &str) -> Result<String> {
        if !self.resolve(rel)?.is_file() {
            bail!(VaultError::NotFound(rel.to_string()));
        }
        self.trash(rel)
    }

    /// Como [`Vault::delete_note`], marcando lo que se borra a la vez.
    pub fn delete_note_grouped(&self, rel: &str, group: Option<&str>) -> Result<String> {
        if !self.resolve(rel)?.is_file() {
            bail!(VaultError::NotFound(rel.to_string()));
        }
        self.trash_grouped(rel, group)
    }

    /// Mueve un archivo o una carpeta entera a `.trash/` (con nombre único).
    pub fn trash(&self, rel: &str) -> Result<String> {
        self.trash_grouped(rel, None)
    }

    /// Carpeta de subpáginas de una nota ("folder note"), si existe:
    /// `Página.md` + `Página/` al lado (como Notion y el plugin Folder notes)
    /// o `Página/Página.md` dentro de su carpeta.
    pub fn page_folder(&self, rel: &str) -> Option<String> {
        // una base (`Libros.base`) también tiene sus páginas en `Libros/`
        let stem = if is_text_file(Path::new(rel)) {
            links::base_name(rel).trim_end_matches(".base").to_string()
        } else {
            note_title(rel)
        };
        let outside = join_rel(dir_of(rel), &stem);
        if self.root.join(&outside).is_dir() {
            return Some(outside);
        }
        let dir = dir_of(rel);
        (!dir.is_empty() && links::base_name(dir) == stem).then(|| dir.to_string())
    }

    /// Renombra una nota (mismo directorio) y actualiza todos los enlaces que
    /// apuntan a ella. Si es una página con subpáginas, su carpeta se renombra
    /// con ella. Falla con `AlreadyExists` si el nombre está ocupado.
    pub fn rename_note(&self, rel: &str, new_title: &str) -> Result<MoveOutcome> {
        let Some(name) = sanitize_name(new_title) else {
            bail!(VaultError::InvalidPath(new_title.to_string()));
        };
        // las bases (`.base`) se renombran igual pero conservan su extensión
        let ext = if is_text_file(Path::new(rel)) {
            "base"
        } else {
            "md"
        };
        let new_rel = join_rel(dir_of(rel), &format!("{name}.{ext}"));
        let mut moves = vec![(rel.to_string(), new_rel.clone())];
        let folder_of_base = self.page_folder(rel).filter(|_| ext == "base");
        if let Some(folder) = self.page_folder(rel) {
            let inside = folder == dir_of(rel);
            let new_folder = join_rel(dir_of(&folder), &name);
            if inside {
                // Página/Página.md: la carpeta entera cambia de nombre
                let new_rel = join_rel(&new_folder, &format!("{name}.md"));
                moves = self.folder_moves(&folder, &new_folder)?;
                for m in &mut moves {
                    if m.0 == rel {
                        m.1 = new_rel.clone();
                    }
                }
            } else {
                moves.extend(self.folder_moves(&folder, &new_folder)?);
            }
        }
        let outcome = self.relocate(&moves)?;
        // la base filtra por su carpeta: el filtro sigue a la carpeta renombrada
        if let Some(old_folder) = folder_of_base {
            let new_folder = join_rel(dir_of(&old_folder), &name);
            let text = self.read_raw(&new_rel)?;
            let from = format!("file.inFolder(\"{}\")", old_folder.replace('"', "\\\""));
            if text.contains(&from) {
                let to = format!("file.inFolder(\"{}\")", new_folder.replace('"', "\\\""));
                self.write_text(&new_rel, &text.replace(&from, &to))?;
            }
        }
        Ok(outcome)
    }

    /// Mueve una página (y su carpeta de subpáginas) dentro de `to_dir`.
    pub fn move_page(&self, rel: &str, to_dir: &str) -> Result<MoveOutcome> {
        let name = links::base_name(rel).to_string();
        let mut moves = Vec::new();
        match self.page_folder(rel) {
            Some(folder) if folder == dir_of(rel) => {
                let target = join_rel(to_dir, links::base_name(&folder));
                if to_dir == folder || to_dir.starts_with(&format!("{folder}/")) {
                    bail!(VaultError::InvalidPath(to_dir.to_string()));
                }
                moves = self.folder_moves(&folder, &target)?;
            }
            Some(folder) => {
                if to_dir == folder || to_dir.starts_with(&format!("{folder}/")) {
                    bail!(VaultError::InvalidPath(to_dir.to_string()));
                }
                moves.push((rel.to_string(), join_rel(to_dir, &name)));
                moves.extend(
                    self.folder_moves(&folder, &join_rel(to_dir, links::base_name(&folder)))?,
                );
            }
            None => moves.push((rel.to_string(), join_rel(to_dir, &name))),
        }
        self.relocate(&moves)
    }

    /// (origen, destino) de cada archivo de una carpeta al moverla.
    fn folder_moves(&self, from: &str, to: &str) -> Result<Vec<(String, String)>> {
        let prefix = format!("{from}/");
        Ok(self
            .all_files()?
            .into_iter()
            .filter(|f| f.starts_with(&prefix))
            .map(|f| {
                let dest = format!("{to}/{}", &f[prefix.len()..]);
                (f, dest)
            })
            .collect())
    }

    /// Mueve/renombra cualquier archivo del vault reescribiendo, de forma
    /// transaccional, todas las referencias (`[[wikilinks]]`, `![[embeds]]`,
    /// enlaces e imágenes Markdown) en todas las notas.
    pub fn move_file(&self, old_rel: &str, new_rel: &str) -> Result<MoveOutcome> {
        self.relocate(&[(old_rel.to_string(), new_rel.to_string())])
    }

    /// Mueve varios archivos a la vez, de forma transaccional. Invariante: todo
    /// enlace que antes llevaba a un archivo sigue llevando al mismo archivo
    /// (en su ruta nueva). Se reescriben solo los enlaces que lo necesitan,
    /// conservando su estilo (nombre corto si sigue siendo inequívoco).
    pub fn relocate(&self, moves: &[(String, String)]) -> Result<MoveOutcome> {
        let first = moves.first().map(|(_, n)| n.clone()).unwrap_or_default();
        let moves: Vec<&(String, String)> = moves.iter().filter(|(o, n)| o != n).collect();
        if moves.is_empty() {
            return Ok(MoveOutcome {
                path: first,
                updated: vec![],
                moved: vec![],
            });
        }
        let map: HashMap<&str, &str> = moves
            .iter()
            .map(|(o, n)| (o.as_str(), n.as_str()))
            .collect();
        let leaving: HashSet<String> = moves.iter().map(|(o, _)| o.to_lowercase()).collect();
        for (old, new) in &moves {
            if !self.resolve(old)?.is_file() {
                bail!(VaultError::NotFound(old.clone()));
            }
            let new_path = self.resolve(new)?;
            if is_hidden_rel(new) {
                bail!(VaultError::InvalidPath(new.clone()));
            }
            // ocupado (también si solo cambian las mayúsculas: en Windows y
            // macOS es el mismo archivo), salvo que sea uno de los que se van
            if taken_ci(&new_path) && !leaving.contains(&new.to_lowercase()) {
                bail!(VaultError::AlreadyExists(new.clone()));
            }
        }

        let files = self.all_files()?;
        let exists: HashSet<&str> = files.iter().map(String::as_str).collect();
        let after_move: Vec<String> = files
            .iter()
            .map(|f| {
                map.get(f.as_str())
                    .map_or_else(|| f.clone(), |n| n.to_string())
            })
            .collect();
        let exists_after: HashSet<&str> = after_move.iter().map(String::as_str).collect();
        let wiki_before = links::WikiIndex::new(&files);
        let wiki_after = links::WikiIndex::new(&after_move);
        // solo los enlaces con el nombre de un archivo movido pueden cambiar
        // de destino (salvo los de las notas que se mueven: se revisan todos)
        let keys: HashSet<String> = moves
            .iter()
            .flat_map(|(o, n)| [facts::path_key(o), facts::path_key(n)])
            .collect();

        // 1. Calcular el contenido nuevo de cada nota afectada (sin escribir nada)
        struct Change {
            current: String,
            location: String,
            original: String,
            updated: String,
        }
        let mut plan: Vec<Change> = Vec::new();
        for note in files.iter().filter(|f| is_note(Path::new(f))) {
            let Ok(content) = fs::read_to_string(self.root.join(note)) else {
                continue;
            };
            let location = map.get(note.as_str()).copied().unwrap_or(note.as_str());
            let moved = location != note;
            let mut edits = Vec::new();
            for link in scan_links(&content) {
                let wiki = link.kind.is_wiki();
                if !moved && !keys.contains(&facts::link_key(&link.target, wiki)) {
                    continue;
                }
                let before = if wiki {
                    wiki_before.resolve(note, &link.target)
                } else {
                    resolve_markdown(note, &link.target, |p| exists.contains(p))
                        .filter(|p| exists.contains(p.as_str()))
                };
                let Some(before) = before else { continue };
                let target_moved = map.contains_key(before.as_str());
                let expected = map.get(before.as_str()).copied().unwrap_or(before.as_str());
                if !target_moved {
                    // el destino no se movió: solo se toca si ahora llevaría a otro sitio
                    let after = if wiki {
                        wiki_after.resolve(location, &link.target)
                    } else if moved {
                        // la nota cambió de carpeta: ruta relativa correcta (sin el
                        // atajo de rutas antiguas desde la raíz)
                        links::join_normalized(
                            dir_of(location),
                            &links::percent_decode(
                                link.target.split(['#', '?']).next().unwrap_or(""),
                            ),
                        )
                        .filter(|p| exists_after.contains(p.as_str()))
                    } else {
                        resolve_markdown(location, &link.target, |p| exists_after.contains(p))
                            .filter(|p| exists_after.contains(p.as_str()))
                    };
                    if after.as_deref() == Some(expected) {
                        continue;
                    }
                }
                let text = if wiki {
                    let short = wiki_target(expected, &link);
                    let full = expected.strip_suffix(".md").unwrap_or(expected).to_string();
                    if wiki_after.resolve(location, &short).as_deref() == Some(expected) {
                        short
                    } else if wiki_after.resolve(location, &full).as_deref() == Some(expected) {
                        full
                    } else {
                        format!("/{full}")
                    }
                } else {
                    markdown_dest(location, expected, &link)
                };
                // mismo archivo en otra carpeta y el enlace sigue valiendo tal cual
                if text.to_lowercase() == link.target.to_lowercase()
                    && links::base_name(&before) == links::base_name(expected)
                {
                    continue;
                }
                edits.push((link.start, link.end, text));
            }
            if !edits.is_empty() {
                let updated = apply_edits(&content, edits);
                if updated != content {
                    plan.push(Change {
                        current: note.clone(),
                        location: location.to_string(),
                        original: content,
                        updated,
                    });
                }
            }
        }

        // una nota de solo lectura con enlaces que habría que cambiar: no se
        // mueve nada (los enlaces se quedarían rotos)
        for c in &plan {
            ensure_writable(&self.root.join(&c.current), &c.current)?;
        }

        // 2. Escribir temporales junto a cada nota (antes de tocar nada visible)
        let tmp_of = |c: &Change| tmp_path(&self.root.join(&c.current));
        let clean_tmps = || {
            for c in &plan {
                let _ = fs::remove_file(tmp_of(c));
            }
        };
        for c in &plan {
            if let Err(e) = fs::write(tmp_of(c), &c.updated) {
                clean_tmps();
                return Err(e).context("no se pudieron preparar los cambios");
            }
        }

        // 3. Mover los archivos (si uno falla, se devuelven los ya movidos)
        let mut moved_done: Vec<&(String, String)> = Vec::new();
        let undo_moves = |done: &[&(String, String)]| {
            for (old, new) in done.iter().rev() {
                let _ = fs::rename(self.root.join(new), self.root.join(old));
            }
        };
        for m in &moves {
            let (old, new) = (&m.0, &m.1);
            let new_path = self.root.join(new);
            let result = new_path
                .parent()
                .map_or(Ok(()), fs::create_dir_all)
                .and_then(|_| rename_retrying(&self.root.join(old), &new_path));
            if let Err(e) = result {
                undo_moves(&moved_done);
                clean_tmps();
                return Err(e).with_context(|| format!("no se pudo mover {old}"));
            }
            moved_done.push(m);
        }

        // 4. Confirmar cada nota; si algo falla, deshacer todo lo hecho
        let mut done: Vec<&Change> = Vec::new();
        for c in &plan {
            if let Err(e) = rename_retrying(&tmp_of(c), &self.root.join(&c.location)) {
                for d in &done {
                    let _ = atomic_write(&self.root.join(&d.location), &d.original);
                }
                undo_moves(&moved_done);
                clean_tmps();
                return Err(e).context("no se pudieron aplicar los cambios; se deshizo todo");
            }
            done.push(c);
        }

        // 5. Las carpetas que quedaron vacías desaparecen (como al mover en Obsidian)
        for (old, _) in &moves {
            self.remove_empty_dirs(dir_of(old));
        }

        Ok(MoveOutcome {
            path: first,
            updated: plan.into_iter().map(|c| c.location).collect(),
            moved: moves
                .iter()
                .map(|(o, n)| MovedPath {
                    from: o.clone(),
                    to: n.clone(),
                })
                .collect(),
        })
    }

    /// Borra `dir` y sus padres mientras estén vacíos (nunca la raíz).
    fn remove_empty_dirs(&self, dir: &str) {
        let mut dir = dir.to_string();
        while !dir.is_empty() {
            if fs::remove_dir(self.root.join(&dir)).is_err() {
                break;
            }
            dir = dir_of(&dir).to_string();
        }
    }

    /// Lee un archivo JSON de configuración del vault (`None` si no existe o
    /// no es JSON válido). Sirve para leer la configuración de Obsidian.
    pub fn read_json(&self, rel: &str) -> Option<serde_json::Value> {
        let raw = fs::read_to_string(self.resolve(rel).ok()?).ok()?;
        serde_json::from_str(&raw).ok()
    }

    /// Escribe claves en un JSON de configuración conservando las demás.
    pub fn merge_json(&self, rel: &str, patch: &serde_json::Value) -> Result<()> {
        let path = self.resolve(rel)?;
        // si existe pero no se entiende (coma de más, a medio sincronizar),
        // escribir encima borraría el resto de claves
        let mut current = match fs::read_to_string(&path) {
            Ok(raw) if raw.trim().is_empty() => serde_json::json!({}),
            Ok(raw) => serde_json::from_str::<serde_json::Value>(&raw)
                .ok()
                .filter(serde_json::Value::is_object)
                .ok_or_else(|| VaultError::BadJson(rel.to_string()))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
            Err(e) => return Err(anyhow::Error::new(e).context(format!("no se pudo leer {rel}"))),
        };
        if let (Some(obj), Some(patch)) = (current.as_object_mut(), patch.as_object()) {
            for (k, v) in patch {
                obj.insert(k.clone(), v.clone());
            }
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut text = serde_json::to_string_pretty(&current)?;
        text.push('\n');
        atomic_write(&path, &text)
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

/// Una entrada al recorrer el vault: lo que no se puede leer dentro se salta
/// (`None`); si no se puede leer el propio vault, es un error.
fn walk_entry(entry: walkdir::Result<walkdir::DirEntry>) -> Result<Option<walkdir::DirEntry>> {
    match entry {
        Ok(e) => Ok(Some(e)),
        Err(e) if e.depth() == 0 => {
            Err(anyhow::Error::new(e).context("error recorriendo el vault"))
        }
        Err(_) => Ok(None),
    }
}

/// Lo que hay en `path` antes de sobrescribirlo (`None` si aún no existe).
/// Si no es texto UTF-8 no se escribe encima: se perdería (y el historial
/// no podría guardarlo).
/// Un archivo marcado de solo lectura (chmod 444, «Solo lectura» en Windows)
/// no se sustituye: cambiar el nombre del temporal encima lo haría sin más.
fn ensure_writable(path: &Path, rel: &str) -> Result<()> {
    match fs::metadata(path) {
        Ok(m) if m.permissions().readonly() => bail!(VaultError::ReadOnly(rel.to_string())),
        _ => Ok(()),
    }
}

fn read_existing(path: &Path, rel: &str) -> Result<Option<String>> {
    match fs::read(path) {
        Ok(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| VaultError::NotText(rel.to_string()).into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(anyhow::Error::new(e).context(format!("no se pudo leer {rel}"))),
    }
}

/// ¿Existe `path`, u otro en su carpeta que solo cambia en mayúsculas?
/// En Windows y macOS serían el mismo archivo: si se crean los dos en Linux,
/// al sincronizar uno taparía al otro.
pub fn taken_ci(path: &Path) -> bool {
    if path.exists() {
        return true;
    }
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
        return false;
    };
    let lower = name.to_string_lossy().to_lowercase();
    fs::read_dir(dir).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|e| e.file_name().to_string_lossy().to_lowercase() == lower)
    })
}

/// Escritura atómica (tmp + rename): un corte nunca deja un archivo a medias.
pub fn atomic_write(path: &Path, content: &str) -> Result<()> {
    atomic_write_bytes(path, content.as_bytes())
}

/// Como [`atomic_write`], para archivos binarios (imágenes descargadas…).
pub fn atomic_write_bytes(path: &Path, content: &[u8]) -> Result<()> {
    // una nota que es un enlace simbólico se escribe en su destino: cambiar
    // el nombre encima del enlace lo rompería (quedaría una copia suelta y
    // el original sin los cambios)
    let link_target = fs::symlink_metadata(path)
        .is_ok_and(|m| m.file_type().is_symlink())
        .then(|| fs::canonicalize(path).ok())
        .flatten();
    let path = link_target.as_deref().unwrap_or(path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    // los permisos del archivo que se sustituye se conservan; si es de solo
    // lectura, no se toca
    ensure_writable(path, &path.to_string_lossy())?;
    let permissions = fs::metadata(path).ok().map(|m| m.permissions());
    let tmp = tmp_path(path);
    let written = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        std::io::Write::write_all(&mut file, content)?;
        if let Some(p) = permissions {
            file.set_permissions(p)?;
        }
        // a disco antes de renombrar: un apagón no deja la nota vacía
        file.sync_all()
    })()
    .and_then(|_| rename_retrying(&tmp, path));
    if let Err(err) = written {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

/// En Windows, renombrar sobre un archivo que otro programa tiene abierto un
/// instante (antivirus, indexador, OneDrive, Obsidian) falla con «acceso
/// denegado»: se reintenta unas veces antes de rendirse.
fn rename_retrying(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last = None;
    for wait in [0u64, 20, 60, 150, 400] {
        if wait > 0 {
            std::thread::sleep(std::time::Duration::from_millis(wait));
        }
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => last = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::other("no se pudo renombrar")))
}

/// Temporal junto a `path` (misma carpeta, para que el cambio de nombre sea
/// atómico). Si con «.onyx-tmp» detrás el nombre pasara de los 255 bytes que
/// admiten los sistemas de archivos, se usa uno corto y oculto.
pub fn tmp_path(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(".onyx-tmp");
    if name.len() > 255 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        name.hash(&mut h);
        name = format!(".{:016x}.onyx-tmp", h.finish()).into();
    }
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
/// ¿Es un archivo de texto editable que no es una nota (`.base`)?
pub fn is_text_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| TEXT_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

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

/// Bytes del principio que son frontmatter (con las líneas en blanco que lo
/// siguen); 0 si no hay. Sin contar una posible marca BOM delante si no hay
/// frontmatter.
pub fn frontmatter_len(raw: &str) -> usize {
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

/// Frontmatter completo generado desde cero (nota sin cabecera previa).
fn full_frontmatter(fm: &serde_json::Value) -> Result<String> {
    let mut out = String::from("---\n");
    if let Some(map) = fm.as_object() {
        for (k, v) in map {
            out.push_str(&emit_property(k, v)?);
        }
    }
    out.push_str("---\n\n");
    Ok(out)
}

/// Una propiedad en YAML como la escribe Obsidian: `clave: valor`, listas con
/// `  - elemento` y vacío como `clave:`.
fn emit_property(key: &str, value: &serde_json::Value) -> Result<String> {
    let mut map = serde_json::Map::new();
    map.insert(key.to_string(), value.clone());
    let yaml = serde_yaml::to_string(&map).context("frontmatter inválido")?;
    let simple_list = value
        .as_array()
        .is_some_and(|a| !a.is_empty() && a.iter().all(|x| !x.is_object() && !x.is_array()));
    let mut out = String::new();
    for line in yaml.lines() {
        if value.is_null() && line.ends_with(": null") {
            out.push_str(line.trim_end_matches(" null"));
        } else if simple_list && line.starts_with("- ") {
            out.push_str("  ");
            out.push_str(line);
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    Ok(out)
}

/// Reescribe solo las claves que cambiaron de un frontmatter existente: las
/// demás conservan su texto exacto. `None` si la cabecera no se puede
/// trocear con seguridad (anclas, claves repetidas…): entonces se regenera.
fn patch_frontmatter(
    header: &str,
    old: &serde_json::Value,
    new: &serde_json::Value,
) -> Option<String> {
    let (old, new) = (old.as_object()?, new.as_object()?);
    let bom = if header.starts_with('\u{feff}') {
        "\u{feff}"
    } else {
        ""
    };
    let rest = &header[bom.len()..];
    let open_len = if rest.starts_with("---\r\n") { 5 } else { 4 };
    let nl = if open_len == 5 { "\r\n" } else { "\n" };
    let lines: Vec<&str> = rest[open_len..].split_inclusive('\n').collect();
    let close = lines.iter().position(|l| l.trim_end() == "---")?;
    let (inner, tail) = (&lines[..close], &lines[close..]);

    // trozos: texto previo a la primera clave y un bloque por clave
    let mut prefix = String::new();
    let mut blocks: Vec<(String, String)> = Vec::new();
    for line in inner {
        let first = line.chars().next().unwrap_or(' ');
        let starts_key = !first.is_whitespace() && first != '#' && first != '-';
        if starts_key {
            blocks.push((String::new(), line.to_string()));
        } else if let Some(last) = blocks.last_mut() {
            last.1.push_str(line);
        } else {
            prefix.push_str(line);
        }
    }
    let mut values: Vec<serde_json::Value> = Vec::new();
    for (key, text) in &mut blocks {
        let parsed: serde_yaml::Mapping = serde_yaml::from_str(text).ok()?;
        if parsed.len() != 1 {
            return None;
        }
        let (k, v) = parsed.into_iter().next()?;
        *key = k.as_str()?.to_string();
        values.push(serde_json::to_value(v).ok()?);
    }
    // el troceo debe explicar exactamente lo que había
    if blocks.len() != old.len()
        || blocks
            .iter()
            .zip(&values)
            .any(|((k, _), v)| old.get(k) != Some(v))
    {
        return None;
    }
    let fix_nl = |s: String| if nl == "\n" { s } else { s.replace('\n', nl) };
    let mut out = format!("{bom}{}{prefix}", &rest[..open_len]);
    for ((key, text), value) in blocks.iter().zip(&values) {
        match new.get(key) {
            Some(v) if v == value => out.push_str(text),
            Some(v) => out.push_str(&fix_nl(emit_property(key, v).ok()?)),
            None => {}
        }
    }
    for (key, v) in new {
        if !old.contains_key(key) {
            out.push_str(&fix_nl(emit_property(key, v).ok()?));
        }
    }
    for line in tail {
        out.push_str(line);
    }
    Some(out)
}

/// Pruebas con el disco lleno: se vuelven a lanzar dentro de un tmpfs
/// diminuto montado en un espacio de usuario propio (sin sudo).
#[cfg(all(test, target_os = "linux"))]
pub(crate) mod disco_lleno {
    use std::path::{Path, PathBuf};

    /// Dentro del disco lleno, su carpeta; fuera, relanza la prueba `name`
    /// ahí y devuelve `None` (también si el sistema no deja montarlo).
    pub fn carpeta(name: &str) -> Option<PathBuf> {
        if let Ok(dir) = std::env::var("ONYX_DISCO_LLENO") {
            return Some(dir.into());
        }
        let dir = tempfile::tempdir().unwrap();
        let status = std::process::Command::new("unshare")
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
            .status();
        match status {
            Ok(s) => assert!(s.success(), "la prueba falló dentro del disco lleno"),
            Err(_) => eprintln!("sin unshare: no se puede simular el disco lleno"),
        }
        None
    }

    /// Llena el disco donde está `dir` hasta que no quepa nada más.
    pub fn llenar(dir: &Path) {
        let mut f = std::fs::File::create(dir.join("relleno")).unwrap();
        while std::io::Write::write_all(&mut f, &[0u8; 4096]).is_ok() {}
    }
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

    #[cfg(unix)]
    #[test]
    fn guardar_una_nota_enlazada_escribe_en_el_original() {
        use std::os::unix::fs::PermissionsExt;
        let (tmp, v) = vault();
        let fuera = tempfile::tempdir().unwrap();
        let original = fuera.path().join("Compartida.md");
        fs::write(&original, "antes\n").unwrap();
        fs::set_permissions(&original, fs::Permissions::from_mode(0o600)).unwrap();
        std::os::unix::fs::symlink(&original, tmp.path().join("Compartida.md")).unwrap();
        v.write_note("Compartida.md", None, "después\n").unwrap();
        let link = fs::symlink_metadata(tmp.path().join("Compartida.md")).unwrap();
        assert!(
            link.file_type().is_symlink(),
            "el enlace sigue siendo un enlace"
        );
        assert_eq!(fs::read_to_string(&original).unwrap(), "después\n");
        let mode = fs::metadata(&original).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "los permisos se conservan");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn con_el_disco_lleno_la_nota_queda_como_estaba() {
        let Some(dir) =
            crate::disco_lleno::carpeta("tests::con_el_disco_lleno_la_nota_queda_como_estaba")
        else {
            return;
        };
        fs::create_dir_all(dir.join("v")).unwrap();
        let v = Vault::open(dir.join("v")).unwrap();
        put(&v, "Plan.md", "lo que ya había\n");
        crate::disco_lleno::llenar(&dir);
        let nuevo = "x".repeat(8 * 1024);
        assert!(v.write_note("Plan.md", None, &nuevo).is_err());
        assert_eq!(get(&v, "Plan.md"), "lo que ya había\n");
        assert!(!v.root().join("Plan.md.onyx-tmp").exists());
    }

    /// Un nombre largo de otra app (Obsidian, Syncthing): con «.onyx-tmp»
    /// detrás, el temporal pasaba del límite de 255 bytes y no se guardaba.
    #[test]
    fn una_nota_con_el_nombre_al_limite_se_guarda() {
        let (_tmp, v) = vault();
        let name = format!("{}.md", "🌙".repeat(63));
        assert_eq!(name.len(), 255);
        put(&v, &name, "antes\n");
        v.write_note(&name, None, "después\n").unwrap();
        assert_eq!(get(&v, &name), "después\n");
        assert_eq!(v.all_files().unwrap(), vec![name]);
    }

    #[test]
    fn una_nota_que_no_es_utf8_no_se_lee_ni_se_pisa() {
        let (tmp, v) = vault();
        // Latin-1 de otro programa: «canción» con ó = 0xF3
        let latin1 = b"canci\xf3n\n".to_vec();
        fs::write(tmp.path().join("Vieja.md"), &latin1).unwrap();
        let code = |e: anyhow::Error| e.downcast_ref::<VaultError>().map(VaultError::code);
        assert_eq!(code(v.read_note("Vieja.md").unwrap_err()), Some("not_text"));
        assert_eq!(
            code(v.write_note("Vieja.md", None, "vacía\n").unwrap_err()),
            Some("not_text")
        );
        assert_eq!(fs::read(tmp.path().join("Vieja.md")).unwrap(), latin1);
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
        v.write_note("n.md", Some(&note.frontmatter), "cuerpo editado\n")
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
        v.write_note("n.md", Some(&fm), "x").unwrap();
        assert_eq!(get(&v, "n.md"), "---\nzeta: 1\nalfa: 3\n---\n\nx");
    }

    #[test]
    fn cambiar_una_propiedad_no_toca_las_demas() {
        let (_t, v) = vault();
        let raw = "---\n# cabecera\nzeta: 1   # comentario\nalfa: 'x'\ntags:\n- a\n- b\nestado: borrador\n---\n\ncuerpo\n";
        put(&v, "n.md", raw);
        v.set_property("n.md", "estado", Some(&serde_json::json!("listo")))
            .unwrap();
        assert_eq!(
            get(&v, "n.md"),
            "---\n# cabecera\nzeta: 1   # comentario\nalfa: 'x'\ntags:\n- a\n- b\nestado: listo\n---\n\ncuerpo\n"
        );
        v.set_property("n.md", "alfa", None).unwrap();
        v.set_property("n.md", "autores", Some(&serde_json::json!(["Ana", "Luis"])))
            .unwrap();
        v.set_property("n.md", "vacía", Some(&serde_json::Value::Null))
            .unwrap();
        v.set_property("n.md", "fecha", Some(&serde_json::json!("2026-10-22")))
            .unwrap();
        assert_eq!(
            get(&v, "n.md"),
            "---\n# cabecera\nzeta: 1   # comentario\ntags:\n- a\n- b\nestado: listo\nautores:\n  - Ana\n  - Luis\nvacía:\nfecha: 2026-10-22\n---\n\ncuerpo\n"
        );
        let fm = v.read_note("n.md").unwrap().frontmatter;
        assert_eq!(fm["autores"][1], "Luis");
        assert!(fm["vacía"].is_null());
    }

    #[test]
    fn propiedades_con_crlf_y_sin_frontmatter_previo() {
        let (_t, v) = vault();
        put(&v, "c.md", "---\r\na: 1\r\nb: 2\r\n---\r\ntexto\r\n");
        v.set_property("c.md", "b", Some(&serde_json::json!(3)))
            .unwrap();
        assert_eq!(get(&v, "c.md"), "---\r\na: 1\r\nb: 3\r\n---\r\ntexto\r\n");
        put(&v, "s.md", "solo cuerpo\n");
        v.set_property("s.md", "estado", Some(&serde_json::json!("nuevo")))
            .unwrap();
        assert_eq!(get(&v, "s.md"), "---\nestado: nuevo\n---\n\nsolo cuerpo\n");
        v.set_property("s.md", "estado", None).unwrap();
        assert_eq!(get(&v, "s.md"), "solo cuerpo\n");
    }

    #[test]
    fn sin_frontmatter_en_la_escritura_se_conserva_el_de_disco() {
        let (_t, v) = vault();
        put(&v, "n.md", "---\nestado: hecho\n---\nviejo\n");
        v.write_note("n.md", None, "nuevo\n").unwrap();
        assert_eq!(get(&v, "n.md"), "---\nestado: hecho\n---\nnuevo\n");
    }

    #[test]
    fn renombrar_una_base_se_lleva_su_carpeta_y_su_filtro() {
        let (_t, v) = vault();
        put(
            &v,
            "Libros.base",
            "filters:\n  and:\n    - file.inFolder(\"Libros\")\nviews: []\n",
        );
        put(&v, "Libros/Dune.md", "ciencia ficción\n");
        let out = v.rename_note("Libros.base", "Lecturas").unwrap();
        assert!(out.moved.iter().any(|m| m.to == "Lecturas/Dune.md"));
        assert_eq!(
            get(&v, "Lecturas.base"),
            "filters:\n  and:\n    - file.inFolder(\"Lecturas\")\nviews: []\n"
        );
    }

    #[test]
    fn bases_se_crean_y_escriben_como_texto() {
        let (_t, v) = vault();
        let rel = v
            .create_file("", "Libros", "x", "base", "views: []\n")
            .unwrap();
        assert_eq!(rel, "Libros.base");
        assert_eq!(
            v.write_text("Libros.base", "views: []\n").unwrap(),
            None,
            "sin cambios no se toca"
        );
        assert!(v
            .write_text("Libros.base", "filters: x\n")
            .unwrap()
            .is_some());
        assert!(v.write_text("nota.txt", "x").is_err());
        assert!(v.create_file("", "x", "x", "exe", "").is_err());
    }

    #[test]
    fn escribir_lo_mismo_no_toca_el_archivo() {
        let (_t, v) = vault();
        put(&v, "n.md", "hola\n");
        assert_eq!(
            v.write_note("n.md", Some(&serde_json::json!({})), "hola\n")
                .unwrap(),
            None
        );
        assert_eq!(
            v.write_note("n.md", Some(&serde_json::json!({})), "adiós\n")
                .unwrap()
                .as_deref(),
            Some("hola\n")
        );
    }

    #[cfg(unix)]
    #[test]
    fn una_carpeta_sin_permiso_no_deja_el_vault_vacio() {
        use std::os::unix::fs::PermissionsExt;
        let (_t, v) = vault();
        v.create_note("", "Visible", "x").unwrap();
        let locked = v.root.join("Privada");
        fs::create_dir(&locked).unwrap();
        fs::write(locked.join("dentro.md"), "x").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let notes = v.list_notes();
        let files = v.all_files();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let notes: Vec<String> = notes.unwrap().into_iter().map(|n| n.path).collect();
        assert!(notes.contains(&"Visible.md".to_string()), "{notes:?}");
        assert!(files.unwrap().contains(&"Visible.md".to_string()));
    }

    #[test]
    fn nombres_que_solo_cambian_en_mayusculas_no_se_pisan() {
        let (_t, v) = vault();
        v.create_note("", "Ideas", "x").unwrap();
        // en Windows y macOS «ideas.md» sería el mismo archivo
        assert_eq!(v.create_note("", "ideas", "x").unwrap(), "ideas 1.md");
        v.create_note("", "Otra", "x").unwrap();
        assert!(v.rename_note("Otra.md", "IDEAS").is_err());
        // cambiar solo las mayúsculas de la propia página sí se puede
        assert_eq!(v.rename_note("Ideas.md", "IDEAS").unwrap().path, "IDEAS.md");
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
            .write_note("a/../../fuera.md", Some(&serde_json::json!({})), "x")
            .is_err());
        assert!(
            v.write_note("nota.exe", Some(&serde_json::json!({})), "x")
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
    fn la_papelera_restaura_donde_estaba() {
        let (_t, v) = vault();
        put(&v, "Proyecto/Idea.md", "idea");
        put(&v, "Proyecto/Idea/Sub.md", "sub");
        put(&v, "Otra.md", "x");
        let a = v
            .delete_note_grouped("Proyecto/Idea.md", Some("g1"))
            .unwrap();
        let b = v.trash_grouped("Proyecto/Idea", Some("g1")).unwrap();
        assert_eq!((a.as_str(), b.as_str()), (".trash/Idea.md", ".trash/Idea"));
        v.delete_note("Otra.md").unwrap();
        // una nota mandada a la papelera por otra app (Obsidian): sin índice
        fs::write(v.root().join(".trash/Suelta.md"), "s").unwrap();

        let list = v.list_trash().unwrap();
        let names: Vec<&str> = list.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names.len(), 4, "{names:?}");
        let idea = list.iter().find(|e| e.name == "Idea").unwrap();
        assert!(idea.is_dir && idea.notes == 1 && idea.group.as_deref() == Some("g1"));
        assert_eq!(idea.original.as_deref(), Some("Proyecto/Idea"));
        let suelta = list.iter().find(|e| e.name == "Suelta.md").unwrap();
        assert!(suelta.original.is_none() && suelta.deleted.is_none());
        assert_eq!(list.last().unwrap().name, "Suelta.md");

        // vuelve a su carpeta (que se había borrado al quedar vacía)
        assert_eq!(v.restore_trash("Idea.md").unwrap(), "Proyecto/Idea.md");
        assert_eq!(v.restore_trash("Idea").unwrap(), "Proyecto/Idea");
        assert_eq!(
            fs::read_to_string(v.root().join("Proyecto/Idea/Sub.md")).unwrap(),
            "sub"
        );
        // si el sitio está ocupado, con otro nombre
        put(&v, "Otra.md", "nueva");
        assert_eq!(v.restore_trash("Otra.md").unwrap(), "Otra 1.md");
        assert_eq!(v.restore_trash("Suelta.md").unwrap(), "Suelta.md");
        assert!(v.list_trash().unwrap().is_empty());

        v.delete_note("Otra 1.md").unwrap();
        v.purge_trash("Otra 1.md").unwrap();
        v.delete_note("Suelta.md").unwrap();
        v.empty_trash().unwrap();
        assert!(v.list_trash().unwrap().is_empty());
        for bad in ["../x", ".onyx-trash.json", "a/b", "no-existe"] {
            assert!(v.restore_trash(bad).is_err(), "{bad}");
        }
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
    fn renombrar_pagina_arrastra_su_carpeta_de_subpaginas() {
        let (_t, v) = vault();
        put(&v, "Proyecto.md", "[[Tarea]] ![](Proyecto/img.png)");
        put(
            &v,
            "Proyecto/Tarea.md",
            "vuelve a [[Proyecto]] y [arriba](../Proyecto.md)",
        );
        put(&v, "Proyecto/img.png", "x");
        put(&v, "n.md", "[[Proyecto/Tarea]] y [[Proyecto]]");
        let out = v.rename_note("Proyecto.md", "Plan").unwrap();
        assert_eq!(out.path, "Plan.md");
        assert_eq!(out.moved.len(), 3);
        assert!(
            !v.root.join("Proyecto").exists(),
            "la carpeta vieja desaparece"
        );
        assert_eq!(get(&v, "Plan.md"), "[[Tarea]] ![](Plan/img.png)");
        assert_eq!(
            get(&v, "Plan/Tarea.md"),
            "vuelve a [[Plan]] y [arriba](../Plan.md)"
        );
        assert_eq!(get(&v, "n.md"), "[[Plan/Tarea]] y [[Plan]]");
    }

    #[test]
    fn renombrar_folder_note_interna() {
        let (_t, v) = vault();
        put(&v, "A/A.md", "[[Hija]]");
        put(&v, "A/Hija.md", "[[A]]");
        let out = v.rename_note("A/A.md", "B").unwrap();
        assert_eq!(out.path, "B/B.md");
        assert_eq!(get(&v, "B/Hija.md"), "[[B]]");
        assert_eq!(get(&v, "B/B.md"), "[[Hija]]");
    }

    #[test]
    fn mover_pagina_dentro_de_otra() {
        let (_t, v) = vault();
        put(&v, "Hija.md", "x");
        put(&v, "Hija/Nieta.md", "y");
        put(&v, "Madre.md", "[[Hija]] [h](Hija.md)");
        let out = v.move_page("Hija.md", "Madre").unwrap();
        assert_eq!(out.path, "Madre/Hija.md");
        assert!(v.root.join("Madre/Hija/Nieta.md").exists());
        assert_eq!(get(&v, "Madre.md"), "[[Hija]] [h](Madre/Hija.md)");
        // no se puede mover una página dentro de sí misma
        assert!(v.move_page("Madre/Hija.md", "Madre/Hija").is_err());
    }

    #[test]
    fn mover_no_roba_enlaces_de_otras_notas() {
        let (_t, v) = vault();
        put(&v, "X.md", "raíz");
        put(&v, "b/X.md", "otra");
        put(&v, "a/n.md", "[[X]]");
        // al llegar a a/, b/X.md "robaría" el [[X]] de a/n.md (misma carpeta)
        v.move_file("b/X.md", "a/X.md").unwrap();
        assert_eq!(get(&v, "a/n.md"), "[[/X]]");
        let files = v.all_files().unwrap();
        assert_eq!(
            v.resolve_link("a/n.md", "/X", true, &files).as_deref(),
            Some("X.md")
        );
    }

    #[test]
    fn papelera_acepta_carpetas_y_adjuntos() {
        let (_t, v) = vault();
        put(&v, "P/hija.md", "x");
        put(&v, "f.png", "x");
        assert_eq!(v.trash("P").unwrap(), ".trash/P");
        assert_eq!(v.trash("f.png").unwrap(), ".trash/f.png");
        put(&v, "f.png", "x");
        assert_eq!(v.trash("f.png").unwrap(), ".trash/f 1.png");
        assert!(v.trash(".obsidian").is_err());
    }

    #[test]
    fn json_de_configuracion_conserva_otras_claves() {
        let (_t, v) = vault();
        put(
            &v,
            ".obsidian/daily-notes.json",
            "{\"folder\":\"D\",\"autorun\":true}",
        );
        v.merge_json(
            ".obsidian/daily-notes.json",
            &serde_json::json!({ "format": "YYYY" }),
        )
        .unwrap();
        let j = v.read_json(".obsidian/daily-notes.json").unwrap();
        assert_eq!(
            j,
            serde_json::json!({ "folder": "D", "autorun": true, "format": "YYYY" })
        );
        assert!(v.read_json("no.json").is_none());
    }

    /// Un JSON que no se entiende (editado a mano con una coma de más, a
    /// medio sincronizar) no se sustituye por uno con solo la clave nueva.
    #[test]
    fn json_de_configuracion_roto_no_se_pisa() {
        let (_t, v) = vault();
        let roto = "{\"icons\": {\"Plan.md\": \"🚀\"},\n \"order\": [\"Plan.md\"],\n}\n";
        put(&v, "_onyx/config.json", roto);
        let r = v.merge_json("_onyx/config.json", &serde_json::json!({ "theme": "dark" }));
        assert_eq!(
            r.unwrap_err().downcast_ref::<VaultError>(),
            Some(&VaultError::BadJson("_onyx/config.json".into()))
        );
        assert_eq!(get(&v, "_onyx/config.json"), roto);
    }

    /// Lo que deja un guardado cortado (la app cerrada a la fuerza, un
    /// apagón): temporales que nadie listaba ni borraba, y que Syncthing y
    /// compañía copiaban a los demás equipos.
    #[test]
    fn los_temporales_viejos_se_borran_al_abrir() {
        let (_t, v) = vault();
        put(&v, "Nota.md", "# Nota\n");
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        let make = |rel: &str, when: Option<std::time::SystemTime>| {
            let path = v.root.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let file = fs::File::create(&path).unwrap();
            if let Some(when) = when {
                file.set_modified(when).unwrap();
            }
        };
        make("Nota.md.onyx-tmp", Some(old));
        make("sub/.0123456789abcdef.onyx-tmp", Some(old));
        make(".obsidian/app.json.onyx-tmp", Some(old));
        make("Otra.md.onyx-tmp", None); // recién escrito: puede estar en uso
        make(".git/objects/x.onyx-tmp", Some(old)); // lo de git no es nuestro
        assert_eq!(v.remove_stale_temps(std::time::Duration::from_secs(600)), 3);
        assert!(!v.root.join("Nota.md.onyx-tmp").exists());
        assert!(!v.root.join("sub/.0123456789abcdef.onyx-tmp").exists());
        assert!(!v.root.join(".obsidian/app.json.onyx-tmp").exists());
        assert!(v.root.join("Otra.md.onyx-tmp").exists());
        assert!(v.root.join(".git/objects/x.onyx-tmp").exists());
        assert_eq!(get(&v, "Nota.md"), "# Nota\n");
    }

    /// Una nota marcada de solo lectura (chmod 444, «Solo lectura» en
    /// Windows) no se toca: ni al guardarla ni al reescribir sus enlaces.
    #[test]
    fn nota_de_solo_lectura_no_se_sobrescribe() {
        let (_t, v) = vault();
        put(&v, "Fija.md", "# Fija\n\nVer [[Plan]].\n");
        put(&v, "Plan.md", "# Plan\n");
        let fija = v.root.join("Fija.md");
        let mut perms = fs::metadata(&fija).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&fija, perms).unwrap();
        let r = v.write_note("Fija.md", None, "# Fija\n\nOtra cosa\n");
        assert_eq!(
            r.unwrap_err().downcast_ref::<VaultError>(),
            Some(&VaultError::ReadOnly("Fija.md".into()))
        );
        // renombrar «Plan» reescribiría el enlace de la nota fija: no se hace nada
        let r = v.rename_note("Plan.md", "Plan nuevo");
        assert_eq!(
            r.unwrap_err().downcast_ref::<VaultError>(),
            Some(&VaultError::ReadOnly("Fija.md".into()))
        );
        assert_eq!(get(&v, "Fija.md"), "# Fija\n\nVer [[Plan]].\n");
        assert!(v.root.join("Plan.md").exists());
        assert!(fs::metadata(&fija).unwrap().permissions().readonly());
    }

    #[test]
    fn exportar_bindings_ts() {
        NoteSummary::export_all().unwrap();
        NoteContent::export_all().unwrap();
        ChangedNotes::export_all().unwrap();
        MoveOutcome::export_all().unwrap();
        MovedPath::export_all().unwrap();
        history::Snapshot::export_all().unwrap();
    }
}
