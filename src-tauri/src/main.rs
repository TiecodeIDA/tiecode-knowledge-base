use std::{
    io::Write,
    process::{Command, Stdio},
};

#[derive(serde::Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum Request {
    Status,
    Search {
        query: String,
        platform: Option<String>,
        #[serde(rename = "languageVersion")]
        language_version: Option<String>,
    },
    Read {
        reference: String,
    },
    Skill,
    Configuration,
    Configure {
        url: String,
        key: String,
    },
    Update,
    Rollback,
}

fn runtime() -> Command {
    if cfg!(debug_assertions) {
        let mut command = Command::new("node");
        command.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../bin/tiecode-kb.js"));
        command
    } else {
        Command::new("tiecode-kb")
    }
}

fn dispatch(request: Request) -> Result<serde_json::Value, String> {
    let mut command = runtime();
    let mut input = None;
    match request {
        Request::Status => command.arg("status"),
        Request::Search {
            query,
            platform,
            language_version,
        } => {
            command.arg("search");
            if let Some(value) = platform {
                command.arg(format!("--platform={value}"));
            }
            if let Some(value) = language_version {
                command.arg(format!("--language-version={value}"));
            }
            command.args(["--", &query])
        }
        Request::Read { reference } => command.args(["read", &reference]),
        Request::Skill => command.arg("skill"),
        Request::Configuration => command.arg("configuration"),
        Request::Configure { url, key } => {
            input = Some(key);
            command.args(["configure", &url, "-"])
        }
        Request::Update => command.arg("update"),
        Request::Rollback => command.arg("rollback"),
    };
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    command.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    });
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动结绳运行时：{error}"))?;
    if let Some(text) = input {
        child
            .stdin
            .take()
            .ok_or("无法打开运行时输入。")?
            .write_all(text.as_bytes())
            .map_err(|error| format!("无法写入公钥：{error}"))?;
    }
    let result = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
    }
    serde_json::from_slice(&result.stdout).map_err(|error| format!("无法读取运行时输出：{error}"))
}

#[tauri::command]
async fn run(request: Request) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || dispatch(request))
        .await
        .map_err(|error| error.to_string())?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![run])
        .run(tauri::generate_context!())
        .expect("无法启动结绳知识库工作台");
}
