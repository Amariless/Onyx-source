//! Importar desde Notion («Exportar → Markdown y CSV» o «HTML», en .zip, .rar
//! o carpeta; con zips/rars dentro).
//!
//! - Las páginas HTML (export «HTML», chats exportados…) pasan antes a Markdown.
//! - Los nombres pierden el id de Notion (`Idea 1a2b…f.md` → `Idea.md`); una
//!   página con subpáginas queda como `Página.md` + `Página/` (subpáginas de Onyx).
//! - Los enlaces internos pasan a `[[wikilinks]]`; las imágenes y adjuntos se
//!   conservan como Markdown estándar con ruta relativa.
//! - Cada base de datos (`.csv`) pasa a un archivo `.base` (Obsidian Bases) y
//!   las propiedades de sus filas, al frontmatter de cada página.
//!
//! Nunca se sobrescribe nada: todo va a una carpeta nueva del vault.

mod notion;

use anyhow::{anyhow, Context, Result};
use notion::PageMeta;
use onyx_core::{sanitize_name, unique_name};
use serde::Serialize;
use serde_yaml::{Mapping, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use ts_rs::TS;

/// Resumen de una importación.
#[derive(Serialize, Clone, Debug, Default, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct ImportReport {
    /// Carpeta del vault donde quedó todo
    pub folder: String,
    pub notes: u32,
    pub bases: u32,
    pub files: u32,
    pub warnings: Vec<String>,
}

/// Importa un export de Notion (`.zip`, `.rar` o carpeta) dentro de `vault/<folder>`
/// (o `<folder> 1`… si ya existe). Con `folder` vacío va a la raíz del vault
/// (un proyecto nuevo creado desde el export), sin pisar lo que ya hay.
pub fn import_notion(source: &Path, vault: &Path, folder: &str) -> Result<ImportReport> {
    let src = Source::open(source)?;
    let files = list_files(&src.root)?;
    if !files.iter().any(|f| f.ends_with(".md")) {
        return Err(anyhow!(
            "no hay páginas: exporta desde Notion como «Markdown y CSV» o «HTML»"
        ));
    }
    let folder = if folder.trim().is_empty() {
        String::new()
    } else {
        let name = sanitize_name(folder).unwrap_or_else(|| "Notion".into());
        unique_name(&name, "", |n| vault.join(n).exists())
    };
    // en la raíz, los nombres que ya existen están ocupados (y `X.md` ocupa
    // también la carpeta `X/`, que serían sus subpáginas, y al revés)
    let mut occupied: HashSet<String> = HashSet::new();
    if let Ok(rd) = fs::read_dir(vault.join(&folder)) {
        for entry in rd.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if let Some(stem) = name.strip_suffix(".md") {
                occupied.insert(stem.to_string());
            } else if entry.path().is_dir() {
                occupied.insert(format!("{name}.md"));
            }
            occupied.insert(name);
        }
    }
    let plan = Plan::new(
        &src.root,
        &files,
        &folder,
        &existing_note_names(vault),
        occupied,
    );

    let mut report = ImportReport {
        folder: folder.clone(),
        ..Default::default()
    };
    // orden de Notion: el de los enlaces a las subpáginas dentro de cada página
    let mut order: Vec<(String, Vec<String>)> = Vec::new();
    for orig in &files {
        let Some(new) = plan.paths.get(orig) else {
            continue; // `_all.csv` duplicados
        };
        let dest = vault.join(new);
        if let Some(dir) = dest.parent() {
            fs::create_dir_all(dir)?;
        }
        let full = src.root.join(orig);
        if orig.ends_with(".md") {
            let text = String::from_utf8_lossy(&fs::read(&full)?).to_string();
            fs::write(
                &dest,
                plan.convert_page(orig, new, &text, src.meta.get(orig)),
            )?;
            let children = plan.child_order(orig, new, &text);
            if !children.is_empty() {
                order.push((new.trim_end_matches(".md").to_string(), children));
            }
            report.notes += 1;
        } else if orig.ends_with(".csv") {
            let csv =
                String::from_utf8_lossy(&fs::read(plan.csv_source(&src.root, orig))?).to_string();
            fs::write(&dest, plan.base_for(new, &csv))?;
            report.bases += 1;
        } else {
            fs::copy(&full, &dest).with_context(|| format!("copiando {orig}"))?;
            report.files += 1;
        }
    }
    if !order.is_empty() {
        save_order(vault, &order)?;
    }
    Ok(report)
}

