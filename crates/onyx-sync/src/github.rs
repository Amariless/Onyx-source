//! Cuenta de GitHub: inicio de sesión con *Device Flow* (el usuario escribe
//! un código en github.com, Onyx nunca ve su contraseña), y la API mínima
//! para elegir o crear el repositorio del vault.

use crate::SyncError;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use ts_rs::TS;

const API: &str = "https://api.github.com";

/// Código que el usuario introduce en `verification_uri`.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u32,
    pub interval: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct GhUser {
    pub login: String,
    pub name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
}

impl GhUser {
    /// Correo para los commits: el público o el `noreply` de GitHub.
    pub fn commit_email(&self) -> String {
        self.email
            .clone()
            .unwrap_or_else(|| format!("{}@users.noreply.github.com", self.login))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct GhRepo {
    pub full_name: String,
    pub clone_url: String,
    pub private: bool,
    pub default_branch: Option<String>,
    pub updated_at: Option<String>,
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .user_agent("Onyx-notes")
        .build()
}

fn http_error(e: ureq::Error) -> anyhow::Error {
    match e {
        ureq::Error::Status(401, _) | ureq::Error::Status(403, _) => SyncError::Auth.into(),
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            anyhow!("GitHub respondió {code}: {body}")
        }
        ureq::Error::Transport(t) => SyncError::Network(t.to_string()).into(),
    }
}

/// Paso 1 del Device Flow: pide el código para el usuario.
pub fn device_start(client_id: &str) -> Result<DeviceCode> {
    agent()
        .post("https://github.com/login/device/code")
        .set("Accept", "application/json")
        .send_form(&[("client_id", client_id), ("scope", "repo")])
        .map_err(http_error)?
        .into_json()
        .map_err(Into::into)
}

/// Paso 2: `pending` mientras el usuario no acepta; `token` cuando sí.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct DevicePoll {
    /// pending | slow_down | done | expired | denied
    pub status: String,
    #[serde(skip)]
    #[ts(skip)]
    pub token: Option<String>,
}

pub fn device_poll(client_id: &str, device_code: &str) -> Result<DevicePoll> {
    let v: serde_json::Value = agent()
        .post("https://github.com/login/oauth/access_token")
        .set("Accept", "application/json")
        .send_form(&[
            ("client_id", client_id),
            ("device_code", device_code),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .map_err(http_error)?
        .into_json()?;
    if let Some(token) = v.get("access_token").and_then(|t| t.as_str()) {
        return Ok(DevicePoll {
            status: "done".into(),
            token: Some(token.to_string()),
        });
    }
    let status = match v.get("error").and_then(|e| e.as_str()) {
        Some("authorization_pending") => "pending",
        Some("slow_down") => "slow_down",
        Some("expired_token") => "expired",
        Some("access_denied") => "denied",
        other => {
            return Err(anyhow!(
                "GitHub: {}",
                other.unwrap_or("respuesta inesperada")
            ))
        }
    };
    Ok(DevicePoll {
        status: status.into(),
        token: None,
    })
}

fn get(token: &str, path: &str) -> Result<ureq::Response> {
    agent()
        .get(&format!("{API}{path}"))
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(http_error)
}

/// Usuario dueño del token (también sirve para comprobar que vale).
pub fn user(token: &str) -> Result<GhUser> {
    Ok(get(token, "/user")?.into_json()?)
}

/// Repositorios del usuario, los más recientes primero.
pub fn repos(token: &str) -> Result<Vec<GhRepo>> {
    Ok(get(
        token,
        "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator",
    )?
    .into_json()?)
}

/// `https://github.com/dueño/repo(.git)` → `dueño/repo` (None si no es de GitHub).
pub fn full_name(url: &str) -> Option<String> {
    let rest = url
        .trim()
        .trim_end_matches('/')
        .split_once("github.com")?
        .1
        .trim_start_matches([':', '/']);
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let (owner, name) = rest.split_once('/')?;
    (!owner.is_empty() && !name.is_empty() && !name.contains('/'))
        .then(|| format!("{owner}/{name}"))
}

/// ¿Existe el repositorio y esta cuenta puede verlo? (GitHub responde 404
/// igual si se borró que si es de otra cuenta sin acceso.)
pub fn repo_exists(token: &str, full_name: &str) -> Result<bool> {
    match get(token, &format!("/repos/{full_name}")) {
        Ok(_) => Ok(true),
        Err(e) if e.to_string().contains("GitHub respondió 404") => Ok(false),
        Err(e) => Err(e),
    }
}

/// Crea un repositorio (privado por defecto) para el vault.
pub fn create_repo(token: &str, name: &str, private: bool) -> Result<GhRepo> {
    Ok(agent()
        .post(&format!("{API}/user/repos"))
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/vnd.github+json")
        .send_json(serde_json::json!({
            "name": name,
            "private": private,
            "description": "Vault de notas (Onyx)",
            "auto_init": false,
        }))
        .map_err(http_error)?
        .into_json()?)
}
