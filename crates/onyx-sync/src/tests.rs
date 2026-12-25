//! Dos "equipos" (A y B) contra un remoto local (repositorio desnudo).

use super::*;
use std::fs;
use tempfile::TempDir;

struct World {
    _tmp: TempDir,
    remote: String,
    a: PathBuf,
    b: PathBuf,
}

fn author() -> Author {
    Author {
        name: "Prueba".into(),
        email: "prueba@example.com".into(),
    }
}

fn no_auth() -> Auth {
    Auth::default()
}

/// A con notas y subidas; B clonado de ahí.
fn world() -> World {
    let tmp = TempDir::new().unwrap();
    let remote = tmp.path().join("remoto.git");
    // como GitHub: el remoto vacío apunta a main
    Repository::init_bare(&remote)
        .unwrap()
        .set_head("refs/heads/main")
        .unwrap();
    let a = tmp.path().join("a");
    fs::create_dir_all(&a).unwrap();
    fs::write(a.join("Nota.md"), "# Nota\n\nuno\n\ndos\n\ntres\n").unwrap();
    fs::write(a.join("Foto.png"), [0u8, 1, 2, 3]).unwrap();
    let ga = GitSync::new(&a);
    ga.init(&author()).unwrap();
    let remote_url = remote.to_string_lossy().to_string();
    ga.set_remote(&remote_url).unwrap();
    assert_eq!(
        ga.sync(&no_auth(), &author(), "a").unwrap().outcome,
        "pushed"
    );
    let b = tmp.path().join("b");
    clone(&remote_url, &b, &no_auth()).unwrap();
    World {
        _tmp: tmp,
        remote: remote_url,
        a,
        b,
    }
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).unwrap()
}

#[test]
fn init_crea_gitignore_y_primer_commit() {
    let w = world();
    assert!(read(&w.a.join(".gitignore")).contains(".trash/"));
    let st = GitSync::new(&w.a).status().unwrap();
    assert!(st.enabled);
    assert_eq!(st.branch, "main");
    assert_eq!(st.changes, 0);
    assert_eq!((st.ahead, st.behind), (0, 0));
    assert_eq!(st.remote.as_deref(), Some(w.remote.as_str()));
    assert_eq!(read(&w.b.join("Nota.md")), read(&w.a.join("Nota.md")));
}

#[test]
fn un_vault_sin_git_no_esta_activado() {
    let tmp = TempDir::new().unwrap();
    let g = GitSync::new(tmp.path());
    assert!(!g.status().unwrap().enabled);
    let err = g.sync(&no_auth(), &author(), "x").unwrap_err();
    assert_eq!(err.downcast_ref::<SyncError>(), Some(&SyncError::NotRepo));
}

#[test]
fn sin_remoto_solo_guarda_un_commit() {
    let tmp = TempDir::new().unwrap();
    fs::write(tmp.path().join("x.md"), "x\n").unwrap();
    let g = GitSync::new(tmp.path());
    g.init(&author()).unwrap();
    fs::write(tmp.path().join("x.md"), "y\n").unwrap();
    assert_eq!(g.status().unwrap().changes, 1);
    assert_eq!(
        g.sync(&no_auth(), &author(), "c").unwrap().outcome,
        "committed"
    );
    assert_eq!(g.status().unwrap().changes, 0);
}

#[test]
fn cambios_de_otro_equipo_se_traen() {
    let w = world();
    fs::write(
        w.b.join("Nota.md"),
        "# Nota\n\nuno\n\ndos\n\nTRES desde B\n",
    )
    .unwrap();
    fs::write(w.b.join("Nueva.md"), "nueva\n").unwrap();
    assert_eq!(
        GitSync::new(&w.b)
            .sync(&no_auth(), &author(), "b")
            .unwrap()
            .outcome,
        "pushed"
    );

    let r = GitSync::new(&w.a).sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(r.outcome, "pulled");
    assert_eq!(
        r.changed,
        vec!["Nota.md".to_string(), "Nueva.md".to_string()]
    );
    assert!(read(&w.a.join("Nota.md")).contains("TRES desde B"));
    assert_eq!(read(&w.a.join("Nueva.md")), "nueva\n");
    assert_eq!(r.status.changes, 0);
}

