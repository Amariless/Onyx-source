//! Historial local de versiones ("File Recovery"): antes de sobrescribir una
//! nota se guarda una copia de lo que había, en los datos de la app (nunca
//! dentro del vault). Es la red de seguridad contra cualquier error.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct Snapshot {
    /// Identificador (milisegundos desde 1970) usado para leerla
    pub id: String,
    /// Fecha de la copia (ms desde 1970)
    #[ts(type = "number")]
    pub created: u64,
    #[ts(type = "number")]
    pub size: u64,
}

pub struct History {
    dir: PathBuf,
    /// Intervalo mínimo entre copias de una misma nota
    pub min_interval: Duration,
    /// Copias que se conservan por nota
    pub keep: usize,
}

impl History {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self {
            dir: dir.into(),
            min_interval: Duration::from_secs(5 * 60),
            keep: 50,
        }
    }

    fn note_dir(&self, rel: &str) -> PathBuf {
        // la ruta ya viene validada por el vault; cada nota tiene su carpeta
        self.dir.join(rel.replace('\\', "/"))
    }

    /// Guarda `content` como versión anterior de `rel` (si toca según el intervalo).
    pub fn record(&self, rel: &str, content: &str) -> Result<bool> {
        self.record_with(rel, content, false)
    }

    /// Como `record`, pero `force` ignora el intervalo (p. ej. el contenido
    /// anterior venía de otra app y nunca se había guardado aquí).
    pub fn record_with(&self, rel: &str, content: &str, force: bool) -> Result<bool> {
        let dir = self.note_dir(rel);
        let mut now = now_ms();
        if let Some(last) = self.list(rel)?.first() {
            if !force && now.saturating_sub(last.created) < self.min_interval.as_millis() as u64 {
                return Ok(false);
            }
            // dos copias en el mismo milisegundo no se pisan
            now = now.max(last.created + 1);
        }
        fs::create_dir_all(&dir).with_context(|| format!("no se pudo crear {}", dir.display()))?;
        // atómica: una copia cortada (disco lleno, cierre a medias) taparía
        // la siguiente durante el intervalo
        crate::atomic_write(&dir.join(format!("{now}.md")), content)
            .context("no se pudo guardar la versión")?;
        for old in self.list(rel)?.into_iter().skip(self.keep) {
            let _ = fs::remove_file(dir.join(format!("{}.md", old.id)));
        }
        Ok(true)
    }

    /// Versiones de una nota, de la más reciente a la más antigua.
    pub fn list(&self, rel: &str) -> Result<Vec<Snapshot>> {
        let dir = self.note_dir(rel);
        let Ok(entries) = fs::read_dir(&dir) else {
            return Ok(Vec::new());
        };
        let mut out: Vec<Snapshot> = entries
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                let id = name.strip_suffix(".md")?.to_string();
                let created = id.parse::<u64>().ok()?;
                let size = e.metadata().map(|m| m.len()).unwrap_or(0);
                Some(Snapshot { id, created, size })
            })
            .collect();
        out.sort_by_key(|s| std::cmp::Reverse(s.created));
        Ok(out)
    }

    /// La nota `from` pasó a llamarse `to` (renombrada o movida): sus
    /// versiones van con ella. Si `to` ya tenía versiones, se juntan.
    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let src = self.note_dir(from);
        if from == to || !src.is_dir() {
            return Ok(());
        }
        let dest = self.note_dir(to);
        fs::create_dir_all(&dest)
            .with_context(|| format!("no se pudo crear {}", dest.display()))?;
        for snap in self.list(from)? {
            let name = format!("{}.md", snap.id);
            if !dest.join(&name).exists() {
                fs::rename(src.join(&name), dest.join(&name))
                    .context("no se pudo mover la versión")?;
            }
        }
        let _ = fs::remove_dir_all(&src);
        for old in self.list(to)?.into_iter().skip(self.keep) {
            let _ = fs::remove_file(dest.join(format!("{}.md", old.id)));
        }
        Ok(())
    }

    pub fn read(&self, rel: &str, id: &str) -> Result<String> {
        if !id.chars().all(|c| c.is_ascii_digit()) {
            anyhow::bail!(crate::VaultError::InvalidPath(id.to_string()));
        }
        let path = self.note_dir(rel).join(format!("{id}.md"));
        fs::read_to_string(&path).map_err(|_| crate::VaultError::NotFound(id.to_string()).into())
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guarda_respeta_intervalo_y_recorta() {
        let tmp = tempfile::tempdir().unwrap();
        let mut h = History::new(tmp.path());
        assert!(h.record("a/n.md", "v1").unwrap());
        assert!(
            !h.record("a/n.md", "v2").unwrap(),
            "dentro del intervalo no se duplica"
        );
        h.min_interval = Duration::ZERO;
        h.keep = 2;
        std::thread::sleep(Duration::from_millis(3));
        h.record("a/n.md", "v2").unwrap();
        std::thread::sleep(Duration::from_millis(3));
        h.record("a/n.md", "v3").unwrap();
        let list = h.list("a/n.md").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(h.read("a/n.md", &list[0].id).unwrap(), "v3");
        assert!(h.read("a/n.md", "../x").is_err());
    }

    /// Una copia que no cabe no deja una versión cortada que, además,
    /// ocuparía el intervalo y taparía la siguiente.
    #[cfg(target_os = "linux")]
    #[test]
    fn con_el_disco_lleno_no_queda_una_version_a_medias() {
        let Some(dir) = crate::disco_lleno::carpeta(
            "history::tests::con_el_disco_lleno_no_queda_una_version_a_medias",
        ) else {
            return;
        };
        let h = History::new(dir.join("historial"));
        fs::create_dir_all(dir.join("historial/n.md")).unwrap();
        crate::disco_lleno::llenar(&dir);
        assert!(h.record("n.md", &"x".repeat(8 * 1024)).is_err());
        assert!(h.list("n.md").unwrap().is_empty());
    }

    #[test]
    fn las_versiones_siguen_a_la_nota_renombrada() {
        let tmp = tempfile::tempdir().unwrap();
        let mut h = History::new(tmp.path());
        h.min_interval = Duration::ZERO;
        h.record("Vieja.md", "v1").unwrap();
        std::thread::sleep(Duration::from_millis(3));
        h.record("Vieja.md", "v2").unwrap();
        h.rename("Vieja.md", "Carpeta/Nueva.md").unwrap();
        assert!(h.list("Vieja.md").unwrap().is_empty());
        let list = h.list("Carpeta/Nueva.md").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(h.read("Carpeta/Nueva.md", &list[0].id).unwrap(), "v2");
        // sin historial no pasa nada
        h.rename("Otra.md", "Otra2.md").unwrap();
    }
}
