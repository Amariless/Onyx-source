//! Enlaces dentro de las notas: `[[wikilinks]]`, `![[embeds]]`, `[texto](ruta)`
//! e `![imagen](ruta)`. El escáner devuelve rangos de bytes exactos para poder
//! reescribir solo la parte del destino (renombrados sin tocar nada más).
//! Se ignoran los bloques de código vallados y el código inline.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkKind {
    Wiki,
    WikiEmbed,
    Markdown,
    MarkdownImage,
}

impl LinkKind {
    pub fn is_wiki(self) -> bool {
        matches!(self, LinkKind::Wiki | LinkKind::WikiEmbed)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkRef {
    pub kind: LinkKind,
    /// Rango de bytes del destino (wikilink: solo la parte de archivo, sin
    /// `#sección` ni `|alias`; Markdown: la ruta sin `<>`).
    pub start: usize,
    pub end: usize,
    pub target: String,
    /// Destino Markdown escrito entre `<…>`.
    pub angle: bool,
}

/// Encuentra todos los enlaces de una nota.
pub fn scan_links(md: &str) -> Vec<LinkRef> {
    let mut out = Vec::new();
    let mut fence: Option<(u8, usize)> = None;
    let mut offset = 0;
    for line in md.split_inclusive('\n') {
        // un bloque de código dentro de una cita o un destacado: `> ````
        let mut body = line;
        while let Some(rest) = body.trim_start_matches(' ').strip_prefix('>') {
            body = rest.strip_prefix(' ').unwrap_or(rest);
        }
        let trimmed = body.trim_start_matches(' ');
        let indent = body.len() - trimmed.len();
        if indent <= 3 {
            if let Some(run) = fence_run(trimmed) {
                match fence {
                    None => {
                        fence = Some(run);
                        offset += line.len();
                        continue;
                    }
                    Some((ch, len))
                        if run.0 == ch && run.1 >= len && trimmed[run.1..].trim().is_empty() =>
                    {
                        fence = None;
                        offset += line.len();
                        continue;
                    }
                    _ => {}
                }
            }
        }
        if fence.is_none() {
            scan_line(line, offset, &mut out);
        }
        offset += line.len();
    }
    out
}

/// ¿Un `#` seguido de `next` es parte del nombre (y no el separador de un
/// título)? Lo es al final, ante un espacio, otro `#`, el `|` del alias, la
/// `/` de una ruta o un signo de puntuación: `[[C#]]`, `[[C# avanzado]]`,
/// `[[Unity C#/Tipos]]`, `[[C##Título]]`.
pub fn hash_in_name(next: Option<char>) -> bool {
    match next {
        None => true,
        Some(c) => matches!(c, '#' | '|' | '/' | '.' | ',' | ';' | ':' | ')') || c.is_whitespace(),
    }
}

/// Largo del nombre dentro de un wikilink (`Nota#Título|alias` → `Nota`).
pub fn wiki_file_len(inner: &str) -> usize {
    let mut it = inner.char_indices().peekable();
    while let Some((i, c)) = it.next() {
        if c == '|' {
            return i;
        }
        if c == '#' && !hash_in_name(it.peek().map(|&(_, n)| n)) {
            return i;
        }
    }
    inner.len()
}

fn fence_run(s: &str) -> Option<(u8, usize)> {
    let b = s.as_bytes();
    let ch = *b.first()?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let len = b.iter().take_while(|&&c| c == ch).count();
    (len >= 3).then_some((ch, len))
}

fn scan_line(line: &str, base: usize, out: &mut Vec<LinkRef>) {
    let b = line.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'`' => {
                // código inline: se salta hasta una secuencia igual de backticks
                let run = b[i..].iter().take_while(|&&c| c == b'`').count();
                let rest = &line[i + run..];
                let closing = "`".repeat(run);
                match find_exact_run(rest, &closing) {
                    Some(pos) => i += run + pos + run,
                    None => i += run,
                }
            }
            b'[' if b.get(i + 1) == Some(&b'[') => {
                let embed = i > 0 && b[i - 1] == b'!';
                let inner_start = i + 2;
                match line[inner_start..].find("]]") {
                    Some(len) if !line[inner_start..inner_start + len].contains('[') => {
                        let inner = &line[inner_start..inner_start + len];
                        let file_len = wiki_file_len(inner);
                        let file = &inner[..file_len];
                        let lead = file.len() - file.trim_start().len();
                        let target = file.trim();
                        if !target.is_empty() {
                            let start = base + inner_start + lead;
                            out.push(LinkRef {
                                kind: if embed {
                                    LinkKind::WikiEmbed
                                } else {
                                    LinkKind::Wiki
                                },
                                start,
                                end: start + target.len(),
                                target: target.to_string(),
                                angle: false,
                            });
                        }
                        i = inner_start + len + 2;
                    }
                    _ => i += 2,
                }
            }
            b']' if b.get(i + 1) == Some(&b'(') => {
                if let Some(open) = matching_open_bracket(b, i) {
                    let image = open > 0 && b[open - 1] == b'!';
                    if let Some((start, end, angle)) = destination(line, i + 2) {
                        out.push(LinkRef {
                            kind: if image {
                                LinkKind::MarkdownImage
                            } else {
                                LinkKind::Markdown
                            },
                            start: base + start,
                            end: base + end,
                            target: line[start..end].to_string(),
                            angle,
                        });
                        i = end;
                        continue;
                    }
                }
                i += 2;
            }
            _ => i += 1,
        }
    }
}