/// Guarda el orden de las páginas en la configuración del proyecto
/// (`_onyx/config.json` → `order`), sin tocar lo demás.
fn save_order(vault: &Path, order: &[(String, Vec<String>)]) -> Result<()> {
    let path = vault.join("_onyx").join("config.json");
    let mut config: serde_json::Value = match fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(v @ serde_json::Value::Object(_)) => v,
            // una configuración que no se entiende no se pisa: se pierde
            // solo el orden de lo importado
            _ => return Ok(()),
        },
        Err(_) => serde_json::json!({}),
    };
    let map = config.as_object_mut().expect("objeto");
    let entry = map.entry("order").or_insert_with(|| serde_json::json!({}));
    if !entry.is_object() {
        *entry = serde_json::json!({});
    }
    let saved = entry.as_object_mut().expect("objeto");
    for (dir, names) in order {
        saved.insert(dir.clone(), serde_json::json!(names));
    }
    onyx_core::atomic_write(&path, &serde_json::to_string_pretty(&config)?)
}

// ── origen: carpeta, zip o rar (con comprimidos dentro) ─────────────────────

struct Source {
    root: PathBuf,
    /// Carpeta temporal a borrar al terminar (si hubo que extraer o convertir)
    temp: Option<PathBuf>,
    /// Icono y portada de las páginas que venían en HTML (ruta del `.md`)
    meta: HashMap<String, PageMeta>,
}

#[derive(PartialEq)]
enum Archive {
    Zip,
    Rar,
}

/// Tipo de comprimido por su firma (no por la extensión: Notion y los
/// navegadores a veces renombran).
fn archive_kind(path: &Path) -> Option<Archive> {
    let mut head = [0u8; 7];
    let n = fs::File::open(path)
        .and_then(|mut f| f.read(&mut head))
        .ok()?;
    match &head[..n] {
        [b'P', b'K', ..] => Some(Archive::Zip),
        [b'R', b'a', b'r', b'!', 0x1a, 0x07, ..] => Some(Archive::Rar),
        _ => None,
    }
}

fn extract(path: &Path, dest: &Path) -> Result<()> {
    match archive_kind(path) {
        Some(Archive::Zip) => unzip(path, dest),
        Some(Archive::Rar) => unrar(path, dest),
        None => Err(anyhow!("el archivo no es un .zip ni un .rar válido")),
    }
}

impl Source {
    fn open(path: &Path) -> Result<Source> {
        let has_html = path.is_dir() && find_files(path, &["html", "htm"]).next().is_some();
        if path.is_dir() && !has_html {
            return Ok(Source {
                root: path.to_path_buf(),
                temp: None,
                meta: HashMap::new(),
            });
        }
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos();
        let temp = std::env::temp_dir().join(format!("onyx-import-{}-{stamp}", std::process::id()));
        fs::create_dir_all(&temp)?;
        let mut source = Source {
            root: temp.clone(),
            temp: Some(temp.clone()),
            meta: HashMap::new(),
        };
        if path.is_dir() {
            // Carpeta con HTML: se convierte sobre una copia, nunca en el original
            copy_tree(path, &temp)?;
        } else {
            extract(path, &temp)?;
        }
        // Notion parte los exports grandes en zips dentro del zip
        for _ in 0..3 {
            let nested: Vec<PathBuf> = find_files(&temp, &["zip", "rar"])
                .filter(|p| archive_kind(p).is_some())
                .collect();
            if nested.is_empty() {
                break;
            }
            for z in nested {
                extract(&z, z.parent().unwrap_or(&temp))?;
                fs::remove_file(&z)?;
            }
        }
        source.meta = html_to_markdown(&temp)?;
        Ok(source)
    }
}

impl Drop for Source {
    fn drop(&mut self) {
        if let Some(t) = &self.temp {
            let _ = fs::remove_dir_all(t);
        }
    }
}

/// Archivos bajo `root` con alguna de esas extensiones (sin distinguir mayúsculas).
fn find_files<'a>(root: &Path, exts: &'a [&'a str]) -> impl Iterator<Item = PathBuf> + 'a {
    walkdir::WalkDir::new(root)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
        .filter(move |p| {
            p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| exts.iter().any(|x| e.eq_ignore_ascii_case(x)))
        })
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    for entry in walkdir::WalkDir::new(from)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let Ok(rel) = entry.path().strip_prefix(from) else {
            continue;
        };
        let out = to.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&out)?;
        } else if entry.file_type().is_file() {
            fs::copy(entry.path(), &out)?;
        }
    }
    Ok(())
}

