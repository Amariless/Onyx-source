//! Portadas de página (como las de Notion): galerías de imágenes libres en
//! internet (NASA, el Met, Wikimedia Commons) que, al elegirse, se descargan
//! a `_onyx/covers/` del proyecto. La portada se guarda en el frontmatter
//! (`banner`, el formato del plugin Banners de Obsidian); una imagen que ya
//! ninguna página usa se borra.

use super::{blocking, AppState, CmdResult};
use anyhow::{anyhow, Result};
use serde::Serialize;
use std::io::Read;
use std::time::Duration;
use tauri::State;

/// Una imagen de una galería.
#[derive(Serialize, Clone, Debug)]
pub struct CoverHit {
    /// Miniatura (para la cuadrícula)
    pub thumb: String,
    /// Lo que se descarga al elegirla (la app resuelve el mejor tamaño)
    pub full: String,
    pub title: String,
    /// Autor o institución
    pub credit: String,
}

/// Carpeta (oculta para el árbol) de las portadas descargadas.
pub const COVERS_DIR: &str = "_onyx/covers";
/// Una portada no necesita más (las fotos originales de la NASA pueden pesar cientos de MB)
const MAX_BYTES: u64 = 25 * 1024 * 1024;

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .redirects(5)
        .user_agent("Onyx-notes/0.1 (cuaderno local; portadas)")
        .build()
}

