//! Asistente de IA conectable: Claude (API de Anthropic), Ollama (local) o
//! cualquier servidor compatible con OpenAI (LM Studio, llama.cpp, OpenAI…).
//!
//! Las peticiones salen desde Rust (la CSP de la interfaz no permite red) y la
//! respuesta llega a la UI en trozos por un `Channel`. La clave del proveedor
//! vive en el llavero del sistema, nunca en el vault ni en los ajustes.

use super::{blocking, AppState, CmdResult};
use anyhow::{anyhow, Result};
use onyx_sync::secrets::Secrets;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

/// Ajustes del asistente (en la configuración de la app, no en el vault).
#[derive(Serialize, Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct AiSettings {
    /// none | anthropic | ollama | openai
    pub provider: String,
    pub model: String,
    /// URL del servidor (Ollama / compatible con OpenAI)
    pub base_url: String,
    /// Hay una clave guardada en el llavero (solo lectura)
    #[serde(default)]
    pub has_key: bool,
}

impl Default for AiSettings {
    fn default() -> Self {
        AiSettings {
            provider: "none".into(),
            model: String::new(),
            base_url: String::new(),
            has_key: false,
        }
    }
}

/// Mensaje de la conversación con el asistente.
#[derive(Deserialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
pub struct AiMessage {
    /// user | assistant
    pub role: String,
    pub content: String,
}

/// Trozo de la respuesta que va llegando a la UI.
#[derive(Serialize, Clone, Debug, TS)]
#[ts(export, export_to = "../../../../packages/format/src/generated/")]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum AiEvent {
    Text { text: String },
    Done { stop: String },
    Error { message: String },
}

/// Peticiones en curso (para poder detenerlas).
#[derive(Default)]
pub struct AiRuns(Mutex<HashMap<String, Arc<AtomicBool>>>);

const ANTHROPIC_MODEL: &str = "claude-opus-5-5";

fn defaults(provider: &str) -> (&'static str, &'static str) {
    match provider {
        "anthropic" => (ANTHROPIC_MODEL, "https://api.anthropic.com"),
        "ollama" => ("llama3.2", "http://localhost:11434"),
        "openai" => ("gpt-4o-mini", "https://api.openai.com"),
        _ => ("", ""),
    }
}

fn config_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| anyhow!("{e}"))?
        .join("ai.json"))
}

fn secrets(app: &AppHandle) -> Result<Secrets> {
    Ok(Secrets::named(
        app.path().app_data_dir().map_err(|e| anyhow!("{e}"))?,
        "ai",
    ))
}

fn load(app: &AppHandle) -> AiSettings {
    let mut s: AiSettings = config_path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    s.has_key = secrets(app).ok().and_then(|x| x.get()).is_some();
    s
}

#[tauri::command]
pub async fn ai_settings(app: AppHandle) -> CmdResult<AiSettings> {
    blocking(move || Ok(load(&app))).await
}

/// Guarda los ajustes. `key`: `Some("")` borra la clave, `None` la deja igual.
#[tauri::command]
pub async fn ai_save_settings(
    app: AppHandle,
    settings: AiSettings,
    key: Option<String>,
) -> CmdResult<AiSettings> {
    blocking(move || {
        let path = config_path(&app)?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut clean = settings;
        clean.has_key = false;
        onyx_core::atomic_write(&path, &serde_json::to_string_pretty(&clean)?)?;
        match key.as_deref().map(str::trim) {
            Some("") => secrets(&app)?.delete(),
            Some(k) => {
                secrets(&app)?.set(k)?;
            }
            None => {}
        }
        Ok(load(&app))
    })
    .await
}

