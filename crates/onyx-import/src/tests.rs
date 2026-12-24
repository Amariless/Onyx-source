use super::*;
use std::io::Write;
use tempfile::TempDir;

const P: &str = "0123456789abcdef0123456789abcdef"; // Proyecto
const I: &str = "11111111111111111111111111111111"; // Idea
const T: &str = "22222222222222222222222222222222"; // base Tareas
const C: &str = "33333333333333333333333333333333"; // fila Comprar

/// Export de Notion de prueba: página con subpágina, imagen y base de datos.
fn export() -> Vec<(String, Vec<u8>)> {
    vec![
        (
            format!("Proyecto {P}.md"),
            format!(
                "# Proyecto\n\nVer [Idea](Proyecto%20{P}/Idea%20{I}.md), la [base](Proyecto%20{P}/Tareas%20{T}.csv) y [web](https://ejemplo.com).\n\n![foto.png](Proyecto%20{P}/foto.png)\n\nOtra forma: [Idea](https://www.notion.so/Idea-{I})\n"
            )
            .into_bytes(),
        ),
        (
            format!("Proyecto {P}/Idea {I}.md"),
            format!("# Idea\n\nVuelve a [Proyecto](../Proyecto%20{P}.md) o a [la portada](../Proyecto%20{P}.md).\n").into_bytes(),
        ),
        (format!("Proyecto {P}/foto.png"), vec![1, 2, 3]),
        (
            format!("Proyecto {P}/Tareas {T}.csv"),
            "\u{feff}Name,Estado,Fecha,Hecho,Tags,Horas,Relacionado\nComprar,En curso,\"October 22, 2026\",Yes,\"a, b\",3,Idea (../Idea%2011111111111111111111111111111111.md)\n".as_bytes().to_vec(),
        ),
        (
            format!("Proyecto {P}/Tareas {T}/Comprar {C}.md"),
            format!(
                "# Comprar\n\nEstado: En curso\nFecha: October 22, 2026 3:05 PM\nHecho: Yes\nTags: a, b\nHoras: 3\nRelacionado: Idea (../Idea%20{I}.md)\n\nCuerpo con: dos puntos.\n"
            )
            .into_bytes(),
        ),
    ]
}

fn write_dir(root: &Path) {
    for (rel, bytes) in export() {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
    }
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))
}

#[test]
fn importa_una_carpeta_exportada() {
    let tmp = TempDir::new().unwrap();
    let src = tmp.path().join("export");
    write_dir(&src);
    let vault = tmp.path().join("vault");
    fs::create_dir_all(&vault).unwrap();

    let r = import_notion(&src, &vault, "Notion").unwrap();
    assert_eq!((r.notes, r.bases, r.files), (3, 1, 1));
    assert_eq!(r.folder, "Notion");
    let n = vault.join("Notion");

    // página con subpáginas = Página.md + Página/ ; sin el `# Título` duplicado
    let proyecto = read(&n.join("Proyecto.md"));
    assert!(
        proyecto.starts_with(
            "Ver [[Idea]], la [[Notion/Proyecto/Tareas.base|base]] y [web](https://ejemplo.com)."
        ),
        "{proyecto}"
    );
    assert!(proyecto.contains("![foto.png](<Proyecto/foto.png>)"));
    assert!(proyecto.contains("Otra forma: [[Idea]]"));
    assert!(!proyecto.contains("# Proyecto"));

    let idea = read(&n.join("Proyecto/Idea.md"));
    assert_eq!(idea, "Vuelve a [[Proyecto]] o a [[Proyecto|la portada]].\n");
    assert_eq!(
        fs::read(n.join("Proyecto/foto.png")).unwrap(),
        vec![1, 2, 3]
    );

    // fila de la base: propiedades tipadas en el frontmatter
    let fila = read(&n.join("Proyecto/Tareas/Comprar.md"));
    assert!(fila.starts_with("---\n"), "{fila}");
    let (fm, body) = fila[4..].split_once("---\n\n").unwrap();
    let props: serde_yaml::Mapping = serde_yaml::from_str(fm).unwrap();
    assert_eq!(props["Estado"], Value::from("En curso"));
    assert_eq!(props["Fecha"], Value::from("2026-10-22T15:05"));
    assert_eq!(props["Hecho"], Value::Bool(true));
    assert_eq!(props["Horas"], Value::from(3));
    assert_eq!(props["Tags"], Value::Sequence(vec!["a".into(), "b".into()]));
    assert_eq!(
        props["Relacionado"],
        Value::Sequence(vec!["[[Idea]]".into()])
    );
    assert_eq!(body, "Cuerpo con: dos puntos.\n");

    // la base mira la carpeta de sus filas y muestra sus columnas
    let base: serde_yaml::Value =
        serde_yaml::from_str(&read(&n.join("Proyecto/Tareas.base"))).unwrap();
    assert_eq!(
        base["filters"]["and"][0],
        Value::from("file.inFolder(\"Notion/Proyecto/Tareas\")")
    );
    let order: Vec<&str> = base["views"][0]["order"]
        .as_sequence()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(
        order,
        vec![
            "file.name",
            "Estado",
            "Fecha",
            "Hecho",
            "Tags",
            "Horas",
            "Relacionado"
        ]
    );
}

