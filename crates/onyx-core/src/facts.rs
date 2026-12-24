//! Hechos de una nota para el índice: enlaces (con su línea y contexto),
//! etiquetas (`#tag` y `tags:` del frontmatter) y tareas en el formato del
//! plugin Tasks de Obsidian (`- [ ] … 📅 2026-10-30 ⏫ 🔁 every week`).
//!
//! Todo se extrae del texto tal cual está en disco: el índice es caché y se
//! reconstruye siempre desde los archivos.

use crate::links::{base_name, percent_decode, scan_links, LinkKind};
use crate::text::plain_text;
use serde::Serialize;
use ts_rs::TS;

/// Un enlace saliente de la nota.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FactLink {
    /// wiki | embed | md | image
    pub kind: &'static str,
    /// Destino tal cual (wikilink: sin `#sección` ni `|alias`)
    pub target: String,
    /// Clave de búsqueda: nombre del archivo en minúsculas, sin `.md`
    pub key: String,
    /// Línea (0 = primera línea del cuerpo)
    pub line: u32,
    /// Texto legible de la línea, para mostrar el contexto del enlace
    pub context: String,
}

/// Una tarea (`- [ ] …`) con los metadatos del formato Tasks.
#[derive(Serialize, Clone, Debug, PartialEq, Eq, Default, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct TaskInfo {
    /// Nota que contiene la tarea (se rellena al listar)
    pub path: String,
    /// Línea dentro del cuerpo de la nota (0 = primera)
    pub line: u32,
    /// Carácter entre corchetes: ' ', 'x', '/', '-'…
    pub status: String,
    pub done: bool,
    /// Descripción sin metadatos, en texto legible
    pub text: String,
    /// La línea completa tal cual (para comprobar que no cambió al editarla)
    pub raw: String,
    pub due: Option<String>,
    pub scheduled: Option<String>,
    pub start: Option<String>,
    pub created: Option<String>,
    pub done_date: Option<String>,
    pub cancelled_date: Option<String>,
    /// highest | high | medium | low | lowest
    pub priority: Option<String>,
    /// Texto de la recurrencia (`every week`)
    pub recurrence: Option<String>,
}

/// Un campo en línea de Dataview: `clave:: valor`, `[clave:: valor]` o `(clave:: valor)`.
#[derive(Serialize, Clone, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct InlineField {
    pub key: String,
    pub value: String,
    pub line: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NoteFacts {
    pub links: Vec<FactLink>,
    /// Etiquetas sin `#`, sin duplicados (insensible a mayúsculas), en orden
    pub tags: Vec<String>,
    pub tasks: Vec<TaskInfo>,
    /// Campos en línea de Dataview, en orden
    pub fields: Vec<InlineField>,
    /// Propiedades del frontmatter (para las consultas)
    pub frontmatter: serde_json::Value,
}

/// Extrae los hechos de una nota. `body` es el cuerpo (sin frontmatter) y
/// `frontmatter` sus propiedades ya analizadas.
pub fn extract(body: &str, frontmatter: &serde_json::Value) -> NoteFacts {
    let mut facts = NoteFacts::default();
    let lines: Vec<&str> = body.split('\n').collect();
    let mut line_starts = Vec::with_capacity(lines.len());
    let mut offset = 0;
    for l in &lines {
        line_starts.push(offset);
        offset += l.len() + 1;
    }
    let line_of = |pos: usize| match line_starts.binary_search(&pos) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };

    for link in scan_links(body) {
        let target = link.target.trim();
        if target.is_empty() || is_external(target) {
            continue;
        }
        let line = line_of(link.start);
        facts.links.push(FactLink {
            kind: match link.kind {
                LinkKind::Wiki => "wiki",
                LinkKind::WikiEmbed => "embed",
                LinkKind::Markdown => "md",
                LinkKind::MarkdownImage => "image",
            },
            key: link_key(target, link.kind.is_wiki()),
            target: target.to_string(),
            line: line as u32,
            context: context_of(lines[line]),
        });
    }

    let mut tags: Vec<String> = Vec::new();
    let mut add_tag = |tag: &str| {
        let tag = tag.trim().trim_start_matches('#');
        if is_valid_tag(tag) && !tags.iter().any(|t| t.to_lowercase() == tag.to_lowercase()) {
            tags.push(tag.to_string());
        }
    };
    for key in ["tags", "tag"] {
        match frontmatter.get(key) {
            Some(serde_json::Value::String(s)) => {
                for t in s.split([',', ' ']) {
                    add_tag(t);
                }
            }
            Some(serde_json::Value::Array(items)) => {
                for item in items {
                    if let Some(s) = item.as_str() {
                        add_tag(s);
                    }
                }
            }
            _ => {}
        }
    }

    for (i, line) in prose_lines(&lines) {
        for (start, end) in prose_segments(line) {
            for tag in tags_in(&line[start..end], start, line) {
                add_tag(tag);
            }
        }
        if let Some(mut task) = parse_task(line) {
            task.line = i as u32;
            facts.tasks.push(task);
        }
        for (key, value) in inline_fields(line) {
            facts.fields.push(InlineField {
                key,
                value,
                line: i as u32,
            });
        }
    }
    facts.tags = tags;
    facts.frontmatter = frontmatter.clone();
    facts
}