fn find_exact_run(hay: &str, run: &str) -> Option<usize> {
    let b = hay.as_bytes();
    let mut from = 0;
    while let Some(pos) = hay[from..].find(run) {
        let at = from + pos;
        let before = at > 0 && b[at - 1] == b'`';
        let after = b.get(at + run.len()) == Some(&b'`');
        if !before && !after {
            return Some(at);
        }
        from = at + 1;
    }
    None
}

fn matching_open_bracket(b: &[u8], close: usize) -> Option<usize> {
    let mut depth = 0usize;
    for j in (0..close).rev() {
        match b[j] {
            b']' if !escaped(b, j) => depth += 1,
            b'[' if !escaped(b, j) => {
                if depth == 0 {
                    return Some(j);
                }
                depth -= 1;
            }
            _ => {}
        }
    }
    None
}

fn escaped(b: &[u8], at: usize) -> bool {
    at > 0 && b[at - 1] == b'\\'
}

/// Destino de un enlace Markdown a partir de `(`+1. Devuelve (inicio, fin, angle).
fn destination(line: &str, from: usize) -> Option<(usize, usize, bool)> {
    let b = line.as_bytes();
    let mut i = from;
    while i < b.len() && b[i] == b' ' {
        i += 1;
    }
    if b.get(i) == Some(&b'<') {
        let start = i + 1;
        let len = line[start..].find(['>', '\n'])?;
        if b.get(start + len) != Some(&b'>') {
            return None;
        }
        return Some((start, start + len, true));
    }
    let start = i;
    let mut depth = 0i32;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 1,
            b'(' => depth += 1,
            b')' if depth == 0 => break,
            b')' => depth -= 1,
            b' ' | b'\t' | b'\n' | b'\r' => break,
            _ => {}
        }
        i += 1;
    }
    let end = i.min(b.len());
    (end > start).then_some((start, end, false))
}

/// Aplica reemplazos `(inicio, fin, texto)` no solapados.
pub fn apply_edits(md: &str, mut edits: Vec<(usize, usize, String)>) -> String {
    edits.sort_by_key(|e| e.0);
    let mut out = String::with_capacity(md.len());
    let mut last = 0;
    for (start, end, text) in edits {
        if start < last {
            continue;
        }
        out.push_str(&md[last..start]);
        out.push_str(&text);
        last = end;
    }
    out.push_str(&md[last..]);
    out
}

// ── resolución ──────────────────────────────────────────────────────────────

/// Resuelve un wikilink como Obsidian: ruta exacta si la hay; si no, por
/// nombre de archivo (las notas sin `.md`), prefiriendo la misma carpeta y
/// luego la ruta más corta. Para muchos enlaces con la misma lista de
/// archivos, mejor [`WikiIndex`] (esto lo crea cada vez).
pub fn resolve_wiki(from: &str, target: &str, files: &[String]) -> Option<String> {
    WikiIndex::new(files).resolve(from, target)
}

/// Los archivos del vault indexados por ruta y por nombre (sin distinguir
/// mayúsculas), para resolver miles de wikilinks sin recorrer la lista
/// entera en cada uno (con 3000 notas, abrir el grafo tardaba segundos).
pub struct WikiIndex<'a> {
    /// ruta en minúsculas → el primer archivo con esa ruta
    by_path: std::collections::HashMap<String, &'a String>,
    /// nombre en minúsculas → archivos con ese nombre, en el orden de la lista
    by_name: std::collections::HashMap<String, Vec<&'a String>>,
}

