//! Sync de Onyx con Git: el vault es un repositorio normal (lo entienden
//! Obsidian Git, la terminal y GitHub). Sincronizar = guardar los cambios en
//! un commit, traer los del remoto, fusionar **en memoria** y subir.
//!
//! La fusión nunca deja marcadores `<<<<<<<` en el vault: si hay conflictos,
//! los archivos siguen como estaban y la UI pregunta qué conservar; al
//! resolverlos se crea el commit de fusión y entonces cambia el disco.

pub mod github;
pub mod merge3;
pub mod secrets;

use anyhow::{anyhow, Context, Result};
use git2::build::{CheckoutBuilder, RepoBuilder};
use git2::{
    Commit, Cred, CredentialType, ErrorClass, ErrorCode, FetchOptions, Index, IndexAddOption,
    IndexEntry, MergeOptions, Oid, PushOptions, RemoteCallbacks, Repository, RepositoryInitOptions,
    Signature, StatusOptions,
};
use merge3::{merge3, MergeChunk};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::fmt;
use std::path::{Path, PathBuf};
use ts_rs::TS;

/// Error de sync con código estable (la UI lo traduce).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncError {
    /// El vault aún no es un repositorio Git.
    NotRepo,
    /// No hay remoto configurado.
    NoRemote,
    /// El remoto pidió credenciales y no hay (o no valen).
    Auth,
    /// Sin conexión o el servidor no responde.
    Network(String),
    /// Remoto por SSH sin equivalente HTTPS.
    SshUnsupported,
    /// Hay archivos cambiando mientras se sincronizaba: reintentar.
    Busy,
    /// No hay ninguna fusión pendiente que resolver.
    NoMerge,
    /// La carpeta de destino de una clonación no está vacía.
    NotEmpty,
    /// El repositorio remoto ya no existe (o la cuenta ya no tiene acceso).
    RemoteGone,
}

impl SyncError {
    pub fn code(&self) -> &'static str {
        match self {
            SyncError::NotRepo => "sync_not_repo",
            SyncError::NoRemote => "sync_no_remote",
            SyncError::Auth => "sync_auth",
            SyncError::Network(_) => "sync_network",
            SyncError::SshUnsupported => "sync_ssh",
            SyncError::Busy => "sync_busy",
            SyncError::NoMerge => "sync_no_merge",
            SyncError::NotEmpty => "sync_not_empty",
            SyncError::RemoteGone => "sync_remote_gone",
        }
    }
}

impl fmt::Display for SyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SyncError::NotRepo => write!(f, "el vault no es un repositorio Git"),
            SyncError::NoRemote => write!(f, "no hay remoto configurado"),
            SyncError::Auth => write!(f, "el remoto rechazó las credenciales"),
            SyncError::Network(m) => write!(f, "sin conexión con el remoto: {m}"),
            SyncError::SshUnsupported => write!(f, "remoto SSH: usa la URL HTTPS"),
            SyncError::Busy => write!(f, "hay archivos cambiando; reintenta"),
            SyncError::NoMerge => write!(f, "no hay ninguna fusión pendiente"),
            SyncError::NotEmpty => write!(f, "la carpeta de destino no está vacía"),
            SyncError::RemoteGone => write!(f, "el repositorio remoto ya no existe"),
        }
    }
}

impl std::error::Error for SyncError {}

/// Estado del repositorio del vault.
#[derive(Serialize, Clone, Debug, Default, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct SyncStatus {
    /// El vault es un repositorio Git
    pub enabled: bool,
    pub branch: String,
    /// URL del remoto `origin` (sin credenciales)
    pub remote: Option<String>,
    /// Archivos con cambios sin guardar en un commit
    pub changes: u32,
    /// Commits locales sin subir / remotos sin traer (desde la última consulta)
    pub ahead: u32,
    pub behind: u32,
    /// Fecha del último commit (ms desde 1970)
    #[ts(type = "number | null")]
    pub last_commit: Option<i64>,
    /// Hay una fusión esperando a que se resuelvan conflictos
    pub merging: bool,
}