#[test]
fn ediciones_en_zonas_distintas_se_fusionan_solas() {
    let w = world();
    fs::write(w.b.join("Nota.md"), "# Nota\n\nuno\n\ndos\n\nTRES (B)\n").unwrap();
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    fs::write(w.a.join("Nota.md"), "# Nota\n\nUNO (A)\n\ndos\n\ntres\n").unwrap();
    let r = GitSync::new(&w.a).sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(r.outcome, "merged");
    assert_eq!(
        read(&w.a.join("Nota.md")),
        "# Nota\n\nUNO (A)\n\ndos\n\nTRES (B)\n"
    );
    // B recibe la fusión
    let r = GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    assert_eq!(r.outcome, "pulled");
    assert_eq!(
        read(&w.b.join("Nota.md")),
        "# Nota\n\nUNO (A)\n\ndos\n\nTRES (B)\n"
    );
}

#[test]
fn conflicto_de_texto_no_toca_el_disco_hasta_resolver() {
    let w = world();
    fs::write(w.b.join("Nota.md"), "# Nota\n\nuno\n\ndos de B\n\ntres\n").unwrap();
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    let mine = "# Nota\n\nuno\n\ndos de A\n\ntres\n";
    fs::write(w.a.join("Nota.md"), mine).unwrap();
    let ga = GitSync::new(&w.a);
    let r = ga.sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(r.outcome, "conflicts");
    assert!(r.status.merging);
    assert_eq!(r.conflicts.len(), 1);
    let c = &r.conflicts[0];
    assert_eq!((c.path.as_str(), c.kind.as_str()), ("Nota.md", "text"));
    let conflict = c.chunks.iter().find(|ch| ch.kind == "conflict").unwrap();
    assert_eq!(conflict.ours, "dos de A\n");
    assert_eq!(conflict.theirs, "dos de B\n");
    // el vault sigue intacto, sin marcadores
    assert_eq!(read(&w.a.join("Nota.md")), mine);

    let resolved = "# Nota\n\nuno\n\ndos de A y de B\n\ntres\n";
    let r = ga
        .resolve(
            &no_auth(),
            &author(),
            "a",
            &[Resolution {
                path: "Nota.md".into(),
                choice: "content".into(),
                content: Some(resolved.into()),
            }],
        )
        .unwrap();
    assert_eq!(r.outcome, "merged");
    assert!(!r.status.merging);
    assert_eq!(read(&w.a.join("Nota.md")), resolved);
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    assert_eq!(read(&w.b.join("Nota.md")), resolved);
}

#[test]
fn conflicto_binario_y_de_borrado() {
    let w = world();
    fs::write(w.b.join("Foto.png"), [9u8, 9, 9]).unwrap();
    fs::write(w.b.join("Nota.md"), "# Nota\n\nuno\n\ndos\n\ntres (B)\n").unwrap();
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    fs::write(w.a.join("Foto.png"), [7u8, 7]).unwrap();
    fs::remove_file(w.a.join("Nota.md")).unwrap();
    let ga = GitSync::new(&w.a);
    let r = ga.sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(r.outcome, "conflicts");
    let mut kinds: Vec<_> = r
        .conflicts
        .iter()
        .map(|c| (c.path.clone(), c.kind.clone(), c.deleted_by.clone()))
        .collect();
    kinds.sort();
    assert_eq!(
        kinds,
        vec![
            ("Foto.png".into(), "binary".into(), None),
            ("Nota.md".into(), "deleted".into(), Some("ours".into())),
        ]
    );
    let r = ga
        .resolve(
            &no_auth(),
            &author(),
            "a",
            &[
                Resolution {
                    path: "Foto.png".into(),
                    choice: "theirs".into(),
                    content: None,
                },
                Resolution {
                    path: "Nota.md".into(),
                    choice: "theirs".into(),
                    content: None,
                },
            ],
        )
        .unwrap();
    assert_eq!(r.outcome, "merged");
    assert_eq!(fs::read(w.a.join("Foto.png")).unwrap(), vec![9u8, 9, 9]);
    assert!(read(&w.a.join("Nota.md")).contains("tres (B)"));
}