#[tauri::command]
pub fn ai_cancel(runs: State<'_, AiRuns>, id: String) {
    if let Some(flag) = runs.0.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

/// Pide una respuesta y la envía por `on_event` a medida que llega.
#[tauri::command]
pub async fn ai_run(
    app: AppHandle,
    state: State<'_, AppState>,
    runs: State<'_, AiRuns>,
    id: String,
    system: String,
    messages: Vec<AiMessage>,
    on_event: Channel<AiEvent>,
) -> CmdResult<()> {
    // la IA no necesita vault, pero sí que haya uno abierto (la usa el editor)
    state.current()?;
    let cancel = Arc::new(AtomicBool::new(false));
    runs.0.lock().unwrap().insert(id.clone(), cancel.clone());
    let settings = load(&app);
    let key = secrets(&app).ok().and_then(|s| s.get());
    let channel = on_event.clone();
    let result = blocking(move || {
        let send = |text: String| {
            let _ = channel.send(AiEvent::Text { text });
        };
        let stop = match settings.provider.as_str() {
            "anthropic" => anthropic(&settings, key.as_deref(), &system, &messages, &cancel, send),
            "ollama" => ollama(&settings, &system, &messages, &cancel, send),
            "openai" => openai(&settings, key.as_deref(), &system, &messages, &cancel, send),
            _ => Err(anyhow!("elige un proveedor de IA en Ajustes")),
        }?;
        Ok(stop)
    })
    .await;
    runs.0.lock().unwrap().remove(&id);
    match result {
        Ok(stop) => {
            let _ = on_event.send(AiEvent::Done { stop });
        }
        Err(e) => {
            let _ = on_event.send(AiEvent::Error { message: e.message });
        }
    }
    Ok(())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        // respuestas largas: sin límite total, pero sí entre trozos
        .timeout_read(Duration::from_secs(300))
        .user_agent("Onyx-notes")
        .build()
}

/// Mensaje legible de un error HTTP (el cuerpo suele traer la explicación).
fn http_error(e: ureq::Error) -> anyhow::Error {
    match e {
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            let detail = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| {
                    v.pointer("/error/message")
                        .or_else(|| v.get("error"))
                        .and_then(|m| m.as_str().map(String::from))
                })
                .unwrap_or(body);
            match code {
                401 | 403 => anyhow!("el proveedor rechazó la clave ({code}): {detail}"),
                429 => anyhow!("límite de uso del proveedor alcanzado; espera un poco ({detail})"),
                _ => anyhow!("el proveedor respondió {code}: {detail}"),
            }
        }
        ureq::Error::Transport(t) => anyhow!("sin conexión con el proveedor: {t}"),
    }
}

/// Lee un flujo línea a línea hasta el final o hasta que se cancele.
fn lines(
    resp: ureq::Response,
    cancel: &AtomicBool,
    mut on_line: impl FnMut(&str) -> Result<bool>,
) -> Result<()> {
    for line in BufReader::new(resp.into_reader()).lines() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if !on_line(&line?)? {
            break;
        }
    }
    Ok(())
}

fn model_of(s: &AiSettings) -> String {
    if s.model.trim().is_empty() {
        defaults(&s.provider).0.to_string()
    } else {
        s.model.trim().to_string()
    }
}

fn base_of(s: &AiSettings) -> String {
    let base = if s.base_url.trim().is_empty() {
        defaults(&s.provider).1
    } else {
        s.base_url.trim()
    };
    base.trim_end_matches('/').to_string()
}