/// Un archivo en conflicto.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct Conflict {
    pub path: String,
    /// text | binary | deleted
    pub kind: String,
    /// Trozos de la fusión (`text`)
    pub chunks: Vec<MergeChunk>,
    /// Quién lo borró (`deleted`): ours | theirs
    pub deleted_by: Option<String>,
}

/// Resultado de sincronizar.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct SyncResult {
    /// committed | up_to_date | pushed | pulled | merged | conflicts
    pub outcome: String,
    /// Archivos del vault que cambiaron en disco al traer o fusionar
    pub changed: Vec<String>,
    pub conflicts: Vec<Conflict>,
    pub status: SyncStatus,
}

/// Decisión del usuario sobre un archivo en conflicto.
#[derive(Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct Resolution {
    pub path: String,
    /// content (texto final en `content`) | ours | theirs | delete
    pub choice: String,
    pub content: Option<String>,
}

/// Credenciales para el remoto (token de GitHub u otro servidor HTTPS).
#[derive(Clone, Default)]
pub struct Auth {
    pub token: Option<String>,
}

/// Autor de los commits si Git no tiene `user.name`/`user.email`.
#[derive(Clone, Default)]
pub struct Author {
    pub name: String,
    pub email: String,
}

const DEFAULT_BRANCH: &str = "main";

/// Lo que se ignora por defecto: papelera y estado de ventana de Obsidian.
const GITIGNORE: &str = "# Onyx / Obsidian: lo que no se sincroniza\n.trash/\n*.onyx-tmp\n.DS_Store\nThumbs.db\n.obsidian/workspace.json\n.obsidian/workspace-mobile.json\n";

/// Sync de un vault. `git2::Repository` no es `Sync`: se abre en cada operación.
pub struct GitSync {
    root: PathBuf,
    /// Commit remoto de la fusión que espera a que se resuelvan conflictos
    /// (la parte local es siempre el HEAD del momento de resolver)
    pending: Mutex<Option<Oid>>,
}

