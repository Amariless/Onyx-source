//! Índice de Onyx: SQLite FTS5 sobre las notas del vault, más los hechos de
//! cada nota (enlaces, etiquetas, tareas) para backlinks, el panel de
//! etiquetas, la vista de tareas y la biblioteca de adjuntos.
//! Es SOLO CACHÉ (vive en los datos de la app, uno por vault, nunca junto a
//! las notas): borrarlo y reconstruirlo nunca pierde información.

use anyhow::{Context, Result};
use onyx_core::facts::{InlineField, NoteFacts, TaskInfo};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use ts_rs::TS;

/// Versión del esquema: si cambia, el índice se reconstruye desde cero.
const SCHEMA_VERSION: i64 = 5;

/// Marcadores del fragmento coincidente en los snippets. Son caracteres de
/// uso privado de Unicode: la UI los convierte en <mark> sin interpretar
/// HTML, así una nota nunca puede inyectar código en los resultados.
pub const MATCH_START: char = '\u{E000}';
pub const MATCH_END: char = '\u{E001}';

#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct SearchHit {
    /// Ruta relativa de la nota dentro del vault
    pub path: String,
    pub title: String,
    /// Fragmento en texto plano; la coincidencia va entre U+E000 y U+E001
    pub snippet: String,
}

/// Lo que el índice sabe de una nota en disco (para la sincronización incremental).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileStamp {
    pub mtime: i64,
    pub size: i64,
}

pub struct SearchIndex {
    conn: Connection,
}

