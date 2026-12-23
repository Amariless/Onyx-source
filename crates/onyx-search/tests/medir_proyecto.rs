//! Mide el índice sobre un proyecto de verdad (no corre con los tests):
//! `ONYX_MEDIR=/ruta/al/proyecto cargo test -p onyx-search --release --test medir_proyecto -- --ignored --nocapture`

use onyx_core::{facts, note_title, text::plain_text, Vault};
use onyx_search::{FileStamp, SearchIndex};
use std::time::Instant;

#[test]
#[ignore]
fn medir_proyecto() {
    let Some(root) = std::env::var_os("ONYX_MEDIR") else {
        return;
    };
    let vault = Vault::open(std::path::PathBuf::from(root)).unwrap();
    let t = Instant::now();
    let notes = vault.list_notes().unwrap();
    println!("listar {} notas: {:?}", notes.len(), t.elapsed());
    let on_disk: Vec<(String, FileStamp)> = notes
        .iter()
        .map(|n| {
            let m = std::fs::metadata(vault.root().join(&n.path)).unwrap();
            let mtime = m
                .modified()
                .unwrap()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as i64;
            (
                n.path.clone(),
                FileStamp {
                    mtime,
                    size: m.len() as i64,
                },
            )
        })
        .collect();
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("search.db");
    let index = SearchIndex::open(&db).unwrap();
    let load = |p: &str| {
        let note = vault.read_note(p).ok()?;
        let f = facts::extract(&note.body, &note.frontmatter);
        Some((note_title(p), plain_text(&note.body), f))
    };
    let t = Instant::now();
    let n = index.sync(&on_disk, load).unwrap();
    println!("indexar desde cero ({n}): {:?}", t.elapsed());
    let t = Instant::now();
    index.sync(&on_disk, load).unwrap();
    println!("repasar sin cambios: {:?}", t.elapsed());
    println!(
        "tamaño del índice: {} KB",
        std::fs::metadata(&db).unwrap().len() / 1024
    );
    for q in [
        "casa",
        "casa río",
        "proyecto -lluvia",
        "tag:libro",
        "\"idea viaje\"",
        "en:Diario mapa",
        "zzz",
    ] {
        let t = Instant::now();
        let hits = index.search(q, 50).unwrap();
        println!(
            "buscar {q:?}: {} resultados en {:?}",
            hits.len(),
            t.elapsed()
        );
    }
    let t = Instant::now();
    let links = index.all_links().unwrap();
    println!("todos los enlaces ({}): {:?}", links.len(), t.elapsed());
    let t = Instant::now();
    let tasks = index.tasks().unwrap();
    println!("todas las tareas ({}): {:?}", tasks.len(), t.elapsed());
}
