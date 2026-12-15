// pidrassil desktop shell - PROTOTYPE.
// A native window that shows your keeper's web UI, plus what a browser tab can't do:
// a tray icon, staying alive when the window is closed, and notifications when a chat
// needs you or finishes. On Windows the window has no system title bar: winctl.js draws
// minimize/maximize/close buttons into every page. The keeper's page may only move,
// minimize, maximize and close the window; only the bundled setup page (dist/index.html)
// can call the commands below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    ipc::CapabilityBuilder,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;

#[derive(Default, Clone, Serialize, Deserialize)]
struct Config {
    url: String,
}

#[derive(Default)]
struct AppState {
    cfg: Mutex<Config>,
    told_about_tray: Mutex<bool>,
    /// keeper origins already allowed to use the window buttons
    allowed: Mutex<HashSet<String>>,
}

/// The window buttons and title-bar dragging, injected into every page on Windows.
const WINCTL: &str = include_str!("winctl.js");

/// Let the keeper's page at this origin move, minimize, maximize and close the window, and nothing else.
fn allow_window_buttons(app: &AppHandle, origin: &str) -> Result<(), String> {
    if !cfg!(windows) || !app.state::<AppState>().allowed.lock().unwrap().insert(origin.to_string()) {
        return Ok(());
    }
    let n = app.state::<AppState>().allowed.lock().unwrap().len();
    let cap = CapabilityBuilder::new(format!("keeper-window-{n}"))
        .remote(format!("{origin}/*"))
        .local(false)
        .window("main")
        .permission("core:window:allow-minimize")
        .permission("core:window:allow-toggle-maximize")
        .permission("core:window:allow-internal-toggle-maximize")
        .permission("core:window:allow-is-maximized")
        .permission("core:window:allow-start-dragging")
        .permission("core:window:allow-close");
    app.add_capability(cap).map_err(|e| e.to_string())
}

fn cfg_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("keeper.json"))
}

fn load_cfg(app: &AppHandle) -> Config {
    cfg_path(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_cfg(app: &AppHandle, cfg: &Config) -> Result<(), String> {
    let path = cfg_path(app).ok_or("No config folder on this system")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&path, serde_json::to_string_pretty(cfg).unwrap()).map_err(|e| e.to_string())
}

/// Split the URL the keeper prints ("http://home.tailnet.ts.net:4747/?token=…") into origin and token.
fn parse(url: &str) -> Result<(String, String), String> {
    let u = Url::parse(url.trim()).map_err(|_| "That is not a URL. Paste the whole line the keeper prints.".to_string())?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err("The URL must start with http:// or https://".into());
    }
    let token = u
        .query_pairs()
        .find(|(k, _)| k == "token")
        .map(|(_, v)| v.to_string())
        .filter(|t| !t.is_empty())
        .ok_or("The URL has no ?token=… part. Copy the full URL the keeper prints.")?;
    Ok((u.origin().ascii_serialization(), token))
}

fn friendly(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "No answer from the keeper. Is Tailscale connected on this PC?".into()
    } else if e.is_connect() {
        "Could not reach the keeper. Check that Tailscale is connected and the keeper is running.".into()
    } else {
        e.to_string()
    }
}

async fn get(origin: &str, token: &str, path: &str) -> Result<Value, String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let res = client.get(format!("{origin}{path}")).bearer_auth(token).send().await.map_err(friendly)?;
    if res.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err("The keeper rejected the token. Copy its URL again; the token may have changed.".into());
    }
    if !res.status().is_success() {
        return Err(format!("The keeper answered {}", res.status()));
    }
    res.json::<Value>().await.map_err(|e| e.to_string())
}

