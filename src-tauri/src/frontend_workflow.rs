use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use reqwest::{redirect::Policy, Client, RequestBuilder, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{path::BaseDirectory, AppHandle, Manager, Runtime};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;
use tokio::time::timeout;
use uuid::Uuid;

use crate::state::AppState;
use crate::types::BackendMode;

const BOARD_WORKSPACE_ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
const LEGACY_BOARD_URL: &str = "http://127.0.0.1:4317";
const BOARD_API_VERSION: u32 = 3;
type ProcessSlot = Arc<Mutex<Option<WorkflowProcess>>>;

pub(crate) fn is_workflow_app<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config().identifier == "com.local.codexmonitor.workflow"
}

#[derive(Default)]
pub(crate) struct FrontendWorkflowRuntime {
    processes: Mutex<HashMap<PathBuf, ProcessSlot>>,
    closing: AtomicBool,
}

struct WorkflowProcess {
    child: Child,
    base_url: Url,
}

#[derive(Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum FrontendWorkflowRequest {
    State,
    History,
    Run {
        run_id: String,
    },
    Start {
        brief: String,
        #[serde(default)]
        use_ui_ux_pro_max: bool,
    },
    RetryStage {
        run_id: String,
    },
    Steer {
        agent_id: WorkflowAgent,
        instruction: String,
        run_id: String,
    },
    Approve {
        token: String,
        run_id: Option<String>,
    },
    SubmitChange {
        run_id: String,
        feedback: String,
    },
    DecideChange {
        run_id: String,
        change_id: String,
        restart_stage: WorkflowStage,
    },
    LocalEditOptions {
        run_id: String,
        change_id: String,
    },
    PrepareLocalEdit {
        run_id: String,
        change_id: String,
        target_id: String,
    },
    ApproveLocalEdit {
        run_id: String,
        change_id: String,
        scope_id: String,
    },
    ClearLocalEdit {
        run_id: String,
        change_id: String,
        scope_id: String,
    },
    VisualArchive,
    ArchiveVisualVersion {
        run_id: String,
        stage: WorkflowPreviewStage,
        version: u32,
        title: String,
        note: String,
    },
    OpenPreview {
        run_id: String,
        stage: WorkflowPreviewStage,
        version: u32,
    },
    OpenSource {
        run_id: String,
        version: u32,
    },
    OpenComparison {
        run_id: String,
        stage: WorkflowPreviewStage,
        before_version: u32,
        after_version: u32,
    },
    ExportReviewPackage {
        run_id: String,
        stage: Option<WorkflowPreviewStage>,
        version: Option<u32>,
    },
    Session {
        agent_id: WorkflowAgent,
        run_id: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum WorkflowAgent {
    Layout,
    Interaction,
    Review,
    Plan,
    Design,
    Preview,
    Implementation,
    Handoff,
}

impl WorkflowAgent {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Layout => "layout",
            Self::Interaction => "interaction",
            Self::Review => "review",
            Self::Plan => "plan",
            Self::Design => "design",
            Self::Preview => "preview",
            Self::Implementation => "implementation",
            Self::Handoff => "handoff",
        }
    }
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum WorkflowStage {
    Plan,
    Design,
    Preview,
    Implementation,
    Handoff,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum WorkflowPreviewStage {
    Design,
    Preview,
}

impl WorkflowPreviewStage {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Design => "design",
            Self::Preview => "preview",
        }
    }
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct BoardIdentity {
    service: String,
    workspace: PathBuf,
    api_version: u32,
    instance_id: Uuid,
    port: u16,
}

fn checked_board_url(
    identity: &BoardIdentity,
    workspace: &Path,
    instance_id: Uuid,
) -> Result<Url, String> {
    if identity.service != "codex-board"
        || identity.api_version != BOARD_API_VERSION
        || identity.workspace != workspace
        || identity.instance_id != instance_id
        || identity.port == 0
    {
        return Err("前端流程服务与当前项目不匹配。".into());
    }
    Url::parse(&format!("http://127.0.0.1:{}/", identity.port))
        .map_err(|_| "前端流程服务地址无效。".into())
}