impl GitSync {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        GitSync {
            root: root.into(),
            pending: Mutex::new(None),
        }
    }

    fn open(&self) -> Result<Repository> {
        match Repository::open(&self.root) {
            Ok(repo) if repo.workdir().is_some() => {
                settle_config(&repo);
                Ok(repo)
            }
            _ => Err(SyncError::NotRepo.into()),
        }
    }

    pub fn is_repo(&self) -> bool {
        self.open().is_ok()
    }

    /// Convierte el vault en repositorio (rama `main`, `.gitignore` y primer commit).
    pub fn init(&self, author: &Author) -> Result<SyncStatus> {
        if !self.is_repo() {
            let mut opts = RepositoryInitOptions::new();
            opts.initial_head(DEFAULT_BRANCH).mkpath(false);
            Repository::init_opts(&self.root, &opts).context("git init")?;
        }
        let ignore = self.root.join(".gitignore");
        if !ignore.exists() {
            std::fs::write(&ignore, GITIGNORE)?;
        }
        let repo = self.open()?;
        commit_all(
            &repo,
            &signature(&repo, author)?,
            "Onyx: primera versión del vault",
        )?;
        self.status()
    }

    /// Fija (o cambia) el remoto `origin`.
    pub fn set_remote(&self, url: &str) -> Result<SyncStatus> {
        let repo = self.open()?;
        let url = url.trim();
        if repo.find_remote("origin").is_ok() {
            repo.remote_set_url("origin", url)?;
        } else {
            repo.remote("origin", url)?;
        }
        self.status()
    }

    /// Quita el remoto `origin` (y lo que se sabía de sus ramas): el vault
    /// sigue con su historial, solo en este equipo.
    pub fn remove_remote(&self) -> Result<SyncStatus> {
        let repo = self.open()?;
        if repo.find_remote("origin").is_ok() {
            repo.remote_delete("origin")?;
        }
        let stale: Vec<String> = repo
            .references_glob("refs/remotes/origin/*")?
            .filter_map(|r| r.ok()?.name().map(String::from))
            .collect();
        for name in stale {
            if let Ok(mut r) = repo.find_reference(&name) {
                r.delete()?;
            }
        }
        *self.pending.lock() = None;
        self.status()
    }

    pub fn status(&self) -> Result<SyncStatus> {
        let repo = match self.open() {
            Ok(r) => r,
            Err(_) => return Ok(SyncStatus::default()),
        };
        let branch = branch_name(&repo);
        let remote = repo
            .find_remote("origin")
            .ok()
            .and_then(|r| r.url().map(strip_userinfo));
        let mut opts = StatusOptions::new();
        opts.include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false);
        let changes = repo
            .statuses(Some(&mut opts))?
            .iter()
            .filter(|e| !e.path().is_some_and(|p| p.ends_with(".onyx-tmp")))
            .count() as u32;
        let head = repo.head().ok().and_then(|h| h.target());
        let upstream = repo
            .refname_to_id(&format!("refs/remotes/origin/{branch}"))
            .ok();
        let (ahead, behind) = match (head, upstream) {
            (Some(h), Some(u)) => repo.graph_ahead_behind(h, u).unwrap_or((0, 0)),
            (Some(h), None) if remote.is_some() => (count_commits(&repo, h), 0),
            _ => (0, 0),
        };
        let last_commit = head
            .and_then(|h| repo.find_commit(h).ok())
            .map(|c| c.time().seconds() * 1000);
        Ok(SyncStatus {
            enabled: true,
            branch,
            remote,
            changes,
            ahead: ahead as u32,
            behind: behind as u32,
            last_commit,
            merging: self.pending.lock().is_some(),
        })
    }

    /// Guarda los cambios en un commit sin tocar el remoto.
    pub fn commit(&self, author: &Author, message: &str) -> Result<bool> {
        let repo = self.open()?;
        Ok(commit_all(&repo, &signature(&repo, author)?, message)?.is_some())
    }

    /// Commit + traer + fusionar + subir. Con conflictos no cambia el disco.
    pub fn sync(&self, auth: &Auth, author: &Author, message: &str) -> Result<SyncResult> {
        let repo = self.open()?;
        let sig = signature(&repo, author)?;
        commit_all(&repo, &sig, message)?;
        let Some(url) = remote_url(&repo)? else {
            return self.result("committed", vec![], vec![]);
        };
        let url = transport_url(&url, auth)?;
        let branch = branch_name(&repo);
        // si alguien sube justo entre traer y subir, se reintenta
        for _ in 0..3 {
            fetch(&repo, &url, &branch, auth)?;
            let local = repo.head().ok().and_then(|h| h.target());
            let remote = repo
                .refname_to_id(&format!("refs/remotes/origin/{branch}"))
                .ok();
            let step = match (local, remote) {
                (None, None) => return self.result("up_to_date", vec![], vec![]),
                (Some(_), None) => Step::Push,
                (None, Some(r)) => Step::FastForward(r),
                (Some(l), Some(r)) if l == r => return self.result("up_to_date", vec![], vec![]),
                // sin ancestro común (el vault se creó por separado en cada
                // equipo) también se fusiona, archivo a archivo
                (Some(l), Some(r)) => match repo.merge_base(l, r) {
                    Ok(base) if base == r => Step::Push,
                    Ok(base) if base == l => Step::FastForward(r),
                    _ => Step::Merge(l, r),
                },
            };
            match step {
                Step::Push => {
                    if push(&repo, &url, &branch, auth)? {
                        return self.result("pushed", vec![], vec![]);
                    }
                }
                Step::FastForward(r) => {
                    let changed = move_to(&repo, &branch, r)?;
                    return self.result("pulled", changed, vec![]);
                }
                Step::Merge(l, r) => {
                    let ours = repo.find_commit(l)?;
                    let theirs = repo.find_commit(r)?;
                    let mut index = merge_index(&repo, &ours, &theirs)?;
                    let conflicts = auto_resolve(&repo, &mut index)?;
                    if !conflicts.is_empty() {
                        *self.pending.lock() = Some(r);
                        return self.result("conflicts", vec![], conflicts);
                    }
                    let changed = finish_merge(&repo, &branch, &sig, &mut index, &ours, &theirs)?;
                    if push(&repo, &url, &branch, auth)? {
                        return self.result("merged", changed, vec![]);
                    }
                }
            }
        }
        Err(SyncError::Busy.into())
    }

    /// Termina la fusión pendiente con las decisiones del usuario y sube.
    pub fn resolve(
        &self,
        auth: &Auth,
        author: &Author,
        message: &str,
        resolutions: &[Resolution],
    ) -> Result<SyncResult> {
        let pending = (*self.pending.lock()).ok_or(SyncError::NoMerge)?;
        let repo = self.open()?;
        let sig = signature(&repo, author)?;
        // lo editado mientras tanto también entra (la fusión parte de ahí)
        commit_all(&repo, &sig, message)?;
        let head = repo.head()?.target().ok_or(SyncError::NoMerge)?;
        let ours = repo.find_commit(head)?;
        let theirs = repo.find_commit(pending)?;
        let mut index = merge_index(&repo, &ours, &theirs)?;
        for r in resolutions {
            apply_resolution(&repo, &mut index, r)?;
        }
        let left = auto_resolve(&repo, &mut index)?;
        if !left.is_empty() {
            *self.pending.lock() = Some(pending);
            return self.result("conflicts", vec![], left);
        }
        let branch = branch_name(&repo);
        let changed = finish_merge(&repo, &branch, &sig, &mut index, &ours, &theirs)?;
        *self.pending.lock() = None;
        if let Some(url) = remote_url(&repo)? {
            let url = transport_url(&url, auth)?;
            if !push(&repo, &url, &branch, auth)? {
                // el remoto avanzó mientras se resolvía: otra vuelta de sync
                let mut next = self.sync(auth, author, message)?;
                next.changed.extend(changed);
                return Ok(next);
            }
        }
        self.result("merged", changed, vec![])
    }

    /// Olvida la fusión pendiente (el vault ya estaba intacto).
    pub fn abort(&self) -> Result<SyncStatus> {
        *self.pending.lock() = None;
        self.status()
    }

    fn result(
        &self,
        outcome: &str,
        changed: Vec<String>,
        conflicts: Vec<Conflict>,
    ) -> Result<SyncResult> {
        if outcome != "conflicts" {
            *self.pending.lock() = None;
        }
        Ok(SyncResult {
            outcome: outcome.into(),
            changed,
            conflicts,
            status: self.status()?,
        })
    }
}

