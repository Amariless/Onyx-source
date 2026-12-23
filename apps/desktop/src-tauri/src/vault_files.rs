//! Protocolo `onyx://` para que el webview lea archivos del proyecto abierto
//! (imágenes, PDF, audio, vídeo…): `onyx://localhost/<ruta relativa>`.
//!
//! Antes se usaba el protocolo `asset` de Tauri con su lista de carpetas
//! permitidas, pero esa lista solo crece: para cerrar el proyecto anterior
//! había que «prohibir» su carpeta, y lo prohibido gana para siempre. Reabrir
//! el mismo proyecto, volver a uno anterior o abrir uno que estaba dentro de
//! la carpeta del anterior dejaba todos sus archivos en 403 hasta reiniciar.
//! Aquí cada petición se comprueba contra el proyecto abierto en ese momento.

use http_range::HttpRange;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::http::{header::*, Request, Response, StatusCode};
use tauri::Manager;

pub const SCHEME: &str = "onyx";

/// Lo más que se manda en una respuesta parcial (audio y vídeo piden a trozos).
const MAX_RANGE: u64 = 1024 * 1024;

/// Por qué no se puede servir un archivo.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// No hay proyecto abierto
    NoVault,
    /// La ruta sale del proyecto (`..`, absoluta, enlace que apunta fuera)
    Outside,
    /// No existe (p. ej. no se descargó al clonar)
    Missing,
}

/// Ruta en disco de `rel` dentro de `root`, siguiendo enlaces simbólicos:
/// solo vale si el archivo real queda dentro del proyecto real.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, Refusal> {
    let rel = rel.trim_start_matches('/');
    if rel.is_empty() || Path::new(rel).is_absolute() {
        return Err(Refusal::Outside);
    }
    let root = root.canonicalize().map_err(|_| Refusal::NoVault)?;
    let path = root.join(rel);
    let real = match path.canonicalize() {
        Ok(p) => p,
        Err(_) => {
            // no existe: ¿sería de dentro? (para distinguir «no está» de «no se puede»)
            let inside = path
                .components()
                .all(|c| !matches!(c, std::path::Component::ParentDir));
            return Err(if inside {
                Refusal::Missing
            } else {
                Refusal::Outside
            });
        }
    };
    if !real.starts_with(&root) {
        return Err(Refusal::Outside);
    }
    if !real.is_file() {
        return Err(Refusal::Missing);
    }
    Ok(real)
}

/// Registra el protocolo en el constructor de la app.
pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, |ctx, request, responder| {
        let state = ctx.app_handle().state::<crate::AppState>();
        // `?loose=<id>`: un medio que enlaza un archivo suelto (loose.rs)
        if let Some(id) = loose_id(&request) {
            let scope = state.loose.media_scope(id);
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(respond_loose(scope.as_ref(), &request))
            });
            return;
        }
        let root = state
            .session
            .read()
            .as_ref()
            .map(|s| s.vault.root().to_path_buf());
        // leer archivos grandes no debe frenar el hilo de la ventana
        tauri::async_runtime::spawn_blocking(move || {
            responder.respond(respond(root.as_deref(), &request))
        });
    })
}

fn loose_id(request: &Request<Vec<u8>>) -> Option<u32> {
    request
        .uri()
        .query()?
        .split('&')
        .find_map(|kv| kv.strip_prefix("loose="))?
        .parse()
        .ok()
}

fn refuse(status: StatusCode, why: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(why.as_bytes().to_vec())
        .unwrap()
}

