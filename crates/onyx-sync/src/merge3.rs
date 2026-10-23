//! Fusión a tres bandas por líneas (diff3): lo que cambió solo en un lado se
//! aplica solo; lo que cambió distinto en los dos lados queda como conflicto
//! para que el usuario elija. Nunca se escriben marcadores `<<<<<<<` en disco.

use serde::Serialize;
use similar::{capture_diff_slices, Algorithm, DiffOp};
use ts_rs::TS;

/// Un trozo del resultado: texto común o un conflicto con las dos versiones.
#[derive(Serialize, Clone, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../packages/format/src/generated/")]
pub struct MergeChunk {
    /// same | conflict
    pub kind: String,
    /// Texto común (`same`)
    pub text: String,
    /// Versión local, remota y del ancestro común (`conflict`)
    pub ours: String,
    pub theirs: String,
    pub base: String,
}

impl MergeChunk {
    fn same(text: String) -> Self {
        MergeChunk {
            kind: "same".into(),
            text,
            ours: String::new(),
            theirs: String::new(),
            base: String::new(),
        }
    }
}

/// Resultado de fusionar: trozos y si quedó algún conflicto.
pub struct Merged {
    pub chunks: Vec<MergeChunk>,
    pub conflicts: usize,
}

impl Merged {
    /// Texto final si no hay conflictos.
    pub fn text(&self) -> Option<String> {
        (self.conflicts == 0).then(|| self.chunks.iter().map(|c| c.text.as_str()).collect())
    }
}

/// Fusiona `ours` y `theirs` desde su ancestro común `base`.
pub fn merge3(base: &str, ours: &str, theirs: &str) -> Merged {
    let b: Vec<&str> = base.split_inclusive('\n').collect();
    let o: Vec<&str> = ours.split_inclusive('\n').collect();
    let t: Vec<&str> = theirs.split_inclusive('\n').collect();
    let mo = matches(&b, &o);
    let mt = matches(&b, &t);

    let mut chunks: Vec<MergeChunk> = Vec::new();
    let mut conflicts = 0;
    let push_same = |chunks: &mut Vec<MergeChunk>, text: String| {
        if text.is_empty() {
            return;
        }
        match chunks.last_mut() {
            Some(last) if last.kind == "same" => last.text.push_str(&text),
            _ => chunks.push(MergeChunk::same(text)),
        }
    };

    let (mut i, mut j, mut k) = (0, 0, 0);
    loop {
        // tramo estable: la misma línea del ancestro sigue en los dos lados
        let mut m = 0;
        while i + m < b.len() && mo[i + m] == Some(j + m) && mt[i + m] == Some(k + m) {
            m += 1;
        }
        if m > 0 {
            push_same(&mut chunks, b[i..i + m].concat());
            i += m;
            j += m;
            k += m;
            continue;
        }
        // tramo inestable hasta la siguiente línea del ancestro presente en ambos
        let next = (i..b.len())
            .find(|&l| matches!((mo[l], mt[l]), (Some(x), Some(y)) if x >= j && y >= k));
        let (bi, oj, tk) = match next {
            Some(l) => (l, mo[l].unwrap(), mt[l].unwrap()),
            None => (b.len(), o.len(), t.len()),
        };
        let base_part = b[i..bi].concat();
        let ours_part = o[j..oj].concat();
        let theirs_part = t[k..tk].concat();
        if ours_part == theirs_part || theirs_part == base_part {
            push_same(&mut chunks, ours_part);
        } else if ours_part == base_part {
            push_same(&mut chunks, theirs_part);
        } else {
            conflicts += 1;
            chunks.push(MergeChunk {
                kind: "conflict".into(),
                text: String::new(),
                ours: ours_part,
                theirs: theirs_part,
                base: base_part,
            });
        }
        if next.is_none() {
            break;
        }
        i = bi;
        j = oj;
        k = tk;
    }
    Merged { chunks, conflicts }
}

/// Para cada línea de `a`, su línea igual en `b` según el diff (o None).
fn matches(a: &[&str], b: &[&str]) -> Vec<Option<usize>> {
    let mut out = vec![None; a.len()];
    for op in capture_diff_slices(Algorithm::Myers, a, b) {
        if let DiffOp::Equal {
            old_index,
            new_index,
            len,
        } = op
        {
            for n in 0..len {
                out[old_index + n] = Some(new_index + n);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cambios_en_zonas_distintas_se_fusionan_solos() {
        let base = "# T\n\nuno\n\ndos\n\ntres\n";
        let ours = "# T\n\nUNO\n\ndos\n\ntres\n";
        let theirs = "# T\n\nuno\n\ndos\n\nTRES\n";
        let m = merge3(base, ours, theirs);
        assert_eq!(m.text().unwrap(), "# T\n\nUNO\n\ndos\n\nTRES\n");
    }

    #[test]
    fn el_mismo_cambio_en_los_dos_lados_no_es_conflicto() {
        let m = merge3("a\nb\n", "a\nB\n", "a\nB\n");
        assert_eq!(m.text().unwrap(), "a\nB\n");
    }

    #[test]
    fn cambios_distintos_en_la_misma_linea_son_conflicto() {
        let m = merge3("a\nb\nc\n", "a\nmío\nc\n", "a\nsuyo\nc\n");
        assert_eq!(m.conflicts, 1);
        assert_eq!(m.chunks[0].text, "a\n");
        assert_eq!(m.chunks[1].ours, "mío\n");
        assert_eq!(m.chunks[1].theirs, "suyo\n");
        assert_eq!(m.chunks[1].base, "b\n");
        assert_eq!(m.chunks[2].text, "c\n");
    }

    #[test]
    fn sin_ancestro_comun_todo_distinto_es_un_conflicto() {
        let m = merge3("", "hola\n", "adiós\n");
        assert_eq!(m.conflicts, 1);
        let m = merge3("", "igual\n", "igual\n");
        assert_eq!(m.text().unwrap(), "igual\n");
    }

    #[test]
    fn inserciones_al_final_de_ambos_lados() {
        let m = merge3("a\n", "a\nb\n", "a\nc\n");
        assert_eq!(m.conflicts, 1);
        assert_eq!(m.chunks[0].text, "a\n");
        let m = merge3("a\nz\n", "a\nb\nz\n", "a\nz\nc\n");
        assert_eq!(m.text().unwrap(), "a\nb\nz\nc\n");
    }

    #[test]
    fn borrado_en_un_lado_y_nada_en_el_otro() {
        let m = merge3("a\nb\nc\n", "a\nc\n", "a\nb\nc\n");
        assert_eq!(m.text().unwrap(), "a\nc\n");
    }

    #[test]
    fn ultima_linea_sin_salto() {
        let m = merge3("a\nm\nb", "A\nm\nb", "a\nm\nb!");
        assert_eq!(m.text().unwrap(), "A\nm\nb!");
        // cambios en líneas vecinas: conflicto, como en git
        assert_eq!(merge3("a\nb", "A\nb", "a\nb!").conflicts, 1);
    }
}