impl<'a> WikiIndex<'a> {
    pub fn new(files: &'a [String]) -> Self {
        let mut by_path = std::collections::HashMap::with_capacity(files.len());
        let mut by_name: std::collections::HashMap<String, Vec<&'a String>> =
            std::collections::HashMap::with_capacity(files.len());
        for f in files {
            by_path.entry(f.to_lowercase()).or_insert(f);
            by_name
                .entry(base_name(f).to_lowercase())
                .or_default()
                .push(f);
        }
        Self { by_path, by_name }
    }

    pub fn resolve(&self, from: &str, target: &str) -> Option<String> {
        // `[[/Nota]]`: desde la raíz del vault, sin mirar la carpeta de la nota
        let absolute = target.trim().starts_with('/');
        let target = target.trim().trim_start_matches('/');
        let found = |target: &str| {
            if target.to_ascii_lowercase().ends_with(".md") {
                return self.resolve_name(from, target, absolute);
            }
            // «S.O.L.I.D» parece tener extensión, pero es la nota `S.O.L.I.D.md`
            let has_ext = file_ext(target).is_some_and(|e| !e.eq_ignore_ascii_case("md"));
            has_ext
                .then(|| self.resolve_name(from, target, absolute))
                .flatten()
                .or_else(|| self.resolve_name(from, &format!("{target}.md"), absolute))
        };
        if let Some(hit) = found(target) {
            return Some(hit);
        }
        // ruta que ya no existe (la página se movió por fuera de Onyx): se prueba
        // quitando carpetas del principio, `A/B/Nota` → `B/Nota` → `Nota`
        let mut rest = target;
        while let Some((_, tail)) = rest.split_once('/') {
            rest = tail;
            if let Some(hit) = found(rest) {
                return Some(hit);
            }
        }
        None
    }

    fn resolve_name(&self, from: &str, wanted: &str, absolute: bool) -> Option<String> {
        let lower = wanted.to_lowercase();
        // 1. relativo a la carpeta de la nota, 2. desde la raíz, 3. por nombre
        let from_dir = dir_of(from);
        if !from_dir.is_empty() && !absolute {
            let local = format!("{}/{lower}", from_dir.to_lowercase());
            if let Some(found) = self.by_path.get(&local) {
                return Some((*found).clone());
            }
        }
        if let Some(exact) = self.by_path.get(&lower) {
            return Some((*exact).clone());
        }
        let same_name = self.by_name.get(base_name(&lower))?.iter().copied();
        if wanted.contains('/') {
            // ruta parcial: coincide por sufijo de carpeta
            let suffix = format!("/{lower}");
            return shortest(
                same_name.filter(|f| f.to_lowercase().ends_with(&suffix)),
                from,
            );
        }
        shortest(same_name, from)
    }
}

fn shortest<'a>(candidates: impl Iterator<Item = &'a String>, from: &str) -> Option<String> {
    let from_dir = dir_of(from);
    let mut all: Vec<&String> = candidates.collect();
    all.sort_by_key(|f| (dir_of(f) != from_dir, f.matches('/').count(), f.len()));
    all.first().map(|f| (*f).clone())
}

/// Resuelve el destino de un enlace Markdown escrito en `from`. Primero
/// relativo a la nota; si no existe, relativo a la raíz (rutas antiguas).
pub fn resolve_markdown(from: &str, dest: &str, exists: impl Fn(&str) -> bool) -> Option<String> {
    if is_external(dest) {
        return None;
    }
    let clean = dest.split(['#', '?']).next().unwrap_or("");
    let decoded = percent_decode(clean);
    if decoded.is_empty() {
        return None;
    }
    let base = if decoded.starts_with('/') {
        ""
    } else {
        dir_of(from)
    };
    let relative = join_normalized(base, &decoded);
    if let Some(p) = &relative {
        if exists(p) {
            return Some(p.clone());
        }
    }
    let rooted = join_normalized("", &decoded);
    match rooted {
        Some(p) if exists(&p) => Some(p),
        _ => relative,
    }
}

fn is_external(dest: &str) -> bool {
    let scheme = dest.split(':').next().unwrap_or("");
    dest.contains(':')
        && !scheme.is_empty()
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
        || dest.starts_with('#')
}

/// Destino Markdown para `target` desde la nota `from`, en el estilo original.
pub fn markdown_dest(from: &str, target: &str, original: &LinkRef) -> String {
    // el fragmento (`#sección`, el recorte `#xywh=…` de una imagen) se conserva
    let frag = original
        .target
        .find('#')
        .map_or("", |i| &original.target[i..]);
    format!("{}{frag}", markdown_path(from, target, original))
}