/// Claude: Messages API con streaming (SSE). Con `fallbacks: "default"`, si
/// los filtros de seguridad rechazan la petición, la API la repite con el
/// modelo de respaldo que recomienda Anthropic.
fn anthropic(
    s: &AiSettings,
    key: Option<&str>,
    system: &str,
    messages: &[AiMessage],
    cancel: &AtomicBool,
    mut send: impl FnMut(String),
) -> Result<String> {
    let key =
        key.ok_or_else(|| anyhow!("falta la clave de la API de Anthropic en Ajustes → IA"))?;
    let body = serde_json::json!({
        "model": model_of(s),
        "max_tokens": 16000,
        "stream": true,
        "system": system,
        "messages": messages.iter().map(|m| serde_json::json!({ "role": m.role, "content": m.content })).collect::<Vec<_>>(),
        "fallbacks": "default",
    });
    let resp = agent()
        .post(&format!("{}/v1/messages", base_of(s)))
        .set("x-api-key", key)
        .set("anthropic-version", "2023-06-01")
        .set("anthropic-beta", "server-side-fallback-2026-07-01")
        .set("content-type", "application/json")
        .send_json(body)
        .map_err(http_error)?;
    let mut stop = String::from("end_turn");
    lines(resp, cancel, |line| {
        let Some(data) = line.strip_prefix("data:") else {
            return Ok(true);
        };
        let Ok(ev) = serde_json::from_str::<serde_json::Value>(data.trim()) else {
            return Ok(true);
        };
        match ev.get("type").and_then(|t| t.as_str()) {
            Some("content_block_delta") => {
                if ev.pointer("/delta/type").and_then(|t| t.as_str()) == Some("text_delta") {
                    if let Some(text) = ev.pointer("/delta/text").and_then(|t| t.as_str()) {
                        send(text.to_string());
                    }
                }
            }
            Some("message_delta") => {
                if let Some(r) = ev.pointer("/delta/stop_reason").and_then(|t| t.as_str()) {
                    stop = r.to_string();
                }
            }
            Some("error") => {
                let msg = ev
                    .pointer("/error/message")
                    .and_then(|m| m.as_str())
                    .unwrap_or("error del proveedor");
                return Err(anyhow!("{msg}"));
            }
            Some("message_stop") => return Ok(false),
            _ => {}
        }
        Ok(true)
    })?;
    if stop == "refusal" {
        return Err(anyhow!("el modelo declinó responder a esta petición"));
    }
    Ok(stop)
}

/// Ollama local: `/api/chat` en streaming (una línea JSON por trozo).
fn ollama(
    s: &AiSettings,
    system: &str,
    messages: &[AiMessage],
    cancel: &AtomicBool,
    mut send: impl FnMut(String),
) -> Result<String> {
    let mut all = vec![serde_json::json!({ "role": "system", "content": system })];
    all.extend(
        messages
            .iter()
            .map(|m| serde_json::json!({ "role": m.role, "content": m.content })),
    );
    let resp = agent()
        .post(&format!("{}/api/chat", base_of(s)))
        .send_json(serde_json::json!({ "model": model_of(s), "messages": all, "stream": true }))
        .map_err(http_error)?;
    lines(resp, cancel, |line| {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
            return Ok(true);
        };
        if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
            return Err(anyhow!("Ollama: {err}"));
        }
        if let Some(text) = v.pointer("/message/content").and_then(|t| t.as_str()) {
            send(text.to_string());
        }
        Ok(!v.get("done").and_then(|d| d.as_bool()).unwrap_or(false))
    })?;
    Ok("end_turn".into())
}

