//! Colores del escritorio para el tema «Colores del escritorio»: fondo,
//! superficie, texto y acento tal como los tiene el sistema.
//!
//! - KDE: `~/.config/kdeglobals` (colores completos).
//! - GNOME, Cinnamon y otros: claro/oscuro y acento del portal
//!   `org.freedesktop.appearance`, y los colores de `gtk.css` si el usuario
//!   los definió.
//! - Windows: acento y claro/oscuro del registro.
//!
//! Lo que falte lo completa la interfaz con la paleta de Onyx (y comprueba el
//! contraste). Solo se lee y se vigila cuando alguien elige el tema: los
//! cambios llegan por inotify y por la señal del portal, sin sondeos.

use crate::AppState;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

/// Colores del sistema, en `#rrggbb`; `None` si el sistema no lo dice.
#[derive(Serialize, Clone, Debug, Default, PartialEq, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct SystemColors {
    /// "dark" o "light", si el sistema lo dice
    pub scheme: Option<String>,
    pub bg: Option<String>,
    pub surface: Option<String>,
    pub text: Option<String>,
    pub text_dim: Option<String>,
    pub accent: Option<String>,
    /// De dónde salen: "kde", "gtk", "portal", "windows" o vacío
    pub source: String,
}

#[derive(Default)]
pub struct SystemColorsState {
    current: parking_lot::Mutex<Option<SystemColors>>,
    watching: AtomicBool,
}

fn hex(r: u8, g: u8, b: u8) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// `61,174,233` (KDE) o `#3daee9` → `#3daee9`.
fn parse_color(v: &str) -> Option<String> {
    let v = v.trim();
    if let Some(h) = v.strip_prefix('#') {
        // h[..6] corta por bytes: con un carácter no ASCII ahí, panic
        if !h.is_ascii() {
            return None;
        }
        let h = match h.len() {
            6 => h.to_string(),
            8 => h[..6].to_string(),
            3 => h.chars().flat_map(|c| [c, c]).collect(),
            _ => return None,
        };
        u32::from_str_radix(&h, 16).ok()?;
        return Some(format!("#{}", h.to_ascii_lowercase()));
    }
    let inner = v
        .strip_prefix("rgba(")
        .or_else(|| v.strip_prefix("rgb("))
        .map(|s| s.trim_end_matches(')'))
        .unwrap_or(v);
    let parts: Vec<u8> = inner
        .split(',')
        .take(3)
        .map(|p| p.trim().parse::<u8>())
        .collect::<Result<_, _>>()
        .ok()?;
    (parts.len() == 3).then(|| hex(parts[0], parts[1], parts[2]))
}

/// Un archivo tipo INI (`kdeglobals`): sección → clave → valor.
fn ini_get<'a>(text: &'a str, section: &str, key: &str) -> Option<&'a str> {
    let mut inside = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            inside = line == format!("[{section}]");
            continue;
        }
        if inside {
            if let Some((k, v)) = line.split_once('=') {
                if k.trim() == key {
                    return Some(v.trim());
                }
            }
        }
    }
    None
}

fn from_kde(text: &str) -> Option<SystemColors> {
    let get = |s: &str, k: &str| ini_get(text, s, k).and_then(parse_color);
    let bg = get("Colors:Window", "BackgroundNormal")?;
    Some(SystemColors {
        scheme: None,
        surface: get("Colors:View", "BackgroundNormal"),
        text: get("Colors:Window", "ForegroundNormal"),
        text_dim: get("Colors:Window", "ForegroundInactive"),
        accent: get("General", "AccentColor")
            .or_else(|| get("Colors:Selection", "BackgroundNormal")),
        bg: Some(bg),
        source: "kde".into(),
    })
}

/// `@define-color nombre valor;` de un gtk.css del usuario (libadwaita o GTK 3).
fn from_gtk_css(text: &str) -> Option<SystemColors> {
    let mut defs = std::collections::HashMap::new();
    for line in text.lines() {
        let Some(rest) = line.trim().strip_prefix("@define-color") else {
            continue;
        };
        let rest = rest.trim().trim_end_matches(';');
        if let Some((name, value)) = rest.split_once(char::is_whitespace) {
            if let Some(c) = parse_color(value) {
                defs.insert(name.trim().to_string(), c);
            }
        }
    }
    let pick = |names: &[&str]| names.iter().find_map(|n| defs.get(*n).cloned());
    let colors = SystemColors {
        scheme: None,
        bg: pick(&["window_bg_color", "theme_bg_color"]),
        surface: pick(&["view_bg_color", "theme_base_color"]),
        text: pick(&["window_fg_color", "theme_fg_color"]),
        text_dim: None,
        accent: pick(&["accent_bg_color", "accent_color", "theme_selected_bg_color"]),
        source: "gtk".into(),
    };
    (colors.bg.is_some() || colors.accent.is_some()).then_some(colors)
}

