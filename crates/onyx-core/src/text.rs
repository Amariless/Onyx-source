//! Texto plano de una nota para el índice de búsqueda: los resultados nunca
//! muestran sintaxis (`#`, `**`, `[[…]]`, JSON de bloques…).

/// Extrae el texto legible de un cuerpo Markdown (aproximado, pensado para
/// buscar y mostrar fragmentos, no para renderizar).
pub fn plain_text(md: &str) -> String {
    let mut out = String::with_capacity(md.len());
    let mut fence: Option<String> = None;
    let mut hidden_block = false;
    let mut comment = false;
    for line in md.lines() {
        let t = line.trim();
        if let Some(open) = &fence {
            if t.starts_with(open.as_str())
                && t.trim_start_matches(open.chars().next().unwrap())
                    .is_empty()
            {
                fence = None;
                hidden_block = false;
            } else if !hidden_block {
                out.push_str(line);
                out.push('\n');
            }
            continue;
        }
        if t.starts_with("```") || t.starts_with("~~~") {
            let ch = t.chars().next().unwrap();
            let run: String = t.chars().take_while(|&c| c == ch).collect();
            // los bloques ```onyx son metadatos JSON: no son texto del usuario
            hidden_block = t[run.len()..].trim_start().starts_with("onyx");
            fence = Some(run);
            continue;
        }
        if t == "%%" {
            comment = !comment;
            continue;
        }
        if comment || t == "$$" {
            continue;
        }
        let stripped = strip_line_prefix(t);
        if stripped.is_empty() {
            continue;
        }
        out.push_str(&strip_inline(stripped));
        out.push('\n');
    }
    out
}

fn strip_line_prefix(mut t: &str) -> &str {
    loop {
        let before = t;
        t = t.trim_start_matches('>').trim_start();
        t = t.trim_start_matches('#').trim_start();
        for p in ["- [ ] ", "- [x] ", "- [X] ", "- ", "* ", "+ "] {
            if let Some(rest) = t.strip_prefix(p) {
                t = rest;
            }
        }
        let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
        if digits > 0 && (t[digits..].starts_with(". ") || t[digits..].starts_with(") ")) {
            t = &t[digits + 2..];
        }
        if let Some(rest) = t.strip_prefix("[!") {
            // marcador de callout: queda el título
            t = rest
                .split_once(']')
                .map(|(_, r)| r.trim_start_matches(['-', '+']).trim())
                .unwrap_or(rest);
        }
        if t == before {
            return t;
        }
    }
}

fn strip_inline(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let chars: Vec<char> = t.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        // ![[x]] / [[x|alias]] → alias o x
        if c == '[' && chars.get(i + 1) == Some(&'[') {
            if let Some(end) = find(&chars, i + 2, "]]") {
                let inner: String = chars[i + 2..end].iter().collect();
                let shown = inner.split_once('|').map(|(_, a)| a).unwrap_or(&inner);
                // sin alias: el nombre de la nota (sin `#Título`)
                if shown.len() == inner.len() {
                    out.push_str(&inner[..crate::links::wiki_file_len(&inner)]);
                } else {
                    out.push_str(shown);
                }
                if out.ends_with('!') {
                    out.pop();
                }
                i = end + 2;
                continue;
            }
        }
        // [texto](url) / ![alt](url) → texto
        if c == ']' && chars.get(i + 1) == Some(&'(') {
            if let Some(end) = find(&chars, i + 2, ")") {
                i = end + 1;
                continue;
            }
        }
        // <etiquetas html>
        if c == '<' {
            if let Some(end) = find(&chars, i + 1, ">") {
                let inner: String = chars[i + 1..end].iter().collect();
                if inner
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_alphabetic() || c == '/')
                {
                    i = end + 1;
                    continue;
                }
            }
        }
        if c == '%' && chars.get(i + 1) == Some(&'%') {
            if let Some(end) = find(&chars, i + 2, "%%") {
                i = end + 2;
                continue;
            }
        }
        match c {
            '*' | '_' | '~' | '`' | '\\' => {}
            '=' if chars.get(i + 1) == Some(&'=') => i += 1,
            '!' if chars.get(i + 1) == Some(&'[') => {}
            '[' => {}
            _ => out.push(c),
        }
        i += 1;
    }
    out
}

fn find(chars: &[char], from: usize, pat: &str) -> Option<usize> {
    let pat: Vec<char> = pat.chars().collect();
    (from..chars.len().saturating_sub(pat.len() - 1)).find(|&k| chars[k..k + pat.len()] == pat[..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quita_la_sintaxis() {
        let md = "# Título\n\n**Negrita** y *cursiva* con [[Nota|alias]] y [enlace](https://x.com).\n\n- [ ] tarea ==importante==\n> [!tip]- Consejo\n> cuerpo <u>sub</u> %%oculto%%\n\n```onyx\n{\"kind\":\"x\"}\n```\n\n```rust\nfn main() {}\n```\n";
        let t = plain_text(md);
        assert_eq!(
            t,
            "Título\nNegrita y cursiva con alias y enlace.\ntarea importante\nConsejo\ncuerpo sub \nfn main() {}\n"
        );
    }

    #[test]
    fn embeds_y_comentarios_de_bloque() {
        let t = plain_text("![[foto.png]] texto\n%%\nsecreto\n%%\nfin");
        assert_eq!(t, "foto.png texto\nfin\n");
    }
}