// ── campos en línea (Dataview) ─────────────────────────────────────────────

/// Clave válida de un campo: sin corchetes, paréntesis ni código; se quita el
/// formato (`**Clave**:: valor`).
fn field_key(raw: &str) -> Option<String> {
    let key = raw.trim().trim_matches(['*', '_', '~']).trim();
    let ok = !key.is_empty()
        && key.chars().count() <= 100
        && !key.contains(['[', ']', '(', ')', '`', ':', '>', '#'])
        && !key.starts_with("http");
    ok.then(|| key.to_string())
}

/// Campos de una línea de prosa. Los de corchetes (`[clave:: valor]`) pueden
/// ir en cualquier parte; si no hay, la línea entera puede ser `clave:: valor`
/// (también dentro de una viñeta, una tarea o una cita).
pub fn inline_fields(line: &str) -> Vec<(String, String)> {
    // el código inline no cuenta: se tapa con espacios conservando posiciones
    let mut masked: Vec<u8> = line.as_bytes().to_vec();
    let mut i = 0;
    while i < masked.len() {
        if masked[i] == b'`' {
            let run = masked[i..].iter().take_while(|&&c| c == b'`').count();
            let closing = "`".repeat(run);
            if let Some(p) = line[i + run..].find(&closing) {
                let end = i + run + p + run;
                masked[i..end].fill(b' ');
                i = end;
                continue;
            }
        }
        i += 1;
    }
    let text = String::from_utf8_lossy(&masked).into_owned();
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let (open, close) = match bytes[i] {
            b'[' if bytes.get(i + 1) != Some(&b'[') => (b'[', b']'),
            b'(' => (b'(', b')'),
            _ => {
                i += 1;
                continue;
            }
        };
        let Some(sep) = text[i + 1..].find("::").map(|p| i + 1 + p) else {
            break;
        };
        let Some(key) = field_key(&text[i + 1..sep]) else {
            i += 1;
            continue;
        };
        // el valor termina en el cierre que equilibra (admite `[[enlaces]]`)
        let mut depth = 1;
        let mut j = sep + 2;
        while j < bytes.len() {
            if bytes[j] == open {
                depth += 1;
            } else if bytes[j] == close {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            j += 1;
        }
        if j >= bytes.len() {
            i += 1;
            continue;
        }
        out.push((key, line[sep + 2..j].trim().to_string()));
        i = j + 1;
    }
    if !out.is_empty() {
        return out;
    }
    let body = line.trim_start_matches([' ', '\t', '>']);
    let body = match task_parts(body) {
        Some((_, _, rest)) => rest,
        None => body
            .strip_prefix(['-', '*', '+'])
            .filter(|r| r.starts_with(' '))
            .unwrap_or(body),
    };
    if let Some(sep) = body.find("::") {
        if let Some(key) = field_key(&body[..sep]) {
            if !body[..sep].contains("://") {
                out.push((key, body[sep + 2..].trim().to_string()));
            }
        }
    }
    out
}