/// Ruta interna de un comprimido, solo si queda dentro de la carpeta destino.
fn enclosed(rel: &Path) -> Option<PathBuf> {
    use std::path::Component;
    let mut out = PathBuf::new();
    for c in rel.components() {
        match c {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

fn unzip(zip_path: &Path, dest: &Path) -> Result<()> {
    let file =
        fs::File::open(zip_path).with_context(|| format!("abriendo {}", zip_path.display()))?;
    let mut archive = zip::ZipArchive::new(file).context("el archivo no es un .zip válido")?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        // `enclosed_name` descarta rutas con `..` o absolutas (zip slip)
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let out = dest.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out)?;
            continue;
        }
        if let Some(dir) = out.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry.read_to_end(&mut bytes)?;
        fs::write(&out, bytes)?;
    }
    Ok(())
}

fn unrar(rar_path: &Path, dest: &Path) -> Result<()> {
    let mut archive = unrar::Archive::new(rar_path)
        .open_for_processing()
        .map_err(|e| anyhow!("el archivo no es un .rar válido: {e}"))?;
    while let Some(header) = archive
        .read_header()
        .map_err(|e| anyhow!("leyendo el .rar: {e}"))?
    {
        let entry = header.entry();
        if entry.is_encrypted() {
            return Err(anyhow!(
                "el .rar tiene contraseña: descomprímelo y elige la carpeta"
            ));
        }
        // Igual que en el zip: nada de rutas absolutas ni con `..`
        let out = enclosed(&entry.filename).map(|rel| dest.join(rel));
        archive = match out {
            Some(out) if entry.is_file() => {
                if let Some(dir) = out.parent() {
                    fs::create_dir_all(dir)?;
                }
                header.extract_to(&out)
            }
            Some(out) => {
                fs::create_dir_all(&out)?;
                header.skip()
            }
            None => header.skip(),
        }
        .map_err(|e| anyhow!("extrayendo del .rar: {e}"))?;
    }
    Ok(())
}

/// Convierte las páginas `.html` en `.md` (mismo nombre) y los enlaces a
/// páginas `.html` en enlaces `.md`, para que el resto del importador las trate igual
/// que un export «Markdown y CSV».
fn html_to_markdown(root: &Path) -> Result<HashMap<String, PageMeta>> {
    let converter = notion::converter();
    let mut metas = HashMap::new();
    let rel = |p: &Path| {
        p.strip_prefix(root)
            .ok()
            .map(|r| r.to_string_lossy().replace('\\', "/"))
    };
    let mut converted = 0;
    for html in find_files(root, &["html", "htm"]).collect::<Vec<_>>() {
        let md = html.with_extension("md");
        if md.exists() {
            continue; // export mixto: manda el Markdown
        }
        let text = String::from_utf8_lossy(&fs::read(&html)?).to_string();
        let markdown = converter
            .convert(&text)
            .map_err(|e| anyhow!("convirtiendo {}: {e}", html.display()))?;
        let meta = notion::page_meta(&text);
        if meta != PageMeta::default() {
            if let Some(r) = rel(&md) {
                metas.insert(r, meta);
            }
        }
        fs::write(&md, markdown)?;
        fs::remove_file(&html)?;
        converted += 1;
    }
    if converted == 0 {
        return Ok(metas);
    }
    for md in find_files(root, &["md"]).collect::<Vec<_>>() {
        let dir = rel(&md).map(|r| parent_of(&r)).unwrap_or_default();
        let text = String::from_utf8_lossy(&fs::read(&md)?).to_string();
        let fixed = html_links_to_md(&text, |target| {
            let joined = if dir.is_empty() {
                percent_decode(target)
            } else {
                format!("{dir}/{}", percent_decode(target))
            };
            // página convertida o, en exports mixtos, ya en Markdown
            normalize(&joined).is_some_and(|p| root.join(p).with_extension("md").is_file())
        });
        if fixed != text {
            fs::write(&md, fixed)?;
        }
    }
    Ok(metas)
}