enum Step {
    Push,
    FastForward(Oid),
    Merge(Oid, Oid),
}

/// Ajustes de Git para todo el proceso (una vez, al arrancar): tiempos
/// límite de red y sin la comprobación de dueño de la carpeta: en un USB (FAT, exFAT) o una
/// carpeta de red el «dueño» no es el usuario y Git se negaría a abrirla; aquí
/// la carpeta siempre la elige el usuario.
pub fn configure_process() {
    // SAFETY: se llama una vez al arrancar, antes de cualquier operación de Git
    if let Err(e) = unsafe { git2::opts::set_verify_owner_validation(false) } {
        log::warn!("Git: no se pudo quitar la comprobación de dueño: {e}");
    }
    // sin esto, una conexión que se queda colgada (wifi que se cae, red de
    // un hotel) dejaría la sincronización esperando para siempre
    // SAFETY: igual que arriba, antes de cualquier operación de red
    unsafe {
        if let Err(e) = git2::opts::set_server_connect_timeout_in_milliseconds(15_000) {
            log::warn!("Git: sin tiempo límite de conexión: {e}");
        }
        if let Err(e) = git2::opts::set_server_timeout_in_milliseconds(60_000) {
            log::warn!("Git: sin tiempo límite de red: {e}");
        }
    }
}

/// Ajustes propios del repositorio del vault, por encima de los globales del
/// usuario: sin conversión de finales de línea (con `core.autocrlf=true`, lo
/// normal en Git para Windows, cada nota parecería cambiada al sincronizar) y
/// con rutas largas en Windows (las importaciones de Notion pasan de 260).
fn settle_config(repo: &Repository) {
    let Ok(cfg) = repo.config() else { return };
    let Ok(mut local) = cfg.open_level(git2::ConfigLevel::Local) else {
        return;
    };
    for (key, want) in [("core.autocrlf", false), ("core.longpaths", true)] {
        if local.get_bool(key).ok() != Some(want) {
            if let Err(e) = local.set_bool(key, want) {
                log::warn!("Git: no se pudo fijar {key}: {e}");
            }
        }
    }
}

