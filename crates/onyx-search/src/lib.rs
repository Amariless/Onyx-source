//! Índice de búsqueda de Onyx: SQLite FTS5 sobre las notas del vault.
//! Es SOLO CACHÉ (vive en los datos de la app, nunca junto a las notas):
//! borrarlo y reconstruirlo nunca pierde información.

use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use ts_rs::TS;

#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct SearchHit {
    /// Ruta relativa de la nota dentro del vault
    pub path: String,
    pub title: String,
    /// Fragmento del cuerpo con la coincidencia marcada con <mark>
    pub snippet: String,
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
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                path UNINDEXED,
                title,
                body,
                tokenize = 'unicode61 remove_diacritics 2'
            );",
        )
        .context("no se pudo crear la tabla FTS5")?;
        Ok(Self { conn })
    }

    /// Inserta o actualiza una nota en el índice (por su ruta única).
    pub fn update_note(&self, path: &str, title: &str, body: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM notes_fts WHERE path = ?1", params![path])
            .context("no se pudo limpiar la versión previa del índice")?;
        self.conn
            .execute(
                "INSERT INTO notes_fts (path, title, body) VALUES (?1, ?2, ?3)",
                params![path, title, body],
            )
            .context("no se pudo indexar la nota")?;
        Ok(())
    }

    /// Elimina una nota del índice (p. ej. borrada fuera de la app).
    pub fn remove_note(&self, path: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM notes_fts WHERE path = ?1", params![path])
            .context("no se pudo quitar la nota del índice")?;
        Ok(())
    }

    /// Reconstruye el índice completo desde las notas actuales del vault.
    pub fn rebuild(&self, notes: impl Iterator<Item = (String, String, String)>) -> Result<()> {
        self.conn
            .execute("DELETE FROM notes_fts", [])
            .context("no se pudo vaciar el índice")?;
        for (path, title, body) in notes {
            self.update_note(&path, &title, &body)?;
        }
        Ok(())
    }

    /// Búsqueda de todos los términos (AND), insensible a acentos y
    /// mayúsculas. Cada término se cita como frase para que la consulta del
    /// usuario nunca rompa la sintaxis de FTS5 (paréntesis, comillas…).
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let fts_query: String = query
            .split_whitespace()
            .map(|term| format!("\"{}\"", term.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" ");
        if fts_query.is_empty() {
            return Ok(Vec::new());
        }
        let mut stmt = self
            .conn
            .prepare(
                "SELECT path, title,
                        snippet(notes_fts, 2, '<mark>', '</mark>', '…', 14)
                 FROM notes_fts
                 WHERE notes_fts MATCH ?1
                 ORDER BY rank
                 LIMIT ?2",
            )
            .context("consulta de búsqueda inválida")?;
        let hits = stmt
            .query_map(params![fts_query, limit as i64], |row| {
                Ok(SearchHit {
                    path: row.get(0)?,
                    title: row.get(1)?,
                    snippet: row.get(2)?,
                })
            })
            .context("no se pudo ejecutar la búsqueda")?
            .collect::<std::result::Result<Vec<_>, _>>()
            .context("error leyendo resultados")?;
        Ok(hits)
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

    #[test]
    fn busca_por_relevancia_y_marca_snippet() -> Result<()> {
        let t = index()?;
        t.idx.update_note("a.md", "Rust y Onyx", "Onyx guarda notas en texto plano")?;
        t.idx.update_note("b.md", "Receta", "Un pastel de chocolate con nueces")?;
        t.idx.update_note("c.md", "Notas rust", "rust rust y más rust en el editor")?;

        let hits = t.idx.search("rust", 10)?;
        assert_eq!(hits.len(), 2, "coinciden a.md y c.md");
        // c.md repite el término más veces: rank de FTS5 lo pone primero
        assert_eq!(hits[0].path, "c.md");
        assert!(hits[0].snippet.contains("<mark>"), "el snippet marca la coincidencia");
        Ok(())
    }

    #[test]
    fn insensible_a_acentos_y_mayusculas() -> Result<()> {
        let t = index()?;
        t.idx.update_note("a.md", "Diseño del editor", "El diseño es importante")?;
        let hits = t.idx.search("DISEÑO", 10)?;
        assert_eq!(hits.len(), 1);
        let hits = t.idx.search("diseno", 10)?;
        assert_eq!(hits.len(), 1, "sin acento también encuentra");
        Ok(())
    }

    #[test]
    fn consulta_hostil_no_rompe_la_sintaxis() -> Result<()> {
        let t = index()?;
        t.idx.update_note("a.md", "Notas", "contenido con (paréntesis) y \"comillas\"")?;
        for q in ["(", ")", "\"", "a AND OR NOT", "x^2", "  "] {
            // ninguna consulta del usuario puede romper el índice
            let _ = t.idx.search(q, 10)?;
        }
        Ok(())
    }

    #[test]
    fn update_no_duplica_y_remove_deja_vacio() -> Result<()> {
        let t = index()?;
        t.idx.update_note("a.md", "Título", "uno")?;
        t.idx.update_note("a.md", "Título", "dos")?;
        assert_eq!(t.idx.search("uno", 10)?.len(), 0, "la versión vieja desaparece");
        assert_eq!(t.idx.search("dos", 10)?.len(), 1);
        t.idx.remove_note("a.md")?;
        assert_eq!(t.idx.search("dos", 10)?.len(), 0);
        Ok(())
    }

    #[test]
    fn rebuild_reemplaza_todo() -> Result<()> {
        let t = index()?;
        t.idx.update_note("vieja.md", "Vieja", "contenido viejo")?;
        t.idx.rebuild([("nueva.md".into(), "Nueva".into(), "contenido nuevo".into())].into_iter())?;
        assert_eq!(t.idx.search("viejo", 10)?.len(), 0);
        assert_eq!(t.idx.search("nuevo", 10)?.len(), 1);
        Ok(())
    }

    #[test]
    fn exportar_bindings_ts() -> Result<()> {
        SearchHit::export_all()?;
        Ok(())
    }
}