/// Clave con la que se buscan los enlaces que pueden apuntar a un archivo.
pub fn link_key(target: &str, wiki: bool) -> String {
    let file = if wiki {
        target.to_string()
    } else {
        let t = target.split(['#', '?']).next().unwrap_or(target);
        percent_decode(t)
    };
    let name = base_name(file.trim_end_matches('/'));
    let lower = name.to_lowercase();
    lower.strip_suffix(".md").unwrap_or(&lower).to_string()
}

/// Clave de un archivo del vault (la misma que `link_key` de un enlace a él).
pub fn path_key(path: &str) -> String {
    link_key(path, true)
}

fn is_external(target: &str) -> bool {
    target.starts_with('#')
        || target.contains("://")
        || target.starts_with("mailto:")
        || target.starts_with("data:")
}

fn context_of(line: &str) -> String {
    let text = plain_text(line);
    let text = text.trim();
    if text.chars().count() > 240 {
        let cut: String = text.chars().take(240).collect();
        format!("{cut}…")
    } else {
        text.to_string()
    }
}

/// Líneas que son prosa: fuera de bloques de código, de `$$` y de `%%…%%`.
pub fn prose_lines<'a>(lines: &[&'a str]) -> Vec<(usize, &'a str)> {
    let mut out = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let mut comment = false;
    let mut math = false;
    for (i, &line) in lines.iter().enumerate() {
        let t = line.trim_start_matches([' ', '>']).trim_start();
        if let Some((ch, len)) = fence {
            let run = t.chars().take_while(|&c| c == ch).count();
            if run >= len && t[run * ch.len_utf8()..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if comment {
            if line.matches("%%").count() % 2 == 1 {
                comment = false;
            }
            continue;
        }
        if t.trim_end() == "$$" {
            math = !math;
            continue;
        }
        if math {
            continue;
        }
        let first = t.chars().next();
        if let Some(ch @ ('`' | '~')) = first {
            let run = t.chars().take_while(|&c| c == ch).count();
            if run >= 3 {
                fence = Some((ch, run));
                continue;
            }
        }
        if line.matches("%%").count() % 2 == 1 {
            // comentario de varios bloques: lo anterior al `%%` sí es prosa
            comment = true;
            let before = &line[..line.find("%%").unwrap_or(0)];
            if !before.trim().is_empty() {
                out.push((i, before));
            }
            continue;
        }
        out.push((i, line));
    }
    out
}

/// Rangos de una línea que son texto corriente: fuera de código inline,
/// enlaces (`[[…]]`, `[…](…)`), comentarios `%%…%%`, HTML y URLs.
pub fn prose_segments(line: &str) -> Vec<(usize, usize)> {
    let b = line.as_bytes();
    let mut out = Vec::new();
    let mut seg = 0;
    let mut i = 0;
    let cut = |out: &mut Vec<(usize, usize)>, from: usize, to: usize| {
        if to > from {
            out.push((from, to));
        }
    };
    while i < b.len() {
        let skip_to = match b[i] {
            b'`' => {
                let run = b[i..].iter().take_while(|&&c| c == b'`').count();
                let closing = "`".repeat(run);
                line[i + run..].find(&closing).map(|p| i + run + p + run)
            }
            b'[' if b.get(i + 1) == Some(&b'[') => line[i..].find("]]").map(|p| i + p + 2),
            b'[' => {
                // [texto](destino): todo el enlace queda fuera
                match line[i..].find("](") {
                    Some(p) => line[i + p..].find(')').map(|q| i + p + q + 1),
                    None => None,
                }
            }
            b'%' if b.get(i + 1) == Some(&b'%') => line[i + 2..].find("%%").map(|p| i + 2 + p + 2),
            b'<' if b
                .get(i + 1)
                .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'/') =>
            {
                line[i..].find('>').map(|p| i + p + 1)
            }
            b'h' if line[i..].starts_with("http://") || line[i..].starts_with("https://") => Some(
                line[i..]
                    .find(char::is_whitespace)
                    .map_or(b.len(), |p| i + p),
            ),
            _ => None,
        };
        match skip_to {
            Some(end) if end > i => {
                cut(&mut out, seg, i);
                i = end;
                seg = end;
            }
            _ => {
                i += 1;
                while i < b.len() && !line.is_char_boundary(i) {
                    i += 1;
                }
            }
        }
    }
    cut(&mut out, seg, b.len());
    out
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '/' | '-')
}

