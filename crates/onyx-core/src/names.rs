//! Nombres de archivo: el nombre ES el título (como Obsidian). Solo se
//! quitan los caracteres que el sistema de archivos o los wikilinks no
//! admiten; acentos, espacios y mayúsculas se conservan.

/// Caracteres prohibidos en Windows/macOS/Linux o con significado en `[[…]]`.
/// El `#` se admite al final de una palabra («C#», «F# avanzado»): en un
/// wikilink solo separa un título si va seguido de algo (`[[Nota#Título]]`),
/// así que un `#` pegado a más texto («#3») sí se quita.
const FORBIDDEN: &[char] = &['\\', '/', ':', '*', '?', '"', '<', '>', '|', '^', '[', ']'];

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Convierte un título en un nombre de archivo válido (sin extensión).
/// Devuelve `None` si no queda nada utilizable.
pub fn sanitize_name(title: &str) -> Option<String> {
    let chars: Vec<char> = title.chars().collect();
    let replaced: String = chars
        .iter()
        .enumerate()
        .map(|(i, &c)| {
            let hash_inside = c == '#' && !crate::links::hash_in_name(chars.get(i + 1).copied());
            if FORBIDDEN.contains(&c) || c.is_control() || hash_inside {
                ' '
            } else {
                c
            }
        })
        .collect();
    let mut name = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    // Windows no admite nombres terminados en punto o espacio
    while name.ends_with('.') || name.ends_with(' ') {
        name.pop();
    }
    let name = name.trim_start_matches('.').trim().to_string();
    if name.is_empty() {
        return None;
    }
    let mut name = truncate_bytes(&name, 180).to_string();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(&name)) {
        name.push_str(" _");
    }
    Some(name)
}

fn truncate_bytes(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].trim_end()
}

/// Primer nombre libre: `base.ext`, `base 1.ext`, `base 2.ext`…
pub fn unique_name(base: &str, ext: &str, taken: impl Fn(&str) -> bool) -> String {
    let dot = if ext.is_empty() { "" } else { "." };
    let first = format!("{base}{dot}{ext}");
    if !taken(&first) {
        return first;
    }
    (1..)
        .map(|n| format!("{base} {n}{dot}{ext}"))
        .find(|candidate| !taken(candidate))
        .expect("siempre hay un nombre libre")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conserva_acentos_y_espacios() {
        assert_eq!(
            sanitize_name("Diseño y más ideas"),
            Some("Diseño y más ideas".into())
        );
    }

    #[test]
    fn quita_caracteres_prohibidos() {
        assert_eq!(
            sanitize_name("a/b:c*d?\"e<f>g|h#i^j[k]"),
            Some("a b c d e f g h i j k".into())
        );
        assert_eq!(
            sanitize_name("  fin con punto. "),
            Some("fin con punto".into())
        );
        assert_eq!(sanitize_name(".oculta"), Some("oculta".into()));
        assert_eq!(sanitize_name("   "), None);
        assert_eq!(sanitize_name("///"), None);
    }

    #[test]
    fn nombres_reservados_de_windows() {
        assert_eq!(sanitize_name("con"), Some("con _".into()));
    }

    #[test]
    fn nombre_unico_con_sufijo() {
        let taken = ["Nota.md", "Nota 1.md"];
        assert_eq!(
            unique_name("Nota", "md", |n| taken.contains(&n)),
            "Nota 2.md"
        );
        assert_eq!(unique_name("Otra", "md", |n| taken.contains(&n)), "Otra.md");
    }

    #[test]
    fn trunca_sin_romper_utf8() {
        let largo = "ñ".repeat(200);
        let s = sanitize_name(&largo).unwrap();
        assert!(s.len() <= 180);
        assert!(s.chars().all(|c| c == 'ñ'));
    }

    #[test]
    fn almohadilla_al_final_de_palabra() {
        assert_eq!(
            sanitize_name("Programación con Unity C#"),
            Some("Programación con Unity C#".into())
        );
        assert_eq!(sanitize_name("C# avanzado"), Some("C# avanzado".into()));
        assert_eq!(sanitize_name("Tema #3"), Some("Tema 3".into()));
    }
}