fn markdown_path(from: &str, target: &str, original: &LinkRef) -> String {
    let rel = relative_to(from, target);
    // un `#` del nombre se leería como fragmento: siempre escapado
    if original.angle && !rel.contains('#') {
        rel
    } else if original.target.contains('%') || rel.contains([' ', '(', ')', '#']) {
        rel.replace('%', "%25")
            .replace(' ', "%20")
            .replace('(', "%28")
            .replace(')', "%29")
            .replace('#', "%23")
    } else {
        rel
    }
}

/// Texto del wikilink para `target`, conservando el estilo del original
/// (nombre corto o ruta, con o sin `.md`).
pub fn wiki_target(target: &str, original: &LinkRef) -> String {
    let keep_md = original.target.to_ascii_lowercase().ends_with(".md");
    let shown = if original.target.contains('/') {
        target.to_string()
    } else {
        base_name(target).to_string()
    };
    if target.to_ascii_lowercase().ends_with(".md") && !keep_md {
        shown[..shown.len() - 3].to_string()
    } else {
        shown
    }
}

// ── rutas ───────────────────────────────────────────────────────────────────

pub fn dir_of(path: &str) -> &str {
    path.rfind('/').map(|i| &path[..i]).unwrap_or("")
}

pub fn base_name(path: &str) -> &str {
    path.rfind('/').map(|i| &path[i + 1..]).unwrap_or(path)
}

pub fn file_ext(path: &str) -> Option<&str> {
    let name = base_name(path);
    name.rfind('.').filter(|&i| i > 0).map(|i| &name[i + 1..])
}