/// `[x](Pagina%20id.html#a)` → `[x](Pagina%20id.md#a)` cuando `is_page` dice
/// que ese `.html` era una página convertida (no una URL ni un adjunto).
fn html_links_to_md(text: &str, is_page: impl Fn(&str) -> bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find("](") {
        out.push_str(&rest[..i + 2]);
        rest = &rest[i + 2..];
        let end = rest.find([')', ' ']).unwrap_or(rest.len());
        let target = &rest[..end];
        // el fragmento empieza tras «.html»: Notion no escapa el `#` de «C#»
        let lower_all = target.to_ascii_lowercase();
        let cut = lower_all
            .rfind(".html")
            .map(|i| i + 5)
            .or_else(|| lower_all.rfind(".htm").map(|i| i + 4))
            .unwrap_or_else(|| target.find('#').unwrap_or(target.len()));
        let (path, frag) = target.split_at(cut);
        let lower = path.to_ascii_lowercase();
        let is_html = lower.ends_with(".html") || lower.ends_with(".htm");
        if is_html && !lower.contains("://") && is_page(path) {
            out.push_str(&path[..path.rfind('.').unwrap_or(path.len())]);
            out.push_str(".md");
            out.push_str(frag);
        } else {
            out.push_str(target);
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// Archivos del export (rutas relativas con `/`), sin basura del sistema.
fn list_files(root: &Path) -> Result<Vec<String>> {
    let mut out: Vec<String> = walkdir::WalkDir::new(root)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let rel = e
                .path()
                .strip_prefix(root)
                .ok()?
                .to_string_lossy()
                .replace('\\', "/");
            let hidden = rel
                .split('/')
                .any(|c| c.starts_with('.') || c == "__MACOSX");
            (!hidden).then_some(rel)
        })
        .collect();
    out.sort();
    Ok(out)
}

/// Títulos de las notas que ya hay en el vault (para que los enlaces nuevos
/// no acaben apuntando a una nota antigua con el mismo nombre).
fn existing_note_names(vault: &Path) -> HashSet<String> {
    walkdir::WalkDir::new(vault)
        .into_iter()
        .filter_entry(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.strip_suffix(".md").map(|s| s.to_lowercase())
        })
        .collect()
}

// ── nombres ────────────────────────────────────────────────────────────────

/// `Idea 1a2b3c…(32 hex)` → (`Idea`, Some(id)).
fn split_id(stem: &str) -> (&str, Option<&str>) {
    if stem.len() >= 32 {
        let (head, tail) = stem.split_at(stem.len() - 32);
        if tail.chars().all(|c| c.is_ascii_hexdigit()) && (head.is_empty() || head.ends_with(' ')) {
            return (head.trim_end(), Some(tail));
        }
    }
    (stem, None)
}

fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i + 1..]),
        _ => (name, ""),
    }
}

fn clean(stem: &str) -> String {
    sanitize_name(split_id(stem).0).unwrap_or_else(|| "Sin título".into())
}

// ── plan: rutas nuevas y conversión ───────────────────────────────────────

struct Plan {
    /// ruta original → ruta nueva (relativa al vault)
    paths: HashMap<String, String>,
    /// id de Notion → ruta nueva (enlaces `notion.so/…-id`)
    ids: HashMap<String, String>,
    /// CSV original → sus columnas (las filas viven en la carpeta homónima)
    headers: HashMap<String, Vec<String>>,
    /// títulos de notas importadas repetidos (se enlazan con ruta)
    ambiguous: HashSet<String>,
    /// CSV `_all` preferido para cada base (trae todas las filas)
    csv_all: HashMap<String, String>,
}

