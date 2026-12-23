//! Comandos de sincronización: Git del vault y cuenta de GitHub.
//!
//! El token vive en el llavero del sistema (ver `onyx_sync::secrets`); el
//! usuario de GitHub se recuerda en los ajustes de la app para firmar los
//! commits; la configuración de sync de cada vault va en sus datos de caché.

use super::{blocking, open_session, AppState, CmdResult, Session, VaultInfo};
use anyhow::{anyhow, Result};
use onyx_core::{is_note, ChangedNotes};
use onyx_sync::github::{self, DeviceCode, DevicePoll, GhRepo, GhUser};
use onyx_sync::secrets::Secrets;
use onyx_sync::{Auth, Author, Resolution, SyncError, SyncResult, SyncStatus};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

/// Todo lo que la UI necesita para el panel de sync.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct SyncInfo {
    // tipos de otro crate: ts-rs calcularía mal la ruta del import
    #[ts(type = "import('./SyncStatus').SyncStatus")]
    pub status: SyncStatus,
    /// Cuenta de GitHub conectada
    #[ts(type = "import('./GhUser').GhUser | null")]
    pub account: Option<GhUser>,
    /// Hay `client_id` de OAuth: se puede iniciar sesión con código
    pub device_flow: bool,
    pub settings: SyncSettings,
}

/// La cuenta de GitHub de este equipo (no depende de ningún proyecto: sirve
/// en la pantalla de inicio para clonar y en Ajustes sin proyecto abierto).
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct GithubAccount {
    #[ts(type = "import('./GhUser').GhUser | null")]
    pub account: Option<GhUser>,
    /// Hay `client_id` de OAuth: se puede iniciar sesión con código
    pub device_flow: bool,
}

/// Ajustes de sync de un vault.
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct SyncSettings {
    /// Sincronizar solo cada `interval` minutos (y al abrir el vault)
    pub autosync: bool,
    pub interval: u32,
}

impl Default for SyncSettings {
    fn default() -> Self {
        SyncSettings {
            autosync: true,
            interval: 10,
        }
    }
}

/// `client_id` de la app OAuth «Onyx» en GitHub (con Device Flow). No es un
/// secreto: identifica a la app, y cada usuario autoriza su propia cuenta.
/// Se puede cambiar por variable de entorno al compilar o al ejecutar.
const BUILTIN_CLIENT_ID: &str = "Ov23lik0XUMy5k6Kwh3a";

/// `client_id` de la app OAuth de GitHub: el de la variable de entorno (al
/// ejecutar o al compilar) si tiene algo, y si no, el de Onyx. Cada fuente
/// vacía se salta: en GitHub Actions un secreto que no existe llega como
/// variable vacía, y antes eso anulaba también el de Onyx (la build publicada
/// pedía pegar un token en lugar de abrir GitHub en el navegador).
fn client_id() -> Option<String> {
    pick_client_id(
        std::env::var("ONYX_GITHUB_CLIENT_ID").ok(),
        option_env!("ONYX_GITHUB_CLIENT_ID"),
    )
}

fn pick_client_id(runtime: Option<String>, compiled: Option<&str>) -> Option<String> {
    let given = |s: &str| !s.trim().is_empty();
    runtime
        .filter(|s| given(s))
        .or_else(|| compiled.filter(|s| given(s)).map(String::from))
        .or_else(|| Some(BUILTIN_CLIENT_ID.to_string()))
}

fn app_dir(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map_err(|e| anyhow!("{e}"))
}

fn secrets(app: &AppHandle) -> Result<Secrets> {
    Ok(Secrets::new(app_dir(app)?))
}

fn account_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app_dir(app)?.join("github-account.json"))
}

fn load_account(app: &AppHandle) -> Option<GhUser> {
    serde_json::from_str(&fs::read_to_string(account_path(app).ok()?).ok()?).ok()
}

fn auth(app: &AppHandle) -> Auth {
    Auth {
        token: secrets(app).ok().and_then(|s| s.get()),
    }
}

fn author(app: &AppHandle) -> Author {
    load_account(app)
        .map(|u| Author {
            name: u.name.clone().unwrap_or_else(|| u.login.clone()),
            email: u.commit_email(),
        })
        .unwrap_or_default()
}

fn settings_path(session: &Session) -> PathBuf {
    session.data_dir.join("sync.json")
}

fn load_settings(session: &Session) -> SyncSettings {
    fs::read_to_string(settings_path(session))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

/// Nombre del equipo, para distinguir los commits de cada dispositivo.
fn device_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| fs::read_to_string("/etc/hostname").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Onyx".into())
}

fn commit_message() -> String {
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M");
    format!("Onyx: cambios desde {} ({now})", device_name())
}

fn info(app: &AppHandle, session: &Session) -> Result<SyncInfo> {
    Ok(SyncInfo {
        status: session.git.status()?,
        account: load_account(app),
        device_flow: client_id().is_some(),
        settings: load_settings(session),
    })
}