/// The bundled setup page. Its origin differs per platform.
fn setup_url(edit: bool) -> Url {
    let base = if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" };
    let mut u = Url::parse(base).unwrap();
    if edit {
        u.set_query(Some("edit=1"));
    }
    u
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

#[tauri::command]
fn saved_url(app: AppHandle) -> String {
    app.state::<AppState>().cfg.lock().unwrap().url.clone()
}

/// Check the keeper answers with this token, remember the URL, and open the keeper's page.
#[tauri::command]
async fn connect(app: AppHandle, url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    let (origin, token) = parse(&url)?;
    get(&origin, &token, "/api/machines").await?;
    if let Err(e) = allow_window_buttons(&app, &origin) {
        eprintln!("window buttons stay off on the keeper's page: {e}");
    }
    let cfg = Config { url: url.clone() };
    save_cfg(&app, &cfg)?;
    *app.state::<AppState>().cfg.lock().unwrap() = cfg;
    let w = app.get_webview_window("main").ok_or("The window is gone")?;
    w.navigate(Url::parse(&url).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Every chat on every machine the keeper knows: key -> (status, title, machine).
async fn snapshot(origin: &str, token: &str) -> Result<HashMap<String, (String, String, String)>, String> {
    let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>();
    let machines = get(origin, token, "/api/machines").await?;
    let mut out = HashMap::new();
    for m in machines["machines"].as_array().into_iter().flatten() {
        let key = m["key"].as_str().unwrap_or("");
        let kind = m["kind"].as_str().unwrap_or("local");
        let name = m["name"].as_str().unwrap_or("").to_string();
        let path = match kind {
            "agent" if m["status"] != "online" => continue,
            "agent" => format!("/m/{}/api/tree", enc(key)),
            "workspace" => format!("/api/tree?host={}", enc(&name)),
            _ => "/api/tree".to_string(),
        };
        let Ok(tree) = get(origin, token, &path).await else { continue };
        for p in tree["projects"].as_array().into_iter().flatten() {
            for c in p["chats"].as_array().into_iter().flatten() {
                let id = format!("{key}|{}", c["id"].as_str().unwrap_or(""));
                let status = c["status"].as_str().unwrap_or("").to_string();
                let title = c["title"].as_str().unwrap_or("A chat").to_string();
                out.insert(id, (status, title, name.clone()));
            }
        }
    }
    Ok(out)
}

/// Poll the keeper and raise a notification when a chat starts needing you or finishes,
/// unless the window is already in front of you.
fn watch(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last: Option<HashMap<String, (String, String, String)>> = None;
        loop {
            let url = app.state::<AppState>().cfg.lock().unwrap().url.clone();
            if let Ok((origin, token)) = parse(&url) {
                if let Ok(now) = snapshot(&origin, &token).await {
                    let waiting = now.values().filter(|c| c.0 == "needs-you").count();
                    if let Some(tray) = app.tray_by_id("main") {
                        let tip = if waiting > 0 { format!("pidrassil: {waiting} chat(s) need you") } else { "pidrassil".into() };
                        let _ = tray.set_tooltip(Some(tip));
                    }
                    let in_front = app
                        .get_webview_window("main")
                        .map(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
                        .unwrap_or(false);
                    if let (Some(prev), false) = (&last, in_front) {
                        for (id, (status, title, machine)) in &now {
                            let before = prev.get(id).map(|c| c.0.as_str());
                            if before == Some(status.as_str()) {
                                continue;
                            }
                            match (before, status.as_str()) {
                                (_, "needs-you") => notify(&app, "A chat needs you", &format!("{title} · {machine}")),
                                (Some("running"), "idle") => notify(&app, "Chat finished", &format!("{title} · {machine}")),
                                _ => {}
                            }
                        }
                    }
                    last = Some(now);
                }
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

fn main() {
    tauri::Builder::default()
        // a second launch just brings the existing window forward
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_notification::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![saved_url, connect])
        .setup(|app| {
            let handle = app.handle().clone();
            *app.state::<AppState>().cfg.lock().unwrap() = load_cfg(&handle);

            // HTML drag and drop stays with the page (images dropped on the chat get attached)
            let mut win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("pidrassil")
                .inner_size(1400.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .disable_drag_drop_handler();
            if cfg!(windows) {
                // no system title bar: the pages draw their own buttons (winctl.js); the shadow keeps resize edges
                win = win.decorations(false).shadow(true).initialization_script(WINCTL);
            }
            win.build()?;

            let open = MenuItem::with_id(app, "open", "Open pidrassil", true, None::<&str>)?;
            let change = MenuItem::with_id(app, "change", "Change keeper…", true, None::<&str>)?;
            let reload = MenuItem::with_id(app, "reload", "Reconnect", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &reload, &change, &sep, &quit])?;
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().cloned().ok_or("no app icon")?)
                .tooltip("pidrassil")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id.as_ref() {
                    "open" => show(app),
                    "reload" | "change" => {
                        show(app);
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.navigate(setup_url(ev.id.as_ref() == "change"));
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;

            watch(handle);
            Ok(())
        })
        // closing the window keeps the app in the tray, so notifications keep coming
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                let app = window.app_handle();
                let state = app.state::<AppState>();
                let first_time = !std::mem::replace(&mut *state.told_about_tray.lock().unwrap(), true);
                if first_time {
                    notify(app, "pidrassil is still running", "It stays in the tray and tells you when a chat needs you. Quit from the tray icon.");
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running pidrassil");
}