async fn legacy_board_is_listening(client: &Client, workspace: &Path) -> bool {
    let Ok(response) = client
        .get(format!("{LEGACY_BOARD_URL}/api/identity"))
        .timeout(Duration::from_millis(600))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
    else {
        return false;
    };
    let Ok(body) = response.bytes().await else {
        return false;
    };
    let Ok(identity) = serde_json::from_slice::<Value>(&body) else {
        return false;
    };
    identity.get("service").and_then(Value::as_str) == Some("codex-board")
        && identity
            .get("workspace")
            .and_then(Value::as_str)
            .is_some_and(|path| Path::new(path) == workspace)
}

fn project_storage(data_dir: &Path, workspace: &Path) -> PathBuf {
    let key = Sha256::digest(workspace.as_os_str().as_encoded_bytes());
    data_dir.join("frontend-workflow").join(format!("{key:x}"))
}

async fn trusted_workflow_script(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(packaged) = app
        .path()
        .resolve("frontend-workflow/start.sh", BaseDirectory::Resource)
    {
        if tokio::fs::metadata(&packaged)
            .await
            .is_ok_and(|metadata| metadata.is_file())
        {
            return Ok(packaged);
        }
    }
    if cfg!(debug_assertions) {
        let dev = Path::new(BOARD_WORKSPACE_ROOT).join("codex-board/start.sh");
        if let Ok(script) = tokio::fs::canonicalize(dev).await {
            if script.is_file() {
                return Ok(script);
            }
        }
    }
    Err("应用包缺少前端流程组件。".into())
}

async fn await_board_start(
    client: &Client,
    workspace: &Path,
    instance_id: Uuid,
    child: &mut Child,
) -> Result<Url, String> {
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取前端流程服务地址。".to_string())?;
    let mut stdout = BufReader::new(stdout.take(16_384));
    let mut announcement = String::new();
    timeout(Duration::from_secs(8), stdout.read_line(&mut announcement))
        .await
        .map_err(|_| "前端流程启动超时，请重试。".to_string())?
        .map_err(|_| "无法读取前端流程服务地址。".to_string())?;
    if announcement.is_empty() {
        return Err("前端流程未能启动。请确认本机可运行 Node.js。".into());
    }
    let identity: BoardIdentity = serde_json::from_str(&announcement)
        .map_err(|_| "前端流程服务返回了无效的启动信息。".to_string())?;
    let base_url = checked_board_url(&identity, workspace, instance_id)?;
    let unexpected = || "无法确认已启动的前端流程服务。".to_string();
    let identity_url = base_url.join("api/identity").map_err(|_| unexpected())?;
    let response = client
        .get(identity_url)
        .timeout(Duration::from_secs(2))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| unexpected())?;
    let body = response.bytes().await.map_err(|_| unexpected())?;
    let confirmed: BoardIdentity = serde_json::from_slice(&body).map_err(|_| unexpected())?;
    if confirmed != identity {
        return Err(unexpected());
    }
    Ok(base_url)
}

async fn stop_child(mut child: Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // start.sh replaces its shell with Node, which stops its Codex child on SIGTERM.
        let signaled = unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) == 0 };
        if signaled
            && matches!(
                timeout(Duration::from_secs(2), child.wait()).await,
                Ok(Ok(_))
            )
        {
            return;
        }
    }
    let _ = child.kill().await;
}

