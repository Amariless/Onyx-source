//! Errores del vault con código estable: la UI los traduce por código (i18n)
//! en vez de mostrar el texto en español del núcleo.

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    /// La nota o el archivo no existe.
    NotFound(String),
    /// Ya existe un archivo con ese nombre.
    AlreadyExists(String),
    /// Ruta absoluta, con `..` o fuera del vault.
    InvalidPath(String),
    /// El archivo no es texto UTF-8: no se puede abrir ni escribir sin estropearlo.
    NotText(String),
    /// Un archivo de configuración JSON que no se entiende: no se escribe
    /// encima para no perder lo que tenga.
    BadJson(String),
    /// El archivo está marcado de solo lectura: no se escribe encima.
    ReadOnly(String),
}

impl VaultError {
    pub fn code(&self) -> &'static str {
        match self {
            VaultError::NotFound(_) => "not_found",
            VaultError::AlreadyExists(_) => "exists",
            VaultError::InvalidPath(_) => "invalid_path",
            VaultError::NotText(_) => "not_text",
            VaultError::BadJson(_) => "bad_json",
            VaultError::ReadOnly(_) => "read_only",
        }
    }
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VaultError::NotFound(p) => write!(f, "no existe: {p}"),
            VaultError::AlreadyExists(p) => write!(f, "ya existe: {p}"),
            VaultError::InvalidPath(p) => write!(f, "ruta inválida: {p}"),
            VaultError::NotText(p) => write!(f, "no es texto UTF-8: {p}"),
            VaultError::BadJson(p) => write!(f, "JSON no válido: {p}"),
            VaultError::ReadOnly(p) => write!(f, "de solo lectura: {p}"),
        }
    }
}

impl std::error::Error for VaultError {}