#[test]
fn importa_un_zip_con_zips_dentro_sin_pisar_nada() {
    let tmp = TempDir::new().unwrap();
    // zip interior con el export
    let mut inner = Vec::new();
    {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut inner));
        for (rel, bytes) in export() {
            z.start_file(rel, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(&bytes).unwrap();
        }
        z.finish().unwrap();
    }
    let outer = tmp.path().join("Export.zip");
    {
        let mut z = zip::ZipWriter::new(fs::File::create(&outer).unwrap());
        z.start_file(
            "Export-Part-1.zip",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        z.write_all(&inner).unwrap();
        z.finish().unwrap();
    }
    let vault = tmp.path().join("vault");
    fs::create_dir_all(vault.join("Notion")).unwrap();
    fs::write(vault.join("Idea.md"), "otra idea\n").unwrap();

    let r = import_notion(&outer, &vault, "Notion").unwrap();
    // la carpeta Notion ya existía: va a «Notion 1»
    assert_eq!(r.folder, "Notion 1");
    assert_eq!(r.notes, 3);
    // ya había un «Idea.md» en el vault: el enlace lleva la ruta completa
    let proyecto = read(&vault.join("Notion 1/Proyecto.md"));
    assert!(
        proyecto.contains("[[Notion 1/Proyecto/Idea|Idea]]"),
        "{proyecto}"
    );
    assert_eq!(read(&vault.join("Idea.md")), "otra idea\n");
}

#[test]
fn importa_en_la_raiz_de_un_proyecto_nuevo() {
    let tmp = TempDir::new().unwrap();
    let src = tmp.path().join("export");
    write_dir(&src);
    let vault = tmp.path().join("vault");
    fs::create_dir_all(vault.join("_onyx")).unwrap();
    // ya hay una página «Proyecto»: la importada no la pisa
    fs::write(vault.join("Proyecto.md"), "mía\n").unwrap();
    // una configuración escrita a mano que no es JSON válido no se pisa
    let config = "{ \"theme\": \"dark\", }\n";
    fs::write(vault.join("_onyx/config.json"), config).unwrap();

    let r = import_notion(&src, &vault, "").unwrap();
    assert_eq!(read(&vault.join("_onyx/config.json")), config);
    assert_eq!(r.folder, "");
    assert_eq!(r.notes, 3);
    assert_eq!(read(&vault.join("Proyecto.md")), "mía\n");
    assert!(vault.join("Proyecto 1.md").is_file());
    assert!(vault.join("Proyecto 1/Idea.md").is_file());
    assert!(!vault.join("Proyecto").exists());
}

#[test]
fn sin_paginas_avisa_del_formato() {
    let tmp = TempDir::new().unwrap();
    fs::write(tmp.path().join("foto.png"), [1, 2]).unwrap();
    let vault = tmp.path().join("v");
    fs::create_dir_all(&vault).unwrap();
    let err = import_notion(tmp.path(), &vault, "Notion").unwrap_err();
    assert!(err.to_string().contains("HTML"), "{err}");
}