impl FrontendWorkflowRuntime {
    async fn ensure_board(
        &self,
        app: &AppHandle,
        client: &Client,
        workspace: &Path,
    ) -> Result<Url, String> {
        let slot = {
            let mut processes = self.processes.lock().await;
            if self.closing.load(Ordering::Acquire) {
                return Err("应用正在退出。".into());
            }
            processes.entry(workspace.to_owned()).or_default().clone()
        };
        let mut process = slot.lock().await;
        if self.closing.load(Ordering::Acquire) {
            return Err("应用正在退出。".into());
        }
        if let Some(current) = process.as_mut() {
            if current
                .child
                .try_wait()
                .map_err(|error| error.to_string())?
                .is_none()
            {
                return Ok(current.base_url.clone());
            }
        }
        *process = None;
        let script = trusted_workflow_script(app).await?;
        let script_dir = script
            .parent()
            .ok_or_else(|| "应用包缺少前端流程组件。".to_string())?;
        let board_workspace = tokio::fs::canonicalize(BOARD_WORKSPACE_ROOT).await.ok();
        let output_root = if board_workspace.as_deref() == Some(workspace) {
            if legacy_board_is_listening(client, workspace).await {
                return Err("原项目的旧版前端流程仍在运行。请退出旧版看板后重试。".into());
            }
            workspace.join("codex-board/runs")
        } else {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|_| "无法打开前端流程的本机存档目录。".to_string())?;
            project_storage(&data_dir, workspace)
        };
        let instance_id = Uuid::new_v4();
        let mut child = Command::new("/bin/sh")
            .arg(&script)
            .current_dir(script_dir)
            .env("PORT", "0")
            .env("CODEX_BOARD_WORKSPACE", workspace)
            .env("CODEX_BOARD_OUTPUT_DIR", output_root)
            .env("CODEX_BOARD_INSTANCE_ID", instance_id.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| format!("无法启动前端流程：{error}"))?;
        match await_board_start(client, workspace, instance_id, &mut child).await {
            Ok(base_url) => {
                *process = Some(WorkflowProcess {
                    child,
                    base_url: base_url.clone(),
                });
                Ok(base_url)
            }
            Err(error) => {
                stop_child(child).await;
                Err(error)
            }
        }
    }

    #[cfg(desktop)]
    pub(crate) async fn stop(&self) {
        let slots = {
            let mut processes = self.processes.lock().await;
            self.closing.store(true, Ordering::Release);
            std::mem::take(&mut *processes)
        };
        futures_util::future::join_all(slots.into_values().map(|slot| async move {
            if let Some(process) = slot.lock().await.take() {
                stop_child(process.child).await;
            }
        }))
        .await;
    }
}

fn workflow_run_id(value: &str) -> Result<Uuid, String> {
    Uuid::parse_str(value).map_err(|_| "前端流程任务编号无效。".into())
}

fn json_post(client: &Client, base: &str, path: &str, body: Value) -> RequestBuilder {
    client
        .post(format!("{base}{path}"))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body.to_string())
}

impl FrontendWorkflowRequest {
    fn review_page_path(&self) -> Result<Option<String>, String> {
        match self {
            Self::OpenPreview {
                run_id,
                stage,
                version,
            } => {
                if *version == 0 {
                    return Err("产物版本无效。".into());
                }
                let run_id = workflow_run_id(run_id)?;
                Ok(Some(format!(
                    "/preview/{run_id}/{}/{version}",
                    stage.as_str()
                )))
            }
            Self::OpenComparison {
                run_id,
                stage,
                before_version,
                after_version,
            } => {
                if *before_version == 0 || before_version >= after_version {
                    return Err("请选择两个不同的产物版本。".into());
                }
                let run_id = workflow_run_id(run_id)?;
                Ok(Some(format!(
                    "/compare/{run_id}/{}/{before_version}/{after_version}",
                    stage.as_str()
                )))
            }
            _ => Ok(None),
        }
    }