impl Plan {
    fn new(
        root: &Path,
        files: &[String],
        folder: &str,
        existing: &HashSet<String>,
        occupied: HashSet<String>,
    ) -> Plan {
        let mut dirs: HashMap<String, String> = HashMap::new();
        let mut taken: HashMap<String, HashSet<String>> = HashMap::new();
        taken.insert(folder.to_string(), occupied);
        let mut paths = HashMap::new();
        let mut ids = HashMap::new();
        let mut csv_all = HashMap::new();

        // nombres de las páginas: su título (`# Título`), que conserva lo que el
        // nombre de archivo de Notion pierde («S.O.L.I.D» → «S O L I D»)
        let mut titles: HashMap<String, String> = HashMap::new();
        let mut dir_titles: HashMap<(String, String), String> = HashMap::new();
        for f in files.iter().filter(|f| f.ends_with(".md")) {
            let Some(title) = fs::read(root.join(f))
                .ok()
                .and_then(|b| first_heading(&String::from_utf8_lossy(&b)))
            else {
                continue;
            };
            let Some(name) = sanitize_name(&title) else {
                continue;
            };
            let file = f.rsplit('/').next().unwrap_or(f);
            let base = split_id(split_ext(file).0).0.to_string();
            if !same_letters(&base, &name) {
                continue; // el primer título es del contenido, no de la página
            }
            titles.insert(f.clone(), name.clone());
            dir_titles.insert((parent_of(f), base), name);
        }

        let mut claim = |parent: &str, name: &str, ext: &str| -> String {
            let set = taken.entry(parent.to_string()).or_default();
            let n = unique_name(name, ext, |c| set.contains(&c.to_lowercase()));
            set.insert(n.to_lowercase());
            n
        };

        for orig in files {
            let comps: Vec<&str> = orig.split('/').collect();
            // carpetas: cada una se renombra una sola vez
            let mut parent = folder.to_string();
            for i in 0..comps.len() - 1 {
                let key = comps[..=i].join("/");
                parent = match dirs.get(&key) {
                    Some(p) => p.clone(),
                    None => {
                        let orig_parent = comps[..i].join("/");
                        let base = split_id(comps[i]).0.to_string();
                        let title = dir_titles.get(&(orig_parent, base)).cloned();
                        let name = claim(&parent, &title.unwrap_or_else(|| clean(comps[i])), "");
                        let p = join(&parent, &name);
                        dirs.insert(key, p.clone());
                        p
                    }
                };
            }
            let file = comps[comps.len() - 1];
            let (stem, ext) = split_ext(file);
            let ext_l = ext.to_lowercase();
            if ext_l == "csv" && stem.ends_with("_all") {
                // `Tareas id_all.csv` acompaña a `Tareas id.csv`
                let plain = format!("{}.csv", stem.trim_end_matches("_all"));
                let sibling = match orig.rfind('/') {
                    Some(i) => format!("{}/{plain}", &orig[..i]),
                    None => plain,
                };
                if files.contains(&sibling) {
                    csv_all.insert(sibling, orig.clone());
                    continue;
                }
            }
            let stem = stem.trim_end_matches("_all");
            let (new_name, new_ext) = match ext_l.as_str() {
                "md" => (
                    titles.get(orig).cloned().unwrap_or_else(|| clean(stem)),
                    "md",
                ),
                "csv" => (clean(stem), "base"),
                _ => {
                    // adjuntos: nombre tal cual (Notion no les pone id)
                    let (s, e) = split_ext(file);
                    (sanitize_name(s).unwrap_or_else(|| "archivo".into()), e)
                }
            };
            let name = claim(&parent, &new_name, &new_ext.to_lowercase());
            let new = join(&parent, &name);
            if let Some(id) = split_id(stem).1 {
                ids.insert(id.to_lowercase(), new.clone());
            }
            paths.insert(orig.clone(), new);
        }

        // nombres repetidos entre lo importado o con notas que ya existían
        let mut seen: HashMap<String, u32> = HashMap::new();
        for new in paths.values().filter(|p| p.ends_with(".md")) {
            *seen.entry(note_stem(new).to_lowercase()).or_default() += 1;
        }
        let ambiguous = seen
            .into_iter()
            .filter(|(k, n)| *n > 1 || existing.contains(k))
            .map(|(k, _)| k)
            .collect();

        let headers = files
            .iter()
            .filter(|f| f.ends_with(".csv") && paths.contains_key(*f))
            .filter_map(|f| {
                let real = csv_all.get(f).unwrap_or(f);
                let bytes = fs::read(root.join(real)).ok()?;
                Some((f.clone(), csv_header(&String::from_utf8_lossy(&bytes))))
            })
            .collect();

        Plan {
            paths,
            ids,
            headers,
            ambiguous,
            csv_all,
        }
    }

    fn csv_source(&self, root: &Path, orig: &str) -> PathBuf {
        root.join(self.csv_all.get(orig).map(String::as_str).unwrap_or(orig))
    }

    /// Subpáginas de `orig` en el orden en que la página las enlaza (así las
    /// ordena Notion): sus nombres nuevos, para la configuración.
    fn child_order(&self, orig: &str, new: &str, text: &str) -> Vec<String> {
        let folder = new.trim_end_matches(".md");
        let dir = parent_of(orig);
        let mut out: Vec<String> = Vec::new();
        let mut rest = text;
        while let Some(link) = next_link(rest) {
            if let Some(target) = self.resolve_href(&dir, link.href) {
                let page = target.ends_with(".md") || target.ends_with(".base");
                let name = note_stem(&target);
                if page && parent_of(&target) == folder && !out.contains(&name) {
                    out.push(name);
                }
            }
            rest = &rest[link.end..];
        }
        out
    }

