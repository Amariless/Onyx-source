//! Lo propio de Notion que un conversor genérico pierde: cada bloque de
//! Notion pasa a su equivalente en Onyx.
//!
//! - Destacado (callout) → `> [!aside] 💡` (con su color: `[!aside-blue]`).
//! - Desplegable → `> [!toggle]- Título`; título desplegable → título normal
//!   (en Onyx los títulos se pliegan).
//! - Columnas → `> [!multi-column]` con una `> [!blank]` por columna.
//! - Colores de texto y de fondo → `<span style="…">` con la paleta de Onyx.
//! - Tareas, ecuaciones, marcadores y enlaces a páginas.
//! - Icono y portada de cada página → `icon`/`iconColor`/`banner`.
//!
//! El export «Markdown y CSV» pierde parte de esto: los destacados llegan
//! como `<aside>` y los desplegables como viñetas con el contenido sangrado
//! tras una línea en blanco; aquí también se recuperan.

use htmd::{element_handler::Handlers, Element, HtmlToMarkdown, Node};
use markup5ever_rcdom::NodeData;
use std::rc::Rc;

/// Icono (valor de Onyx: emoji o `LiNombre`) y color, y portada de una página.
#[derive(Default, Debug, Clone, PartialEq)]
pub struct PageMeta {
    pub icon: Option<(String, Option<String>)>,
    /// URL o ruta (relativa a la página en el export) de la portada
    pub cover: Option<String>,
}

// ── colores ────────────────────────────────────────────────────────────────

/// Color de Notion → color de texto de Onyx (la misma paleta).
fn text_color(name: &str) -> Option<&'static str> {
    Some(match name {
        "gray" => "#787774",
        "lightgray" => "#9b9a97",
        "brown" => "#9f6b53",
        "orange" => "#d9730d",
        "yellow" => "#cb912f",
        "green" | "teal" => "#448361",
        "blue" => "#337ea9",
        "purple" => "#9065b0",
        "pink" => "#c14c8a",
        "red" => "#d44c47",
        _ => return None,
    })
}

/// Fondo de Onyx para un color de Notion (el tono de texto, translúcido).
fn bg_color(name: &str) -> Option<String> {
    let hex = text_color(name)?;
    let v = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0);
    Some(format!("rgba({}, {}, {}, 0.2)", v(1), v(3), v(5)))
}

/// `highlight-blue` / `block-color-blue_background` → `<span style>` (o nada).
fn color_span(class: &str) -> Option<String> {
    let token = class.split_whitespace().find_map(|c| {
        c.strip_prefix("highlight-")
            .or_else(|| c.strip_prefix("block-color-"))
    })?;
    if let Some(name) = token.strip_suffix("_background") {
        return bg_color(name).map(|bg| format!("<span style=\"background-color: {bg}\">"));
    }
    text_color(token).map(|c| format!("<span style=\"color: {c}\">"))
}

fn wrap_color(class: &str, content: &str) -> String {
    match color_span(class) {
        Some(open) if !content.trim().is_empty() => format!("{open}{content}</span>"),
        _ => content.to_string(),
    }
}

// ── iconos ─────────────────────────────────────────────────────────────────