fn is_valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.chars().all(is_tag_char)
        && tag.chars().any(|c| !c.is_ascii_digit())
        && !tag.starts_with('/')
}

/// `#etiquetas` de un segmento de prosa (`base` = inicio del segmento en `line`).
fn tags_in<'a>(seg: &'a str, base: usize, line: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    for (at, _) in seg.match_indices('#') {
        let before = if at == 0 {
            line[..base].chars().next_back()
        } else {
            seg[..at].chars().next_back()
        };
        if before.is_some_and(|c| !c.is_whitespace() && c != '(') {
            continue;
        }
        let rest = &seg[at + 1..];
        let len: usize = rest
            .chars()
            .take_while(|&c| is_tag_char(c))
            .map(char::len_utf8)
            .sum();
        let tag = rest[..len].trim_end_matches('/');
        if is_valid_tag(tag) {
            out.push(tag);
        }
    }
    out
}

/// Una aparición del título de otra nota escrita como texto, sin enlace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mention {
    /// Rango de bytes dentro del cuerpo
    pub start: usize,
    pub end: usize,
    pub line: u32,
    pub context: String,
}

/// Apariciones de `name` como palabra completa (sin distinguir mayúsculas ni
/// acentos de caja) en la prosa de `body`: fuera de código, enlaces y comentarios.
pub fn find_mentions(body: &str, name: &str) -> Vec<Mention> {
    let needle: Vec<char> = name.trim().chars().flat_map(char::to_lowercase).collect();
    if needle.is_empty() {
        return Vec::new();
    }
    let lines: Vec<&str> = body.split('\n').collect();
    let mut starts = Vec::with_capacity(lines.len());
    let mut offset = 0;
    for l in &lines {
        starts.push(offset);
        offset += l.len() + 1;
    }
    let mut out = Vec::new();
    for (i, line) in prose_lines(&lines) {
        let base = starts[i] + (line.as_ptr() as usize - lines[i].as_ptr() as usize);
        for (s, e) in prose_segments(line) {
            let seg = &line[s..e];
            for (at, len) in match_ci(seg, &needle) {
                let before = seg[..at]
                    .chars()
                    .next_back()
                    .or_else(|| line[..s].chars().next_back());
                let after = seg[at + len..]
                    .chars()
                    .next()
                    .or_else(|| line[e..].chars().next());
                if before.is_some_and(char::is_alphanumeric)
                    || after.is_some_and(char::is_alphanumeric)
                {
                    continue;
                }
                out.push(Mention {
                    start: base + s + at,
                    end: base + s + at + len,
                    line: i as u32,
                    context: context_of(lines[i]),
                });
            }
        }
    }
    out
}

/// Coincidencias de `needle` (ya en minúsculas) en `hay`: (inicio, largo) en bytes.
fn match_ci(hay: &str, needle: &[char]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let idx: Vec<(usize, char)> = hay.char_indices().collect();
    let mut k = 0;
    while k < idx.len() {
        let mut j = k;
        let mut n = 0;
        while n < needle.len() && j < idx.len() {
            let mut lower = idx[j].1.to_lowercase();
            let mut ok = true;
            for c in lower.by_ref() {
                if needle.get(n) != Some(&c) {
                    ok = false;
                    break;
                }
                n += 1;
            }
            if !ok {
                break;
            }
            j += 1;
        }
        if n == needle.len() {
            let end = idx.get(j).map_or(hay.len(), |&(a, _)| a);
            out.push((idx[k].0, end - idx[k].0));
            k = j.max(k + 1);
        } else {
            k += 1;
        }
    }
    out
}

// ── tareas (formato Tasks) ─────────────────────────────────────────────────

const PRIORITIES: &[(char, &str)] = &[
    ('🔺', "highest"),
    ('⏫', "high"),
    ('🔼', "medium"),
    ('🔽', "low"),
    ('⏬', "lowest"),
];