/// Une `base` + `rel` resolviendo `.` y `..`. `None` si escapa del vault.
pub fn join_normalized(base: &str, rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = base.split('/').filter(|s| !s.is_empty()).collect();
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

/// Ruta relativa desde la carpeta de `from` (una nota) hasta `target`.
pub fn relative_to(from: &str, target: &str) -> String {
    let from: Vec<&str> = dir_of(from).split('/').filter(|s| !s.is_empty()).collect();
    let to: Vec<&str> = target.split('/').filter(|s| !s.is_empty()).collect();
    let mut common = 0;
    while common < from.len() && common + 1 < to.len() && from[common] == to[common] {
        common += 1;
    }
    let mut parts: Vec<&str> = from[common..].iter().map(|_| "..").collect();
    parts.extend(&to[common..]);
    parts.join("/")
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

fn hex(c: u8) -> Option<u8> {
    (c as char).to_digit(16).map(|d| d as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn targets(md: &str) -> Vec<(LinkKind, String)> {
        scan_links(md)
            .into_iter()
            .map(|l| (l.kind, l.target))
            .collect()
    }

    #[test]
    fn encuentra_todos_los_tipos() {
        let md = "Ver [[Nota#parte|alias]] y ![[foto.png|300]].\n[web](https://x.com) ![img](<../a b.png>) [n](otra%20nota.md \"t\")\n";
        assert_eq!(
            targets(md),
            vec![
                (LinkKind::Wiki, "Nota".into()),
                (LinkKind::WikiEmbed, "foto.png".into()),
                (LinkKind::Markdown, "https://x.com".into()),
                (LinkKind::MarkdownImage, "../a b.png".into()),
                (LinkKind::Markdown, "otra%20nota.md".into()),
            ]
        );
    }

    #[test]
    fn rangos_exactos() {
        let md = "a [[ Nota |x]] b ![](<r a.png>)";
        for l in scan_links(md) {
            assert_eq!(&md[l.start..l.end], l.target);
        }
    }

    #[test]
    fn ignora_codigo() {
        let md =
            "```\n[[no]]\n```\n`[[tampoco]]` y ``[x](y)`` pero [[sí]]\n~~~md\n![](z.png)\n~~~\n";
        assert_eq!(targets(md), vec![(LinkKind::Wiki, "sí".into())]);
    }

    #[test]
    fn autoenlace_de_seccion_se_ignora() {
        assert!(targets("[[#Sección]]").is_empty());
    }

    #[test]
    fn resuelve_wikilinks_como_obsidian() {
        let files: Vec<String> = [
            "Nota.md",
            "a/Nota.md",
            "a/b/Otra.md",
            "_onyx/assets/images/foto.png",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(resolve_wiki("x.md", "Nota", &files), Some("Nota.md".into()));
        assert_eq!(
            resolve_wiki("a/y.md", "Nota", &files),
            Some("a/Nota.md".into()),
            "misma carpeta primero"
        );
        assert_eq!(
            resolve_wiki("x.md", "otra", &files),
            Some("a/b/Otra.md".into()),
            "sin distinguir mayúsculas"
        );
        assert_eq!(
            resolve_wiki("x.md", "b/Otra", &files),
            Some("a/b/Otra.md".into()),
            "ruta parcial"
        );
        assert_eq!(
            resolve_wiki("x.md", "foto.png", &files),
            Some("_onyx/assets/images/foto.png".into())
        );
        assert_eq!(resolve_wiki("x.md", "No existe", &files), None);
    }

    #[test]
    fn resuelve_markdown_relativo_y_antiguo() {
        let exists = |p: &str| p == "_onyx/assets/images/a b.png";
        assert_eq!(
            resolve_markdown("sub/n.md", "../_onyx/assets/images/a%20b.png", exists),
            Some("_onyx/assets/images/a b.png".into())
        );
        // formato antiguo: ruta desde la raíz escrita en una subcarpeta
        assert_eq!(
            resolve_markdown("sub/n.md", "_onyx/assets/images/a b.png", exists),
            Some("_onyx/assets/images/a b.png".into())
        );
        assert_eq!(
            resolve_markdown("n.md", "https://x.com/a.png", exists),
            None
        );
    }

    #[test]
    fn rutas_relativas() {
        assert_eq!(relative_to("sub/n.md", "_onyx/a.png"), "../_onyx/a.png");
        assert_eq!(relative_to("n.md", "_onyx/a.png"), "_onyx/a.png");
        assert_eq!(relative_to("a/b/n.md", "a/c.png"), "../c.png");
        assert_eq!(join_normalized("a", "../../x"), None);
    }

    #[test]
    fn apply_edits_reemplaza_rangos() {
        let md = "[[Vieja]] y [[Vieja|alias]]";
        let edits = scan_links(md)
            .into_iter()
            .map(|l| (l.start, l.end, "Nueva".to_string()))
            .collect();
        assert_eq!(apply_edits(md, edits), "[[Nueva]] y [[Nueva|alias]]");
    }

    #[test]
    fn percent_decode_utf8() {
        assert_eq!(percent_decode("a%20b%C3%B1"), "a bñ");
        assert_eq!(percent_decode("100%"), "100%");
    }

    #[test]
    fn el_fragmento_se_conserva_al_reescribir() {
        // el recorte de una imagen (`#xywh=…`) sobrevive a mover la imagen
        let md = "![foto|300](img/foto.png#xywh=percent:10,5,80,90)";
        let link = &scan_links(md)[0];
        assert_eq!(
            &md[link.start..link.end],
            "img/foto.png#xywh=percent:10,5,80,90"
        );
        assert_eq!(
            markdown_dest("Nota.md", "Adjuntos/foto.png", link),
            "Adjuntos/foto.png#xywh=percent:10,5,80,90"
        );
    }

    #[test]
    fn almohadilla_en_el_nombre() {
        assert_eq!(wiki_file_len("Unity C#"), "Unity C#".len());
        assert_eq!(wiki_file_len("Unity C##Variables"), "Unity C#".len());
        assert_eq!(wiki_file_len("C# avanzado#Intro|x"), "C# avanzado".len());
        assert_eq!(wiki_file_len("Nota#Título"), 4);
        assert_eq!(wiki_file_len("C#|alias"), 2);
        let refs = scan_links("Ver [[Programación con Unity C#]] y [[Unity C##Variables|vars]].");
        let targets: Vec<&str> = refs.iter().map(|r| r.target.as_str()).collect();
        assert_eq!(targets, vec!["Programación con Unity C#", "Unity C#"]);
        let files = vec!["Notas/S.O.L.I.D.md".to_string(), "Unity C#.md".to_string()];
        assert_eq!(
            resolve_wiki("a.md", "S.O.L.I.D", &files).as_deref(),
            Some("Notas/S.O.L.I.D.md")
        );
        assert_eq!(
            resolve_wiki("a.md", "Unity C#", &files).as_deref(),
            Some("Unity C#.md")
        );
        // `#` ante la `/` de una ruta: parte del nombre de la carpeta
        assert_eq!(
            wiki_file_len("Prog/Unity C#/Tipos|Tipos"),
            "Prog/Unity C#/Tipos".len()
        );
        let files = vec![
            "Unity C#/Tipos de datos.md".to_string(),
            "Otra/Tipos de datos.md".to_string(),
        ];
        // código dentro de un destacado: no son enlaces
        assert!(scan_links("> [!note]\n> ```lua\n> --[[ x]]\n> ```\n").is_empty());
        // la página se movió fuera de `Prog/`: se encuentra quitando carpetas
        assert_eq!(
            resolve_wiki("a.md", "Prog/Unity C#/Tipos de datos", &files).as_deref(),
            Some("Unity C#/Tipos de datos.md")
        );
    }
}