/// Un medio de un archivo suelto: la ruta (relativa a la carpeta del archivo)
/// tiene que ser exactamente uno de los que la nota enlaza.
fn respond_loose(
    scope: Option<&(PathBuf, std::collections::HashSet<PathBuf>)>,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let Some((dir, allowed)) = scope else {
        return refuse(StatusCode::NOT_FOUND, "no-vault");
    };
    let rel = percent_encoding::percent_decode(request.uri().path().as_bytes()).decode_utf8_lossy();
    let path = match resolve(dir, &rel) {
        Ok(p) if allowed.contains(&p) => p,
        Err(Refusal::Missing) => return refuse(StatusCode::NOT_FOUND, "missing"),
        _ => {
            log::warn!("medio de un archivo suelto no permitido: {rel}");
            return refuse(StatusCode::FORBIDDEN, "outside");
        }
    };
    let base = Response::builder().header(ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    serve(&path, request, base).unwrap_or_else(|e| {
        log::warn!("no se pudo leer {}: {e}", path.display());
        refuse(StatusCode::INTERNAL_SERVER_ERROR, "io")
    })
}

fn respond(root: Option<&Path>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let rel = percent_encoding::percent_decode(request.uri().path().as_bytes()).decode_utf8_lossy();
    let base = Response::builder().header(ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    let path = match root.ok_or(Refusal::NoVault).and_then(|r| resolve(r, &rel)) {
        Ok(p) => p,
        Err(Refusal::Missing) => {
            log::warn!("archivo del proyecto no encontrado: {rel}");
            return refuse(StatusCode::NOT_FOUND, "missing");
        }
        Err(Refusal::NoVault) => return refuse(StatusCode::NOT_FOUND, "no-vault"),
        Err(Refusal::Outside) => {
            log::warn!("petición fuera del proyecto rechazada: {rel}");
            return refuse(StatusCode::FORBIDDEN, "outside");
        }
    };
    match serve(&path, request, base) {
        Ok(r) => r,
        Err(e) => {
            log::warn!("no se pudo leer {}: {e}", path.display());
            refuse(StatusCode::INTERNAL_SERVER_ERROR, "io")
        }
    }
}

fn serve(
    path: &Path,
    request: &Request<Vec<u8>>,
    resp: tauri::http::response::Builder,
) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let mut head = Vec::with_capacity(len.min(8192) as usize);
    (&mut file).take(8192).read_to_end(&mut head)?;
    // por contenido y, si no, por extensión; lo desconocido nunca como HTML
    use tauri_utils::mime_type::MimeType;
    let mime = MimeType::parse_with_fallback(&head, &path.to_string_lossy(), MimeType::OctetStream);
    let resp = resp
        .header(CONTENT_TYPE, mime)
        .header(ACCEPT_RANGES, "bytes");
    let ok = |r: tauri::http::response::Builder, body: Vec<u8>| {
        Ok(r.body(body).expect("respuesta válida"))
    };

    let range = request.headers().get(RANGE).and_then(|r| r.to_str().ok());
    if let Some(range) = range {
        // solo el primer tramo: los reproductores piden uno cada vez
        let Some(r) = HttpRange::parse(range, len)
            .ok()
            .and_then(|r| r.first().copied())
        else {
            return ok(
                Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(CONTENT_RANGE, format!("bytes */{len}")),
                Vec::new(),
            );
        };
        let start = r.start;
        let end = start + r.length.clamp(1, MAX_RANGE) - 1;
        let mut body = Vec::with_capacity((end + 1 - start) as usize);
        file.seek(SeekFrom::Start(start))?;
        file.take(end + 1 - start).read_to_end(&mut body)?;
        return ok(
            resp.status(StatusCode::PARTIAL_CONTENT)
                .header(ACCESS_CONTROL_EXPOSE_HEADERS, "content-range")
                .header(CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
                .header(CONTENT_LENGTH, body.len()),
            body,
        );
    }
    if request.method() == tauri::http::Method::HEAD {
        return ok(resp.header(CONTENT_LENGTH, len), Vec::new());
    }
    let mut body = head;
    if (body.len() as u64) < len {
        body.reserve((len - body.len() as u64) as usize);
        file.read_to_end(&mut body)?;
    }
    ok(resp.header(CONTENT_LENGTH, body.len()), body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let mut b = Request::builder().uri(format!("onyx://localhost/{path}"));
        if let Some(r) = range {
            b = b.header(RANGE, r);
        }
        b.body(Vec::new()).unwrap()
    }

    /// Lo que pasaba con el protocolo `asset`: reabrir el mismo proyecto,
    /// ir a otro y volver, o abrir uno dentro de la carpeta del anterior.
    #[test]
    fn cambiar_de_proyecto_nunca_deja_archivos_en_403() {
        let dir = tempfile::tempdir().unwrap();
        let padre = dir.path().join("Onyx");
        let hijo = padre.join("Programación");
        std::fs::create_dir_all(hijo.join("_onyx/docs")).unwrap();
        std::fs::write(hijo.join("_onyx/docs/El Extranjero.pdf"), b"%PDF-1.4 x").unwrap();
        std::fs::write(padre.join("foto.png"), b"x").unwrap();
        let pdf = "_onyx/docs/El%20Extranjero.pdf";
        for root in [&padre, &hijo, &hijo, &padre, &hijo] {
            let r = respond(
                Some(root),
                &req(if root == &hijo { pdf } else { "foto.png" }, None),
            );
            assert_eq!(r.status(), StatusCode::OK, "{}", root.display());
        }
        // y el proyecto anterior queda cerrado
        assert_eq!(
            respond(Some(&hijo), &req("../foto.png", None)).status(),
            StatusCode::FORBIDDEN
        );
    }

    #[test]
    fn solo_dentro_del_proyecto() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("v");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(dir.path().join("secreto.txt"), b"no").unwrap();
        assert_eq!(resolve(&root, "../secreto.txt"), Err(Refusal::Outside));
        // la `/` del principio es la de la URL: sigue siendo dentro del proyecto
        assert_eq!(resolve(&root, "/etc/passwd"), Err(Refusal::Missing));
        assert_eq!(resolve(&root, "no-existe.png"), Err(Refusal::Missing));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("secreto.txt"), root.join("enlace.txt"))
                .unwrap();
            assert_eq!(resolve(&root, "enlace.txt"), Err(Refusal::Outside));
        }
        assert_eq!(
            respond(None, &req("a.png", None)).status(),
            StatusCode::NOT_FOUND
        );
    }

    /// De un archivo suelto, solo lo que enlaza: ni el vecino ni lo de fuera.
    #[test]
    fn archivo_suelto_solo_sus_medios() {
        let dir = tempfile::tempdir().unwrap();
        let notas = dir.path().canonicalize().unwrap().join("notas");
        std::fs::create_dir_all(notas.join("img")).unwrap();
        std::fs::write(notas.join("img/a b.png"), b"x").unwrap();
        std::fs::write(notas.join("vecino.png"), b"x").unwrap();
        std::fs::write(dir.path().join("fuera.png"), b"x").unwrap();
        let scope = (notas.clone(), [notas.join("img/a b.png")].into());
        let get = |p: &str| respond_loose(Some(&scope), &req(&format!("{p}?loose=1"), None));
        assert_eq!(get("img/a%20b.png").status(), StatusCode::OK);
        assert_eq!(get("vecino.png").status(), StatusCode::FORBIDDEN);
        assert_eq!(get("../fuera.png").status(), StatusCode::FORBIDDEN);
        assert_eq!(get("no.png").status(), StatusCode::NOT_FOUND);
        assert_eq!(
            respond_loose(None, &req("img/a%20b.png?loose=9", None)).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(loose_id(&req("x.png?loose=7", None)), Some(7));
        assert_eq!(loose_id(&req("x.png?p=abc", None)), None);
    }

    #[test]
    fn audio_a_trozos() {
        let dir = tempfile::tempdir().unwrap();
        let mut mp3 = b"ID3\x04\x00\x00\x00\x00\x00\x00".to_vec();
        mp3.resize(5000, 7);
        std::fs::write(dir.path().join("c.mp3"), mp3).unwrap();
        let r = respond(Some(dir.path()), &req("c.mp3", Some("bytes=100-199")));
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.headers()[CONTENT_RANGE], "bytes 100-199/5000");
        assert_eq!(r.body().len(), 100);
        let full = respond(Some(dir.path()), &req("c.mp3", None));
        assert_eq!(full.body().len(), 5000);
        assert!(full.headers()[CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("audio/"));
    }
}
