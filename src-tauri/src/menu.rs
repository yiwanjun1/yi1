use std::collections::HashMap;
use std::sync::Mutex;

use serde::Deserialize;
use tauri::menu::MenuItem;
use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::{Emitter, WebviewUrl, WebviewWindowBuilder};
use tauri::{Manager, Runtime};

pub struct MenuItemRegistry<R: Runtime> {
    items: Mutex<HashMap<String, MenuItem<R>>>,
}

impl<R: Runtime> Default for MenuItemRegistry<R> {
    fn default() -> Self {
        Self {
            items: Mutex::new(HashMap::new()),
        }
    }
}

impl<R: Runtime> MenuItemRegistry<R> {
    fn register(&self, id: &str, item: &MenuItem<R>) {
        if let Ok(mut items) = self.items.lock() {
            items.insert(id.to_string(), item.clone());
        }
    }

    fn set_accelerator(&self, id: &str, accelerator: Option<&str>) -> tauri::Result<bool> {
        let item = match self.items.lock() {
            Ok(items) => items.get(id).cloned(),
            Err(_) => return Ok(false),
        };
        if let Some(item) = item {
            item.set_accelerator(accelerator)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct MenuAcceleratorUpdate {
    pub id: String,
    pub accelerator: Option<String>,
}

#[tauri::command]
pub fn menu_set_accelerators<R: Runtime>(
    app: tauri::AppHandle<R>,
    updates: Vec<MenuAcceleratorUpdate>,
) -> Result<(), String> {
    let registry = app.state::<MenuItemRegistry<R>>();
    for update in updates {
        registry
            .set_accelerator(&update.id, update.accelerator.as_deref())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(crate) fn uses_simplified_chinese<R: Runtime>(app: &tauri::AppHandle<R>) -> bool {
    crate::frontend_workflow::is_workflow_app(app)
}

fn about_label<R: Runtime>(app: &tauri::AppHandle<R>) -> String {
    let name = &app.package_info().name;
    if uses_simplified_chinese(app) {
        format!("关于 {name}")
    } else {
        format!("About {name}")
    }
}

pub(crate) fn build_menu<R: tauri::Runtime>(
    handle: &tauri::AppHandle<R>,
) -> tauri::Result<Menu<R>> {
    let registry = handle.state::<MenuItemRegistry<R>>();
    let chinese = uses_simplified_chinese(handle);
    let label = |english: &'static str, translated: &'static str| {
        if chinese {
            translated
        } else {
            english
        }
    };
    let system_label = |translated: &'static str| chinese.then_some(translated);
    let app_name = &handle.package_info().name;
    let hide_label = chinese.then(|| format!("隐藏 {app_name}"));
    let quit_label = chinese.then(|| format!("退出 {app_name}"));
    let about_item = MenuItemBuilder::with_id("about", about_label(handle)).build(handle)?;
    let check_updates_item = MenuItemBuilder::with_id(
        "check_for_updates",
        label("Check for Updates...", "检查更新…"),
    )
    .build(handle)?;
    let settings_item =
        MenuItemBuilder::with_id("file_open_settings", label("Settings...", "设置…"))
            .accelerator("CmdOrCtrl+,")
            .build(handle)?;
    let app_menu = Submenu::with_items(
        handle,
        app_name,
        true,
        &[
            &about_item,
            &check_updates_item,
            &settings_item,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::services(handle, system_label("服务"))?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::hide(handle, hide_label.as_deref())?,
            &PredefinedMenuItem::hide_others(handle, system_label("隐藏其他应用"))?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::quit(handle, quit_label.as_deref())?,
        ],
    )?;

    let new_agent_item =
        MenuItemBuilder::with_id("file_new_agent", label("New Agent", "新建 Agent"))
            .build(handle)?;
    let new_worktree_agent_item = MenuItemBuilder::with_id(
        "file_new_worktree_agent",
        label("New Worktree Agent", "新建工作树 Agent"),
    )
    .build(handle)?;
    let new_clone_agent_item = MenuItemBuilder::with_id(
        "file_new_clone_agent",
        label("New Clone Agent", "新建克隆 Agent"),
    )
    .build(handle)?;
    let add_workspace_item = MenuItemBuilder::with_id(
        "file_add_workspace",
        label("Add Workspaces...", "添加工作区…"),
    )
    .build(handle)?;
    let add_workspace_from_url_item = MenuItemBuilder::with_id(
        "file_add_workspace_from_url",
        label("Add Workspace from URL...", "从网址添加工作区…"),
    )
    .build(handle)?;

    registry.register("file_new_agent", &new_agent_item);
    registry.register("file_new_worktree_agent", &new_worktree_agent_item);
    registry.register("file_new_clone_agent", &new_clone_agent_item);

    #[cfg(target_os = "linux")]
    let file_menu = {
        let close_window_item =
            MenuItemBuilder::with_id("file_close_window", label("Close Window", "关闭窗口"))
                .build(handle)?;
        let quit_item =
            MenuItemBuilder::with_id("file_quit", label("Quit", "退出")).build(handle)?;
        Submenu::with_items(
            handle,
            label("File", "文件"),
            true,
            &[
                &new_agent_item,
                &new_worktree_agent_item,
                &new_clone_agent_item,
                &PredefinedMenuItem::separator(handle)?,
                &add_workspace_item,
                &add_workspace_from_url_item,
                &PredefinedMenuItem::separator(handle)?,
                &close_window_item,
                &quit_item,
            ],
        )?
    };
    #[cfg(not(target_os = "linux"))]
    let file_menu = Submenu::with_items(
        handle,
        label("File", "文件"),
        true,
        &[
            &new_agent_item,
            &new_worktree_agent_item,
            &new_clone_agent_item,
            &PredefinedMenuItem::separator(handle)?,
            &add_workspace_item,
            &add_workspace_from_url_item,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::close_window(handle, system_label("关闭窗口"))?,
            #[cfg(not(target_os = "macos"))]
            &PredefinedMenuItem::quit(handle, quit_label.as_deref())?,
        ],
    )?;

    let edit_menu = Submenu::with_items(
        handle,
        label("Edit", "编辑"),
        true,
        &[
            &PredefinedMenuItem::undo(handle, system_label("撤销"))?,
            &PredefinedMenuItem::redo(handle, system_label("重做"))?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::cut(handle, system_label("剪切"))?,
            &PredefinedMenuItem::copy(handle, system_label("复制"))?,
            &PredefinedMenuItem::paste(handle, system_label("粘贴"))?,
            &PredefinedMenuItem::select_all(handle, system_label("全选"))?,
        ],
    )?;

    let cycle_model_item =
        MenuItemBuilder::with_id("composer_cycle_model", label("Cycle Model", "切换模型"))
            .accelerator("CmdOrCtrl+Shift+M")
            .build(handle)?;
    let cycle_access_item = MenuItemBuilder::with_id(
        "composer_cycle_access",
        label("Cycle Access Mode", "切换访问权限"),
    )
    .accelerator("CmdOrCtrl+Shift+A")
    .build(handle)?;
    let cycle_reasoning_item = MenuItemBuilder::with_id(
        "composer_cycle_reasoning",
        label("Cycle Reasoning Mode", "切换推理强度"),
    )
    .accelerator("CmdOrCtrl+Shift+R")
    .build(handle)?;
    let cycle_collaboration_item = MenuItemBuilder::with_id(
        "composer_cycle_collaboration",
        label("Cycle Collaboration Mode", "切换协作模式"),
    )
    .accelerator("Shift+Tab")
    .build(handle)?;
    registry.register("composer_cycle_model", &cycle_model_item);
    registry.register("composer_cycle_access", &cycle_access_item);
    registry.register("composer_cycle_reasoning", &cycle_reasoning_item);
    registry.register("composer_cycle_collaboration", &cycle_collaboration_item);

    let composer_menu = Submenu::with_items(
        handle,
        label("Composer", "输入"),
        true,
        &[
            &cycle_model_item,
            &cycle_access_item,
            &cycle_reasoning_item,
            &cycle_collaboration_item,
        ],
    )?;

    let toggle_projects_sidebar_item = MenuItemBuilder::with_id(
        "view_toggle_projects_sidebar",
        label("Toggle Projects Sidebar", "显示或隐藏项目侧栏"),
    )
    .build(handle)?;
    let toggle_git_sidebar_item = MenuItemBuilder::with_id(
        "view_toggle_git_sidebar",
        label("Toggle Git Sidebar", "显示或隐藏 Git 侧栏"),
    )
    .build(handle)?;
    let toggle_debug_panel_item = MenuItemBuilder::with_id(
        "view_toggle_debug_panel",
        label("Toggle Debug Panel", "显示或隐藏调试面板"),
    )
    .accelerator("CmdOrCtrl+Shift+D")
    .build(handle)?;
    let toggle_terminal_item = MenuItemBuilder::with_id(
        "view_toggle_terminal",
        label("Toggle Terminal", "显示或隐藏终端"),
    )
    .accelerator("CmdOrCtrl+Shift+T")
    .build(handle)?;
    let next_agent_item =
        MenuItemBuilder::with_id("view_next_agent", label("Next Agent", "下一个 Agent"))
            .build(handle)?;
    let prev_agent_item =
        MenuItemBuilder::with_id("view_prev_agent", label("Previous Agent", "上一个 Agent"))
            .build(handle)?;
    let next_workspace_item = MenuItemBuilder::with_id(
        "view_next_workspace",
        label("Next Workspace", "下一个工作区"),
    )
    .build(handle)?;
    let prev_workspace_item = MenuItemBuilder::with_id(
        "view_prev_workspace",
        label("Previous Workspace", "上一个工作区"),
    )
    .build(handle)?;
    registry.register(
        "view_toggle_projects_sidebar",
        &toggle_projects_sidebar_item,
    );
    registry.register("view_toggle_git_sidebar", &toggle_git_sidebar_item);
    registry.register("view_toggle_debug_panel", &toggle_debug_panel_item);
    registry.register("view_toggle_terminal", &toggle_terminal_item);
    registry.register("view_next_agent", &next_agent_item);
    registry.register("view_prev_agent", &prev_agent_item);
    registry.register("view_next_workspace", &next_workspace_item);
    registry.register("view_prev_workspace", &prev_workspace_item);

    #[cfg(target_os = "linux")]
    let view_menu = {
        let fullscreen_item =
            MenuItemBuilder::with_id("view_fullscreen", label("Toggle Full Screen", "切换全屏"))
                .build(handle)?;
        Submenu::with_items(
            handle,
            label("View", "视图"),
            true,
            &[
                &toggle_projects_sidebar_item,
                &toggle_git_sidebar_item,
                &PredefinedMenuItem::separator(handle)?,
                &toggle_debug_panel_item,
                &toggle_terminal_item,
                &PredefinedMenuItem::separator(handle)?,
                &next_agent_item,
                &prev_agent_item,
                &next_workspace_item,
                &prev_workspace_item,
                &PredefinedMenuItem::separator(handle)?,
                &fullscreen_item,
            ],
        )?
    };
    #[cfg(not(target_os = "linux"))]
    let view_menu = Submenu::with_items(
        handle,
        label("View", "视图"),
        true,
        &[
            &toggle_projects_sidebar_item,
            &toggle_git_sidebar_item,
            &PredefinedMenuItem::separator(handle)?,
            &toggle_debug_panel_item,
            &toggle_terminal_item,
            &PredefinedMenuItem::separator(handle)?,
            &next_agent_item,
            &prev_agent_item,
            &next_workspace_item,
            &prev_workspace_item,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::fullscreen(handle, system_label("切换全屏"))?,
        ],
    )?;

    #[cfg(target_os = "linux")]
    let window_menu = {
        let minimize_item =
            MenuItemBuilder::with_id("window_minimize", label("Minimize", "最小化"))
                .build(handle)?;
        let maximize_item =
            MenuItemBuilder::with_id("window_maximize", label("Maximize", "最大化"))
                .build(handle)?;
        let close_item =
            MenuItemBuilder::with_id("window_close", label("Close Window", "关闭窗口"))
                .build(handle)?;
        Submenu::with_items(
            handle,
            label("Window", "窗口"),
            true,
            &[
                &minimize_item,
                &maximize_item,
                &PredefinedMenuItem::separator(handle)?,
                &close_item,
            ],
        )?
    };
    #[cfg(not(target_os = "linux"))]
    let window_menu = Submenu::with_items(
        handle,
        label("Window", "窗口"),
        true,
        &[
            &PredefinedMenuItem::minimize(handle, system_label("最小化"))?,
            &PredefinedMenuItem::maximize(handle, system_label("最大化"))?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::close_window(handle, system_label("关闭窗口"))?,
        ],
    )?;

    #[cfg(target_os = "linux")]
    let help_menu = {
        let about_item =
            MenuItemBuilder::with_id("help_about", about_label(handle)).build(handle)?;
        Submenu::with_items(handle, label("Help", "帮助"), true, &[&about_item])?
    };
    #[cfg(not(target_os = "linux"))]
    let help_menu = Submenu::with_items(handle, label("Help", "帮助"), true, &[])?;

    Menu::with_items(
        handle,
        &[
            &app_menu,
            &file_menu,
            &edit_menu,
            &composer_menu,
            &view_menu,
            &window_menu,
            &help_menu,
        ],
    )
}

pub(crate) fn handle_menu_event<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    event: tauri::menu::MenuEvent,
) {
    match event.id().as_ref() {
        "about" | "help_about" => {
            if let Some(window) = app.get_webview_window("about") {
                let _ = window.show();
                let _ = window.set_focus();
                return;
            }
            let _ = WebviewWindowBuilder::new(app, "about", WebviewUrl::App("index.html".into()))
                .title(about_label(app))
                .resizable(false)
                .inner_size(360.0, 240.0)
                .center()
                .build();
        }
        "check_for_updates" => {
            let _ = app.emit("updater-check", ());
        }
        "file_new_agent" => emit_menu_event(app, "menu-new-agent"),
        "file_new_worktree_agent" => emit_menu_event(app, "menu-new-worktree-agent"),
        "file_new_clone_agent" => emit_menu_event(app, "menu-new-clone-agent"),
        "file_add_workspace" => emit_menu_event(app, "menu-add-workspace"),
        "file_add_workspace_from_url" => emit_menu_event(app, "menu-add-workspace-from-url"),
        "file_open_settings" => emit_menu_event(app, "menu-open-settings"),
        "file_close_window" | "window_close" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.close();
            }
        }
        "file_quit" => {
            app.exit(0);
        }
        "view_fullscreen" => {
            if let Some(window) = app.get_webview_window("main") {
                let is_fullscreen = window.is_fullscreen().unwrap_or(false);
                let _ = window.set_fullscreen(!is_fullscreen);
            }
        }
        "view_toggle_projects_sidebar" => emit_menu_event(app, "menu-toggle-projects-sidebar"),
        "view_toggle_git_sidebar" => emit_menu_event(app, "menu-toggle-git-sidebar"),
        "view_toggle_debug_panel" => emit_menu_event(app, "menu-toggle-debug-panel"),
        "view_toggle_terminal" => emit_menu_event(app, "menu-toggle-terminal"),
        "view_next_agent" => emit_menu_event(app, "menu-next-agent"),
        "view_prev_agent" => emit_menu_event(app, "menu-prev-agent"),
        "view_next_workspace" => emit_menu_event(app, "menu-next-workspace"),
        "view_prev_workspace" => emit_menu_event(app, "menu-prev-workspace"),
        "composer_cycle_model" => emit_menu_event(app, "menu-composer-cycle-model"),
        "composer_cycle_access" => emit_menu_event(app, "menu-composer-cycle-access"),
        "composer_cycle_reasoning" => emit_menu_event(app, "menu-composer-cycle-reasoning"),
        "composer_cycle_collaboration" => emit_menu_event(app, "menu-composer-cycle-collaboration"),
        "window_minimize" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.minimize();
            }
        }
        "window_maximize" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.maximize();
            }
        }
        _ => {}
    }
}

fn emit_menu_event<R: tauri::Runtime>(app: &tauri::AppHandle<R>, event: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(event, ());
    } else {
        let _ = app.emit(event, ());
    }
}