/// Icono de la colección de Notion (`…/icons/code_green.svg`) → Lucide + color.
pub fn notion_icon(url: &str) -> Option<(String, Option<String>)> {
    let file = url.split(['?', '#']).next()?.rsplit('/').next()?;
    let stem = file.strip_suffix(".svg")?;
    let (name, color) = match stem.rsplit_once('_') {
        Some((n, c)) if text_color(c).is_some() => (n, Some(c)),
        _ => (stem, None),
    };
    let lucide = match name {
        "code" => "Code",
        "command-line" => "SquareTerminal",
        "script" => "ScrollText",
        "snippet" => "Braces",
        "info-alternate" | "info" => "Info",
        "window" => "AppWindow",
        "volume-high" => "Volume2",
        "view" => "Eye",
        "video-game-classic" | "video-game" => "Gamepad2",
        "ticket" => "Ticket",
        "subtask" => "ListTree",
        "signature-document" => "FilePen",
        "run" => "Play",
        "robot" => "Bot",
        "repeat" => "Repeat",
        "puzzle" => "Puzzle",
        "print" => "Printer",
        "phone" => "Phone",
        "person-masculine" | "person-feminine" | "person" | "user" => "User",
        "people" | "group" => "Users",
        "movie-camera" | "video" => "Video",
        "mathematics" => "Sigma",
        "light-bulb" => "Lightbulb",
        "keyboard-alternate" | "keyboard" => "Keyboard",
        "grid-dense" | "grid" => "Grid3x3",
        "expand" => "Expand",
        "cursor-button" | "cursor" => "MousePointerClick",
        "confetti-party-popper" => "PartyPopper",
        "computer-chip" => "Cpu",
        "compressed-document" => "FileArchive",
        "circle-alternate" | "circle" => "Circle",
        "calculator" => "Calculator",
        "broom-and-dustpan" => "Eraser",
        "alien-pixel" | "alien" => "Ghost",
        "alarm" => "AlarmClock",
        "book" | "book-closed" => "Book",
        "bookmark" => "Bookmark",
        "calendar" | "calendar-month" => "Calendar",
        "chat" | "comment" => "MessageCircle",
        "checkmark" | "check" => "Check",
        "clipboard" => "Clipboard",
        "cloud" => "Cloud",
        "document" | "page" => "FileText",
        "folder" => "Folder",
        "gear" | "settings" => "Settings",
        "globe" | "world" => "Globe",
        "graph" | "chart-line" => "ChartLine",
        "chart-bar" | "bar-chart" => "ChartBar",
        "heart" => "Heart",
        "home" | "house" => "House",
        "image" | "photo" => "Image",
        "link" => "Link",
        "list" | "bullet-list" => "List",
        "lock" => "Lock",
        "mail" | "email" => "Mail",
        "map" => "Map",
        "music" | "music-note" => "Music",
        "pencil" | "edit" => "Pencil",
        "star" => "Star",
        "target" => "Target",
        "trophy" => "Trophy",
        "warning" | "alert" => "TriangleAlert",
        "rocket" => "Rocket",
        "flag" => "Flag",
        "fire" | "flame" => "Flame",
        "compass" => "Compass",
        "database" => "Database",
        "notebook" => "NotebookPen",
        "layers" => "Layers",
        "cube" | "box" => "Box",
        "palette" | "paint" => "Palette",
        "brush" => "Brush",
        "camera" => "Camera",
        "server" => "Server",
        "terminal" => "Terminal",
        "wrench" | "tool" => "Wrench",
        "hammer" => "Hammer",
        "tag" => "Tag",
        "key" => "Key",
        "bell" => "Bell",
        "clock" | "time" => "Clock",
        "search" | "magnifying-glass" => "Search",
        "gift" => "Gift",
        "briefcase" => "Briefcase",
        "graduate-cap" | "graduation-cap" => "GraduationCap",
        "leaf" => "Leaf",
        "sun" => "Sun",
        "moon" => "Moon",
        "lightning" | "bolt" => "Zap",
        "shield" => "Shield",
        "package" => "Package",
        "archive" => "Archive",
        "feather" => "Feather",
        "headphones" => "Headphones",
        "coffee" => "Coffee",
        "brain" => "Brain",
        "atom" => "Atom",
        "flask" => "FlaskConical",
        _ => "FileText",
    };
    Some((
        format!("Li{lucide}"),
        color.and_then(text_color).map(str::to_string),
    ))
}