/// Android no tiene un archivo de certificados raíz donde OpenSSL lo busca:
/// se juntan los del sistema (`/system/etc/security/cacerts`, uno por
/// archivo en PEM) en un solo archivo y Git (HTTPS) pasa a usarlo.
pub fn use_system_ca_bundle(cache_dir: &Path) -> Result<()> {
    // Android 14+: los certificados se actualizan aparte (módulo APEX de
    // Conscrypt); los de /system son los de fábrica
    let source = [
        Path::new("/apex/com.android.conscrypt/cacerts"),
        Path::new("/system/etc/security/cacerts"),
    ]
    .into_iter()
    .find(|p| p.is_dir())
    .unwrap_or(Path::new("/system/etc/security/cacerts"));
    let mut bundle = String::new();
    for entry in std::fs::read_dir(source)?.flatten() {
        if let Ok(pem) = std::fs::read_to_string(entry.path()) {
            if let Some(start) = pem.find("-----BEGIN CERTIFICATE-----") {
                bundle.push_str(&pem[start..]);
                if !bundle.ends_with('\n') {
                    bundle.push('\n');
                }
            }
        }
    }
    std::fs::create_dir_all(cache_dir)?;
    let file = cache_dir.join("ca-bundle.pem");
    std::fs::write(&file, bundle)?;
    // SAFETY: se llama una vez al arrancar, antes de cualquier operación de Git
    unsafe { git2::opts::set_ssl_cert_file(&file)? };
    Ok(())
}

/// Clona un repositorio en una carpeta nueva o vacía (otro equipo, mismo vault).
pub fn clone(url: &str, dest: &Path, auth: &Auth) -> Result<()> {
    if dest.exists() && std::fs::read_dir(dest)?.next().is_some() {
        return Err(SyncError::NotEmpty.into());
    }
    let url = transport_url(url.trim(), auth)?;
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(auth));
    RepoBuilder::new()
        .fetch_options(fo)
        // los ajustes del repositorio, antes de sacar los archivos
        .remote_create(|repo, name, url| {
            settle_config(repo);
            repo.remote(name, url)
        })
        .clone(&url, dest)
        .map_err(net_error)?;
    let repo = Repository::open(dest)?;
    // si la rama por defecto del remoto no es la que tiene contenido (p. ej.
    // HEAD → master pero se subió main), se saca la primera rama que exista
    if repo.head().is_err() {
        let names: Vec<String> = repo
            .references_glob("refs/remotes/origin/*")?
            .filter_map(|r| r.ok()?.name().map(String::from))
            .filter(|n| !n.ends_with("/HEAD"))
            .collect();
        let pick = names
            .iter()
            .find(|n| n.ends_with(&format!("/{DEFAULT_BRANCH}")))
            .or(names.first());
        if let Some(remote_ref) = pick {
            let branch = remote_ref
                .trim_start_matches("refs/remotes/origin/")
                .to_string();
            let target = repo.refname_to_id(remote_ref)?;
            settle_config(&repo);
            repo.set_head(&format!("refs/heads/{branch}"))?;
            move_to(&repo, &branch, target)?;
        }
    }
    Ok(())
}

// ── piezas ─────────────────────────────────────────────────────────────────

fn branch_name(repo: &Repository) -> String {
    match repo.head() {
        Ok(h) => h.shorthand().unwrap_or(DEFAULT_BRANCH).to_string(),
        // rama sin commits: el nombre está en HEAD
        Err(_) => repo
            .find_reference("HEAD")
            .ok()
            .and_then(|r| r.symbolic_target().map(String::from))
            .and_then(|t| t.strip_prefix("refs/heads/").map(String::from))
            .unwrap_or_else(|| DEFAULT_BRANCH.into()),
    }
}

fn count_commits(repo: &Repository, head: Oid) -> usize {
    let Ok(mut walk) = repo.revwalk() else {
        return 0;
    };
    if walk.push(head).is_err() {
        return 0;
    }
    walk.count()
}