/// Emojis de fecha del formato Tasks y el campo que rellenan.
const DATES: &[(char, &str)] = &[
    ('📅', "due"),
    ('📆', "due"),
    ('🗓', "due"),
    ('⏳', "scheduled"),
    ('⌛', "scheduled"),
    ('🛫', "start"),
    ('➕', "created"),
    ('✅', "done"),
    ('❌', "cancelled"),
];

/// Otros signos del formato (se quitan de la descripción).
const OTHER: &[char] = &['🔁', '🆔', '⛔', '🏁'];

/// Prefijo de tarea de una línea: (cita/sangría + viñeta, estado, resto).
pub fn task_parts(line: &str) -> Option<(&str, char, &str)> {
    let lead = line.len() - line.trim_start_matches([' ', '\t', '>']).len();
    let rest = &line[lead..];
    let after_bullet = if let Some(r) = rest.strip_prefix(['-', '*', '+']) {
        r
    } else {
        let digits = rest.chars().take_while(char::is_ascii_digit).count();
        if digits == 0 || digits > 9 {
            return None;
        }
        rest[digits..].strip_prefix(['.', ')'])?
    };
    let after_space = after_bullet.strip_prefix([' ', '\t'])?;
    let mut chars = after_space.strip_prefix('[')?.chars();
    let status = chars.next()?;
    let tail = chars.as_str().strip_prefix(']')?;
    if !(tail.is_empty() || tail.starts_with([' ', '\t', '\r'])) {
        return None;
    }
    let prefix_len = line.len() - tail.len();
    Some((&line[..prefix_len], status, tail))
}

/// Analiza una línea de tarea; `None` si no es una tarea.
pub fn parse_task(line: &str) -> Option<TaskInfo> {
    let (_, status, tail) = task_parts(line)?;
    let mut task = TaskInfo {
        status: status.to_string(),
        done: matches!(status, 'x' | 'X'),
        raw: line.trim_end_matches('\r').to_string(),
        ..Default::default()
    };
    let text = tail.trim_end_matches('\r');
    // la descripción se queda con todo lo que no es metadato
    let mut desc = String::with_capacity(text.len());
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut k = 0;
    while k < chars.len() {
        let (at, c) = chars[k];
        let next_at = |k: usize| chars.get(k).map_or(text.len(), |&(a, _)| a);
        if let Some(&(_, field)) = DATES.iter().find(|(e, _)| *e == c) {
            let mut j = k + 1;
            while chars
                .get(j)
                .is_some_and(|&(_, c)| c == '\u{fe0f}' || c == ' ')
            {
                j += 1;
            }
            let from = next_at(j);
            let date = text.get(from..from + 10).filter(|d| is_date(d));
            if let Some(date) = date {
                let value = Some(date.to_string());
                match field {
                    "due" => task.due = value,
                    "scheduled" => task.scheduled = value,
                    "start" => task.start = value,
                    "created" => task.created = value,
                    "done" => task.done_date = value,
                    _ => task.cancelled_date = value,
                }
                while chars.get(j).is_some_and(|&(a, _)| a < from + 10) {
                    j += 1;
                }
                k = j;
                continue;
            }
        }
        if let Some(&(_, p)) = PRIORITIES.iter().find(|(e, _)| *e == c) {
            task.priority = Some(p.to_string());
            k += 1;
            continue;
        }
        if c == '🔁' {
            // la recurrencia llega hasta el siguiente signo del formato
            let mut j = k + 1;
            while j < chars.len() && !is_signifier(chars[j].1) {
                j += 1;
            }
            let rule = text[next_at(k + 1)..next_at(j)]
                .trim()
                .trim_start_matches('\u{fe0f}')
                .trim();
            if !rule.is_empty() {
                task.recurrence = Some(rule.to_string());
            }
            k = j;
            continue;
        }
        if OTHER.contains(&c) {
            // 🆔 abc, ⛔ abc,def, 🏁 delete: signo + una palabra
            let mut j = k + 1;
            while chars
                .get(j)
                .is_some_and(|&(_, c)| c == ' ' || c == '\u{fe0f}')
            {
                j += 1;
            }
            while chars.get(j).is_some_and(|&(_, c)| !c.is_whitespace()) {
                j += 1;
            }
            k = j;
            continue;
        }
        desc.push_str(&text[at..next_at(k + 1)]);
        k += 1;
    }
    // identificador de bloque al final (`^abc123`)
    let desc = desc.trim();
    let desc = match desc.rsplit_once(' ') {
        Some((head, id)) if id.starts_with('^') && id.len() > 1 => head,
        _ if desc.starts_with('^') && !desc.contains(' ') => "",
        _ => desc,
    };
    let collapsed = desc.split_whitespace().collect::<Vec<_>>().join(" ");
    task.text = plain_text(&collapsed).trim().to_string();
    Some(task)
}

