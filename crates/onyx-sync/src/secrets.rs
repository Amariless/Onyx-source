//! Token de GitHub en el llavero del sistema (Secret Service en Linux,
//! Administrador de credenciales en Windows, Llavero en macOS). Si el sistema
//! no tiene llavero, se guarda en un archivo solo legible por el usuario
//! dentro de los datos de la app (nunca en el vault).

use anyhow::Result;
use std::path::PathBuf;

const SERVICE: &str = "com.onyx.notes";
const ACCOUNT: &str = "github";

pub struct Secrets {
    fallback: PathBuf,
}

impl Secrets {
    /// `dir`: carpeta de datos de la app (para el archivo de reserva).
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Secrets {
            fallback: dir.into().join("github-token"),
        }
    }

    fn entry() -> Option<keyring::Entry> {
        keyring::Entry::new(SERVICE, ACCOUNT).ok()
    }

    pub fn get(&self) -> Option<String> {
        if let Some(token) = Self::entry().and_then(|e| e.get_password().ok()) {
            return Some(token);
        }
        std::fs::read_to_string(&self.fallback)
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
    }

    /// Guarda el token. Devuelve `true` si fue al llavero del sistema.
    pub fn set(&self, token: &str) -> Result<bool> {
        if Self::entry().is_some_and(|e| e.set_password(token).is_ok()) {
            let _ = std::fs::remove_file(&self.fallback);
            return Ok(true);
        }
        if let Some(dir) = self.fallback.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&self.fallback, token)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.fallback, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(false)
    }

    pub fn delete(&self) {
        if let Some(e) = Self::entry() {
            let _ = e.delete_credential();
        }
        let _ = std::fs::remove_file(&self.fallback);
    }
}