fn signature(repo: &Repository, author: &Author) -> Result<Signature<'static>> {
    if let Ok(sig) = repo.signature() {
        return Ok(sig.to_owned());
    }
    let (name, email) = if author.name.is_empty() {
        ("Onyx", "onyx@localhost")
    } else {
        (author.name.as_str(), author.email.as_str())
    };
    Ok(Signature::now(name, email)?)
}

/// Añade todo (respetando `.gitignore`) y hace commit si algo cambió.
fn commit_all(repo: &Repository, sig: &Signature, message: &str) -> Result<Option<Oid>> {
    let mut index = repo.index()?;
    // los temporales de un guardado (en curso o que quedó al cerrarse la app
    // a medias) no se suben: llevarían una nota cortada a los demás equipos
    let mut skip_temp = |path: &Path, _: &[u8]| -> i32 {
        i32::from(path.to_string_lossy().ends_with(".onyx-tmp"))
    };
    index.add_all(["*"].iter(), IndexAddOption::DEFAULT, Some(&mut skip_temp))?;
    index.update_all(["*"].iter(), None)?;
    index.write()?;
    let tree_id = index.write_tree()?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    if let Some(p) = &parent {
        if p.tree_id() == tree_id {
            return Ok(None);
        }
    } else if repo.find_tree(tree_id)?.is_empty() {
        return Ok(None);
    }
    let tree = repo.find_tree(tree_id)?;
    let parents: Vec<&Commit> = parent.iter().collect();
    Ok(Some(repo.commit(
        Some("HEAD"),
        sig,
        sig,
        message,
        &tree,
        &parents,
    )?))
}

fn remote_url(repo: &Repository) -> Result<Option<String>> {
    Ok(repo
        .find_remote("origin")
        .ok()
        .and_then(|r| r.url().map(String::from)))
}

/// `https://usuario:clave@host/…` → `https://host/…` (nunca se muestran credenciales).
fn strip_userinfo(url: &str) -> String {
    if let Some((scheme, rest)) = url.split_once("://") {
        if let Some((user, host)) = rest.split_once('@') {
            if !user.contains('/') {
                return format!("{scheme}://{host}");
            }
        }
    }
    url.to_string()
}

/// URL para hablar con el remoto. Los remotos SSH de GitHub se usan por HTTPS
/// con el token (sin cambiar la configuración que usan otras herramientas).
fn transport_url(url: &str, auth: &Auth) -> Result<String> {
    let github_ssh = url
        .strip_prefix("git@github.com:")
        .or_else(|| url.strip_prefix("ssh://git@github.com/"));
    if let Some(path) = github_ssh {
        if auth.token.is_some() {
            return Ok(format!("https://github.com/{path}"));
        }
    }
    if url.starts_with("git@") || url.starts_with("ssh://") {
        return Err(SyncError::SshUnsupported.into());
    }
    Ok(url.to_string())
}

fn callbacks(auth: &Auth) -> RemoteCallbacks<'static> {
    let token = auth.token.clone();
    let mut tries = 0;
    let mut cb = RemoteCallbacks::new();
    cb.credentials(move |_url, _user, allowed| {
        tries += 1;
        match &token {
            Some(t) if tries == 1 && allowed.contains(CredentialType::USER_PASS_PLAINTEXT) => {
                Cred::userpass_plaintext("x-access-token", t)
            }
            _ => Err(git2::Error::from_str("sin credenciales")),
        }
    });
    cb
}

fn net_error(e: git2::Error) -> anyhow::Error {
    if e.code() == ErrorCode::Auth
        || e.message().contains("sin credenciales")
        || (e.class() == ErrorClass::Http && e.message().contains("401"))
    {
        return SyncError::Auth.into();
    }
    if e.class() == ErrorClass::Http && e.message().contains("404") {
        return SyncError::RemoteGone.into();
    }
    match e.class() {
        ErrorClass::Net | ErrorClass::Http | ErrorClass::Ssl | ErrorClass::Os => {
            SyncError::Network(e.message().to_string()).into()
        }
        _ => anyhow!(e),
    }
}

