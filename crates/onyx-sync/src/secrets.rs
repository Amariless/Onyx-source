//! Token de GitHub en el llavero del sistema (Secret Service en Linux,
//! Administrador de credenciales en Windows, Llavero en macOS). Si el sistema
//! no tiene llavero, se guarda en un archivo solo legible por el usuario
//! dentro de los datos de la app (nunca en el vault).

use anyhow::Result;
use std::path::PathBuf;

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
const SERVICE: &str = "com.onyx.notes";

pub struct Secrets {
    /// Nombre en el llavero (en el móvil no hay llavero: solo el archivo)
    #[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
    account: String,
    fallback: PathBuf,
}

/// Sustituto del llavero en el móvil (nunca se crea).
#[cfg(any(target_os = "android", target_os = "ios"))]
struct NoKeyring;

#[cfg(any(target_os = "android", target_os = "ios"))]
impl NoKeyring {
    fn get_password(&self) -> Result<String> {
        Err(anyhow::anyhow!("sin llavero"))
    }
    fn set_password(&self, _: &str) -> Result<()> {
        Err(anyhow::anyhow!("sin llavero"))
    }
    fn delete_credential(&self) -> Result<()> {
        Ok(())
    }
}

impl Secrets {
    /// Token de GitHub. `dir`: carpeta de datos de la app (archivo de reserva).
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self::named(dir, "github")
    }

    /// Otra credencial (p. ej. la clave del proveedor de IA).
    pub fn named(dir: impl Into<PathBuf>, account: &str) -> Self {
        Secrets {
            account: account.to_string(),
            fallback: dir.into().join(format!("{account}-token")),
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn entry(&self) -> Option<keyring::Entry> {
        keyring::Entry::new(SERVICE, &self.account).ok()
    }

    /// En el móvil los datos de la app ya son privados: solo el archivo.
    #[cfg(any(target_os = "android", target_os = "ios"))]
    fn entry(&self) -> Option<NoKeyring> {
        None
    }

    pub fn get(&self) -> Option<String> {
        if let Some(token) = self.entry().and_then(|e| e.get_password().ok()) {
            return Some(token);
        }
        std::fs::read_to_string(&self.fallback)
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
    }

    /// Guarda el token. Devuelve `true` si fue al llavero del sistema.
    pub fn set(&self, token: &str) -> Result<bool> {
        // algunos llaveros (p. ej. bloqueados o sin colección por defecto)
        // aceptan guardar y luego no devuelven nada: se comprueba leyéndolo;
        // si no vuelve, va al archivo y la sesión no se pierde al reiniciar
        if self.entry().is_some_and(|e| {
            e.set_password(token).is_ok() && e.get_password().ok().as_deref() == Some(token)
        }) {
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
        if let Some(e) = self.entry() {
            let _ = e.delete_credential();
        }
        let _ = std::fs::remove_file(&self.fallback);
    }
}