/// Icono y portada de la cabecera de una página HTML de Notion.
pub fn page_meta(html: &str) -> PageMeta {
    let mut meta = PageMeta::default();
    if let Some(at) = html.find("class=\"page-header-icon") {
        let block = &html[at..];
        let block = &block[..block.find("</div>").unwrap_or(block.len())];
        if let Some(src) = attr_in(block, "src") {
            meta.icon = notion_icon(&src);
        } else if let Some(i) = block.find("class=\"icon\"") {
            let rest = &block[i..];
            let emoji = rest
                .find('>')
                .map(|s| &rest[s + 1..])
                .and_then(|r| r.find('<').map(|e| r[..e].trim().to_string()))
                .filter(|e| !e.is_empty());
            meta.icon = emoji.map(|e| (decode_entities(&e), None));
        }
    }
    if let Some(at) = html.find("class=\"page-cover-image\"") {
        let tag_start = html[..at].rfind('<').unwrap_or(at);
        let tag = &html[tag_start..];
        let tag = &tag[..tag.find('>').unwrap_or(tag.len())];
        meta.cover = attr_in(tag, "src").map(|s| decode_entities(&s));
    }
    meta
}

/// Valor de `name="…"` en un trozo de HTML.
fn attr_in(html: &str, name: &str) -> Option<String> {
    let key = format!("{name}=\"");
    let at = html.find(&key)? + key.len();
    let end = html[at..].find('"')?;
    Some(html[at..at + end].to_string())
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
}

// ── HTML → Markdown ──────────────────────────────────────────────────────────

fn attr(el: &Element, name: &str) -> Option<String> {
    el.attrs
        .iter()
        .find(|a| &*a.name.local == name)
        .map(|a| a.value.to_string())
}

fn class_of(el: &Element) -> String {
    attr(el, "class").unwrap_or_default()
}

fn has_class(class: &str, wanted: &str) -> bool {
    class.split_whitespace().any(|c| c == wanted)
}

fn node_tag(node: &Rc<Node>) -> Option<String> {
    match &node.data {
        NodeData::Element { name, .. } => Some(name.local.to_string()),
        _ => None,
    }
}

fn node_attr(node: &Rc<Node>, wanted: &str) -> Option<String> {
    match &node.data {
        NodeData::Element { attrs, .. } => attrs
            .borrow()
            .iter()
            .find(|a| &*a.name.local == wanted)
            .map(|a| a.value.to_string()),
        _ => None,
    }
}

fn children(node: &Rc<Node>) -> Vec<Rc<Node>> {
    node.children.borrow().clone()
}

/// Primer descendiente que cumple `pred`.
fn find(node: &Rc<Node>, pred: &dyn Fn(&Rc<Node>) -> bool) -> Option<Rc<Node>> {
    for c in children(node) {
        if pred(&c) {
            return Some(c);
        }
        if let Some(hit) = find(&c, pred) {
            return Some(hit);
        }
    }
    None
}

fn text_of(node: &Rc<Node>) -> String {
    let mut out = String::new();
    fn walk(n: &Rc<Node>, out: &mut String) {
        if let NodeData::Text { contents } = &n.data {
            out.push_str(&contents.borrow());
        }
        for c in n.children.borrow().iter() {
            walk(c, out);
        }
    }
    walk(node, &mut out);
    out
}

/// Fórmula LaTeX de un bloque KaTeX de Notion.
fn tex_of(node: &Rc<Node>) -> Option<String> {
    let ann = find(node, &|n| {
        node_tag(n).as_deref() == Some("annotation")
            && node_attr(n, "encoding").as_deref() == Some("application/x-tex")
    })?;
    Some(text_of(&ann).trim().to_string())
}

