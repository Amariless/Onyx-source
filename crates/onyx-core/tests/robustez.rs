//! Lo que analiza el texto de las notas no puede entrar en pánico con nada:
//! un pánico en el hilo que vigila los archivos lo pararía. Miles de textos
//! al azar con acentos, emojis y trozos de sintaxis de Markdown.

use onyx_core::{facts, links, sanitize_name, split_frontmatter, text};

const PIEZAS: &[&str] = &[
    "[[",
    "]]",
    "[",
    "]",
    "(",
    ")",
    "|",
    "#",
    "^",
    "!",
    "`",
    "```",
    "~~~",
    "$",
    "$$",
    "*",
    "_",
    "**",
    "==",
    "> ",
    ">",
    "- [ ] ",
    "- [x] ",
    "- ",
    "1. ",
    "\n",
    "\n\n",
    "  ",
    "\t",
    "::",
    ":",
    "%",
    "%%",
    "<",
    ">",
    "<!--",
    "-->",
    "\\",
    "/",
    "../",
    "http://",
    "https://x.y/",
    "@",
    "&",
    "\r\n",
    "---\n",
    "{",
    "}",
    "ñ",
    "á",
    "É",
    "ü",
    "😀",
    "👩‍💻",
    "🇪🇸",
    "中文",
    "ß",
    "ﬁ",
    "İ",
    "\u{301}",
    "\u{200d}",
    "\u{feff}",
    "a",
    "b",
    "Nota",
    "tag",
    "#etiqueta",
    "[[Nota#Título|alias]]",
    "![[img.png|200]]",
    "[t](a b.md)",
    "campo:: valor",
    "[campo:: v]",
    "📅 2026-11-18",
    "#2026",
    "C#",
    " ^id",
    "%E2%9C",
    "%",
    "%2",
];

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn text(&mut self) -> String {
        let n = (self.next() % 40) as usize;
        (0..n)
            .map(|_| PIEZAS[(self.next() as usize) % PIEZAS.len()])
            .collect()
    }
}

#[test]
fn el_analisis_del_texto_nunca_entra_en_panico() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let fm = serde_json::json!({ "tags": ["a", "ñ"], "aliases": "x" });
    let files: Vec<String> = ["Nota.md", "ñ/Ñandú.md", "a b.md", "img.png"]
        .map(String::from)
        .to_vec();
    for _ in 0..20_000 {
        let s = rng.text();
        let _ = text::plain_text(&s);
        let _ = facts::extract(&s, &fm);
        let _ = facts::inline_fields(&s);
        let _ = facts::find_mentions(&s, "Nota");
        let _ = facts::find_mentions(&s, &rng.text());
        let lines: Vec<&str> = s.lines().collect();
        let _ = facts::prose_lines(&lines);
        for l in &lines {
            let _ = facts::prose_segments(l);
            let _ = facts::task_parts(l);
            let _ = facts::parse_task(l);
        }
        let _ = facts::link_key(&s, true);
        let _ = facts::path_key(&s);
        for l in links::scan_links(&s) {
            let _ = links::resolve_wiki("ñ/x.md", &l.target, &files);
            let _ = links::resolve_markdown("ñ/x.md", &l.target, |p| files.iter().any(|f| f == p));
        }
        let _ = links::percent_decode(&s);
        let _ = links::wiki_file_len(&s);
        let _ = links::relative_to(&s, "ñ/Ñandú.md");
        let _ = links::join_normalized("ñ", &s);
        let _ = sanitize_name(&s);
        let _ = split_frontmatter(&s);
        let _ = split_frontmatter(&format!("---\n{s}\n---\n{s}"));
    }
}