#[cfg(target_os = "linux")]
fn config_dir() -> std::path::PathBuf {
    std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| {
            std::path::PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".config")
        })
}

#[cfg(target_os = "linux")]
fn is_kde() -> bool {
    std::env::var("XDG_CURRENT_DESKTOP")
        .map(|d| d.to_ascii_lowercase().split(':').any(|p| p == "kde"))
        .unwrap_or(false)
}

/// Claro/oscuro y acento del portal (`org.freedesktop.appearance`).
#[cfg(target_os = "linux")]
fn from_portal() -> (Option<String>, Option<String>) {
    use zbus::zvariant::{OwnedValue, Value};
    let Ok(conn) = zbus::blocking::Connection::session() else {
        return (None, None);
    };
    let Ok(proxy) = zbus::blocking::Proxy::new(
        &conn,
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Settings",
    ) else {
        return (None, None);
    };
    let read = |key: &str| -> Option<OwnedValue> {
        let args = ("org.freedesktop.appearance", key);
        proxy
            .call::<_, _, OwnedValue>("ReadOne", &args)
            // portales viejos: solo `Read`, que lo envuelve en otra variante
            .or_else(|_| proxy.call::<_, _, OwnedValue>("Read", &args))
            .ok()
    };
    fn unwrap(v: &Value<'_>) -> Value<'static> {
        match v {
            Value::Value(inner) => unwrap(inner),
            other => other
                .try_to_owned()
                .map(Value::from)
                .unwrap_or(Value::U32(0)),
        }
    }
    let scheme = read("color-scheme").and_then(|v| match unwrap(&v) {
        Value::U32(1) => Some("dark".to_string()),
        Value::U32(2) => Some("light".to_string()),
        _ => None,
    });
    let accent = read("accent-color").and_then(|v| match unwrap(&v) {
        Value::Structure(s) => {
            let f: Vec<f64> = s
                .fields()
                .iter()
                .filter_map(|x| match x {
                    Value::F64(n) => Some(*n),
                    _ => None,
                })
                .collect();
            // fuera de 0..1 = «sin acento»
            (f.len() == 3 && f.iter().all(|n| (0.0..=1.0).contains(n))).then(|| {
                hex(
                    (f[0] * 255.0).round() as u8,
                    (f[1] * 255.0).round() as u8,
                    (f[2] * 255.0).round() as u8,
                )
            })
        }
        _ => None,
    });
    (scheme, accent)
}

#[cfg(windows)]
fn from_windows() -> SystemColors {
    use windows_registry::CURRENT_USER;
    let accent = CURRENT_USER
        .open(r"Software\Microsoft\Windows\DWM")
        .and_then(|k| k.get_u32("AccentColor"))
        .ok()
        // ABGR
        .map(|v| {
            hex(
                (v & 0xff) as u8,
                ((v >> 8) & 0xff) as u8,
                ((v >> 16) & 0xff) as u8,
            )
        });
    let scheme = CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|k| k.get_u32("AppsUseLightTheme"))
        .ok()
        .map(|v| if v == 0 { "dark" } else { "light" }.to_string());
    SystemColors {
        source: if accent.is_some() || scheme.is_some() {
            "windows".into()
        } else {
            String::new()
        },
        scheme,
        accent,
        ..Default::default()
    }
}

/// Lee los colores del sistema ahora.
pub fn read() -> SystemColors {
    #[cfg(target_os = "linux")]
    {
        let dir = config_dir();
        let mut c = SystemColors::default();
        if is_kde() {
            if let Some(k) = std::fs::read_to_string(dir.join("kdeglobals"))
                .ok()
                .as_deref()
                .and_then(from_kde)
            {
                c = k;
            }
        }
        if c.bg.is_none() {
            for f in ["gtk-4.0/gtk.css", "gtk-3.0/gtk.css"] {
                if let Some(g) = std::fs::read_to_string(dir.join(f))
                    .ok()
                    .as_deref()
                    .and_then(from_gtk_css)
                {
                    c = g;
                    break;
                }
            }
        }
        let (scheme, accent) = from_portal();
        c.scheme = scheme;
        if c.accent.is_none() {
            c.accent = accent;
        }
        if c.source.is_empty() && (c.scheme.is_some() || c.accent.is_some()) {
            c.source = "portal".into();
        }
        c
    }
    #[cfg(windows)]
    {
        from_windows()
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        SystemColors::default()
    }
}

