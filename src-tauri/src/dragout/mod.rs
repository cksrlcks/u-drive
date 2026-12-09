//! 창 밖으로 끌어 받기. 앱 안에서 끌던 포인터가 창 밖으로 나가면 JS가 start_drag_out으로 OS 끌기를 넘긴다.
//! Windows: 가상 파일(windows.rs). 놓은 뒤 탐색기가 파일 내용을 읽을 때 받기 주소를 JS에 묻고
//! (dragout-url 이벤트 → drag_out_url 커맨드) 그 주소에서 HTTP로 받아 넘긴다.
//! macOS: 파일 약속(macos.rs). Finder가 목적지를 주면 JS가 받기 큐로 받고
//! (dragout-promise 이벤트 → drag_out_promise_done 커맨드) 끝나면 Finder에 알린다.
// 받기 주소 묻기·FILEGROUPDESCRIPTOR는 Windows에서만 쓴다
#![cfg_attr(not(windows), allow(dead_code))]

mod descriptor;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use descriptor::{wait_url, UrlReply};

/// JS가 받기 주소를 돌려줄 때까지 기다리는 시간
const URL_TIMEOUT: Duration = Duration::from_secs(30);

/// 끌 항목. rel은 끄는 최상위 기준 상대경로(`폴더/하위/파일`), path는 서버 경로. 폴더면 하위 항목도 목록에 따로 들어 있다
#[derive(Deserialize, Clone, Debug)]
pub struct DragItem {
    pub rel: String,
    pub path: String,
    pub size: u64,
    pub dir: bool,
}

/// 받기 주소 요청 중인 것: 요청 번호 → 답을 넘길 채널
#[derive(Default)]
pub struct DragOut {
    next: AtomicU64,
    pending: Mutex<HashMap<u64, Sender<UrlReply>>>,
    /// 맥: JS가 받기를 마칠 때까지 기다리는 파일 약속(요청 번호 → completion handler)
    #[cfg(target_os = "macos")]
    promises: Mutex<HashMap<u64, macos::Done>>,
}

/// OS 끌기를 메인 스레드에서 돌리고 끝나면(놓음/취소) 돌아온다. 놓았으면 true.
/// 놓은 뒤에도 받기는 계속된다(Windows는 탐색기가 백그라운드에서, 맥은 JS 받기 큐가)
#[tauri::command]
pub async fn start_drag_out(app: AppHandle, items: Vec<DragItem>) -> Result<bool, String> {
    if items.is_empty() {
        return Ok(false);
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        // 탐색기에 줄 이름 검사(`\`·`:`는 Windows에서만 문제라 여기서)
        #[cfg(windows)]
        if let Some(bad) = items.iter().find(|i| !descriptor::valid_rel(&i.rel)) {
            return Err(format!("끌어 받을 수 없는 이름입니다: {}", bad.rel));
        }
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        let handle = app.clone();
        app.run_on_main_thread(move || {
            #[cfg(windows)]
            let _ = tx.try_send(windows::drag(&handle, items));
            // 맥은 끌기를 시작만 하고 바로 돌아오므로 끝날 때 tx로 답한다
            #[cfg(target_os = "macos")]
            macos::drag(&handle, items, tx);
        })
        .map_err(|e| e.to_string())?;
        rx.recv().await.ok_or("끌기 결과를 받지 못했습니다")?
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (app, items);
        Ok(false)
    }
}

/// dragout-url 이벤트에 대한 JS 답
#[tauri::command]
pub fn drag_out_url(state: State<DragOut>, request: u64, url: Option<String>, error: Option<String>) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&request) {
        let _ = tx.send(UrlReply { url, error });
    }
}

/// dragout-promise 이벤트에 대한 JS 답: 그 항목 받기가 모두 끝났다(error면 실패). 맥 밖에선 할 일 없음
#[tauri::command]
pub fn drag_out_promise_done(state: State<DragOut>, request: u64, error: Option<String>) {
    #[cfg(target_os = "macos")]
    macos::promise_done(&state, request, error.is_some());
    #[cfg(not(target_os = "macos"))]
    let _ = (state, request, error);
}

/// 서버 경로의 받기 주소를 JS에 묻고 기다린다(JS는 storage.downloadUrl로 답한다).
/// 메인 스레드에서 기다리면 웹뷰도 그 스레드라 답이 올 수 없으므로(교착) 바로 실패한다
pub fn request_url(app: &AppHandle, path: &str) -> Result<String, String> {
    if std::thread::current().name() == Some("main") {
        return Err("메인 스레드에서는 받기 주소를 기다릴 수 없습니다".into());
    }
    let state = app.state::<DragOut>();
    let id = state.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = channel();
    state.pending.lock().unwrap().insert(id, tx);
    let r = app
        .emit("dragout-url", serde_json::json!({ "request": id, "path": path }))
        .map_err(|e| e.to_string())
        .and_then(|_| wait_url(&rx, URL_TIMEOUT));
    state.pending.lock().unwrap().remove(&id);
    r
}
