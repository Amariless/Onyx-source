//! Órdenes de terminal (`onyx update`, `onyx --version`): hacen lo suyo y
//! terminan, sin abrir la ventana. Solo en Linux: en Windows el instalador
//! cierra la app abierta, así que allí se actualiza desde dentro de Onyx.

use std::io::Write;
use tauri_plugin_updater::UpdaterExt;

const HELP: &str = "Onyx

  onyx            abre Onyx
  onyx update     busca una versión nueva y la instala
  onyx --version  versión instalada
  onyx --help     esta ayuda";

/// Atiende la orden, si la hay. Devuelve el código de salida (`None`: no era
/// una orden, se abre la app).
pub fn run(context: fn() -> tauri::Context) -> Option<i32> {
    match std::env::args().nth(1)?.as_str() {
        "update" | "--update" => Some(match update(context()) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("No se pudo actualizar: {e}");
                1
            }
        }),
        "--version" | "-V" => {
            println!("Onyx {}", context().package_info().version);
            Some(0)
        }
        "--help" | "-h" | "help" => {
            println!("{HELP}");
            Some(0)
        }
        _ => None,
    }
}

fn update(mut context: tauri::Context) -> anyhow::Result<()> {
    // el actualizador vive dentro de una app de Tauri, que necesita escritorio
    if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
        anyhow::bail!("hace falta una sesión de escritorio abierta");
    }
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)?;
    let current = app.package_info().version.clone();
    tauri::async_runtime::block_on(async {
        println!("Onyx {current} · buscando una versión nueva…");
        let Some(update) = app.updater()?.check().await? else {
            println!("Ya tienes la última versión.");
            return Ok(());
        };
        // solo la AppImage se puede sustituir a sí misma
        if std::env::var_os("APPIMAGE").is_none() {
            anyhow::bail!(
                "hay una versión nueva ({}), pero esta copia no es la AppImage: descárgala de https://github.com/Amariless/Onyx-releases/releases/latest",
                update.version
            );
        }
        let mut done = 0usize;
        // en una terminal, el porcentaje en la misma línea; si no (un registro), cada 10 %
        let tty = std::io::IsTerminal::is_terminal(&std::io::stdout());
        let mut shown = None;
        update
            .download_and_install(
                |chunk, total| {
                    done += chunk;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        let pct = done as u64 * 100 / total;
                        let step = if tty { pct } else { pct / 10 * 10 };
                        if shown == Some(step) {
                            return;
                        }
                        shown = Some(step);
                        if tty {
                            print!("\rDescargando Onyx {}… {step} %", update.version);
                        } else {
                            println!("Descargando Onyx {}… {step} %", update.version);
                        }
                        let _ = std::io::stdout().flush();
                    }
                },
                || println!("\nInstalando…"),
            )
            .await?;
        println!(
            "Listo: Onyx {}. Si lo tienes abierto, ciérralo y vuelve a abrirlo.",
            update.version
        );
        Ok(())
    })
}
