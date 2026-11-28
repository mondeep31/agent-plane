// agent-plane menu-bar app: runs the Bun server as a sidecar, keeps it alive,
// and offers Open / Connect phone / Start at login / Quit from the tray.
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const PORT: u16 = 4477;

struct Server(Arc<Mutex<Option<CommandChild>>>);

fn base_url() -> String {
    format!("http://127.0.0.1:{PORT}")
}

/// Spawn the server sidecar and restart it if it dies (unless we're quitting).
fn spawn_server(app: &AppHandle) {
    let handle = app.clone();
    let slot = app.state::<Server>().0.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let web_dir = handle
                .path()
                .resource_dir()
                .map(|d| d.join("web"))
                .ok()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            // GUI apps launched from Finder get a minimal PATH; include the usual CLI locations
            // so `claude`, `codex`, `cursor-agent`, `node` resolve like they do in Terminal.
            let home = std::env::var("HOME").unwrap_or_default();
            let path = format!(
                "{home}/.local/bin:{home}/.bun/bin:{home}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:{}",
                std::env::var("PATH").unwrap_or_default()
            );
            let cmd = match handle.shell().sidecar("agent-plane-server") {
                Ok(c) => c
                    .env("AGENT_PLANE_PORT", PORT.to_string())
                    .env("AGENT_PLANE_WEB", web_dir)
                    .env("PATH", path),
                Err(e) => {
                    eprintln!("sidecar missing: {e}");
                    return;
                }
            };
            let (mut rx, child) = match cmd.spawn() {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("failed to start server: {e}");
                    tokio_sleep(5).await;
                    continue;
                }
            };
            *slot.lock().unwrap() = Some(child);
            while let Some(ev) = rx.recv().await {
                match ev {
                    CommandEvent::Stdout(l) | CommandEvent::Stderr(l) => {
                        print!("{}", String::from_utf8_lossy(&l))
                    }
                    CommandEvent::Terminated(_) => break,
                    _ => {}
                }
            }
            if slot.lock().unwrap().take().is_none() {
                return; // quitting: child was taken by quit handler
            }
            tokio_sleep(2).await;
        }
    });
}

async fn tokio_sleep(secs: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_secs(secs))).await;
}

fn open_window(app: &AppHandle, label: &str, path: &str, title: &str, size: (f64, f64)) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let url = format!("{}{}", base_url(), path);
    let _ = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url.parse().unwrap()))
        .title(title)
        .inner_size(size.0, size.1)
        .min_inner_size(360.0, 480.0)
        .build();
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .manage(Server(Arc::new(Mutex::new(None))))
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // menu-bar only, no Dock icon

            spawn_server(app.handle());

            let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
            let open = MenuItem::with_id(app, "open", "Open agent-plane", true, None::<&str>)?;
            let connect = MenuItem::with_id(app, "connect", "Connect phone…", true, None::<&str>)?;
            let browser = MenuItem::with_id(app, "browser", "Open in browser", true, None::<&str>)?;
            let login = CheckMenuItem::with_id(app, "login", "Start at login", true, autostart_on, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit agent-plane", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&open, &connect, &browser, &PredefinedMenuItem::separator(app)?, &login, &PredefinedMenuItem::separator(app)?, &quit],
            )?;

            let login_item = login.clone();
            TrayIconBuilder::with_id("main")
                .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .icon_as_template(true)
                .tooltip("agent-plane")
                .menu(&menu)
                .on_menu_event(move |app, ev| match ev.id().as_ref() {
                    // Pairing via /pair sets the auth cookie in the app webview.
                    "open" => open_window(app, "main", "/connect-local", "agent-plane", (1100.0, 760.0)),
                    "connect" => open_window(app, "connect", "/connect", "Connect phone", (460.0, 640.0)),
                    "browser" => {
                        use tauri_plugin_opener::OpenerExt;
                        let _ = app.opener().open_url(format!("{}/connect", base_url()), None::<&str>);
                    }
                    "login" => {
                        let al = app.autolaunch();
                        let on = al.is_enabled().unwrap_or(false);
                        let _ = if on { al.disable() } else { al.enable() };
                        let _ = login_item.set_checked(!on);
                    }
                    "quit" => {
                        if let Some(child) = app.state::<Server>().0.lock().unwrap().take() {
                            let _ = child.kill();
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building agent-plane")
        .run(|_app, event| {
            // Closing windows must not quit the menu-bar app.
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