/// `tests-data/notion-export.rar` (hecho con `rar a -r`): dos páginas Markdown
/// y un chat exportado en HTML que enlaza a una de ellas.
#[test]
fn importa_un_rar_con_paginas_html() {
    let tmp = TempDir::new().unwrap();
    let rar = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests-data/notion-export.rar");
    let vault = tmp.path().join("vault");
    fs::create_dir_all(&vault).unwrap();

    let r = import_notion(&rar, &vault, "Notion").unwrap();
    assert_eq!(r.notes, 3);
    let n = vault.join("Notion");
    assert_eq!(
        read(&n.join("Proyecto.md")),
        "Ver [[Idea]] y el [[Chat|chat]].\n"
    );
    let chat = read(&n.join("Chat.md"));
    assert!(chat.contains("**Tú:** ¿Qué es la [[Idea]]?"), "{chat}");
    assert!(
        chat.contains("**Notion AI:** Una página de ejemplo."),
        "{chat}"
    );
    assert!(
        chat.contains("uno") && !chat.contains("color:red"),
        "{chat}"
    );
    assert!(!n.join("Chat.html").exists());
}

#[test]
fn una_carpeta_con_html_no_se_modifica() {
    let tmp = TempDir::new().unwrap();
    let src = tmp.path().join("export");
    fs::create_dir_all(&src).unwrap();
    fs::write(src.join("Chat.html"), "<p>Hola <em>mundo</em></p>").unwrap();
    let vault = tmp.path().join("vault");
    fs::create_dir_all(&vault).unwrap();

    import_notion(&src, &vault, "Notion").unwrap();
    assert_eq!(read(&vault.join("Notion/Chat.md")).trim(), "Hola *mundo*");
    assert!(src.join("Chat.html").exists() && !src.join("Chat.md").exists());
}

#[test]
fn enlaces_html_a_md() {
    assert_eq!(
        html_links_to_md(
            "[a](P%20x.html#t) [b](https://x.com/y.html) [c](f.png) [d](adjunto.html)",
            |p| p == "P%20x.html"
        ),
        "[a](P%20x.md#t) [b](https://x.com/y.html) [c](f.png) [d](adjunto.html)"
    );
    assert_eq!(enclosed(Path::new("a/../b")), None);
    assert_eq!(enclosed(Path::new("/etc/x")), None);
    assert_eq!(enclosed(Path::new("./a/b")), Some(PathBuf::from("a/b")));
}

#[test]
fn piezas() {
    assert_eq!(split_id(&format!("Idea {I}")), ("Idea", Some(I)));
    assert_eq!(split_id("Sin id"), ("Sin id", None));
    assert_eq!(percent_decode("Idea%20%C3%A9"), "Idea é");
    assert_eq!(normalize("a/b/../c"), Some("a/c".into()));
    assert_eq!(normalize("../x"), None);
    assert_eq!(relative("Notion/A", "Notion/B/f.png"), "../B/f.png");
    assert_eq!(parse_date("March 3, 2025"), Some("2025-03-03".into()));
    assert_eq!(
        parse_date("December 1, 2025 12:30 AM"),
        Some("2025-12-01T00:30".into())
    );
    assert_eq!(parse_date("hola"), None);
    assert_eq!(
        csv_header("\u{feff}Name,\"A, b\",\"x\"\"y\"\nfila"),
        vec!["Name", "A, b", "x\"y"]
    );
}

/// Importa un export real (para revisarlo a mano):
/// `ONYX_NOTION_EXPORT=export.zip ONYX_NOTION_OUT=carpeta cargo test -p onyx-import export_real`
#[test]
fn export_real() {
    let (Ok(src), Ok(out)) = (
        std::env::var("ONYX_NOTION_EXPORT"),
        std::env::var("ONYX_NOTION_OUT"),
    ) else {
        return;
    };
    let report = import_notion(Path::new(&src), Path::new(&out), "").unwrap();
    eprintln!("{report:?}");
}
