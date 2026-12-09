//! macOS 파일 약속 끌기. 끄는 최상위 항목마다 NSFilePromiseProvider를 하나씩 담는다.
//! Finder가 놓은 곳의 URL을 주면(writePromiseToURL) dragout-promise 이벤트로 JS에 알리고, JS가 받기 큐로 다 받은 뒤
//! drag_out_promise_done으로 답하면 그때 completion handler를 부른다(Finder는 그때까지 받는 중으로 보인다)

use std::cell::RefCell;
use std::path::Path;
use std::sync::atomic::Ordering;

use block2::{Block, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message};
use objc2_app_kit::{
    NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSEvent, NSEventModifierFlags, NSEventType, NSFilePromiseProvider, NSFilePromiseProviderDelegate, NSView, NSWindow, NSWorkspace,
};
use objc2_foundation::{NSArray, NSCocoaErrorDomain, NSError, NSFileWriteUnknownError, NSObject, NSObjectProtocol, NSOperationQueue, NSPoint, NSRect, NSSize, NSString, NSURL};
use objc2_uniform_type_identifiers::{UTType, UTTypeData, UTTypeFolder};
use tauri::async_runtime::Sender;
use tauri::{AppHandle, Emitter, Manager};

use super::{DragItem, DragOut};

/// start_drag_out에 돌려줄 결과(놓았으면 true)
pub type Reply = Sender<Result<bool, String>>;

/// Finder가 준 completion handler. JS가 답할 때까지 요청 번호로 보관한다.
/// AppKit의 completion block은 어느 스레드에서 불러도 된다
pub struct Done(RcBlock<dyn Fn(*mut NSError)>);
unsafe impl Send for Done {}

pub struct PromiseIvars {
    app: AppHandle,
    /// 최상위 항목 rel(= Finder에 만들 이름)
    rel: String,
    /// writePromiseToURL을 부를 큐. 지정하지 않으면 메인 큐라 따로 둔다
    queue: Retained<NSOperationQueue>,
}

define_class!(
    // SAFETY: NSObject는 하위 클래스 조건이 없고, Drop을 구현하지 않는다
    #[unsafe(super(NSObject))]
    #[ivars = PromiseIvars]
    struct PromiseDelegate;

    unsafe impl NSObjectProtocol for PromiseDelegate {}

    unsafe impl NSFilePromiseProviderDelegate for PromiseDelegate {
        #[unsafe(method_id(filePromiseProvider:fileNameForType:))]
        fn file_name(&self, _provider: &NSFilePromiseProvider, _ty: &NSString) -> Retained<NSString> {
            NSString::from_str(&self.ivars().rel)
        }

        /// queue 스레드에서 불린다. url은 Finder가 정한 목적지(이름까지 포함, 같은 이름이 있으면 바꾼 이름)
        #[unsafe(method(filePromiseProvider:writePromiseToURL:completionHandler:))]
        fn write(&self, _provider: &NSFilePromiseProvider, url: &NSURL, handler: &Block<dyn Fn(*mut NSError)>) {
            let iv = self.ivars();
            let done = Done(handler.copy());
            let Some(dest) = url.path() else {
                return finish(done, true);
            };
            let state = iv.app.state::<DragOut>();
            let id = state.next.fetch_add(1, Ordering::Relaxed);
            state.promises.lock().unwrap().insert(id, done);
            let sent = iv.app.emit("dragout-promise", serde_json::json!({ "request": id, "dest": dest.to_string(), "rel": iv.rel }));
            if sent.is_err() {
                promise_done(&state, id, true);
            }
        }

        #[unsafe(method_id(operationQueueForFilePromiseProvider:))]
        fn queue(&self, _provider: &NSFilePromiseProvider) -> Retained<NSOperationQueue> {
            self.ivars().queue.clone()
        }
    }
);

impl PromiseDelegate {
    fn new(app: AppHandle, rel: String) -> Retained<Self> {
        let this = Self::alloc().set_ivars(PromiseIvars { app, rel, queue: NSOperationQueue::new() });
        unsafe { msg_send![super(this), init] }
    }
}

define_class!(
    // SAFETY: NSObject는 하위 클래스 조건이 없고, Drop을 구현하지 않는다
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = RefCell<Option<Reply>>]
    struct Source;

    unsafe impl NSObjectProtocol for Source {}

    unsafe impl NSDraggingSource for Source {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn mask(&self, _session: &NSDraggingSession, context: NSDraggingContext) -> NSDragOperation {
            // 앱 창 위로는 놓을 수 없게: WKWebView가 약속을 받으면 JS 플래그가 꺼진 뒤 DropZone에 들어가 다시 올라간다
            if context == NSDraggingContext::WithinApplication { NSDragOperation::None } else { NSDragOperation::Copy }
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn ended(&self, _session: &NSDraggingSession, _at: NSPoint, operation: NSDragOperation) {
            if let Some(reply) = self.ivars().take() {
                let _ = reply.try_send(Ok(operation != NSDragOperation::None));
            }
        }
    }
);

thread_local! {
    /// 끌기가 끝날 때까지 source를 살려 둔다(다음 끌기가 바꾼다)
    static SOURCE: RefCell<Option<Retained<Source>>> = const { RefCell::new(None) };
}