fn is_signifier(c: char) -> bool {
    DATES.iter().any(|(e, _)| *e == c)
        || PRIORITIES.iter().any(|(e, _)| *e == c)
        || OTHER.contains(&c)
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn facts(md: &str) -> NoteFacts {
        extract(md, &json!({}))
    }

    #[test]
    fn enlaces_con_linea_y_contexto() {
        let f = facts("# Título\n\nVer [[Otra nota|la otra]] y ![](<../_onyx/assets/images/Foto%20x.png>).\n\n[web](https://x.com) [ancla](#sec)\n");
        assert_eq!(f.links.len(), 2, "externos y anclas no cuentan");
        assert_eq!(f.links[0].kind, "wiki");
        assert_eq!(f.links[0].key, "otra nota");
        assert_eq!(f.links[0].line, 2);
        assert_eq!(f.links[0].context, "Ver la otra y .");
        assert_eq!(f.links[1].kind, "image");
        assert_eq!(f.links[1].key, "foto x.png");
    }

    #[test]
    fn claves_de_enlace() {
        assert_eq!(link_key("Carpeta/Nota", true), "nota");
        assert_eq!(link_key("Nota.md", true), "nota");
        assert_eq!(link_key("../a/Mi%20Nota.md#sec", false), "mi nota");
        assert_eq!(path_key("a/b/Mi Nota.md"), "mi nota");
        assert_eq!(path_key("_onyx/assets/images/Foto.PNG"), "foto.png");
    }

    #[test]
    fn etiquetas_del_texto_y_del_frontmatter() {
        let md = "Hola #proyecto/onyx y #Idea, no #123 ni a#b ni `#code`\n\n```\n#nocode\n```\n\n[x](#ancla) [[N#sección]] https://x.com/#frag (#paren)\n%% #oculta %%\n# Encabezado\n#idea repetida\n";
        let f = extract(
            md,
            &json!({ "tags": ["Diario", "#idea"], "tag": "suelta, otra" }),
        );
        assert_eq!(
            f.tags,
            vec!["Diario", "idea", "suelta", "otra", "proyecto/onyx", "paren"]
        );
    }

    #[test]
    fn comentario_de_varios_bloques_no_aporta_etiquetas() {
        let md = "antes #si %%\n#no\n- [ ] tampoco\n%%\n#despues\n";
        let f = facts(md);
        assert_eq!(f.tags, vec!["si", "despues"]);
        assert!(f.tasks.is_empty());
    }

    #[test]
    fn campos_en_linea_de_dataview() {
        let body = "Autor:: Ana Pérez\n- **Estado**:: leído\n- [ ] Llamar [due:: 2026-10-30] y (prioridad:: alta)\nVer [enlace:: [[Nota|alias]]] aquí\n`código:: no`\nhttps://ejemplo.com::x\n```\nfalso:: dentro de código\n```\n> cita:: sí\n";
        let f = extract(body, &serde_json::json!({}));
        let got: Vec<(&str, &str, u32)> = f
            .fields
            .iter()
            .map(|x| (x.key.as_str(), x.value.as_str(), x.line))
            .collect();
        assert_eq!(
            got,
            vec![
                ("Autor", "Ana Pérez", 0),
                ("Estado", "leído", 1),
                ("due", "2026-10-30", 2),
                ("prioridad", "alta", 2),
                ("enlace", "[[Nota|alias]]", 3),
                ("cita", "sí", 9),
            ]
        );
    }

    #[test]
    fn tareas_con_formato_tasks() {
        let md = "- [ ] Pagar [[Luz]] ⏫ 🔁 every month 📅 2026-10-30 ⏳ 2026-10-28 ^abc\n  - [x] Hecha ✅ 2026-10-01\n> - [/] En curso 🛫 2026-10-02 ➕ 2026-09-30\n1. [ ] numerada\n- [] no\n-[ ] no\n```\n- [ ] en código\n```\n";
        let f = facts(md);
        assert_eq!(f.tasks.len(), 4);
        let t = &f.tasks[0];
        assert_eq!(t.text, "Pagar Luz");
        assert_eq!(t.priority.as_deref(), Some("high"));
        assert_eq!(t.recurrence.as_deref(), Some("every month"));
        assert_eq!(t.due.as_deref(), Some("2026-10-30"));
        assert_eq!(t.scheduled.as_deref(), Some("2026-10-28"));
        assert!(!t.done);
        assert_eq!(t.line, 0);
        let d = &f.tasks[1];
        assert!(d.done);
        assert_eq!(d.done_date.as_deref(), Some("2026-10-01"));
        assert_eq!(d.text, "Hecha");
        assert_eq!(f.tasks[2].status, "/");
        assert_eq!(f.tasks[2].start.as_deref(), Some("2026-10-02"));
        assert_eq!(f.tasks[2].created.as_deref(), Some("2026-09-30"));
        assert_eq!(f.tasks[3].line, 3);
    }

    #[test]
    fn selector_de_variacion_y_crlf() {
        let t = parse_task("- [ ] Cita ⏳\u{fe0f} 2026-11-01\r").unwrap();
        assert_eq!(t.scheduled.as_deref(), Some("2026-11-01"));
        assert_eq!(t.text, "Cita");
        assert_eq!(t.raw, "- [ ] Cita ⏳\u{fe0f} 2026-11-01");
    }

    #[test]
    fn segmentos_de_prosa() {
        let line = "a `b` [[c]] [d](e) %%f%% <i>g</i> https://h.com i";
        let segs: Vec<&str> = prose_segments(line)
            .iter()
            .map(|&(s, e)| &line[s..e])
            .collect();
        assert_eq!(segs, vec!["a ", " ", " ", " ", " ", "g", " ", " i"]);
    }

    #[test]
    fn menciones_sin_enlazar() {
        let body = "Hablé del Plan de Viaje hoy.\n[[Plan de viaje]] ya enlazado, `plan de viaje` en código\nplan de viajeros no; (plan de viaje) sí\n";
        let m = find_mentions(body, "plan de viaje");
        assert_eq!(m.len(), 2);
        assert_eq!(&body[m[0].start..m[0].end], "Plan de Viaje");
        assert_eq!(m[0].line, 0);
        assert_eq!(m[1].line, 2);
        assert_eq!(&body[m[1].start..m[1].end], "plan de viaje");
        assert_eq!(find_mentions("ÁRBOL y árbol", "árbol").len(), 2);
        assert!(find_mentions("x", "  ").is_empty());
    }

    #[test]
    fn un_enlace_no_cuenta_como_mencion() {
        // todas las formas en que Onyx (u Obsidian) escribe un enlace a «Plan»
        let body = "**[[Plan]]** y _[[Plan|el plan]]_\n![[Plan]]\n[[Plan#Fechas]] [[Plan^abc]]\n- [ ] revisar [[Plan]]\n- [x] hecho [Plan](Plan.md)\n| [[Plan\\|alias]] | x |\n> [!note] Ver [[Plan]]\n## [[Plan]]\n[Plan](<Plan.md>) y [[carpeta/Plan]]\n<u>[[Plan]]</u>\n";
        let m = find_mentions(body, "Plan");
        let got: Vec<&str> = m
            .iter()
            .map(|m| body.lines().nth(m.line as usize).unwrap())
            .collect();
        assert!(m.is_empty(), "{got:?}");
    }

    #[test]
    fn exportar_bindings_ts() {
        TaskInfo::export_all().unwrap();
    }
}