impl SearchIndex {
    /// Abre (o crea) el índice en `db_path`.
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("no se pudo crear {}", parent.display()))?;
        }
        let conn = Connection::open(db_path)
            .with_context(|| format!("no se pudo abrir {}", db_path.display()))?;
        conn.pragma_update(None, "journal_mode", "WAL").ok();
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version != SCHEMA_VERSION {
            conn.execute_batch(
                "DROP TABLE IF EXISTS notes_fts; DROP TABLE IF EXISTS notes_meta;
                 DROP TABLE IF EXISTS links; DROP TABLE IF EXISTS tags; DROP TABLE IF EXISTS tasks;
                 DROP TABLE IF EXISTS props; DROP TABLE IF EXISTS fts_rows;",
            )?;
        }
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                path UNINDEXED,
                title,
                body,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            -- fila de notes_fts de cada nota: su `path` no está indexado y
            -- borrarla por ruta recorrería la tabla entera en cada nota
            CREATE TABLE IF NOT EXISTS fts_rows (
                path TEXT PRIMARY KEY,
                id INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notes_meta (
                path TEXT PRIMARY KEY,
                mtime INTEGER NOT NULL,
                size INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS links (
                src TEXT NOT NULL,
                kind TEXT NOT NULL,
                target TEXT NOT NULL,
                key TEXT NOT NULL,
                line INTEGER NOT NULL,
                context TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS links_key ON links(key);
            CREATE INDEX IF NOT EXISTS links_src ON links(src);
            CREATE TABLE IF NOT EXISTS tags (
                path TEXT NOT NULL,
                tag TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS tags_path ON tags(path);
            CREATE INDEX IF NOT EXISTS tags_tag ON tags(tag COLLATE NOCASE);
            CREATE TABLE IF NOT EXISTS tasks (
                path TEXT NOT NULL,
                line INTEGER NOT NULL,
                status TEXT NOT NULL,
                done INTEGER NOT NULL,
                text TEXT NOT NULL,
                raw TEXT NOT NULL,
                due TEXT, scheduled TEXT, start TEXT, created TEXT,
                done_date TEXT, cancelled_date TEXT,
                priority TEXT, recurrence TEXT
            );
            CREATE INDEX IF NOT EXISTS tasks_path ON tasks(path);
            CREATE TABLE IF NOT EXISTS props (
                path TEXT PRIMARY KEY,
                frontmatter TEXT NOT NULL,
                fields TEXT NOT NULL
            );",
        )
        .context("no se pudo crear el esquema del índice")?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        Ok(Self { conn })
    }

    /// Inserta o actualiza una nota (`body` ya en texto plano).
    pub fn update_note(
        &self,
        path: &str,
        title: &str,
        body: &str,
        facts: &NoteFacts,
        stamp: Option<FileStamp>,
    ) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        write_note(&tx, path, title, body, facts)?;
        match stamp {
            Some(s) => tx.execute(
                "INSERT OR REPLACE INTO notes_meta (path, mtime, size) VALUES (?1, ?2, ?3)",
                params![path, s.mtime, s.size],
            )?,
            None => tx.execute("DELETE FROM notes_meta WHERE path = ?1", params![path])?,
        };
        tx.commit().context("no se pudo indexar la nota")?;
        Ok(())
    }

    /// Elimina una nota del índice.
    pub fn remove_note(&self, path: &str) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        delete_note(&tx, path)?;
        tx.commit()?;
        Ok(())
    }

    /// Sincroniza el índice con el estado del disco: borra lo que ya no existe
    /// y (re)indexa solo lo nuevo o modificado. `load` devuelve (título, texto, hechos).
    /// Devuelve cuántas notas se (re)indexaron.
    pub fn sync(
        &self,
        on_disk: &[(String, FileStamp)],
        mut load: impl FnMut(&str) -> Option<(String, String, NoteFacts)>,
    ) -> Result<usize> {
        let known: HashMap<String, FileStamp> = {
            let mut stmt = self
                .conn
                .prepare("SELECT path, mtime, size FROM notes_meta")?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    FileStamp {
                        mtime: r.get(1)?,
                        size: r.get(2)?,
                    },
                ))
            })?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        let present: std::collections::HashSet<&str> =
            on_disk.iter().map(|(p, _)| p.as_str()).collect();
        let tx = self.conn.unchecked_transaction()?;
        for path in known.keys().filter(|p| !present.contains(p.as_str())) {
            delete_note(&tx, path)?;
        }
        let mut changed = 0;
        for (path, stamp) in on_disk {
            if known.get(path) == Some(stamp) {
                continue;
            }
            let Some((title, body, facts)) = load(path) else {
                continue;
            };
            write_note(&tx, path, &title, &body, &facts)?;
            tx.execute(
                "INSERT OR REPLACE INTO notes_meta (path, mtime, size) VALUES (?1, ?2, ?3)",
                params![path, stamp.mtime, stamp.size],
            )?;
            changed += 1;
        }
        tx.commit()?;
        Ok(changed)
    }

    /// Búsqueda de todos los términos (AND) por prefijo, insensible a acentos
    /// y mayúsculas: "rus edi" encuentra "Rust en el editor". Cada término se
    /// cita para que la consulta nunca rompa la sintaxis de FTS5.
    ///
    /// Operadores (como Obsidian y Joplin): `"frase exacta"`, `-excluir`,
    /// `tag:proyecto` (también sus subetiquetas), `en:carpeta` y
    /// `título:palabra`; los de filtro también con `-` delante.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let q = parse_query(query);
        let mut matches: Vec<String> = q.terms.clone();
        if !matches.is_empty() {
            for n in &q.not_terms {
                matches.push(format!("NOT {n}"));
            }
        }
        let mut filters: Vec<String> = Vec::new();
        let mut args: Vec<rusqlite::types::Value> = Vec::new();
        let arg = |v: String, args: &mut Vec<rusqlite::types::Value>| {
            args.push(v.into());
            format!("?{}", args.len() + 4)
        };
        for (tag, keep) in &q.tags {
            let a = arg(tag.clone(), &mut args);
            filters.push(format!(
                "{} EXISTS (SELECT 1 FROM tags t WHERE t.path = notes_fts.path
                   AND (t.tag = {a} COLLATE NOCASE OR t.tag LIKE {a} || '/%'))",
                if *keep { "" } else { "NOT" }
            ));
        }
        for (dir, keep) in &q.dirs {
            let a = arg(dir.clone(), &mut args);
            filters.push(format!(
                "('/' || notes_fts.path) {} LIKE '%/' || {a} || '%/%'",
                if *keep { "" } else { "NOT" }
            ));
        }
        // solo exclusiones de texto (con algún filtro): fuera las que las tienen
        if q.terms.is_empty() && !q.not_terms.is_empty() {
            let a = arg(q.not_terms.join(" OR "), &mut args);
            filters.push(format!(
                "notes_fts.rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH {a})"
            ));
        }
        if matches.is_empty() && filters.is_empty() {
            return Ok(Vec::new());
        }
        let has_match = !matches.is_empty();
        let mut conds = filters;
        if has_match {
            conds.insert(0, "notes_fts MATCH ?1".into());
        }
        let sql = format!(
            "SELECT path, title, {} FROM notes_fts WHERE {} ORDER BY {} LIMIT ?2",
            if has_match {
                "snippet(notes_fts, 2, ?3, ?4, '…', 14)"
            } else {
                "'' || ?3 || ?4"
            },
            conds.join(" AND "),
            if has_match {
                "bm25(notes_fts, 0.0, 8.0, 1.0)"
            } else {
                "title COLLATE NOCASE"
            },
        );
        let mut stmt = self
            .conn
            .prepare(&sql)
            .context("consulta de búsqueda inválida")?;
        let mut all: Vec<rusqlite::types::Value> = vec![
            matches.join(" ").into(),
            (limit as i64).into(),
            MATCH_START.to_string().into(),
            MATCH_END.to_string().into(),
        ];
        all.extend(args);
        let hits = stmt
            .query_map(rusqlite::params_from_iter(all), |row| {
                let snippet: String = row.get(2)?;
                Ok(SearchHit {
                    path: row.get(0)?,
                    title: row.get(1)?,
                    // sin texto que buscar no hay fragmento
                    snippet: if has_match { snippet } else { String::new() },
                })
            })
            .context("no se pudo ejecutar la búsqueda")?
            .collect::<std::result::Result<Vec<_>, _>>()
            .context("error leyendo resultados")?;
        Ok(hits)
    }

    /// Enlaces (de cualquier nota) cuyo destino tiene esta clave
    /// (`onyx_core::facts::path_key`). Quien llama resuelve cada uno.
    pub fn links_with_key(&self, key: &str) -> Result<Vec<LinkRow>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT src, kind, target, line, context FROM links WHERE key = ?1 ORDER BY src, line",
        )?;
        let rows = stmt.query_map(params![key], |r| {
            Ok(LinkRow {
                src: r.get(0)?,
                kind: r.get(1)?,
                target: r.get(2)?,
                line: r.get(3)?,
                context: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Enlaces que salen de una nota.
    pub fn links_from(&self, src: &str) -> Result<Vec<LinkRow>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT src, kind, target, line, context FROM links WHERE src = ?1 ORDER BY line",
        )?;
        let rows = stmt.query_map(params![src], |r| {
            Ok(LinkRow {
                src: r.get(0)?,
                kind: r.get(1)?,
                target: r.get(2)?,
                line: r.get(3)?,
                context: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Todas las etiquetas con cuántas notas las usan. Sin distinguir
    /// mayúsculas (como Obsidian); se muestra la forma más frecuente.
    pub fn tags(&self) -> Result<Vec<TagCount>> {
        let mut stmt = self.conn.prepare(
            "SELECT tag, COUNT(DISTINCT path) FROM tags GROUP BY tag ORDER BY lower(tag)",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut out: Vec<TagCount> = Vec::new();
        let mut best: Vec<i64> = Vec::new();
        for (tag, n) in rows {
            match out.last_mut() {
                Some(last) if last.tag.to_lowercase() == tag.to_lowercase() => {
                    let i = out.len() - 1;
                    if n > best[i] {
                        best[i] = n;
                        out[i].tag = tag;
                    }
                    out[i].count += n;
                }
                _ => {
                    best.push(n);
                    out.push(TagCount { tag, count: n });
                }
            }
        }
        Ok(out)
    }

    /// Notas con la etiqueta `tag` o alguna anidada (`tag/…`).
    pub fn notes_with_tag(&self, tag: &str) -> Result<Vec<String>> {
        let tag = tag.trim_start_matches('#');
        let mut stmt = self.conn.prepare(
            "SELECT DISTINCT path FROM tags
             WHERE lower(tag) = lower(?1) OR lower(tag) LIKE lower(?2) ESCAPE '\\'
             ORDER BY path",
        )?;
        let like = format!(
            "{}/%",
            tag.replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let rows = stmt.query_map(params![tag, like], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Todas las tareas del vault.
    pub fn tasks(&self) -> Result<Vec<TaskInfo>> {
        let mut stmt = self.conn.prepare(
            "SELECT path, line, status, done, text, raw, due, scheduled, start, created,
                    done_date, cancelled_date, priority, recurrence
             FROM tasks ORDER BY path, line",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(TaskInfo {
                path: r.get(0)?,
                line: r.get(1)?,
                status: r.get(2)?,
                done: r.get::<_, i64>(3)? != 0,
                text: r.get(4)?,
                raw: r.get(5)?,
                due: r.get(6)?,
                scheduled: r.get(7)?,
                start: r.get(8)?,
                created: r.get(9)?,
                done_date: r.get(10)?,
                cancelled_date: r.get(11)?,
                priority: r.get(12)?,
                recurrence: r.get(13)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Propiedades, campos en línea y etiquetas de todas las notas (para las
    /// consultas de bases de datos), ordenadas por ruta.
    pub fn records(&self) -> Result<Vec<IndexedNote>> {
        let mut tags: HashMap<String, Vec<String>> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT path, tag FROM tags ORDER BY rowid")?;
            let rows =
                stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
            for row in rows {
                let (path, tag) = row?;
                tags.entry(path).or_default().push(tag);
            }
        }
        let mut stmt = self
            .conn
            .prepare("SELECT path, frontmatter, fields FROM props ORDER BY path")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (path, fm, fields) = row?;
            let fields: Vec<(String, String, u32)> =
                serde_json::from_str(&fields).unwrap_or_default();
            out.push(IndexedNote {
                tags: tags.remove(&path).unwrap_or_default(),
                frontmatter: serde_json::from_str(&fm).unwrap_or(serde_json::Value::Null),
                fields: fields
                    .into_iter()
                    .map(|(key, value, line)| InlineField { key, value, line })
                    .collect(),
                path,
            });
        }
        Ok(out)
    }

    /// Todos los enlaces del vault, agrupados por nota de origen.
    pub fn all_links(&self) -> Result<Vec<LinkRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT src, kind, target, line, context FROM links ORDER BY src, line")?;
        let rows = stmt.query_map([], |r| {
            Ok(LinkRow {
                src: r.get(0)?,
                kind: r.get(1)?,
                target: r.get(2)?,
                line: r.get(3)?,
                context: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Notas que contienen la frase exacta (para "menciones sin enlazar").
    pub fn phrase(&self, text: &str, limit: usize) -> Result<Vec<String>> {
        let phrase = text.replace('"', "");
        if phrase.trim().is_empty() {
            return Ok(Vec::new());
        }
        let mut stmt = self
            .conn
            .prepare("SELECT path FROM notes_fts WHERE notes_fts MATCH ?1 LIMIT ?2")?;
        let rows = stmt.query_map(params![format!("body : \"{phrase}\""), limit as i64], |r| {
            r.get(0)
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Sello guardado de una nota (para tests y diagnósticos).
    pub fn stamp_of(&self, path: &str) -> Result<Option<FileStamp>> {
        Ok(self
            .conn
            .query_row(
                "SELECT mtime, size FROM notes_meta WHERE path = ?1",
                params![path],
                |r| {
                    Ok(FileStamp {
                        mtime: r.get(0)?,
                        size: r.get(1)?,
                    })
                },
            )
            .optional()?)
    }
}

/// Lo que el índice guarda de una nota para las consultas.
#[derive(Clone, Debug, PartialEq)]
pub struct IndexedNote {
    pub path: String,
    pub frontmatter: serde_json::Value,
    pub fields: Vec<InlineField>,
    pub tags: Vec<String>,
}

/// Un enlace guardado en el índice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkRow {
    pub src: String,
    pub kind: String,
    pub target: String,
    pub line: u32,
    pub context: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct TagCount {
    pub tag: String,
    /// Notas que la usan
    #[ts(type = "number")]
    pub count: i64,
}

fn delete_fts(tx: &rusqlite::Transaction, path: &str) -> Result<()> {
    tx.prepare_cached(
        "DELETE FROM notes_fts WHERE rowid = (SELECT id FROM fts_rows WHERE path = ?1)",
    )?
    .execute(params![path])?;
    tx.prepare_cached("DELETE FROM fts_rows WHERE path = ?1")?
        .execute(params![path])?;
    Ok(())
}

fn delete_note(tx: &rusqlite::Transaction, path: &str) -> Result<()> {
    delete_fts(tx, path)?;
    for table in ["notes_meta", "tags", "tasks", "props"] {
        tx.execute(
            &format!("DELETE FROM {table} WHERE path = ?1"),
            params![path],
        )?;
    }
    tx.execute("DELETE FROM links WHERE src = ?1", params![path])?;
    Ok(())
}

fn write_note(
    tx: &rusqlite::Transaction,
    path: &str,
    title: &str,
    body: &str,
    facts: &NoteFacts,
) -> Result<()> {
    delete_fts(tx, path)?;
    for table in ["tags", "tasks", "props"] {
        tx.prepare_cached(&format!("DELETE FROM {table} WHERE path = ?1"))?
            .execute(params![path])?;
    }
    tx.prepare_cached("DELETE FROM links WHERE src = ?1")?
        .execute(params![path])?;
    tx.prepare_cached("INSERT INTO notes_fts (path, title, body) VALUES (?1, ?2, ?3)")?
        .execute(params![path, title, body])?;
    tx.prepare_cached("INSERT INTO fts_rows (path, id) VALUES (?1, last_insert_rowid())")?
        .execute(params![path])?;
    let fields: Vec<(&str, &str, u32)> = facts
        .fields
        .iter()
        .map(|f| (f.key.as_str(), f.value.as_str(), f.line))
        .collect();
    tx.execute(
        "INSERT INTO props (path, frontmatter, fields) VALUES (?1, ?2, ?3)",
        params![
            path,
            serde_json::to_string(&facts.frontmatter)?,
            serde_json::to_string(&fields)?
        ],
    )?;
    {
        let mut ins = tx.prepare_cached(
            "INSERT INTO links (src, kind, target, key, line, context) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for l in &facts.links {
            ins.execute(params![path, l.kind, l.target, l.key, l.line, l.context])?;
        }
    }
    {
        let mut ins = tx.prepare_cached("INSERT INTO tags (path, tag) VALUES (?1, ?2)")?;
        for t in &facts.tags {
            ins.execute(params![path, t])?;
        }
    }
    let mut ins = tx.prepare_cached(
        "INSERT INTO tasks (path, line, status, done, text, raw, due, scheduled, start, created,
                            done_date, cancelled_date, priority, recurrence)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
    )?;
    for t in &facts.tasks {
        ins.execute(params![
            path,
            t.line,
            t.status,
            t.done as i64,
            t.text,
            t.raw,
            t.due,
            t.scheduled,
            t.start,
            t.created,
            t.done_date,
            t.cancelled_date,
            t.priority,
            t.recurrence
        ])?;
    }
    Ok(())
}

/// Consulta del buscador ya separada en partes (ver `SearchIndex::search`).
#[derive(Debug, Default, PartialEq)]
struct ParsedQuery {
    /// Expresiones FTS5 que deben coincidir (todas)
    terms: Vec<String>,
    /// Expresiones FTS5 que no deben aparecer
    not_terms: Vec<String>,
    /// Etiquetas (sin `#`) y si se piden (true) o se excluyen
    tags: Vec<(String, bool)>,
    /// Carpetas (inicio del nombre) y si se piden o se excluyen
    dirs: Vec<(String, bool)>,
}

fn parse_query(query: &str) -> ParsedQuery {
    let mut out = ParsedQuery::default();
    let chars: Vec<char> = query.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_whitespace() {
            i += 1;
            continue;
        }
        let negate = chars[i] == '-' && chars.get(i + 1).is_some_and(|c| !c.is_whitespace());
        if negate {
            i += 1;
        }
        // `clave:` delante (sin comillas)
        let mut key = String::new();
        let mut j = i;
        while j < chars.len() && chars[j].is_alphabetic() {
            j += 1;
        }
        if j < chars.len()
            && chars[j] == ':'
            && j > i
            && j + 1 < chars.len()
            && !chars[j + 1].is_whitespace()
        {
            key = chars[i..j].iter().collect::<String>().to_lowercase();
            i = j + 1;
        }
        // el valor: entre comillas o hasta el siguiente espacio
        let (value, quoted) = if chars[i] == '"' {
            let end = chars[i + 1..]
                .iter()
                .position(|&c| c == '"')
                .map(|p| i + 1 + p);
            let v: String = chars[i + 1..end.unwrap_or(chars.len())].iter().collect();
            i = end.map_or(chars.len(), |e| e + 1);
            (v, true)
        } else {
            let start = i;
            while i < chars.len() && !chars[i].is_whitespace() {
                i += 1;
            }
            (chars[start..i].iter().collect::<String>(), false)
        };
        let value = value.replace('"', "");
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        let fts = |v: &str| {
            if quoted {
                format!("\"{v}\"")
            } else {
                format!("\"{v}\"*")
            }
        };
        match key.as_str() {
            "tag" | "etiqueta" => out
                .tags
                .push((value.trim_start_matches('#').to_string(), !negate)),
            "en" | "in" | "path" | "ruta" | "carpeta" | "folder" => out
                .dirs
                .push((value.trim_matches('/').to_string(), !negate)),
            "título" | "titulo" | "title" => {
                let e = format!("title : {}", fts(value));
                if negate {
                    out.not_terms.push(e)
                } else {
                    out.terms.push(e)
                }
            }
            // una clave desconocida («hora:12») es texto normal
            _ => {
                let text = if key.is_empty() {
                    value.to_string()
                } else {
                    format!("{key} {value}")
                };
                let e = if key.is_empty() {
                    fts(&text)
                } else {
                    format!("\"{text}\"")
                };
                if negate {
                    out.not_terms.push(e)
                } else {
                    out.terms.push(e)
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// El TempDir debe VIVIR mientras dure el test: si se suelta, el
    /// directorio se borra y la BD queda huérfana (SQLITE_CANTOPEN).
    struct TestIndex {
        _dir: tempfile::TempDir,
        idx: SearchIndex,
    }

    fn index() -> Result<TestIndex> {
        let dir = tempfile::tempdir()?;
        let idx = SearchIndex::open(&dir.path().join("idx").join("search.db"))?;
        Ok(TestIndex { _dir: dir, idx })
    }

    const S: Option<FileStamp> = None;
    const F: NoteFacts = NoteFacts {
        links: Vec::new(),
        tags: Vec::new(),
        tasks: Vec::new(),
        fields: Vec::new(),
        frontmatter: serde_json::Value::Null,
    };

    #[test]
    fn busca_por_relevancia_y_marca_snippet() -> Result<()> {
        let t = index()?;
        t.idx.update_note(
            "a.md",
            "Rust y Onyx",
            "Onyx guarda notas en texto plano",
            &F,
            S,
        )?;
        t.idx
            .update_note("b.md", "Receta", "Un pastel de chocolate con nueces", &F, S)?;
        t.idx
            .update_note("c.md", "Notas", "rust rust y más rust en el editor", &F, S)?;

        let hits = t.idx.search("rust", 10)?;
        assert_eq!(hits.len(), 2, "coinciden a.md y c.md");
        assert_eq!(hits[0].path, "a.md", "coincidir en el título pesa más");
        assert!(
            hits[1].snippet.contains(MATCH_START),
            "el snippet marca la coincidencia"
        );
        Ok(())
    }

    #[test]
    fn un_indice_danado_no_se_da_por_bueno() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("search.db");
        std::fs::write(&db, b"esto no es una base de datos SQLite, es basura")?;
        assert!(SearchIndex::open(&db).is_err());
        Ok(())
    }

    #[test]
    fn se_puede_abrir_en_memoria() -> Result<()> {
        // la app lo usa para soltar un índice dañado antes de borrarlo (Windows)
        let idx = SearchIndex::open(Path::new(":memory:"))?;
        assert!(idx.search("nada", 5)?.is_empty());
        Ok(())
    }

    #[test]
    fn reindexar_reemplaza_la_nota_y_borrar_la_quita() -> Result<()> {
        let t = index()?;
        t.idx.update_note("a.md", "Uno", "manzana", &F, S)?;
        t.idx.update_note("b.md", "Dos", "manzana", &F, S)?;
        t.idx.update_note("a.md", "Uno", "pera", &F, S)?;
        assert_eq!(t.idx.search("manzana", 10)?.len(), 1);
        assert_eq!(t.idx.search("pera", 10)?.len(), 1);
        t.idx.remove_note("a.md")?;
        assert_eq!(t.idx.search("pera", 10)?.len(), 0);
        assert_eq!(t.idx.search("manzana", 10)?[0].path, "b.md");
        Ok(())
    }

    #[test]
    fn busca_por_prefijo_mientras_se_escribe() -> Result<()> {
        let t = index()?;
        t.idx
            .update_note("a.md", "Editor", "Rust en el editor", &F, S)?;
        assert_eq!(t.idx.search("rus edi", 10)?.len(), 1);
        assert_eq!(t.idx.search("rusa", 10)?.len(), 0);
        Ok(())
    }

    #[test]
    fn insensible_a_acentos_y_mayusculas() -> Result<()> {
        let t = index()?;
        t.idx.update_note(
            "a.md",
            "Diseño del editor",
            "El diseño es importante",
            &F,
            S,
        )?;
        assert_eq!(t.idx.search("DISEÑO", 10)?.len(), 1);
        assert_eq!(
            t.idx.search("diseno", 10)?.len(),
            1,
            "sin acento también encuentra"
        );
        Ok(())
    }

    #[test]
    fn consulta_hostil_no_rompe_la_sintaxis() -> Result<()> {
        let t = index()?;
        t.idx.update_note(
            "a.md",
            "Notas",
            "contenido con (paréntesis) y \"comillas\"",
            &F,
            S,
        )?;
        for q in [
            "(",
            ")",
            "\"",
            "a AND OR NOT",
            "x^2",
            "  ",
            "*",
            "NEAR(",
            "-a",
        ] {
            let _ = t.idx.search(q, 10)?;
        }
        Ok(())
    }

    #[test]
    fn el_snippet_no_contiene_html() -> Result<()> {
        let t = index()?;
        t.idx.update_note(
            "a.md",
            "x",
            "hola <img src=x onerror=alert(1)> mundo",
            &F,
            S,
        )?;
        let hit = &t.idx.search("hola", 10)?[0];
        assert!(!hit.snippet.contains("<mark>"));
        Ok(())
    }

    #[test]
    fn sync_incremental() -> Result<()> {
        let t = index()?;
        let st = |m| FileStamp { mtime: m, size: 1 };
        let mut loads = 0;
        let n = t
            .idx
            .sync(&[("a.md".into(), st(1)), ("b.md".into(), st(1))], |p| {
                loads += 1;
                Some((p.into(), format!("texto {p}"), NoteFacts::default()))
            })?;
        assert_eq!((n, loads), (2, 2));

        // solo b cambió y a desapareció
        let mut loaded = Vec::new();
        let n = t
            .idx
            .sync(&[("b.md".into(), st(2)), ("c.md".into(), st(1))], |p| {
                loaded.push(p.to_string());
                Some((p.into(), "nuevo".into(), NoteFacts::default()))
            })?;
        assert_eq!(n, 2);
        assert_eq!(loaded, vec!["b.md", "c.md"]);
        assert_eq!(t.idx.search("texto", 10)?.len(), 0, "a.md salió del índice");
        assert_eq!(t.idx.stamp_of("b.md")?, Some(st(2)));
        Ok(())
    }

    #[test]
    fn hechos_enlaces_etiquetas_y_tareas() -> Result<()> {
        let t = index()?;
        let a = onyx_core::facts::extract(
            "Ver [[Destino]] #Proyecto/onyx\n- [ ] tarea 📅 2026-10-30\n",
            &serde_json::json!({}),
        );
        let b =
            onyx_core::facts::extract("[[destino|alias]] #proyecto #otra", &serde_json::json!({}));
        t.idx.update_note("a.md", "a", "x", &a, S)?;
        t.idx.update_note("b.md", "b", "x", &b, S)?;
        let links = t.idx.links_with_key("destino")?;
        assert_eq!(
            links.iter().map(|l| l.src.as_str()).collect::<Vec<_>>(),
            vec!["a.md", "b.md"]
        );
        assert_eq!(links[0].context, "Ver Destino #Proyecto/onyx");
        let tags = t.idx.tags()?;
        assert_eq!(
            tags,
            vec![
                TagCount {
                    tag: "otra".into(),
                    count: 1
                },
                TagCount {
                    tag: "proyecto".into(),
                    count: 1
                },
                TagCount {
                    tag: "Proyecto/onyx".into(),
                    count: 1
                },
            ]
        );
        assert_eq!(t.idx.notes_with_tag("#PROYECTO")?, vec!["a.md", "b.md"]);
        assert_eq!(t.idx.notes_with_tag("proyecto/onyx")?, vec!["a.md"]);
        assert_eq!(t.idx.notes_with_tag("proy")?, Vec::<String>::new());
        let tasks = t.idx.tasks()?;
        assert_eq!(tasks.len(), 1);
        assert_eq!(
            (tasks[0].path.as_str(), tasks[0].due.as_deref()),
            ("a.md", Some("2026-10-30"))
        );

        // reindexar reemplaza los hechos; borrar los quita
        t.idx.update_note("a.md", "a", "x", &F, S)?;
        assert!(t.idx.tasks()?.is_empty());
        t.idx.remove_note("b.md")?;
        assert!(t.idx.links_with_key("destino")?.is_empty());
        assert!(t.idx.tags()?.is_empty());
        Ok(())
    }

    #[test]
    fn propiedades_y_campos_para_consultas() -> Result<()> {
        let t = index()?;
        let fm = serde_json::json!({"estado": "leído", "paginas": 300});
        let a = onyx_core::facts::extract("autor:: Ana\n#libro [[Otra]]\n", &fm);
        t.idx.update_note("a.md", "a", "x", &a, S)?;
        t.idx.update_note("b.md", "b", "x", &F, S)?;
        let recs = t.idx.records()?;
        assert_eq!(recs.len(), 2);
        assert_eq!(recs[0].path, "a.md");
        assert_eq!(recs[0].frontmatter["paginas"], 300);
        assert_eq!(recs[0].fields[0].key, "autor");
        assert_eq!(recs[0].fields[0].value, "Ana");
        assert_eq!(recs[0].tags, vec!["libro"]);
        assert!(recs[1].frontmatter.is_null());
        assert_eq!(t.idx.all_links()?.len(), 1);
        t.idx.remove_note("a.md")?;
        assert_eq!(t.idx.records()?.len(), 1);
        Ok(())
    }

    #[test]
    fn frase_exacta() -> Result<()> {
        let t = index()?;
        t.idx
            .update_note("a.md", "a", "hablo de Plan de viaje aquí", &F, S)?;
        t.idx
            .update_note("b.md", "b", "plan y viaje sueltos", &F, S)?;
        assert_eq!(t.idx.phrase("plan de viaje", 10)?, vec!["a.md"]);
        assert!(t.idx.phrase("\"", 10)?.is_empty());
        Ok(())
    }

    #[test]
    fn exportar_bindings_ts() -> Result<()> {
        SearchHit::export_all()?;
        TagCount::export_all()?;
        Ok(())
    }

    #[test]
    fn operadores_de_busqueda() -> Result<()> {
        let t = index()?;
        let tagged = |tags: &[&str]| NoteFacts {
            tags: tags.iter().map(|t| t.to_string()).collect(),
            ..F.clone()
        };
        t.idx.update_note(
            "Trabajo/Plan.md",
            "Plan",
            "la reunión de los lunes y el café",
            &tagged(&["proyecto/onyx"]),
            S,
        )?;
        t.idx.update_note(
            "Casa/Compra.md",
            "Compra",
            "comprar café y leche",
            &tagged(&["casa"]),
            S,
        )?;
        t.idx.update_note(
            "Trabajo/Ideas.md",
            "Ideas para el lunes",
            "café de especialidad",
            &F,
            S,
        )?;
        let paths = |q: &str| -> Result<Vec<String>> {
            let mut p: Vec<String> = t.idx.search(q, 10)?.into_iter().map(|h| h.path).collect();
            p.sort();
            Ok(p)
        };
        // frase exacta (sin prefijo)
        assert_eq!(paths("\"comprar café\"")?, ["Casa/Compra.md"]);
        assert_eq!(paths("\"café y\"")?, ["Casa/Compra.md"]);
        // excluir
        assert_eq!(
            paths("café -leche")?,
            ["Trabajo/Ideas.md", "Trabajo/Plan.md"]
        );
        // etiqueta (y sus subetiquetas), solo filtros
        assert_eq!(paths("tag:proyecto")?, ["Trabajo/Plan.md"]);
        assert_eq!(paths("#casa")?.len(), 0, "sin tag: es texto");
        assert_eq!(
            paths("café -tag:casa")?,
            ["Trabajo/Ideas.md", "Trabajo/Plan.md"]
        );
        // carpeta
        assert_eq!(
            paths("café en:trab")?,
            ["Trabajo/Ideas.md", "Trabajo/Plan.md"]
        );
        assert_eq!(paths("café -en:Trabajo")?, ["Casa/Compra.md"]);
        // título
        assert_eq!(paths("título:lunes")?, ["Trabajo/Ideas.md"]);
        // solo exclusiones con filtro
        assert_eq!(paths("en:trabajo -reunión")?, ["Trabajo/Ideas.md"]);
        // nada que buscar
        assert!(paths("-café")?.is_empty());
        assert!(paths("\"")?.is_empty());
        // los snippets siguen marcando la coincidencia
        assert!(t.idx.search("especialidad en:trabajo", 10)?[0]
            .snippet
            .contains(MATCH_START));
        Ok(())
    }
}