    /// Página de Notion → nota de Onyx.
    fn convert_page(&self, orig: &str, new: &str, text: &str, meta: Option<&PageMeta>) -> String {
        let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
        // bloques de Notion (destacados, desplegables…) y `#` que no son etiquetas
        let text = notion::fix_markdown(&text);
        let mut lines: Vec<&str> = text.lines().collect();
        // el título va en el nombre del archivo: fuera el `# Título` duplicado
        let first = lines.iter().position(|l| !l.trim().is_empty());
        if let Some(i) = first {
            if let Some(h) = lines[i].strip_prefix("# ") {
                if clean(h.trim()) == note_stem(new)
                    || clean(h.trim()).to_lowercase() == note_stem(new).to_lowercase()
                {
                    lines.drain(..=i);
                    while lines.first().is_some_and(|l| l.trim().is_empty()) {
                        lines.remove(0);
                    }
                }
            }
        }
        // propiedades de una fila de base de datos: `Clave: valor` al principio
        let columns = self.columns_for(orig);
        let mut props = Mapping::new();
        if let Some(cols) = &columns {
            let mut n = 0;
            for line in &lines {
                let Some((k, v)) = line.split_once(": ") else {
                    break;
                };
                if !cols.iter().any(|c| c == k) {
                    break;
                }
                props.insert(
                    Value::String(k.to_string()),
                    self.prop_value(orig, k, v.trim()),
                );
                n += 1;
            }
            if n > 0 {
                lines.drain(..n);
                while lines.first().is_some_and(|l| l.trim().is_empty()) {
                    lines.remove(0);
                }
            }
        }
        let dir = parent_of(orig);
        // icono y portada (export HTML)
        if let Some(meta) = meta {
            if let Some((icon, color)) = &meta.icon {
                props.insert("icon".into(), Value::String(icon.clone()));
                if let Some(c) = color {
                    props.insert("iconColor".into(), Value::String(c.clone()));
                }
            }
            if let Some(cover) = &meta.cover {
                let banner = if cover.starts_with("http://") || cover.starts_with("https://") {
                    Some(cover.clone())
                } else {
                    self.resolve_href(&dir, cover)
                };
                if let Some(b) = banner {
                    props.insert("banner".into(), Value::String(b));
                }
            }
        }
        let mut body = self.rewrite_links(&lines.join("\n"), &dir, new);
        if !body.ends_with('\n') {
            body.push('\n');
        }
        if props.is_empty() {
            return body;
        }
        let yaml = serde_yaml::to_string(&props).unwrap_or_default();
        format!("---\n{yaml}---\n\n{body}")
    }

    /// Columnas del CSV si `orig` es una fila (vive en `Base id/` junto a `Base id.csv`).
    fn columns_for(&self, orig: &str) -> Option<Vec<String>> {
        let dir = parent_of(orig);
        if dir.is_empty() {
            return None;
        }
        self.headers.get(&format!("{dir}.csv")).cloned()
    }

    fn prop_value(&self, orig: &str, key: &str, raw: &str) -> Value {
        if raw.is_empty() {
            return Value::Null;
        }
        match raw {
            "Yes" | "Sí" => return Value::Bool(true),
            "No" => return Value::Bool(false),
            _ => {}
        }
        if let Ok(n) = raw.parse::<i64>() {
            return Value::Number(n.into());
        }
        if raw.contains('.') {
            if let Ok(f) = raw.parse::<f64>() {
                return Value::Number(f.into());
            }
        }
        if let Some(d) = parse_date(raw) {
            return Value::String(d);
        }
        // relaciones: `Página (Pagina%20id.md), Otra (…)`
        if raw.contains(".md)") {
            let dir = parent_of(orig);
            let links: Vec<Value> = raw
                .split("), ")
                .filter_map(|part| {
                    let open = part.rfind(" (")?;
                    let href = part[open + 2..].trim_end_matches(')');
                    let target = self.resolve_href(&dir, href)?;
                    Some(Value::String(format!("[[{}]]", self.wiki_target(&target))))
                })
                .collect();
            if !links.is_empty() {
                return Value::Sequence(links);
            }
        }
        if matches!(
            key.to_lowercase().as_str(),
            "tags" | "etiquetas" | "etiqueta" | "tag"
        ) {
            return Value::Sequence(
                raw.split(", ")
                    .map(|t| Value::String(t.trim().replace(' ', "-")))
                    .collect(),
            );
        }
        Value::String(raw.to_string())
    }

