//! Texto de los PDF del proyecto, para que la búsqueda los encuentre (como
//! Joplin desde la 2.14). Se extrae en segundo plano y entra en el mismo
//! índice que las notas, con la ruta del PDF.

use std::path::Path;

/// PDF más grandes que esto no se leen (tardaría y casi nunca es texto).
const MAX_BYTES: u64 = 40 * 1024 * 1024;
/// Texto indexado por PDF como mucho (caracteres).
const MAX_CHARS: usize = 1_000_000;

pub fn is_pdf(rel: &str) -> bool {
    rel.to_ascii_lowercase().ends_with(".pdf")
}

/// El texto del PDF, o None si no se puede leer (protegido, escaneado, roto…).
pub fn extract(path: &Path) -> Option<String> {
    if std::fs::metadata(path).ok()?.len() > MAX_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    // un PDF mal hecho puede hacer que la biblioteca entre en pánico: no
    // debe tumbar la app
    let text = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
        .ok()?
        .ok()?;
    let mut out = String::with_capacity(text.len().min(MAX_CHARS));
    for word in text.split_whitespace() {
        if out.len() + word.len() + 1 > MAX_CHARS {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    (!out.is_empty()).then_some(out)
}

/// Nombre que se ve en los resultados («Manual.pdf» → «Manual»).
pub fn title(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    name.get(..name.len().saturating_sub(4))
        .unwrap_or(name)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un PDF mínimo de una página con `text` (Helvetica), con su tabla xref bien hecha.
    fn tiny_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_string(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, o) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).as_bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for off in offsets {
            out.extend(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
                objects.len() + 1
            )
            .as_bytes(),
        );
        out
    }

    #[test]
    fn lee_el_texto_de_un_pdf_y_no_se_cae_con_uno_roto() {
        let dir = tempfile::tempdir().unwrap();
        let ok = dir.path().join("Manual de uso.pdf");
        std::fs::write(&ok, tiny_pdf("Instrucciones del horno")).unwrap();
        let text = extract(&ok).expect("tiene texto");
        assert!(text.contains("Instrucciones del horno"), "{text:?}");
        let broken = dir.path().join("roto.pdf");
        std::fs::write(&broken, b"%PDF-1.4\nesto no es un pdf").unwrap();
        assert_eq!(extract(&broken), None);
        assert_eq!(title("Docs/Manual de uso.pdf"), "Manual de uso");
        assert!(is_pdf("a/B.PDF"));
    }
}