#[test]
fn ediciones_durante_el_conflicto_entran_en_la_fusion() {
    let w = world();
    fs::write(w.b.join("Nota.md"), "# Nota\n\nB\n\ndos\n\ntres\n").unwrap();
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    fs::write(w.a.join("Nota.md"), "# Nota\n\nA\n\ndos\n\ntres\n").unwrap();
    let ga = GitSync::new(&w.a);
    assert_eq!(
        ga.sync(&no_auth(), &author(), "a").unwrap().outcome,
        "conflicts"
    );
    // mientras el diálogo está abierto se crea otra nota
    fs::write(w.a.join("Otra.md"), "otra\n").unwrap();
    let r = ga
        .resolve(
            &no_auth(),
            &author(),
            "a",
            &[Resolution {
                path: "Nota.md".into(),
                choice: "ours".into(),
                content: None,
            }],
        )
        .unwrap();
    assert_eq!(r.outcome, "merged");
    assert_eq!(read(&w.a.join("Otra.md")), "otra\n");
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    assert_eq!(read(&w.b.join("Otra.md")), "otra\n");
    assert!(read(&w.b.join("Nota.md")).contains("\nA\n"));
}

#[test]
fn vaults_creados_por_separado_se_unen() {
    let w = world();
    // C crea su propio repositorio y luego se conecta al mismo remoto
    let c = w.a.parent().unwrap().join("c");
    fs::create_dir_all(&c).unwrap();
    fs::write(c.join("Desde C.md"), "nota de C\n").unwrap();
    fs::write(c.join("Nota.md"), "# Nota\n\nuno\n\ndos\n\ntres\n").unwrap();
    let gc = GitSync::new(&c);
    gc.init(&author()).unwrap();
    gc.set_remote(&w.remote).unwrap();
    let r = gc.sync(&no_auth(), &author(), "c").unwrap();
    assert_eq!(r.outcome, "merged");
    // lo de A llega y lo de C se conserva; la nota igual en ambos no choca
    assert!(c.join("Foto.png").exists());
    assert_eq!(read(&c.join("Desde C.md")), "nota de C\n");
    GitSync::new(&w.a).sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(read(&w.a.join("Desde C.md")), "nota de C\n");
}

#[test]
fn abortar_deja_todo_como_estaba() {
    let w = world();
    fs::write(w.b.join("Nota.md"), "x de B\n").unwrap();
    GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    fs::write(w.a.join("Nota.md"), "x de A\n").unwrap();
    let ga = GitSync::new(&w.a);
    ga.sync(&no_auth(), &author(), "a").unwrap();
    let st = ga.abort().unwrap();
    assert!(!st.merging);
    assert_eq!(read(&w.a.join("Nota.md")), "x de A\n");
    let err = ga.resolve(&no_auth(), &author(), "a", &[]).unwrap_err();
    assert_eq!(err.downcast_ref::<SyncError>(), Some(&SyncError::NoMerge));
}

#[test]
fn clonar_un_remoto_cuyo_head_apunta_a_otra_rama() {
    let w = world();
    let bare = Repository::open_bare(&w.remote).unwrap();
    bare.set_head("refs/heads/master").unwrap();
    let c = w.a.parent().unwrap().join("c");
    clone(&w.remote, &c, &no_auth()).unwrap();
    assert_eq!(read(&c.join("Nota.md")), read(&w.a.join("Nota.md")));
    assert_eq!(GitSync::new(&c).status().unwrap().branch, "main");
}

#[test]
fn clonar_en_carpeta_con_archivos_falla() {
    let w = world();
    let err = clone(&w.remote, &w.a, &no_auth()).unwrap_err();
    assert_eq!(err.downcast_ref::<SyncError>(), Some(&SyncError::NotEmpty));
}

#[test]
fn urls_de_remoto() {
    let token = Auth {
        token: Some("t".into()),
    };
    assert_eq!(
        transport_url("git@github.com:yo/notas.git", &token).unwrap(),
        "https://github.com/yo/notas.git"
    );
    let err = transport_url("git@gitlab.com:yo/notas.git", &token).unwrap_err();
    assert_eq!(
        err.downcast_ref::<SyncError>(),
        Some(&SyncError::SshUnsupported)
    );
    assert_eq!(
        strip_userinfo("https://yo:secreto@github.com/yo/n.git"),
        "https://github.com/yo/n.git"
    );
    assert_eq!(strip_userinfo("/ruta/local.git"), "/ruta/local.git");
}

