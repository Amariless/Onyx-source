//! Vigilar carpetas sin un hilo que se despierte solo.
//!
//! `notify-debouncer-full` agrupa los avisos con un hilo que despierta cada
//! cuarto del plazo (75 ms) aunque no pase nada: 13 despertares por segundo
//! por cada carpeta vigilada, para siempre. Aquí el hilo que agrupa duerme
//! mientras no llega ningún aviso y, cuando llega uno, espera a que pasen
//! `quiet` sin novedades (o `MAX_WAIT`, si no paran) y los entrega juntos.
//! Al soltar el `QuietWatcher` se cierra el canal y el hilo termina.

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// Si los avisos no paran (una copia enorme), se entregan igualmente cada tanto.
const MAX_WAIT: Duration = Duration::from_secs(2);

/// Un lote de avisos, o `Err` si se pudo perder alguno (cola desbordada):
/// entonces conviene repasarlo todo.
pub type Batch = Result<Vec<Event>, Vec<notify::Error>>;

pub struct QuietWatcher {
    _watcher: RecommendedWatcher,
}

/// Vigila `path` y llama a `handler` con cada lote, en un hilo propio.
pub fn watch<F>(
    path: &Path,
    mode: RecursiveMode,
    quiet: Duration,
    name: &str,
    mut handler: F,
) -> notify::Result<QuietWatcher>
where
    F: FnMut(Batch) + Send + 'static,
{
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = notify::recommended_watcher(move |r| {
        let _ = tx.send(r);
    })?;
    watcher.watch(path, mode)?;
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            while let Ok(first) = rx.recv() {
                let start = Instant::now();
                let mut events = Vec::new();
                let mut errors = Vec::new();
                let mut take = |r: notify::Result<Event>| match r {
                    // «la cola se desbordó»: hay que repasar
                    Ok(e) if e.need_rescan() => errors.push(notify::Error::generic("rescan")),
                    Ok(e) => events.push(e),
                    Err(e) => errors.push(e),
                };
                take(first);
                while start.elapsed() < MAX_WAIT {
                    match rx.recv_timeout(quiet) {
                        Ok(r) => take(r),
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                handler(if errors.is_empty() {
                    Ok(events)
                } else {
                    Err(errors)
                });
            }
        })
        .map_err(notify::Error::io)?;
    Ok(QuietWatcher { _watcher: watcher })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn agrupa_y_entrega_y_se_calla() {
        let dir = tempfile::tempdir().unwrap();
        let got: Arc<Mutex<Vec<usize>>> = Arc::default();
        let sink = got.clone();
        let w = watch(
            dir.path(),
            RecursiveMode::Recursive,
            Duration::from_millis(150),
            "prueba",
            move |b| {
                sink.lock().unwrap().push(b.map(|e| e.len()).unwrap_or(0));
            },
        )
        .unwrap();
        // una ráfaga de escrituras: un solo lote
        for i in 0..5 {
            std::fs::write(dir.path().join(format!("{i}.md")), "x").unwrap();
        }
        std::thread::sleep(Duration::from_millis(800));
        let batches = got.lock().unwrap().clone();
        assert_eq!(batches.len(), 1, "{batches:?}");
        assert!(batches[0] >= 5);
        // sin cambios no llega nada
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(got.lock().unwrap().len(), 1);
        drop(w);
    }
}