fn fetch(repo: &Repository, url: &str, branch: &str, auth: &Auth) -> Result<()> {
    let mut remote = repo.remote_anonymous(url)?;
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(auth));
    let spec = format!("+refs/heads/{branch}:refs/remotes/origin/{branch}");
    remote
        .fetch(&[&spec], Some(&mut fo), None)
        .map_err(net_error)
}

/// Sube la rama. `false` si el remoto la rechazó (avanzó entretanto).
fn push(repo: &Repository, url: &str, branch: &str, auth: &Auth) -> Result<bool> {
    let mut remote = repo.remote_anonymous(url)?;
    let rejected = RefCell::new(None::<String>);
    {
        let mut cb = callbacks(auth);
        cb.push_update_reference(|_, status| {
            if let Some(msg) = status {
                *rejected.borrow_mut() = Some(msg.to_string());
            }
            Ok(())
        });
        let mut po = PushOptions::new();
        po.remote_callbacks(cb);
        let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
        if let Err(e) = remote.push(&[&spec], Some(&mut po)) {
            if e.code() == ErrorCode::NotFastForward {
                return Ok(false);
            }
            return Err(net_error(e));
        }
    }
    if rejected.borrow().is_some() {
        return Ok(false);
    }
    let head = repo
        .head()?
        .target()
        .ok_or_else(|| anyhow!("rama sin commits"))?;
    repo.reference(
        &format!("refs/remotes/origin/{branch}"),
        head,
        true,
        "onyx: push",
    )?;
    Ok(true)
}

/// Lleva la rama (y el disco) al commit `target`. Devuelve los archivos cambiados.
fn move_to(repo: &Repository, branch: &str, target: Oid) -> Result<Vec<String>> {
    let commit = repo.find_commit(target)?;
    let old_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
    let changed = changed_paths(repo, old_tree.as_ref(), &commit.tree()?)?;
    // checkout "seguro": nunca pisa un archivo modificado que no esté en un commit
    let mut co = CheckoutBuilder::new();
    co.safe().recreate_missing(true);
    if let Err(e) = repo.checkout_tree(commit.as_object(), Some(&mut co)) {
        if e.code() == ErrorCode::Conflict {
            return Err(SyncError::Busy.into());
        }
        return Err(e.into());
    }
    repo.reference(&format!("refs/heads/{branch}"), target, true, "onyx: sync")?;
    if repo.head_detached().unwrap_or(false) || repo.head().is_err() {
        repo.set_head(&format!("refs/heads/{branch}"))?;
    }
    Ok(changed)
}

fn changed_paths(
    repo: &Repository,
    old: Option<&git2::Tree>,
    new: &git2::Tree,
) -> Result<Vec<String>> {
    let diff = repo.diff_tree_to_tree(old, Some(new), None)?;
    let mut out: Vec<String> = diff
        .deltas()
        .flat_map(|d| [d.old_file().path(), d.new_file().path()])
        .flatten()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .collect();
    out.sort();
    out.dedup();
    Ok(out)
}

fn merge_index(repo: &Repository, ours: &Commit, theirs: &Commit) -> Result<Index> {
    let mut opts = MergeOptions::new();
    opts.find_renames(true);
    Ok(repo.merge_commits(ours, theirs, Some(&opts))?)
}