/// Red real: `cargo test -p onyx-sync -- --ignored` (comprueba HTTPS/TLS).
#[test]
#[ignore]
fn clonar_de_github_por_https() {
    let tmp = TempDir::new().unwrap();
    let dest = tmp.path().join("hola");
    clone(
        "https://github.com/octocat/Hello-World.git",
        &dest,
        &no_auth(),
    )
    .unwrap();
    assert!(dest.join("README").exists());
}

/// Red real: un token inválido es un error de credenciales (no de red).
#[test]
#[ignore]
fn api_de_github_con_token_invalido() {
    let err = github::user("token-invalido").unwrap_err();
    assert_eq!(err.downcast_ref::<SyncError>(), Some(&SyncError::Auth));
}

#[test]
fn desconectar_el_remoto_deja_el_historial_y_solo_guarda_en_local() {
    let w = world();
    let ga = GitSync::new(&w.a);
    let st = ga.remove_remote().unwrap();
    assert_eq!(st.remote, None);
    assert_eq!((st.ahead, st.behind), (0, 0));
    assert!(st.last_commit.is_some());
    fs::write(w.a.join("Otra.md"), "otra\n").unwrap();
    assert_eq!(
        ga.sync(&no_auth(), &author(), "local").unwrap().outcome,
        "committed"
    );
    // y se puede volver a conectar
    assert_eq!(
        ga.set_remote(&w.remote).unwrap().remote.as_deref(),
        Some(w.remote.as_str())
    );
}

#[test]
fn nombres_de_repositorio_de_github() {
    use github::full_name;
    assert_eq!(
        full_name("https://github.com/ana/notas.git").as_deref(),
        Some("ana/notas")
    );
    assert_eq!(
        full_name("https://github.com/ana/notas").as_deref(),
        Some("ana/notas")
    );
    assert_eq!(
        full_name("git@github.com:ana/notas.git").as_deref(),
        Some("ana/notas")
    );
    assert_eq!(full_name("https://gitlab.com/ana/notas.git"), None);
    assert_eq!(full_name("https://github.com/ana"), None);
}

#[test]
fn el_repositorio_no_convierte_finales_de_linea_y_admite_rutas_largas() {
    let w = world();
    for dir in [&w.a, &w.b] {
        let repo = Repository::open(dir).unwrap();
        let local = repo
            .config()
            .unwrap()
            .open_level(git2::ConfigLevel::Local)
            .unwrap();
        assert_eq!(local.get_bool("core.autocrlf").ok(), Some(false), "{dir:?}");
        assert_eq!(local.get_bool("core.longpaths").ok(), Some(true), "{dir:?}");
    }
    // en el clonado, la nota llega tal cual (LF)
    assert_eq!(
        fs::read_to_string(w.b.join("Nota.md")).unwrap(),
        "# Nota\n\nuno\n\ndos\n\ntres\n"
    );
}

/// Un temporal que quedó al cerrarse la app a mitad de guardar (o el de un
/// guardado en curso) no se sube ni llega a los otros equipos.
#[test]
fn los_temporales_de_guardado_no_se_suben() {
    let w = world();
    fs::write(w.a.join("Nota.md.onyx-tmp"), "# Nota\n\nuno a medi").unwrap();
    fs::write(w.a.join(".0123456789abcdef.onyx-tmp"), "x").unwrap();
    fs::write(w.a.join("Otra.md"), "otra\n").unwrap();
    let r = GitSync::new(&w.a).sync(&no_auth(), &author(), "a").unwrap();
    assert_eq!(r.status.changes, 0, "ni cuentan como cambios pendientes");
    let r = GitSync::new(&w.b).sync(&no_auth(), &author(), "b").unwrap();
    assert_eq!(r.changed, vec!["Otra.md".to_string()]);
    assert!(!w.b.join("Nota.md.onyx-tmp").exists());
}