/// Tras traer o fusionar: lista de archivos, índice y aviso a la UI.
fn after_sync(app: &AppHandle, session: &Session, result: &SyncResult) {
    if result.changed.is_empty() {
        return;
    }
    session.refresh_files();
    for rel in &result.changed {
        if is_note(std::path::Path::new(rel)) {
            session.index_note(rel);
        }
    }
    let _ = app.emit(
        "vault-changed",
        ChangedNotes {
            paths: result.changed.clone(),
        },
    );
}

/// Ejecuta una operación de Git con el candado del vault (una a la vez).
async fn with_git<T: Send + 'static>(
    state: &State<'_, AppState>,
    f: impl FnOnce(&Arc<Session>) -> Result<T> + Send + 'static,
) -> CmdResult<T> {
    let s = state.current()?;
    blocking(move || {
        let _guard = s.sync_lock.lock();
        f(&s)
    })
    .await
}

#[tauri::command]
pub async fn sync_info(app: AppHandle, state: State<'_, AppState>) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| info(&app, s)).await
}

/// Convierte el vault en repositorio Git.
#[tauri::command]
pub async fn sync_init(app: AppHandle, state: State<'_, AppState>) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| {
        s.git.init(&author(&app))?;
        s.refresh_files();
        info(&app, s)
    })
    .await
}

#[tauri::command]
pub async fn sync_set_remote(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| {
        s.git.set_remote(&url)?;
        info(&app, s)
    })
    .await
}

#[tauri::command]
pub async fn sync_save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: SyncSettings,
) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| {
        fs::create_dir_all(&s.data_dir)?;
        onyx_core::atomic_write(&settings_path(s), &serde_json::to_string(&settings)?)?;
        info(&app, s)
    })
    .await
}

/// Commit + traer + fusionar + subir.
#[tauri::command]
pub async fn sync_now(app: AppHandle, state: State<'_, AppState>) -> CmdResult<SyncResult> {
    with_git(&state, move |s| {
        let auth = auth(&app);
        let result = s
            .git
            .sync(&auth, &author(&app), &commit_message())
            .map_err(|e| remote_gone(s, &auth, e))?;
        after_sync(&app, s, &result);
        Ok(result)
    })
    .await
}

/// Si sincronizar falla contra un repositorio de GitHub, se le pregunta a
/// GitHub si aún existe: borrado (o de otra cuenta) → `sync_remote_gone`,
/// para que la app ofrezca otro repositorio o desconectarlo en vez de
/// reintentar para siempre.
fn remote_gone(s: &Session, auth: &Auth, e: anyhow::Error) -> anyhow::Error {
    let code = e
        .chain()
        .find_map(|c| c.downcast_ref::<SyncError>())
        .map(SyncError::code);
    if !matches!(code, Some("sync_auth" | "sync_network")) {
        return e;
    }
    let full = s
        .git
        .status()
        .ok()
        .and_then(|st| st.remote)
        .and_then(|url| github::full_name(&url));
    match (full, &auth.token) {
        (Some(full), Some(token)) if github::repo_exists(token, &full).ok() == Some(false) => {
            SyncError::RemoteGone.into()
        }
        _ => e,
    }
}

/// Deja de sincronizar con el repositorio (el historial se queda en el equipo).
#[tauri::command]
pub async fn sync_remove_remote(app: AppHandle, state: State<'_, AppState>) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| {
        s.git.remove_remote()?;
        info(&app, s)
    })
    .await
}