/// Resuelve lo que la fusión por líneas de Onyx sabe resolver y devuelve el
/// resto de conflictos para el usuario.
fn auto_resolve(repo: &Repository, index: &mut Index) -> Result<Vec<Conflict>> {
    if !index.has_conflicts() {
        return Ok(vec![]);
    }
    let mut pending = Vec::new();
    let entries: Vec<_> = index.conflicts()?.collect::<std::result::Result<_, _>>()?;
    for c in entries {
        let any = c
            .our
            .as_ref()
            .or(c.their.as_ref())
            .or(c.ancestor.as_ref())
            .ok_or_else(|| anyhow!("conflicto vacío"))?;
        let path = String::from_utf8_lossy(&any.path).to_string();
        let blob = |e: &Option<IndexEntry>| -> Result<Option<Vec<u8>>> {
            e.as_ref()
                .map(|e| Ok(repo.find_blob(e.id)?.content().to_vec()))
                .transpose()
        };
        let (base, ours, theirs) = (blob(&c.ancestor)?, blob(&c.our)?, blob(&c.their)?);
        let conflict = match (&ours, &theirs) {
            (None, _) | (_, None) => Conflict {
                path,
                kind: "deleted".into(),
                chunks: vec![],
                deleted_by: Some(if ours.is_none() { "ours" } else { "theirs" }.into()),
            },
            (Some(o), Some(t)) => {
                let text = |b: &[u8]| {
                    String::from_utf8(b.to_vec())
                        .ok()
                        .filter(|s| !s.contains('\0'))
                };
                match (
                    text(o),
                    text(t),
                    base.as_deref().map(text).unwrap_or(Some(String::new())),
                ) {
                    (Some(o), Some(t), Some(b)) => {
                        let merged = merge3(&b, &o, &t);
                        if let Some(text) = merged.text() {
                            let mode = c.our.as_ref().map(|e| e.mode).unwrap_or(0o100644);
                            put_file(repo, index, &path, text.as_bytes(), mode)?;
                            continue;
                        }
                        Conflict {
                            path,
                            kind: "text".into(),
                            chunks: merged.chunks,
                            deleted_by: None,
                        }
                    }
                    _ => Conflict {
                        path,
                        kind: "binary".into(),
                        chunks: vec![],
                        deleted_by: None,
                    },
                }
            }
        };
        pending.push(conflict);
    }
    Ok(pending)
}

fn apply_resolution(repo: &Repository, index: &mut Index, r: &Resolution) -> Result<()> {
    let path = Path::new(&r.path);
    let conflict = index.conflicts()?.filter_map(|c| c.ok()).find(|c| {
        [&c.our, &c.their, &c.ancestor]
            .iter()
            .any(|e| e.as_ref().is_some_and(|e| e.path == r.path.as_bytes()))
    });
    let Some(conflict) = conflict else {
        return Ok(()); // ya no está en conflicto
    };
    let mode = conflict
        .our
        .as_ref()
        .or(conflict.their.as_ref())
        .map(|e| e.mode)
        .unwrap_or(0o100644);
    let side = |e: &Option<IndexEntry>| -> Result<Option<Vec<u8>>> {
        e.as_ref()
            .map(|e| Ok(repo.find_blob(e.id)?.content().to_vec()))
            .transpose()
    };
    let content: Option<Vec<u8>> = match r.choice.as_str() {
        "ours" => side(&conflict.our)?,
        "theirs" => side(&conflict.their)?,
        "delete" => None,
        _ => Some(r.content.clone().unwrap_or_default().into_bytes()),
    };
    index.conflict_remove(path)?;
    if let Some(bytes) = content {
        put_file(repo, index, &r.path, &bytes, mode)?;
    }
    Ok(())
}

/// Pone `bytes` como contenido de `path` en el índice de la fusión (en memoria:
/// el blob se escribe antes en el repositorio).
fn put_file(
    repo: &Repository,
    index: &mut Index,
    path: &str,
    bytes: &[u8],
    mode: u32,
) -> Result<()> {
    let _ = index.conflict_remove(Path::new(path));
    let entry = IndexEntry {
        ctime: git2::IndexTime::new(0, 0),
        mtime: git2::IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode,
        uid: 0,
        gid: 0,
        file_size: bytes.len() as u32,
        id: repo.blob(bytes)?,
        flags: (path.len().min(0xfff)) as u16,
        flags_extended: 0,
        path: path.as_bytes().to_vec(),
    };
    index.add(&entry)?;
    Ok(())
}

/// Commit de fusión con dos padres, disco actualizado y rama movida.
fn finish_merge(
    repo: &Repository,
    branch: &str,
    sig: &Signature,
    index: &mut Index,
    ours: &Commit,
    theirs: &Commit,
) -> Result<Vec<String>> {
    let tree_id = index.write_tree_to(repo)?;
    let tree = repo.find_tree(tree_id)?;
    let message = format!("Onyx: fusión con {}", &theirs.id().to_string()[..7]);
    let merge = repo.commit(None, sig, sig, &message, &tree, &[ours, theirs])?;
    move_to(repo, branch, merge)
}

#[cfg(test)]
mod tests;