    fn http_request(self, client: &Client, base_url: &Url) -> Result<RequestBuilder, String> {
        let base = base_url.as_str().trim_end_matches('/');
        let request = match self {
            Self::State => client.get(format!("{base}/api/state")),
            Self::History => client.get(format!("{base}/api/runs")),
            Self::Run { run_id } => {
                let run_id = workflow_run_id(&run_id)?;
                client.get(format!("{base}/api/runs/{run_id}"))
            }
            Self::Start {
                brief,
                use_ui_ux_pro_max,
            } => {
                let mut body = json!({ "brief": brief });
                if use_ui_ux_pro_max {
                    body["useUiUxProMax"] = json!(true);
                }
                json_post(client, base, "/api/run", body)
            }
            Self::RetryStage { run_id } => json_post(
                client,
                base,
                "/api/retry",
                json!({ "runId": workflow_run_id(&run_id)?.to_string() }),
            ),
            Self::Steer {
                agent_id,
                instruction,
                run_id,
            } => json_post(
                client,
                base,
                &format!("/api/agents/{}/steer", agent_id.as_str()),
                json!({ "instruction": instruction, "runId": workflow_run_id(&run_id)?.to_string() }),
            ),
            Self::Approve { token, run_id } => {
                let body = match run_id {
                    Some(run_id) => {
                        json!({ "token": token, "runId": workflow_run_id(&run_id)?.to_string() })
                    }
                    None => json!({ "token": token }),
                };
                json_post(client, base, "/api/approve", body)
            }
            Self::SubmitChange { run_id, feedback } => json_post(
                client,
                base,
                "/api/changes",
                json!({ "runId": workflow_run_id(&run_id)?.to_string(), "feedback": feedback }),
            ),
            Self::DecideChange {
                run_id,
                change_id,
                restart_stage,
            } => {
                let change_id = Uuid::parse_str(&change_id).map_err(|_| "需求变更编号无效。")?;
                json_post(
                    client,
                    base,
                    &format!("/api/changes/{change_id}/decide"),
                    json!({ "runId": workflow_run_id(&run_id)?.to_string(), "restartStage": restart_stage }),
                )
            }
            Self::LocalEditOptions { run_id, change_id } => {
                let run_id = workflow_run_id(&run_id)?;
                let change_id = Uuid::parse_str(&change_id).map_err(|_| "需求变更编号无效。")?;
                client.get(format!(
                    "{base}/api/runs/{run_id}/changes/{change_id}/local-edit"
                ))
            }
            Self::PrepareLocalEdit {
                run_id,
                change_id,
                target_id,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                let change_id = Uuid::parse_str(&change_id).map_err(|_| "需求变更编号无效。")?;
                json_post(
                    client,
                    base,
                    &format!("/api/changes/{change_id}/local-edit"),
                    json!({ "runId": run_id.to_string(), "targetId": target_id }),
                )
            }
            Self::ApproveLocalEdit {
                run_id,
                change_id,
                scope_id,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                let change_id = Uuid::parse_str(&change_id).map_err(|_| "需求变更编号无效。")?;
                let scope_id = Uuid::parse_str(&scope_id).map_err(|_| "局部修改范围编号无效。")?;
                json_post(
                    client,
                    base,
                    &format!("/api/changes/{change_id}/local-edit/approve"),
                    json!({ "runId": run_id.to_string(), "scopeId": scope_id.to_string() }),
                )
            }
            Self::ClearLocalEdit {
                run_id,
                change_id,
                scope_id,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                let change_id = Uuid::parse_str(&change_id).map_err(|_| "需求变更编号无效。")?;
                let scope_id = Uuid::parse_str(&scope_id).map_err(|_| "局部修改范围编号无效。")?;
                json_post(
                    client,
                    base,
                    &format!("/api/changes/{change_id}/local-edit/clear"),
                    json!({ "runId": run_id.to_string(), "scopeId": scope_id.to_string() }),
                )
            }
            Self::VisualArchive => client.get(format!("{base}/api/visual-archive")),
            Self::ArchiveVisualVersion {
                run_id,
                stage,
                version,
                title,
                note,
            } => {
                if version == 0 {
                    return Err("产物版本无效。".into());
                }
                json_post(
                    client,
                    base,
                    "/api/visual-archive",
                    json!({
                        "runId": workflow_run_id(&run_id)?.to_string(),
                        "stage": stage.as_str(),
                        "version": version,
                        "title": title,
                        "note": note,
                    }),
                )
            }
            Self::OpenPreview {
                run_id,
                stage,
                version,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                client.get(format!(
                    "{base}/api/runs/{run_id}/previews/{}/{version}",
                    stage.as_str()
                ))
            }
            Self::OpenSource { run_id, version } => {
                let run_id = workflow_run_id(&run_id)?;
                if version == 0 {
                    return Err("产物版本无效。".into());
                }
                client.get(format!(
                    "{base}/api/runs/{run_id}/agents/implementation/versions/{version}/source"
                ))
            }
            Self::OpenComparison {
                run_id,
                stage,
                before_version,
                after_version,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                client.get(format!(
                    "{base}/api/runs/{run_id}/comparison/{}/{before_version}/{after_version}",
                    stage.as_str()
                ))
            }
            Self::ExportReviewPackage {
                run_id,
                stage,
                version,
            } => {
                let run_id = workflow_run_id(&run_id)?;
                let mut url = base_url
                    .join(&format!("api/runs/{run_id}/review-package"))
                    .map_err(|_| "找不到老板评审包的下载地址。".to_string())?;
                match (stage, version) {
                    (None, None) => {}
                    (Some(stage), Some(version)) if version > 0 => {
                        url.query_pairs_mut()
                            .append_pair("stage", stage.as_str())
                            .append_pair("version", &version.to_string());
                    }
                    _ => return Err("评审包阶段或版本无效。".into()),
                }
                client.get(url)
            }
            Self::Session { agent_id, run_id } => {
                let run_id = workflow_run_id(&run_id)?;
                client.get(format!(
                    "{base}/api/runs/{run_id}/agents/{}/session",
                    agent_id.as_str()
                ))
            }
        };
        Ok(request)
    }
}