    /// `.csv` de Notion → `.base` con una vista de tabla de su carpeta.
    fn base_for(&self, new: &str, csv: &str) -> String {
        let header = csv_header(csv);
        let folder = new.trim_end_matches(".base");
        let mut order = vec![Value::String("file.name".into())];
        order.extend(header.iter().skip(1).map(|c| Value::String(c.clone())));
        let mut view = Mapping::new();
        view.insert("type".into(), "table".into());
        view.insert("name".into(), note_stem(new).into());
        view.insert("order".into(), Value::Sequence(order));
        let mut and = Mapping::new();
        and.insert(
            "and".into(),
            Value::Sequence(vec![Value::String(format!("file.inFolder(\"{folder}\")"))]),
        );
        let mut base = Mapping::new();
        base.insert("filters".into(), Value::Mapping(and));
        base.insert("views".into(), Value::Sequence(vec![Value::Mapping(view)]));
        serde_yaml::to_string(&base).unwrap_or_default()
    }

    /// Enlace de Notion (relativo y codificado) → ruta nueva, si es del export.
    fn resolve_href(&self, dir: &str, href: &str) -> Option<String> {
        let href = href.trim().trim_start_matches('<').trim_end_matches('>');
        if href.starts_with("http://") || href.starts_with("https://") {
            if !href.contains("notion.so") && !href.contains("notion.site") {
                return None;
            }
            let path = href.split(['?', '#']).next()?;
            let id = path.rsplit(['-', '/']).next()?;
            return (id.len() == 32).then(|| self.ids.get(&id.to_lowercase()).cloned())?;
        }
        // Notion no escapa el `#` de los nombres («Unity C#»): primero se prueba
        // la ruta entera y luego cortando en cada `#` (el resto es un ancla)
        let cuts = std::iter::once(href.len()).chain(href.match_indices('#').map(|(i, _)| i).rev());
        for cut in cuts {
            let decoded = percent_decode(&href[..cut]);
            let Some(joined) = normalize(&if dir.is_empty() {
                decoded
            } else {
                format!("{dir}/{decoded}")
            }) else {
                continue;
            };
            if let Some(p) = self.paths.get(&joined) {
                return Some(p.clone());
            }
        }
        None
    }

    /// Destino de un wikilink: el título, o la ruta si el título se repite.
    fn wiki_target(&self, new: &str) -> String {
        let stem = note_stem(new);
        if new.ends_with(".md") && !self.ambiguous.contains(&stem.to_lowercase()) {
            stem
        } else {
            new.trim_end_matches(".md").to_string()
        }
    }

    fn rewrite_links(&self, text: &str, dir: &str, new: &str) -> String {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(link) = next_link(rest) {
            out.push_str(&rest[..link.start]);
            let original = &rest[link.start..link.end];
            out.push_str(&match self.resolve_href(dir, link.href) {
                Some(target) if target.ends_with(".md") || target.ends_with(".base") => {
                    let name = self.wiki_target(&target);
                    let shown = name.rsplit('/').next().unwrap_or(&name).to_string();
                    let label = link.text.trim();
                    let alias = if name.contains('/') {
                        // con ruta, el alias deja ver solo el título
                        format!(
                            "|{}",
                            if label.is_empty() {
                                shown.as_str()
                            } else {
                                label
                            }
                        )
                    } else if label.is_empty() || label == shown || clean(label) == shown {
                        String::new()
                    } else {
                        format!("|{label}")
                    };
                    format!("{}[[{name}{alias}]]", if link.image { "!" } else { "" })
                }
                Some(target) => {
                    let rel = relative(parent_of(new).as_str(), &target);
                    format!(
                        "{}[{}](<{rel}>)",
                        if link.image { "!" } else { "" },
                        link.text
                    )
                }
                None => original.to_string(),
            });
            rest = &rest[link.end..];
        }
        out.push_str(rest);
        out
    }
}

struct Link<'a> {
    start: usize,
    end: usize,
    image: bool,
    text: &'a str,
    href: &'a str,
}