/// Servidores compatibles con OpenAI: `/v1/chat/completions` con SSE.
fn openai(
    s: &AiSettings,
    key: Option<&str>,
    system: &str,
    messages: &[AiMessage],
    cancel: &AtomicBool,
    mut send: impl FnMut(String),
) -> Result<String> {
    let mut all = vec![serde_json::json!({ "role": "system", "content": system })];
    all.extend(
        messages
            .iter()
            .map(|m| serde_json::json!({ "role": m.role, "content": m.content })),
    );
    let base = base_of(s);
    let url = if base.ends_with("/v1") {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    };
    let mut req = agent().post(&url);
    if let Some(k) = key {
        req = req.set("authorization", &format!("Bearer {k}"));
    }
    let resp = req
        .send_json(serde_json::json!({ "model": model_of(s), "messages": all, "stream": true }))
        .map_err(http_error)?;
    let mut stop = String::from("end_turn");
    lines(resp, cancel, |line| {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Ok(true);
        };
        if data == "[DONE]" {
            return Ok(false);
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else {
            return Ok(true);
        };
        if let Some(text) = v
            .pointer("/choices/0/delta/content")
            .and_then(|t| t.as_str())
        {
            send(text.to_string());
        }
        if let Some(r) = v
            .pointer("/choices/0/finish_reason")
            .and_then(|t| t.as_str())
        {
            stop = r.to_string();
        }
        Ok(true)
    })?;
    Ok(stop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Servidor HTTP de una sola respuesta: devuelve `body` tal cual.
    fn serve(status: &str, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let status = status.to_string();
        let handle = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            // cabeceras y cuerpo pueden llegar en lecturas distintas
            let mut raw = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                let n = sock.read(&mut buf).unwrap();
                raw.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&raw).to_string();
                if let Some(end) = text.find("\r\n\r\n") {
                    let len = text[..end]
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                        })
                        .unwrap_or(0);
                    if raw.len() >= end + 4 + len || n == 0 {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            let request = String::from_utf8_lossy(&raw).to_string();
            let resp = format!(
                "HTTP/1.1 {status}\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            sock.write_all(resp.as_bytes()).unwrap();
            request
        });
        (url, handle)
    }

    fn settings(provider: &str, url: &str) -> AiSettings {
        AiSettings {
            provider: provider.into(),
            model: String::new(),
            base_url: url.into(),
            has_key: true,
        }
    }

    fn msg() -> Vec<AiMessage> {
        vec![AiMessage {
            role: "user".into(),
            content: "hola".into(),
        }]
    }

    #[test]
    fn anthropic_streaming_y_cabeceras() {
        let (url, server) = serve(
            "200 OK",
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"\"}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hola \"}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"mundo\"}}\n\nevent: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let mut out = String::new();
        let stop = anthropic(
            &settings("anthropic", &url),
            Some("k-prueba"),
            "sys",
            &msg(),
            &AtomicBool::new(false),
            |t| out.push_str(&t),
        )
        .unwrap();
        assert_eq!((out.as_str(), stop.as_str()), ("Hola mundo", "end_turn"));
        let req = server.join().unwrap().to_lowercase();
        assert!(req.starts_with("post /v1/messages"));
        assert!(req.contains("x-api-key: k-prueba"));
        assert!(req.contains("anthropic-version: 2023-06-01"));
        assert!(req.contains("anthropic-beta: server-side-fallback-2026-07-01"));
        assert!(req.contains("\"model\":\"claude-opus-5-5\""));
        assert!(req.contains("\"fallbacks\":\"default\""));
    }

    #[test]
    fn anthropic_rechazo_y_errores() {
        let (url, _s) = serve(
            "200 OK",
            "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"}}\n\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let err = anthropic(
            &settings("anthropic", &url),
            Some("k"),
            "",
            &msg(),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert!(err.to_string().contains("declinó"));
        let (url, _s) = serve("401 Unauthorized", "{\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key\"}}");
        let err = anthropic(
            &settings("anthropic", &url),
            Some("k"),
            "",
            &msg(),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert!(err.to_string().contains("invalid x-api-key"), "{err}");
        let err = anthropic(
            &settings("anthropic", "http://x"),
            None,
            "",
            &msg(),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert!(err.to_string().contains("clave"));
    }

    #[test]
    fn ollama_y_openai() {
        let (url, server) = serve(
            "200 OK",
            "{\"message\":{\"role\":\"assistant\",\"content\":\"Ho\"},\"done\":false}\n{\"message\":{\"role\":\"assistant\",\"content\":\"la\"},\"done\":false}\n{\"done\":true}\n",
        );
        let mut out = String::new();
        ollama(
            &settings("ollama", &url),
            "sys",
            &msg(),
            &AtomicBool::new(false),
            |t| out.push_str(&t),
        )
        .unwrap();
        assert_eq!(out, "Hola");
        assert!(server.join().unwrap().starts_with("POST /api/chat"));

        let (url, server) = serve(
            "200 OK",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Ho\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"la\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
        );
        let mut out = String::new();
        let stop = openai(
            &settings("openai", &format!("{url}/v1")),
            Some("sk"),
            "sys",
            &msg(),
            &AtomicBool::new(false),
            |t| out.push_str(&t),
        )
        .unwrap();
        assert_eq!((out.as_str(), stop.as_str()), ("Hola", "stop"));
        let req = server.join().unwrap().to_lowercase();
        assert!(req.starts_with("post /v1/chat/completions"));
        assert!(req.contains("authorization: bearer sk"));
    }
}