/// 메인 스레드에서 부른다. 결과는 끌기가 끝날 때(놓음/취소) reply로 보낸다
pub fn drag(app: &AppHandle, items: Vec<DragItem>, reply: Reply) {
    let mtm = MainThreadMarker::new().expect("메인 스레드에서 불러야 합니다");
    let source = Source::alloc(mtm).set_ivars(RefCell::new(Some(reply)));
    let source: Retained<Source> = unsafe { msg_send![super(source), init] };
    let started = begin(app, &items, &source, mtm);
    // 끌기를 시작하지 않았으면 끝 알림이 오지 않으므로 여기서 답한다
    if !matches!(started, Ok(true))
        && let Some(reply) = source.ivars().take()
    {
        let _ = reply.try_send(started.map(|_| false));
    }
    SOURCE.with(|s| *s.borrow_mut() = Some(source));
}

/// 끌기를 시작했으면 true
fn begin(app: &AppHandle, items: &[DragItem], source: &Source, mtm: MainThreadMarker) -> Result<bool, String> {
    // 목록 준비가 늦어 버튼을 이미 뗐으면 시작하지 않는다(Windows와 같음)
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return Ok(false);
    }
    let win = app.get_webview_window("main").ok_or("메인 창이 없습니다")?;
    let ptr = win.ns_view().map_err(|e| e.to_string())?;
    // SAFETY: tauri가 준 메인 창 content view. 이 함수 안에서만 쓴다
    let view: &NSView = unsafe { &*ptr.cast::<NSView>() };
    let window = view.window().ok_or("창이 없습니다")?;
    let event = drag_event(&window, mtm).ok_or("끌기 이벤트를 만들 수 없습니다")?;
    let at = view.convertPoint_fromView(event.locationInWindow(), None);
    let frame = NSRect::new(NSPoint::new(at.x - 16.0, at.y - 16.0), NSSize::new(32.0, 32.0));

    let workspace = NSWorkspace::sharedWorkspace();
    let mut list = Vec::new();
    // 폴더 하위는 JS가 목적지 아래에 받으므로 최상위만 약속한다
    for it in items.iter().filter(|i| !i.rel.contains('/')) {
        let ty = if it.dir {
            unsafe { UTTypeFolder }.retain()
        } else {
            Path::new(&it.rel)
                .extension()
                .and_then(|e| e.to_str())
                .and_then(|e| UTType::typeWithFilenameExtension(&NSString::from_str(e)))
                .unwrap_or_else(|| unsafe { UTTypeData }.retain())
        };
        let delegate = PromiseDelegate::new(app.clone(), it.rel.clone());
        let provider = NSFilePromiseProvider::initWithFileType_delegate(NSFilePromiseProvider::alloc(), &ty.identifier(), ProtocolObject::from_ref(&*delegate));
        // delegate는 약한 참조라 provider의 userInfo(강한 참조)에 붙여 약속을 다 지킬 때까지 살린다
        let keep: &AnyObject = &delegate;
        unsafe { provider.setUserInfo(Some(keep)) };
        let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), ProtocolObject::from_ref(&*provider));
        let icon: &AnyObject = &workspace.iconForContentType(&ty);
        unsafe { item.setDraggingFrame_contents(frame, Some(icon)) };
        list.push(item);
    }
    if list.is_empty() {
        return Ok(false);
    }
    view.beginDraggingSessionWithItems_event_source(&NSArray::from_retained_slice(&list), &event, ProtocolObject::from_ref(source));
    Ok(true)
}

/// 끌기를 시작할 마우스 이벤트. 지금 이벤트(NSApp.currentEvent)가 마우스 누름/끌기면 그대로 쓰고,
/// IPC를 거쳐 오는 사이 다른 이벤트(창 밖으로 나감 등)로 바뀌었으면 지금 마우스 위치로 끌기 이벤트를 만든다
fn drag_event(window: &NSWindow, mtm: MainThreadMarker) -> Option<Retained<NSEvent>> {
    let current = NSApplication::sharedApplication(mtm).currentEvent();
    if let Some(e) = &current {
        let t = e.r#type();
        if t == NSEventType::LeftMouseDown || t == NSEventType::LeftMouseDragged {
            return current;
        }
    }
    NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        NSEventType::LeftMouseDragged,
        window.mouseLocationOutsideOfEventStream(),
        NSEventModifierFlags::empty(),
        current.map_or(0.0, |e| e.timestamp()),
        window.windowNumber(),
        None,
        0,
        1,
        1.0,
    )
}

/// JS가 그 항목 받기를 마쳤다. Finder에 끝을 알린다
pub fn promise_done(state: &DragOut, request: u64, failed: bool) {
    // 잠금을 먼저 풀고 부른다
    let done = state.promises.lock().unwrap().remove(&request);
    if let Some(done) = done {
        finish(done, failed);
    }
}

fn finish(done: Done, failed: bool) {
    let err = failed.then(|| NSError::new(NSFileWriteUnknownError, unsafe { NSCocoaErrorDomain }));
    done.0.call((err.as_ref().map_or(std::ptr::null_mut(), |e| Retained::as_ptr(e).cast_mut()),));
}