/// Siguiente `[texto](destino)` o `![alt](destino)` (paréntesis equilibrados).
fn next_link(s: &str) -> Option<Link<'_>> {
    let mut from = 0;
    while let Some(rel) = s[from..].find("](") {
        let mid = from + rel;
        let line_start = s[..mid].rfind('\n').map(|i| i + 1).unwrap_or(0);
        if let Some(open) = s[line_start..mid].rfind('[').map(|i| line_start + i) {
            let mut depth = 1;
            let mut end = None;
            for (i, c) in s[mid + 2..].char_indices() {
                match c {
                    '(' => depth += 1,
                    ')' => {
                        depth -= 1;
                        if depth == 0 {
                            end = Some(mid + 2 + i);
                            break;
                        }
                    }
                    '\n' => break,
                    _ => {}
                }
            }
            if let Some(close) = end {
                let image = open > 0 && s.as_bytes()[open - 1] == b'!';
                return Some(Link {
                    start: if image { open - 1 } else { open },
                    end: close + 1,
                    image,
                    text: &s[open + 1..mid],
                    href: &s[mid + 2..close],
                });
            }
        }
        from = mid + 2;
    }
    None
}

/// `# Título` de la primera línea con texto.
fn first_heading(text: &str) -> Option<String> {
    let line = text
        .trim_start_matches('\u{feff}')
        .lines()
        .find(|l| !l.trim().is_empty())?;
    let title = line.strip_prefix("# ")?.trim();
    (!title.is_empty()).then(|| title.to_string())
}

/// ¿Mismas letras y números (sin mayúsculas ni signos)? El nombre de archivo
/// de Notion puede venir recortado: basta con que el título empiece igual.
fn same_letters(file: &str, title: &str) -> bool {
    let key = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let (f, t) = (key(file), key(title));
    !f.is_empty() && t.starts_with(&f)
}

/// `carpeta/nombre`, o solo `nombre` en la raíz.
fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_string()
    } else {
        format!("{parent}/{name}")
    }
}

fn parent_of(path: &str) -> String {
    path.rfind('/')
        .map(|i| path[..i].to_string())
        .unwrap_or_default()
}

fn note_stem(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    split_ext(name).0.to_string()
}

/// `a/b/../c` → `a/c` (None si sale de la raíz).
fn normalize(path: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for p in path.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

/// Ruta relativa de `from_dir` a `to` (ambas relativas al vault).
fn relative(from_dir: &str, to: &str) -> String {
    let a: Vec<&str> = from_dir.split('/').filter(|s| !s.is_empty()).collect();
    let b: Vec<&str> = to.split('/').collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut out: Vec<&str> = vec![".."; a.len() - common];
    out.extend(&b[common..]);
    out.join("/")
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Fechas de Notion (`October 22, 2026`, `October 22, 2026 3:05 PM`,
/// `2026/10/22`) → `2026-10-22` / `2026-10-22T15:05`.
fn parse_date(raw: &str) -> Option<String> {
    const MONTHS: [&str; 12] = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ];
    let raw = raw.split(" → ").next()?.trim();
    if let Some((y, rest)) = raw.split_once('/') {
        let (m, d) = rest.split_once('/')?;
        if y.len() == 4 {
            return Some(format!(
                "{y}-{:0>2}-{:0>2}",
                m,
                d.get(..2.min(d.len()))?.trim()
            ));
        }
        return None;
    }
    let mut words = raw.split_whitespace();
    let month = words.next()?.to_lowercase();
    let m = MONTHS.iter().position(|x| *x == month)? + 1;
    let day: u32 = words.next()?.trim_end_matches(',').parse().ok()?;
    let year: u32 = words.next()?.parse().ok()?;
    let date = format!("{year}-{m:02}-{day:02}");
    let Some(time) = words.next() else {
        return Some(date);
    };
    let (h, min) = time.split_once(':')?;
    let mut h: u32 = h.parse().ok()?;
    let min: u32 = min.parse().ok()?;
    match words.next().map(|s| s.to_uppercase()).as_deref() {
        Some("PM") if h < 12 => h += 12,
        Some("AM") if h == 12 => h = 0,
        _ => {}
    }
    Some(format!("{date}T{h:02}:{min:02}"))
}

/// Primera fila de un CSV (RFC 4180: comillas y comas dentro de campos).
fn csv_header(csv: &str) -> Vec<String> {
    let csv = csv.trim_start_matches('\u{feff}');
    let mut fields = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut chars = csv.chars().peekable();
    while let Some(c) = chars.next() {
        match (c, quoted) {
            ('"', true) if chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            ('"', _) => quoted = !quoted,
            (',', false) => fields.push(std::mem::take(&mut cur)),
            ('\r', false) => {}
            ('\n', false) => break,
            _ => cur.push(c),
        }
    }
    fields.push(cur);
    fields.into_iter().map(|f| f.trim().to_string()).collect()
}

#[cfg(test)]
mod tests;
