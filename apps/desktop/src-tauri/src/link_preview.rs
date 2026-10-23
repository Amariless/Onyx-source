//! Vista previa de un enlace web (pegar una URL → «Marcador»): título y
//! descripción de la página, de sus etiquetas `<title>`, Open Graph y
//! `description`. Solo se lee el principio de la página.

use super::{blocking, CmdResult};
use anyhow::anyhow;
use serde::Serialize;
use std::io::Read;
use std::time::Duration;

/// Lo que se muestra en la tarjeta del marcador.
#[derive(Serialize, Clone, Debug, Default)]
pub struct LinkPreview {
    pub title: Option<String>,
    pub description: Option<String>,
}

/// Bastan los primeros KB: `<head>` va al principio.
const MAX_BYTES: u64 = 512 * 1024;

#[tauri::command]
pub async fn link_preview(url: String) -> CmdResult<LinkPreview> {
    blocking(move || {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err(anyhow!("solo enlaces http(s)"));
        }
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(8))
            .redirects(5)
            .user_agent("Mozilla/5.0 (compatible; Onyx-notes)")
            .build();
        let resp = agent
            .get(&url)
            .call()
            .map_err(|e| anyhow!("no se pudo abrir el enlace: {e}"))?;
        let mut bytes = Vec::new();
        resp.into_reader().take(MAX_BYTES).read_to_end(&mut bytes)?;
        Ok(parse_preview(&String::from_utf8_lossy(&bytes)))
    })
    .await
}

fn parse_preview(html: &str) -> LinkPreview {
    let meta = |keys: &[&str]| -> Option<String> {
        let lower = html.to_ascii_lowercase();
        let mut at = 0;
        while let Some(i) = lower[at..].find("<meta") {
            let start = at + i;
            let end = lower[start..]
                .find('>')
                .map(|e| start + e)
                .unwrap_or(lower.len());
            let tag = &html[start..end];
            let key = attr(tag, "property").or_else(|| attr(tag, "name"));
            if key.is_some_and(|k| keys.iter().any(|w| k.eq_ignore_ascii_case(w))) {
                if let Some(content) = attr(tag, "content").filter(|c| !c.trim().is_empty()) {
                    return Some(clean(&content));
                }
            }
            at = end;
        }
        None
    };
    let title_tag = || {
        let lower = html.to_ascii_lowercase();
        let open = lower.find("<title")?;
        let body = open + lower[open..].find('>')? + 1;
        let close = body + lower[body..].find("</title")?;
        Some(clean(&html[body..close])).filter(|t| !t.is_empty())
    };
    LinkPreview {
        title: meta(&["og:title", "twitter:title"]).or_else(title_tag),
        description: meta(&["og:description", "description", "twitter:description"]),
    }
}

/// Valor de un atributo dentro de una etiqueta (`name="x"` o `name='x'`).
fn attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(name) {
        let at = from + i;
        from = at + name.len();
        // que sea el atributo entero (no `data-name`)
        let before = lower[..at].chars().last();
        if before.is_some_and(|c| c.is_ascii_alphanumeric() || c == '-' || c == ':') {
            continue;
        }
        let rest = tag[from..].trim_start();
        let Some(rest) = rest.strip_prefix('=') else {
            continue;
        };
        let rest = rest.trim_start();
        let quote = rest.chars().next()?;
        if quote == '"' || quote == '\'' {
            let inner = &rest[1..];
            return inner.find(quote).map(|e| inner[..e].to_string());
        }
        return Some(rest.split_whitespace().next().unwrap_or("").to_string());
    }
    None
}

/// Entidades HTML básicas y espacios de más; como mucho 300 caracteres.
fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.find(';').filter(|&e| e <= 10);
        let decoded = end.and_then(|e| {
            let ent = &rest[1..e];
            let ch = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some(' '),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                    u32::from_str_radix(&ent[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                }
                _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            ch.map(|c| (c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    let joined = out.split_whitespace().collect::<Vec<_>>().join(" ");
    joined.chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_titulo_y_descripcion() {
        let html = r#"<html><head><title>  Título &amp; más </title>
            <meta name="description" content="Desc &quot;corta&quot;">
            <meta data-name="x" content="no">
            <meta property='og:title' content='OG título'></head>"#;
        let p = parse_preview(html);
        assert_eq!(p.title.as_deref(), Some("OG título"));
        assert_eq!(p.description.as_deref(), Some("Desc \"corta\""));
        let p = parse_preview("<title>Solo &#233;ste</title>");
        assert_eq!(p.title.as_deref(), Some("Solo éste"));
        assert!(p.description.is_none());
        assert!(parse_preview("sin nada").title.is_none());
    }
}