fn preview_url(value: &Value, expected_path: &str, board: &Url) -> Result<Url, String> {
    let invalid = || "无法打开此版本的本机预览。".to_string();
    let raw = value
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(invalid)?;
    let url = Url::parse(raw).map_err(|_| invalid())?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || !url
            .port()
            .is_some_and(|port| port != 0 && Some(port) != board.port())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != expected_path
    {
        return Err(invalid());
    }
    Ok(url)
}

fn open_in_browser(url: &Url) -> Result<Value, String> {
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "无法启动默认浏览器。".to_string())?;
    Ok(json!({ "opened": true }))
}

#[tauri::command]
pub(crate) async fn frontend_workflow_request(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    runtime: tauri::State<'_, FrontendWorkflowRuntime>,
    workspace_id: String,
    request: FrontendWorkflowRequest,
) -> Result<Value, String> {
    if !is_workflow_app(&app) {
        return Err("请在「易」中打开前端流程。".into());
    }
    if matches!(
        state.app_settings.lock().await.backend_mode,
        BackendMode::Remote
    ) {
        return Err("前端流程适用于本机工作区。请切换到本机后端。".into());
    }
    let workspace_path = state
        .workspaces
        .lock()
        .await
        .get(&workspace_id)
        .map(|entry| entry.path.clone())
        .ok_or_else(|| "找不到所选工作区。".to_string())?;
    let workspace = tokio::fs::canonicalize(&workspace_path)
        .await
        .map_err(|_| "无法打开所选工作区。".to_string())?;
    if !tokio::fs::metadata(&workspace)
        .await
        .is_ok_and(|metadata| metadata.is_dir())
    {
        return Err("所选工作区不是可读取的本机文件夹。".into());
    }

    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_millis(400))
        .timeout(Duration::from_secs(65))
        .build()
        .map_err(|_| "无法连接本机前端流程。".to_string())?;
    let review_path = request.review_page_path()?;
    let browser_download = matches!(
        &request,
        FrontendWorkflowRequest::OpenSource { .. }
            | FrontendWorkflowRequest::ExportReviewPackage { .. }
    );
    let board = runtime.ensure_board(&app, &client, &workspace).await?;
    let request = request.http_request(&client, &board)?;
    if browser_download {
        let built = request
            .build()
            .map_err(|_| "找不到此产物的本机下载地址。".to_string())?;
        return open_in_browser(built.url());
    }
    let request_error = |error: reqwest::Error| {
        if error.is_timeout() {
            "等待本机前端流程响应超时，请刷新状态后再试。".to_string()
        } else {
            "无法读取本机前端流程的响应。".to_string()
        }
    };
    let response = request.send().await.map_err(request_error)?;
    let status = response.status();
    let body = response.bytes().await.map_err(request_error)?;
    let value: Value = serde_json::from_slice(&body)
        .map_err(|_| "本机前端流程返回了无法识别的数据。".to_string())?;
    if status.is_success() {
        if let Some(path) = review_path {
            let url = preview_url(&value, &path, &board)?;
            return open_in_browser(&url);
        }
        Ok(value)
    } else {
        Err(value
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| format!("本机前端流程请求失败（{status}）。")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_storage_uses_full_workspace_path() {
        let storage = Path::new("/app-data");
        let first = project_storage(storage, Path::new("/projects/demo2"));
        let second = project_storage(storage, Path::new("/archive/demo2"));
        assert_ne!(first, second);
        assert_eq!(
            first,
            project_storage(storage, Path::new("/projects/demo2"))
        );
        assert_eq!(first.parent().unwrap(), storage.join("frontend-workflow"));
    }

    #[test]
    fn board_handshake_matches_workspace_and_process() {
        let workspace = Path::new("/projects/demo2");
        let instance = Uuid::new_v4();
        let identity = BoardIdentity {
            service: "codex-board".into(),
            workspace: workspace.into(),
            api_version: BOARD_API_VERSION,
            instance_id: instance,
            port: 45112,
        };
        assert_eq!(
            checked_board_url(&identity, workspace, instance)
                .unwrap()
                .as_str(),
            "http://127.0.0.1:45112/"
        );
        assert!(checked_board_url(&identity, Path::new("/other/demo2"), instance).is_err());
        assert!(checked_board_url(&identity, workspace, Uuid::new_v4()).is_err());
    }

    #[test]
    fn start_request_only_forwards_the_skill_when_selected() {
        let client = Client::new();
        let board = Url::parse("http://127.0.0.1:45112/").unwrap();
        let brief = json!({ "brief": "订单管理后台" });
        let enabled = json!({ "brief": "订单管理后台", "useUiUxProMax": true });
        for (flag, expected) in [(None, &brief), (Some(false), &brief), (Some(true), &enabled)] {
            let mut input = json!({ "operation": "start", "brief": "订单管理后台" });
            if let Some(flag) = flag {
                input["useUiUxProMax"] = json!(flag);
            }
            let request = serde_json::from_value::<FrontendWorkflowRequest>(input)
                .unwrap()
                .http_request(&client, &board)
                .unwrap()
                .build()
                .unwrap();
            let body: Value = serde_json::from_slice(request.body().unwrap().as_bytes().unwrap())
                .unwrap();
            assert_eq!(&body, expected);
        }
    }

    #[test]
    fn preview_opens_only_its_expected_path_on_a_separate_local_port() {
        let board = Url::parse("http://127.0.0.1:45112/").unwrap();
        let path = "/preview/c350489c-246c-4f0d-a357-29d2b7cc00ce/design/2";
        let valid = json!({"url": format!("http://127.0.0.1:45113{path}")});
        let same_port = json!({"url": format!("http://127.0.0.1:45112{path}")});
        let wrong_path = json!({"url": "http://127.0.0.1:45113/wrong"});
        assert!(preview_url(&valid, path, &board).is_ok());
        assert!(preview_url(&same_port, path, &board).is_err());
        assert!(preview_url(&wrong_path, path, &board).is_err());
    }

    #[test]
    fn review_actions_are_scoped_to_the_run_and_requested_versions() {
        let run_id = "c350489c-246c-4f0d-a357-29d2b7cc00ce";
        let board = Url::parse("http://127.0.0.1:45112/").unwrap();
        let client = Client::new();
        let compare: FrontendWorkflowRequest = serde_json::from_value(json!({
            "operation": "openComparison", "runId": run_id,
            "stage": "design", "beforeVersion": 1, "afterVersion": 3
        }))
        .unwrap();
        assert_eq!(
            compare.review_page_path().unwrap().unwrap(),
            format!("/compare/{run_id}/design/1/3")
        );
        assert_eq!(
            compare
                .http_request(&client, &board)
                .unwrap()
                .build()
                .unwrap()
                .url()
                .path(),
            format!("/api/runs/{run_id}/comparison/design/1/3")
        );
        let backwards = FrontendWorkflowRequest::OpenComparison {
            run_id: run_id.into(),
            stage: WorkflowPreviewStage::Design,
            before_version: 3,
            after_version: 1,
        };
        assert!(backwards.review_page_path().is_err());

        let export = FrontendWorkflowRequest::ExportReviewPackage {
            run_id: run_id.into(),
            stage: Some(WorkflowPreviewStage::Preview),
            version: Some(2),
        };
        assert_eq!(
            export
                .http_request(&client, &board)
                .unwrap()
                .build()
                .unwrap()
                .url()
                .as_str(),
            format!(
                "http://127.0.0.1:45112/api/runs/{run_id}/review-package?stage=preview&version=2"
            )
        );
        let incomplete = FrontendWorkflowRequest::ExportReviewPackage {
            run_id: run_id.into(),
            stage: Some(WorkflowPreviewStage::Preview),
            version: None,
        };
        assert!(incomplete.http_request(&client, &board).is_err());
    }
}
