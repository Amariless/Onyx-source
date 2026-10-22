//! Índice de búsqueda de Onyx: SQLite FTS5 sobre las notas del vault.
//! Es SOLO CACHÉ (vive en los datos de la app, uno por vault, nunca junto a
//! las notas): borrarlo y reconstruirlo nunca pierde información.

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use ts_rs::TS;

/// Versión del esquema: si cambia, el índice se reconstruye desde cero.
const SCHEMA_VERSION: i64 = 2;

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
            conn.execute_batch("DROP TABLE IF EXISTS notes_fts; DROP TABLE IF EXISTS notes_meta;")?;
        }
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                path UNINDEXED,
                title,
                body,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            CREATE TABLE IF NOT EXISTS notes_meta (
                path TEXT PRIMARY KEY,
                mtime INTEGER NOT NULL,
                size INTEGER NOT NULL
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
        stamp: Option<FileStamp>,
    ) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM notes_fts WHERE path = ?1", params![path])?;
        tx.execute(
            "INSERT INTO notes_fts (path, title, body) VALUES (?1, ?2, ?3)",
            params![path, title, body],
        )?;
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
        self.conn
            .execute("DELETE FROM notes_fts WHERE path = ?1", params![path])?;
        self.conn
            .execute("DELETE FROM notes_meta WHERE path = ?1", params![path])?;
        Ok(())
    }

    /// Sincroniza el índice con el estado del disco: borra lo que ya no existe
    /// y (re)indexa solo lo nuevo o modificado. `load` devuelve (título, texto).
    /// Devuelve cuántas notas se (re)indexaron.
    pub fn sync(
        &self,
        on_disk: &[(String, FileStamp)],
        mut load: impl FnMut(&str) -> Option<(String, String)>,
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
            tx.execute("DELETE FROM notes_fts WHERE path = ?1", params![path])?;
            tx.execute("DELETE FROM notes_meta WHERE path = ?1", params![path])?;
        }
        let mut changed = 0;
        for (path, stamp) in on_disk {
            if known.get(path) == Some(stamp) {
                continue;
            }
            let Some((title, body)) = load(path) else {
                continue;
            };
            tx.execute("DELETE FROM notes_fts WHERE path = ?1", params![path])?;
            tx.execute(
                "INSERT INTO notes_fts (path, title, body) VALUES (?1, ?2, ?3)",
                params![path, title, body],
            )?;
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
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let fts_query: String = query
            .split_whitespace()
            .map(|term| term.replace('"', ""))
            .filter(|term| !term.is_empty())
            .map(|term| format!("\"{term}\"*"))
            .collect::<Vec<_>>()
            .join(" ");
        if fts_query.is_empty() {
            return Ok(Vec::new());
        }
        let mut stmt = self
            .conn
            .prepare(
                "SELECT path, title, snippet(notes_fts, 2, ?3, ?4, '…', 14)
                 FROM notes_fts
                 WHERE notes_fts MATCH ?1
                 ORDER BY bm25(notes_fts, 0.0, 8.0, 1.0)
                 LIMIT ?2",
            )
            .context("consulta de búsqueda inválida")?;
        let hits = stmt
            .query_map(
                params![
                    fts_query,
                    limit as i64,
                    MATCH_START.to_string(),
                    MATCH_END.to_string()
                ],
                |row| {
                    Ok(SearchHit {
                        path: row.get(0)?,
                        title: row.get(1)?,
                        snippet: row.get(2)?,
                    })
                },
            )
            .context("no se pudo ejecutar la búsqueda")?
            .collect::<std::result::Result<Vec<_>, _>>()
            .context("error leyendo resultados")?;
        Ok(hits)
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

    #[test]
    fn busca_por_relevancia_y_marca_snippet() -> Result<()> {
        let t = index()?;
        t.idx
            .update_note("a.md", "Rust y Onyx", "Onyx guarda notas en texto plano", S)?;
        t.idx
            .update_note("b.md", "Receta", "Un pastel de chocolate con nueces", S)?;
        t.idx
            .update_note("c.md", "Notas", "rust rust y más rust en el editor", S)?;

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
    fn busca_por_prefijo_mientras_se_escribe() -> Result<()> {
        let t = index()?;
        t.idx
            .update_note("a.md", "Editor", "Rust en el editor", S)?;
        assert_eq!(t.idx.search("rus edi", 10)?.len(), 1);
        assert_eq!(t.idx.search("rusa", 10)?.len(), 0);
        Ok(())
    }

    #[test]
    fn insensible_a_acentos_y_mayusculas() -> Result<()> {
        let t = index()?;
        t.idx
            .update_note("a.md", "Diseño del editor", "El diseño es importante", S)?;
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
        t.idx
            .update_note("a.md", "x", "hola <img src=x onerror=alert(1)> mundo", S)?;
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
                Some((p.into(), format!("texto {p}")))
            })?;
        assert_eq!((n, loads), (2, 2));

        // solo b cambió y a desapareció
        let mut loaded = Vec::new();
        let n = t
            .idx
            .sync(&[("b.md".into(), st(2)), ("c.md".into(), st(1))], |p| {
                loaded.push(p.to_string());
                Some((p.into(), "nuevo".into()))
            })?;
        assert_eq!(n, 2);
        assert_eq!(loaded, vec!["b.md", "c.md"]);
        assert_eq!(t.idx.search("texto", 10)?.len(), 0, "a.md salió del índice");
        assert_eq!(t.idx.stamp_of("b.md")?, Some(st(2)));
        Ok(())
    }

    #[test]
    fn exportar_bindings_ts() -> Result<()> {
        SearchHit::export_all()?;
        Ok(())
    }
}