/// Cada línea con `> ` delante (cita / callout de Obsidian).
pub fn quote(text: &str) -> String {
    text.trim_matches('\n')
        .lines()
        .map(|l| {
            if l.trim().is_empty() {
                ">".to_string()
            } else {
                format!("> {l}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn block(md: String) -> Option<htmd::element_handler::HandlerResult> {
    Some(format!("\n\n{}\n\n", md.trim_matches('\n')).into())
}

/// Variante de destacado de Onyx para un fondo de Notion.
fn aside_variant(background: &str) -> String {
    let color = background.trim_end_matches("_background");
    match color {
        "" | "default" | "gray" => "aside".to_string(),
        c if text_color(c).is_some() => format!("aside-{}", if c == "teal" { "green" } else { c }),
        _ => "aside".to_string(),
    }
}

/// Conversor de páginas HTML de Notion a Markdown de Onyx.
pub fn converter() -> HtmlToMarkdown {
    HtmlToMarkdown::builder()
        .skip_tags(vec!["head", "script", "style"])
        // iconos (cabecera, enlaces, menciones) y portada: van al frontmatter
        .add_handler(vec!["img"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            if has_class(&class, "icon") || has_class(&class, "page-cover-image") {
                return None;
            }
            h.fallback(el)
        })
        .add_handler(vec!["div"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            if has_class(&class, "page-header-icon") {
                return None;
            }
            if has_class(&class, "column-list") {
                let cols: Vec<String> = children(el.node)
                    .iter()
                    .filter(|c| node_attr(c, "class").is_some_and(|k| has_class(&k, "column")))
                    .map(|c| quote(&format!("[!blank]\n{}", h.walk_children(c).content.trim())))
                    .collect();
                if cols.is_empty() {
                    return h.fallback(el);
                }
                return block(format!(
                    "> [!multi-column]\n>\n{}",
                    quote(&cols.join("\n\n"))
                ));
            }
            h.fallback(el)
        })
        .add_handler(vec!["p"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            if has_class(&class, "page-description") && text_of(el.node).trim().is_empty() {
                return None;
            }
            if class.contains("block-color-") {
                let inner = h.walk_children(el.node).content;
                return block(wrap_color(&class, inner.trim()));
            }
            h.fallback(el)
        })
        .add_handler(vec!["mark"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            let inner = h.walk_children(el.node).content;
            Some(wrap_color(&class, &inner).into())
        })
        .add_handler(vec!["span"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            if has_class(&class, "notion-text-equation-token") {
                if let Some(tex) = tex_of(el.node) {
                    return Some(format!("${tex}$").into());
                }
            }
            if has_class(&class, "icon") {
                return None;
            }
            // así marca Notion el subrayado
            if attr(&el, "style").is_some_and(|st| st.contains("border-bottom:0.05em solid")) {
                let inner = h.walk_children(el.node).content;
                return Some(format!("<u>{inner}</u>").into());
            }
            h.fallback(el)
        })
        // destacado: icono y color
        .add_handler(vec!["aside"], |h: &dyn Handlers, el: Element| {
            let icon = attr(&el, "data-notion-callout-icon")
                .filter(|i| !i.trim().is_empty())
                .or_else(|| {
                    find(el.node, &|n| node_tag(n).as_deref() == Some("img"))
                        .and_then(|img| node_attr(&img, "src"))
                        .and_then(|src| notion_icon(&src))
                        .map(|(i, _)| i)
                })
                .unwrap_or_else(|| "💡".into());
            let variant =
                aside_variant(&attr(&el, "data-notion-callout-background").unwrap_or_default());
            let body = h.walk_children(el.node).content;
            block(format!("> [!{variant}] {icon}\n{}", quote(body.trim())))
        })
        // desplegable (o título desplegable)
        .add_handler(vec!["details"], |h: &dyn Handlers, el: Element| {
            let mut title = String::new();
            let mut body = String::new();
            for c in children(el.node) {
                if node_tag(&c).as_deref() == Some("summary") {
                    title = h.walk_children(&c).content.trim().to_string();
                } else if let Some(r) = h.handle(&c) {
                    body.push_str(&r.content);
                }
            }
            let body = body.trim();
            if title.starts_with('#') {
                // título desplegable: en Onyx, un título normal (se pliega igual)
                return block(format!("{title}\n\n{body}"));
            }
            let title = title.replace('\n', " ");
            block(
                format!("> [!toggle]- {title}\n{}", quote(body))
                    .trim_end()
                    .to_string(),
            )
        })
        .add_handler(vec!["ul"], |h: &dyn Handlers, el: Element| {
            if !has_class(&class_of(&el), "to-do-list") {
                return h.fallback(el);
            }
            let items: Vec<String> = children(el.node)
                .iter()
                .filter(|c| node_tag(c).as_deref() == Some("li"))
                .map(|li| {
                    let done = find(li, &|n| {
                        node_attr(n, "class").is_some_and(|k| has_class(&k, "checkbox-on"))
                    })
                    .is_some();
                    let text = h.walk_children(li).content.trim().replace('\n', " ");
                    format!("- [{}] {text}", if done { "x" } else { " " })
                })
                .collect();
            block(items.join("\n"))
        })
        .add_handler(vec!["figure"], |h: &dyn Handlers, el: Element| {
            let class = class_of(&el);
            if has_class(&class, "link-to-page") {
                if let Some(a) = find(el.node, &|n| node_tag(n).as_deref() == Some("a")) {
                    let href = node_attr(&a, "href").unwrap_or_default();
                    let text = text_of(&a).trim().to_string();
                    return block(format!("[{text}]({})", href.replace(' ', "%20")));
                }
            }
            if has_class(&class, "equation") {
                if let Some(tex) = tex_of(el.node) {
                    return block(format!("$$\n{tex}\n$$"));
                }
            }
            if let Some(a) = find(el.node, &|n| {
                node_attr(n, "class").is_some_and(|k| has_class(&k, "bookmark"))
            }) {
                let href = node_attr(&a, "href").unwrap_or_default();
                let title = find(&a, &|n| {
                    node_attr(n, "class").is_some_and(|k| has_class(&k, "bookmark-title"))
                })
                .map(|t| text_of(&t).trim().to_string())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| href.clone());
                return block(format!("[{title}]({href})"));
            }
            h.fallback(el)
        })
        .build()
}

// ── Markdown de Notion ──────────────────────────────────────────────────────

/// Arreglos sobre el Markdown de una página de Notion (venga del export
/// Markdown o del HTML ya convertido).
pub fn fix_markdown(text: &str) -> String {
    let lines: Vec<String> = text.lines().map(str::to_string).collect();
    let lines = asides(lines);
    let lines = toggles(lines);
    escape_tags(&lines.join("\n"))
}

fn is_fence(line: &str) -> bool {
    let t = line.trim_start().trim_start_matches("> ").trim_start();
    t.starts_with("```") || t.starts_with("~~~")
}

/// `<aside>` (destacados del export Markdown) → `> [!aside] 💡`.
fn asides(lines: Vec<String>) -> Vec<String> {
    let mut out = Vec::with_capacity(lines.len());
    let mut i = 0;
    let mut fenced = false;
    while i < lines.len() {
        let line = &lines[i];
        if is_fence(line) {
            fenced = !fenced;
        }
        if fenced || line.trim() != "<aside>" {
            out.push(line.clone());
            i += 1;
            continue;
        }
        let Some(end) = (i + 1..lines.len()).find(|&j| lines[j].trim() == "</aside>") else {
            out.push(line.clone());
            i += 1;
            continue;
        };
        let mut body: Vec<String> = lines[i + 1..end].to_vec();
        while body.first().is_some_and(|l| l.trim().is_empty()) {
            body.remove(0);
        }
        // primera línea: el icono, si es corto (un emoji)
        let icon = match body.first() {
            Some(first)
                if !first.trim().is_empty()
                    && first.trim().chars().count() <= 3
                    && !first.trim().chars().any(char::is_alphanumeric) =>
            {
                let icon = first.trim().to_string();
                body.remove(0);
                icon
            }
            _ => "💡".to_string(),
        };
        let inner = asides(body).join("\n");
        out.push(format!("> [!aside] {icon}"));
        out.extend(quote(inner.trim()).lines().map(str::to_string));
        i = end + 1;
    }
    out
}

fn indent_of(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

/// Viñeta seguida de una línea de solo espacios y contenido sangrado: así
/// exporta Notion los desplegables a Markdown → `> [!toggle]- Título`.
fn toggles(lines: Vec<String>) -> Vec<String> {
    let mut out = Vec::with_capacity(lines.len());
    let mut i = 0;
    let mut fenced = false;
    while i < lines.len() {
        let line = &lines[i];
        if is_fence(line) {
            fenced = !fenced;
        }
        let indent = indent_of(line);
        let bullet = line[indent..]
            .strip_prefix("- ")
            .filter(|t| !t.starts_with("[ ] ") && !t.starts_with("[x] "));
        let marker = lines
            .get(i + 1)
            .is_some_and(|n| !n.is_empty() && n.trim().is_empty() && n.len() >= indent + 4);
        let Some(title) = bullet.filter(|_| !fenced && marker) else {
            out.push(line.clone());
            i += 1;
            continue;
        };
        let inner = indent + 4;
        let mut j = i + 1;
        while j < lines.len() && (lines[j].trim().is_empty() || indent_of(&lines[j]) >= inner) {
            j += 1;
        }
        let mut body: Vec<String> = lines[i + 1..j]
            .iter()
            .map(|l| {
                if l.len() >= inner {
                    l[inner..].to_string()
                } else {
                    l.trim().to_string()
                }
            })
            .collect();
        while body.last().is_some_and(|l| l.trim().is_empty()) {
            body.pop();
        }
        while body.first().is_some_and(|l| l.trim().is_empty()) {
            body.remove(0);
        }
        let pad = " ".repeat(indent);
        out.push(format!("{pad}> [!toggle]- {}", title.trim()));
        for l in toggles(body) {
            out.push(if l.trim().is_empty() {
                format!("{pad}>")
            } else {
                format!("{pad}> {l}")
            });
        }
        // el bloque siguiente no se pega al desplegable
        if lines.get(j).is_some_and(|l| !l.trim().is_empty()) {
            out.push(String::new());
        }
        i = j;
    }
    out
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '/')
}

/// Notion no tiene etiquetas en el texto: un `#FF5733` o `#logo` escrito en
/// una nota se escapa (`\#`) para que Onyx no lo tome por etiqueta.
fn escape_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut fenced = false;
    for (n, line) in text.split('\n').enumerate() {
        if n > 0 {
            out.push('\n');
        }
        if is_fence(line) {
            fenced = !fenced;
            out.push_str(line);
            continue;
        }
        if fenced {
            out.push_str(line);
            continue;
        }
        let chars: Vec<char> = line.chars().collect();
        let mut code = false;
        // dentro de una etiqueta HTML (`<span style="color: #9f6b53">`)
        let mut html = false;
        for (i, &c) in chars.iter().enumerate() {
            if c == '`' && !html {
                code = !code;
            }
            if !code
                && c == '<'
                && chars
                    .get(i + 1)
                    .is_some_and(|n| n.is_ascii_alphabetic() || *n == '/')
            {
                html = true;
            } else if html && c == '>' {
                html = false;
            }
            if c == '#' && !code && !html {
                let before = i.checked_sub(1).map(|k| chars[k]);
                let starts = before.is_none_or(|b| b.is_whitespace() || b == '(');
                let in_link = i >= 2 && chars[i - 1] == '(' && chars[i - 2] == ']';
                let tag: String = chars[i + 1..]
                    .iter()
                    .take_while(|&&t| is_tag_char(t))
                    .collect();
                if starts && !in_link && tag.chars().any(|t| !t.is_ascii_digit()) {
                    out.push('\\');
                }
            }
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn destacados_del_export_markdown() {
        let md = "Antes\n\n<aside>\n💡\n\nEn Java las strings son objetos\n\n</aside>\n\nDespués";
        assert_eq!(
            fix_markdown(md),
            "Antes\n\n> [!aside] 💡\n> En Java las strings son objetos\n\nDespués"
        );
    }

    #[test]
    fn desplegables_del_export_markdown() {
        let md = "- Click aca\n    \n    Son tipos de datos\n    \n    - `List` ordenada\n- Viñeta normal\n    - hija";
        assert_eq!(
            fix_markdown(md),
            "> [!toggle]- Click aca\n> Son tipos de datos\n>\n> - `List` ordenada\n\n- Viñeta normal\n    - hija"
        );
    }

    #[test]
    fn etiquetas_que_no_lo_son() {
        assert_eq!(
            fix_markdown("- #FF5733, FFFFFF y C# y #12\n\n```css\n#logo { }\n```\n[a](#sec) `#x`"),
            "- \\#FF5733, FFFFFF y C# y #12\n\n```css\n#logo { }\n```\n[a](#sec) `#x`"
        );
        // el color de un `<span>` no es una etiqueta
        assert_eq!(
            fix_markdown("# <span style=\"color: #9f6b53\">Título</span> #tag"),
            "# <span style=\"color: #9f6b53\">Título</span> \\#tag"
        );
    }

    #[test]
    fn iconos_de_notion() {
        assert_eq!(
            notion_icon("https://app.notion.com/icons/code_green.svg"),
            Some(("LiCode".into(), Some("#448361".into())))
        );
        let html = r#"<header><img class="page-cover-image" src="https://www.notion.so/images/page-cover/gradients_8.png" style="x"/><div class="page-header-icon undefined"><span class="icon">📌</span></div><h1 class="page-title">X</h1></header>"#;
        let meta = page_meta(html);
        assert_eq!(meta.icon, Some(("📌".into(), None)));
        assert_eq!(
            meta.cover.as_deref(),
            Some("https://www.notion.so/images/page-cover/gradients_8.png")
        );
    }

    #[test]
    fn html_de_notion() {
        let html = r#"<html><body><article><header><div class="page-header-icon undefined"><img class="icon notion-static-icon" src="https://app.notion.com/icons/code_green.svg"/></div><h1 class="page-title">Página</h1><p class="page-description"></p></header><div class="page-body">
<aside class="block-color-blue_background callout" data-notion-callout-icon="💡" data-notion-callout-background="blue_background"><div style="font-size:1.5em"><span class="icon" data-emoji="💡"></span></div><div style="width:100%"><p class="">Ojo con <mark class="highlight-red">esto</mark></p></div></aside>
<details open="" class="toggle"><summary>Click aca</summary><div class="indented"><p class="">Dentro</p></div></details>
<details open="" class=""><summary style="font-weight:600"><h3 style="display:inline-block">Título plegable</h3></summary><div class="indented"><p class="">Texto</p></div></details>
<figure class="link-to-page"><a href="Hija%20123.html"><img class="icon notion-static-icon" src="https://app.notion.com/icons/robot_gray.svg"/>Hija</a></figure>
<ul class="to-do-list"><li><div class="checkbox checkbox-on"></div> <span class="to-do-children-checked">Hecha</span></li><li><div class="checkbox checkbox-off"></div> <span class="to-do-children-unchecked">Pendiente</span></li></ul>
<div class="column-list"><div class="column"><p class="">Izq</p></div><div class="column"><p class="">Der</p></div></div>
</div></article></body></html>"#;
        let md = converter().convert(html).unwrap();
        assert!(md.contains("# Página"), "{md}");
        assert!(
            !md.contains("notion-static-icon") && !md.contains("icons/code"),
            "{md}"
        );
        assert!(
            md.contains("> [!aside-blue] 💡\n> Ojo con <span style=\"color: #d44c47\">esto</span>"),
            "{md}"
        );
        assert!(md.contains("> [!toggle]- Click aca\n> Dentro"), "{md}");
        assert!(md.contains("### Título plegable\n\nTexto"), "{md}");
        assert!(md.contains("[Hija](Hija%20123.html)"), "{md}");
        assert!(md.contains("- [x] Hecha\n- [ ] Pendiente"), "{md}");
        assert!(
            md.contains("> [!multi-column]\n>\n> > [!blank]\n> > Izq\n>\n> > [!blank]\n> > Der"),
            "{md}"
        );
    }
}
