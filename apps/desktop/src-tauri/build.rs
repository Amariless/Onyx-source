fn main() {
    // UnRAR (importar .rar) enlaza con -lpthread, pero en Android pthread va
    // dentro de la libc: una biblioteca vacía con ese nombre basta.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
        std::fs::write(out.join("libpthread.a"), b"!<arch>\n").expect("libpthread.a vacía");
        println!("cargo:rustc-link-search=native={}", out.display());
    }
    tauri_build::build()
}