#[tauri::command]
pub async fn sync_resolve(
    app: AppHandle,
    state: State<'_, AppState>,
    resolutions: Vec<Resolution>,
) -> CmdResult<SyncResult> {
    with_git(&state, move |s| {
        let result = s
            .git
            .resolve(&auth(&app), &author(&app), &commit_message(), &resolutions)?;
        after_sync(&app, s, &result);
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn sync_abort(app: AppHandle, state: State<'_, AppState>) -> CmdResult<SyncInfo> {
    with_git(&state, move |s| {
        s.git.abort()?;
        info(&app, s)
    })
    .await
}

// ── GitHub ─────────────────────────────────────────────────────────────────

fn require_client_id() -> Result<String> {
    client_id().ok_or_else(|| anyhow!("Onyx se compiló sin ONYX_GITHUB_CLIENT_ID"))
}

#[tauri::command]
pub async fn github_device_start() -> CmdResult<DeviceCode> {
    blocking(|| github::device_start(&require_client_id()?)).await
}

/// Guarda el token (si vale) y recuerda el usuario.
fn connect(app: &AppHandle, token: &str) -> Result<GhUser> {
    let user = github::user(token)?;
    secrets(app)?.set(token)?;
    let path = account_path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    onyx_core::atomic_write(&path, &serde_json::to_string(&user)?)?;
    Ok(user)
}

#[tauri::command]
pub async fn github_device_poll(app: AppHandle, device_code: String) -> CmdResult<DevicePoll> {
    blocking(move || {
        let poll = github::device_poll(&require_client_id()?, &device_code)?;
        if let Some(token) = &poll.token {
            connect(&app, token)?;
        }
        Ok(poll)
    })
    .await
}

/// Conecta con un token pegado por el usuario (token personal de GitHub).
#[tauri::command]
pub async fn github_set_token(app: AppHandle, token: String) -> CmdResult<GhUser> {
    blocking(move || connect(&app, token.trim())).await
}

#[tauri::command]
pub async fn github_account(app: AppHandle) -> CmdResult<GithubAccount> {
    Ok(GithubAccount {
        account: load_account(&app),
        device_flow: client_id().is_some(),
    })
}

#[tauri::command]
pub async fn github_logout(app: AppHandle) -> CmdResult<()> {
    blocking(move || {
        secrets(&app)?.delete();
        let _ = fs::remove_file(account_path(&app)?);
        Ok(())
    })
    .await
}

fn token(app: &AppHandle) -> Result<String> {
    auth(app)
        .token
        .ok_or_else(|| onyx_sync::SyncError::Auth.into())
}

#[tauri::command]
pub async fn github_repos(app: AppHandle) -> CmdResult<Vec<GhRepo>> {
    blocking(move || github::repos(&token(&app)?)).await
}

#[tauri::command]
pub async fn github_create_repo(app: AppHandle, name: String, private: bool) -> CmdResult<GhRepo> {
    blocking(move || {
        let token = token(&app)?;
        let base = repo_name(&name);
        // si ya tienes uno con ese nombre: «notas-2», «notas-3»…
        for n in 1..=20 {
            let name = if n == 1 {
                base.clone()
            } else {
                format!("{base}-{n}")
            };
            match github::create_repo(&token, &name, private) {
                Err(e) if e.to_string().contains("name already exists") => continue,
                other => return other,
            }
        }
        Err(anyhow!("ya tienes demasiados repositorios llamados {base}"))
    })
    .await
}

/// Nombre válido para un repositorio de GitHub a partir del del proyecto
/// (letras, números, `-`, `_` y `.`; sin acentos ni espacios).
fn repo_name(name: &str) -> String {
    let plain: String = name
        .trim()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => 'a',
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'u',
            'ñ' => 'n',
            'Ñ' => 'N',
            'ç' | 'Ç' => 'c',
            c if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') => c,
            _ => '-',
        })
        .collect();
    let mut out = String::new();
    for c in plain.chars() {
        if !(c == '-' && out.ends_with('-')) {
            out.push(c);
        }
    }
    let out = out.trim_matches(['-', '.']).to_string();
    if out.is_empty() {
        "notas".into()
    } else {
        out
    }
}

/// Clona un vault (otro equipo) en `parent/<nombre>` y lo abre.
#[tauri::command]
pub async fn clone_vault(app: AppHandle, url: String, parent: String) -> CmdResult<VaultInfo> {
    blocking(move || {
        let name = url
            .trim_end_matches('/')
            .trim_end_matches(".git")
            .rsplit(['/', ':'])
            .next()
            .filter(|n| !n.is_empty())
            .unwrap_or("vault")
            .to_string();
        // sin carpeta elegida (el móvil no tiene selector): la de proyectos
        let parent = if parent.trim().is_empty() {
            super::vaults_home(&app)?
        } else {
            PathBuf::from(&parent)
        };
        // ya hay una carpeta con ese nombre: «nombre 2» (git no clona encima)
        let dest = super::free_folder(&parent, &name, true, None);
        onyx_sync::clone(&url, &dest, &auth(&app))?;
        open_session(&app, &app.state::<AppState>(), &dest.to_string_lossy())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{pick_client_id, repo_name, BUILTIN_CLIENT_ID};

    /// Un secreto de compilación vacío (GitHub Actions sin el secreto) no deja
    /// a Onyx sin iniciar sesión con el navegador.
    #[test]
    fn un_client_id_vacio_no_anula_el_de_onyx() {
        let builtin = Some(BUILTIN_CLIENT_ID.to_string());
        assert_eq!(pick_client_id(None, Some("")), builtin);
        assert_eq!(pick_client_id(Some(" ".into()), Some("")), builtin);
        assert_eq!(pick_client_id(None, None), builtin);
        assert_eq!(pick_client_id(None, Some("otro")), Some("otro".into()));
        assert_eq!(
            pick_client_id(Some("mio".into()), Some("otro")),
            Some("mio".into())
        );
    }

    #[test]
    fn nombres_de_repositorio_validos() {
        assert_eq!(repo_name("Mis notas"), "Mis-notas");
        assert_eq!(repo_name("Diseño & Código"), "Diseno-Codigo");
        assert_eq!(repo_name("  ..  "), "notas");
        assert_eq!(repo_name("trabajo_2026.v2"), "trabajo_2026.v2");
    }
}