fn get_json(url: &str) -> Result<serde_json::Value> {
    let resp = agent()
        .get(url)
        .call()
        .map_err(|e| anyhow!("sin conexión con la galería: {e}"))?;
    Ok(resp.into_json()?)
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn text(v: &serde_json::Value) -> String {
    v.as_str().unwrap_or_default().trim().to_string()
}

/// Busca en una galería: `nasa`, `met` o `commons` (página 1, 2…).
#[tauri::command]
pub async fn cover_search(source: String, query: String, page: u32) -> CmdResult<Vec<CoverHit>> {
    blocking(move || {
        let page = page.max(1);
        match source.as_str() {
            "nasa" => nasa(&query, page),
            "met" => met(&query, page),
            "commons" => commons(&query, page),
            _ => Err(anyhow!("galería desconocida")),
        }
    })
    .await
}

fn nasa(query: &str, page: u32) -> Result<Vec<CoverHit>> {
    let url = format!(
        "https://images-api.nasa.gov/search?q={}&media_type=image&page_size=30&page={page}",
        enc(query)
    );
    let v = get_json(&url)?;
    let items = v["collection"]["items"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    Ok(items
        .iter()
        .filter_map(|it| {
            let data = &it["data"][0];
            let thumb = it["links"]
                .as_array()?
                .iter()
                .find(|l| l["rel"] == "preview")
                .map(|l| text(&l["href"]))?;
            Some(CoverHit {
                thumb,
                // la lista de tamaños: al descargar se elige uno grande pero razonable
                full: text(&it["href"]),
                title: text(&data["title"]),
                credit: {
                    let c = text(&data["secondary_creator"]);
                    if c.is_empty() {
                        "NASA".into()
                    } else {
                        c
                    }
                },
            })
        })
        .collect())
}

fn met(query: &str, page: u32) -> Result<Vec<CoverHit>> {
    const PER_PAGE: u32 = 24;
    let url = format!(
        "https://collectionapi.metmuseum.org/public/collection/v1.1/search?q={}&hasImages=true&isPublicDomain=true&limit={PER_PAGE}&offset={}",
        enc(query),
        (page - 1) * PER_PAGE
    );
    let ids: Vec<u64> = get_json(&url)?["objectIDs"]
        .as_array()
        .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
        .unwrap_or_default();
    // una petición por obra: en paralelo
    let hits: Vec<Option<CoverHit>> = std::thread::scope(|scope| {
        let handles: Vec<_> = ids
            .iter()
            .map(|id| {
                scope.spawn(move || {
                    let o = get_json(&format!(
                        "https://collectionapi.metmuseum.org/public/collection/v1/objects/{id}"
                    ))
                    .ok()?;
                    if o["isPublicDomain"] != true {
                        return None;
                    }
                    let small = text(&o["primaryImageSmall"]);
                    if small.is_empty() {
                        return None;
                    }
                    let artist = text(&o["artistDisplayName"]);
                    Some(CoverHit {
                        thumb: small.clone(),
                        full: small,
                        title: text(&o["title"]),
                        credit: if artist.is_empty() {
                            "The Metropolitan Museum of Art".into()
                        } else {
                            format!("{artist} · The Met")
                        },
                    })
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().ok().flatten())
            .collect()
    });
    Ok(hits.into_iter().flatten().collect())
}

/// Solo obras de dominio público o CC0 (sin obligación de atribución).
fn free_license(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.contains("public domain") || n.starts_with("pd") || n.contains("cc0")
}

fn commons(query: &str, page: u32) -> Result<Vec<CoverHit>> {
    const PER_PAGE: u32 = 40;
    let url = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch={}&gsrlimit={PER_PAGE}&gsroffset={}&prop=imageinfo&iiprop=url%7Cextmetadata&iiextmetadatafilter=LicenseShortName%7CArtist%7CObjectName&iiurlwidth=1800",
        enc(&format!("{query} filetype:bitmap")),
        (page - 1) * PER_PAGE
    );
    let v = get_json(&url)?;
    let mut pages: Vec<serde_json::Value> = v["query"]["pages"]
        .as_object()
        .map(|o| o.values().cloned().collect())
        .unwrap_or_default();
    pages.sort_by_key(|p| p["index"].as_u64().unwrap_or(0));
    Ok(pages
        .iter()
        .filter_map(|p| {
            let ii = &p["imageinfo"][0];
            let meta = &ii["extmetadata"];
            if !free_license(&text(&meta["LicenseShortName"]["value"])) {
                return None;
            }
            let full = text(&ii["thumburl"]);
            if full.is_empty() {
                return None;
            }
            // miniaturas pequeñas: la lista se desplaza sin tirones
            let thumb = full.replace("/1800px-", "/330px-");
            let title = {
                let t = strip_tags(&text(&meta["ObjectName"]["value"]));
                if t.is_empty() {
                    text(&p["title"]).trim_start_matches("File:").to_string()
                } else {
                    t
                }
            };
            let artist = strip_tags(&text(&meta["Artist"]["value"]));
            Some(CoverHit {
                thumb,
                full,
                title,
                credit: if artist.is_empty() {
                    "Wikimedia Commons".into()
                } else {
                    artist
                },
            })
        })
        .collect())
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in s.chars() {
        match c {
            '<' => inside = true,
            '>' => inside = false,
            _ if !inside => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(120)
        .collect()
}

/// De la lista de tamaños de una foto de la NASA, uno grande pero no el original.
fn nasa_best(collection_url: &str) -> Result<String> {
    let files: Vec<String> = agent()
        .get(collection_url)
        .call()
        .map_err(|e| anyhow!("sin conexión con la galería: {e}"))?
        .into_json()?;
    for size in [
        "~large.jpg",
        "~medium.jpg",
        "~orig.jpg",
        "~large.png",
        "~orig.png",
    ] {
        if let Some(f) = files.iter().find(|f| f.ends_with(size)) {
            return Ok(f.replace("http://", "https://").replace(' ', "%20"));
        }
    }
    files
        .into_iter()
        .find(|f| f.ends_with(".jpg"))
        .ok_or_else(|| anyhow!("la foto no tiene una imagen descargable"))
}

/// Descarga una imagen (de una galería o un enlace) a `_onyx/covers/` y
/// devuelve su ruta en el proyecto. La misma URL no se descarga dos veces.
#[tauri::command]
pub async fn cover_download(state: State<'_, AppState>, url: String) -> CmdResult<String> {
    let s = state.current()?;
    blocking(move || {
        if !url.starts_with("https://") {
            return Err(anyhow!("solo enlaces https"));
        }
        let url = if url.starts_with("https://images-assets.nasa.gov/")
            && url.ends_with("/collection.json")
        {
            nasa_best(&url)?
        } else {
            url
        };
        let id = blake3::hash(url.as_bytes()).to_hex()[..16].to_string();
        let dir = s.vault.root().join(COVERS_DIR);
        if let Some(existing) = std::fs::read_dir(&dir).ok().and_then(|rd| {
            rd.flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .find(|n| n.starts_with(&format!("{id}.")))
        }) {
            return Ok(format!("{COVERS_DIR}/{existing}"));
        }
        let resp = agent()
            .get(&url)
            .call()
            .map_err(|e| anyhow!("no se pudo descargar: {e}"))?;
        let ext = match resp.content_type() {
            "image/jpeg" | "image/jpg" => "jpg",
            "image/png" => "png",
            "image/webp" => "webp",
            "image/gif" => "gif",
            other => return Err(anyhow!("el enlace no es una imagen ({other})")),
        };
        let mut bytes = Vec::new();
        resp.into_reader()
            .take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(anyhow!("la imagen es demasiado grande"));
        }
        std::fs::create_dir_all(&dir)?;
        let name = format!("{id}.{ext}");
        onyx_core::atomic_write_bytes(&dir.join(&name), &bytes)?;
        s.refresh_files();
        Ok(format!("{COVERS_DIR}/{name}"))
    })
    .await
}

/// Una imagen propia como portada (bytes crudos; nombre en `x-onyx-name`).
#[tauri::command]
pub async fn cover_save(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<String> {
    let s = state.current()?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(anyhow!("se esperaban bytes crudos").into());
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-onyx-name")
        .and_then(|v| v.to_str().ok())
        .map(onyx_core::links::percent_decode)
        .unwrap_or_else(|| "portada.jpg".into());
    blocking(move || {
        let ext = name
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !["jpg", "jpeg", "png", "webp", "gif", "avif"].contains(&ext.as_str()) {
            return Err(anyhow!("la portada tiene que ser una imagen"));
        }
        if bytes.len() as u64 > MAX_BYTES {
            return Err(anyhow!("la imagen es demasiado grande"));
        }
        let id = blake3::hash(&bytes).to_hex()[..16].to_string();
        let dir = s.vault.root().join(COVERS_DIR);
        std::fs::create_dir_all(&dir)?;
        let file = format!("{id}.{ext}");
        if !dir.join(&file).exists() {
            onyx_core::atomic_write_bytes(&dir.join(&file), &bytes)?;
        }
        s.refresh_files();
        Ok(format!("{COVERS_DIR}/{file}"))
    })
    .await
}

/// La portada `path` dejó de usarse en una página: si ninguna otra la usa,
/// se borra (para que no ocupe sitio). Devuelve si se borró.
#[tauri::command]
pub async fn cover_release(state: State<'_, AppState>, path: String) -> CmdResult<bool> {
    let s = state.current()?;
    blocking(move || {
        let rel = path;
        if !rel.starts_with(&format!("{COVERS_DIR}/")) || rel.contains("..") {
            return Ok(false);
        }
        let file = rel.rsplit('/').next().unwrap_or_default().to_string();
        let root = s.vault.root().to_path_buf();
        for note in s.files().iter().filter(|f| f.ends_with(".md")) {
            let Ok(mut f) = std::fs::File::open(root.join(note)) else {
                continue;
            };
            // la portada vive en el frontmatter: basta con el principio
            let mut head = vec![0u8; 8192];
            let n = f.read(&mut head).unwrap_or(0);
            if String::from_utf8_lossy(&head[..n]).contains(&file) {
                return Ok(false);
            }
        }
        let _ = std::fs::remove_file(root.join(&rel));
        s.refresh_files();
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn licencias_libres() {
        assert!(free_license("Public domain"));
        assert!(free_license("CC0"));
        assert!(free_license("PD-old"));
        assert!(!free_license("CC BY-SA 4.0"));
        assert_eq!(
            strip_tags("<a href='x'>Wassily</a> Kandinsky"),
            "Wassily Kandinsky"
        );
        assert_eq!(enc("a b/ñ"), "a%20b%2F%C3%B1");
    }
}