/// Vuelve a leer y, si cambió, avisa a la interfaz.
pub fn refresh(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.system_colors.watching.load(Ordering::Relaxed) {
        return;
    }
    let colors = read();
    let mut current = state.system_colors.current.lock();
    if current.as_ref() != Some(&colors) {
        *current = Some(colors.clone());
        drop(current);
        let _ = app.emit("system-colors", colors);
    }
}

/// Empieza a vigilar los cambios (una sola vez): archivos de colores e
/// inotify; la señal del portal en su propio hilo.
#[cfg(target_os = "linux")]
fn watch(app: &AppHandle) {
    use notify::{RecursiveMode, Watcher};
    let dir = config_dir();
    let handle = app.clone();
    let watched = ["kdeglobals", "gtk.css"];
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(e) = res else { return };
        if e.paths.iter().any(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| watched.contains(&n))
        }) {
            refresh(&handle);
        }
    });
    if let Ok(mut w) = watcher {
        for d in [dir.clone(), dir.join("gtk-4.0"), dir.join("gtk-3.0")] {
            if d.is_dir() {
                let _ = w.watch(&d, RecursiveMode::NonRecursive);
            }
        }
        // vive lo que la app
        std::mem::forget(w);
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let Ok(conn) = zbus::blocking::Connection::session() else {
            return;
        };
        let Ok(proxy) = zbus::blocking::Proxy::new(
            &conn,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Settings",
        ) else {
            return;
        };
        let Ok(signals) = proxy.receive_signal("SettingChanged") else {
            return;
        };
        for msg in signals {
            let ns: Option<(String, String)> = msg
                .body()
                .deserialize::<(String, String, zbus::zvariant::OwnedValue)>()
                .ok()
                .map(|(n, k, _)| (n, k));
            if ns.is_some_and(|(n, _)| n == "org.freedesktop.appearance") {
                refresh(&handle);
            }
        }
    });
}

/// Los colores del sistema. La primera vez empieza a vigilar sus cambios
/// (llegan con el evento `system-colors`).
#[tauri::command]
pub async fn system_colors(
    app: AppHandle,
    state: State<'_, AppState>,
) -> crate::CmdResult<SystemColors> {
    if !state.system_colors.watching.swap(true, Ordering::Relaxed) {
        #[cfg(target_os = "linux")]
        watch(&app);
    }
    let colors = tauri::async_runtime::spawn_blocking(read)
        .await
        .unwrap_or_default();
    *state.system_colors.current.lock() = Some(colors.clone());
    let _ = app;
    Ok(colors)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colores_de_kde() {
        let kde = "[General]\nAccentColor=61,174,233\n\n[Colors:Window]\nBackgroundNormal=32,35,38\nForegroundNormal=252,252,252\nForegroundInactive=161,169,177\n\n[Colors:View]\nBackgroundNormal=20,22,24\n";
        let c = from_kde(kde).unwrap();
        assert_eq!(c.bg.as_deref(), Some("#202326"));
        assert_eq!(c.surface.as_deref(), Some("#141618"));
        assert_eq!(c.text.as_deref(), Some("#fcfcfc"));
        assert_eq!(c.text_dim.as_deref(), Some("#a1a9b1"));
        assert_eq!(c.accent.as_deref(), Some("#3daee9"));
        // sin acento propio: el de la selección
        let c = from_kde("[Colors:Window]\nBackgroundNormal=239,240,241\n[Colors:Selection]\nBackgroundNormal=1,2,3\n").unwrap();
        assert_eq!(c.accent.as_deref(), Some("#010203"));
        assert!(from_kde("[General]\nColorScheme=Breeze\n").is_none());
    }

    /// Contra un portal de verdad (en un bus D-Bus de prueba):
    /// `cargo test --lib portal_de_verdad -- --ignored --nocapture`
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn portal_de_verdad() {
        println!("portal: {:?}", from_portal());
    }

    #[test]
    fn un_color_con_caracteres_raros_no_rompe() {
        // 8 bytes tras «#» pero no ASCII: antes h[..6] partía un carácter
        assert_eq!(parse_color("#aaaaañb"), None);
        assert_eq!(parse_color("#ñññ"), None);
        assert_eq!(parse_color("#3584E4ff"), Some("#3584e4".into()));
    }

    #[test]
    fn colores_de_gtk_css() {
        let css = "/* mío */\n@define-color accent_bg_color #3584E4;\n@define-color window_bg_color rgb(36, 36, 36);\n@define-color window_fg_color #fff;\n";
        let c = from_gtk_css(css).unwrap();
        assert_eq!(c.accent.as_deref(), Some("#3584e4"));
        assert_eq!(c.bg.as_deref(), Some("#242424"));
        assert_eq!(c.text.as_deref(), Some("#ffffff"));
        assert!(from_gtk_css("window { color: red; }").is_none());
    }
}
