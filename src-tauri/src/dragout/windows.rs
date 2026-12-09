//! Windows 가상 파일 끌기. 시험 프로그램으로 탐색기에서 확인한 구조를 따른다.
//! - IDataObject에 FileGroupDescriptorW(전체 목록) + FileContents(lindex별 IStream)만 담는다.
//!   CF_HDROP은 내놓지 않는다: 같이 내놓으면 탐색기가 놓기 전(마우스만 올려도) 전체를 받으려 해서 끌기가 멈춘다
//! - IDataObjectAsyncCapability(기본 async): 놓으면 DoDragDrop이 바로 돌아오고,
//!   탐색기가 메인이 아닌 RPC 스레드에서 IStream::Read로 받는다. EndOperation까지 이 객체들이 살아 있다

use std::ffi::c_void;
use std::io::{ErrorKind, Read as _};
use std::mem::ManuallyDrop;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::AppHandle;
use windows::Win32::Foundation::{
    DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, DV_E_FORMATETC, DV_E_LINDEX, E_NOTIMPL, HGLOBAL, OLE_E_ADVISENOTSUPPORTED, STG_E_ACCESSDENIED, STG_E_INVALIDFUNCTION, STG_E_INVALIDPOINTER, STG_E_READFAULT, S_FALSE, S_OK,
};
use windows::Win32::System::Com::{
    IAdviseSink, IBindCtx, IDataObject, IDataObject_Impl, IEnumFORMATETC, IEnumSTATDATA, ISequentialStream_Impl, IStream, IStream_Impl, DATADIR_GET, DVASPECT_CONTENT, FORMATETC, LOCKTYPE, STATFLAG, STATSTG, STGC, STGMEDIUM, STGMEDIUM_0, STGTY_STREAM, STREAM_SEEK, STREAM_SEEK_CUR, STREAM_SEEK_SET, TYMED, TYMED_HGLOBAL, TYMED_ISTREAM,
};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, ReleaseStgMedium, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE};
use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::Foundation::POINT;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetCursorPos, GetSystemMetrics, GetWindowThreadProcessId, WindowFromPoint, GA_ROOT, SM_SWAPBUTTON};
use windows::Win32::UI::Shell::{IDataObjectAsyncCapability, IDataObjectAsyncCapability_Impl, SHCreateStdEnumFmtEtc, CFSTR_FILECONTENTS, CFSTR_FILEDESCRIPTORW};
use windows_core::{implement, Ref, BOOL, HRESULT};

use super::descriptor::group_descriptor;
use super::DragItem;

/// 메인 스레드에서 부른다. 놓았으면 true
pub fn drag(app: &AppHandle, items: Vec<DragItem>) -> Result<bool, String> {
    // tao는 창 dragDropEnabled일 때만 OLE를 초기화한다(이 앱은 끔). 이미 돼 있으면 S_FALSE. 앱이 끝날 때까지 쓰므로 해제하지 않는다
    unsafe { OleInitialize(None) }.map_err(|e| format!("OleInitialize: {e}"))?;
    // 이 끌기의 DoDragDrop 안(놓기 전, 또는 비동기를 안 쓰는 대상이 놓기 처리 중)이면 true.
    // 이때는 메인 이벤트 루프가 이 호출에 묶여(tao는 핸들러 실행 중 이벤트를 쌓아 둔다) JS에 받기 주소를 물어도 답이 오지 않는다 → 기다리지 않고 실패.
    // 끌기마다 따로 둔다: 앞 끌기의 비동기 복사가 다음 끌기 때문에 실패하지 않게
    let in_drag = Arc::new(AtomicBool::new(true));
    let obj: IDataObject = DataObj::new(app.clone(), items, in_drag.clone()).into();
    let src: IDropSource = DropSrc.into();
    // 목록 준비가 늦었거나 앞 끌기 중에 쌓인 호출이면 버튼이 이미 떼어져 있다. 그대로 시작하면 첫 QueryContinueDrag가
    // 곧바로 놓기가 되어 커서 아래 아무 데나 놓이므로 시작하지 않는다
    if !primary_button_down() {
        return Ok(false);
    }
    let mut effect = DROPEFFECT_NONE;
    let hr = unsafe { DoDragDrop(&obj, &src, DROPEFFECT_COPY, &mut effect) };
    in_drag.store(false, Relaxed);
    if hr.is_err() {
        return Err(format!("DoDragDrop: {hr}"));
    }
    Ok(hr == DRAGDROP_S_DROP && effect != DROPEFFECT_NONE)
}

/// 주 버튼(왼손잡이 설정이면 오른쪽)이 지금 눌려 있는지
fn primary_button_down() -> bool {
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
        GetAsyncKeyState(vk.0 as i32) < 0
    }
}

fn formatetc(cf: u16, tymed: TYMED) -> FORMATETC {
    FORMATETC { cfFormat: cf, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: tymed.0 as u32 }
}

fn hglobal_medium(bytes: &[u8]) -> windows_core::Result<STGMEDIUM> {
    unsafe {
        let h = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1))?;
        let p = GlobalLock(h) as *mut u8;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
        let _ = GlobalUnlock(h);
        Ok(STGMEDIUM { tymed: TYMED_HGLOBAL.0 as u32, u: STGMEDIUM_0 { hGlobal: h }, pUnkForRelease: ManuallyDrop::new(None) })
    }
}

fn hglobal_bytes(h: HGLOBAL) -> Vec<u8> {
    unsafe {
        let p = GlobalLock(h) as *const u8;
        if p.is_null() {
            return vec![];
        }
        let v = std::slice::from_raw_parts(p, GlobalSize(h)).to_vec();
        let _ = GlobalUnlock(h);
        v
    }
}

#[implement(IDataObject, IDataObjectAsyncCapability)]
struct DataObj {
    app: AppHandle,
    items: Vec<DragItem>,
    cf_descriptor: u16,
    cf_contents: u16,
    /// 탐색기가 SetData로 넣는 셸 형식(Performed DropEffect 등). 다시 GetData로 읽어 간다
    stored: Mutex<Vec<(u16, Vec<u8>)>>,
    async_mode: AtomicBool,
    in_op: AtomicBool,
    in_drag: Arc<AtomicBool>,
}

impl DataObj {
    fn new(app: AppHandle, items: Vec<DragItem>, in_drag: Arc<AtomicBool>) -> Self {
        let (cf_descriptor, cf_contents) = unsafe { (RegisterClipboardFormatW(CFSTR_FILEDESCRIPTORW) as u16, RegisterClipboardFormatW(CFSTR_FILECONTENTS) as u16) };
        // async 기본 TRUE여야 탐색기가 백그라운드로 복사한다
        DataObj { app, items, cf_descriptor, cf_contents, stored: Mutex::new(vec![]), async_mode: AtomicBool::new(true), in_op: AtomicBool::new(false), in_drag }
    }

    fn get(&self, fe: &FORMATETC) -> windows_core::Result<STGMEDIUM> {
        let hglobal = fe.tymed & TYMED_HGLOBAL.0 as u32 != 0;
        if fe.cfFormat == self.cf_descriptor && hglobal {
            return hglobal_medium(&group_descriptor(&self.items));
        }
        if fe.cfFormat == self.cf_contents && fe.tymed & TYMED_ISTREAM.0 as u32 != 0 {
            let it = usize::try_from(fe.lindex).ok().and_then(|i| self.items.get(i)).ok_or(DV_E_LINDEX)?;
            if it.dir {
                return Err(DV_E_FORMATETC.into());
            }
            let s: IStream = Stream { app: self.app.clone(), path: it.path.clone(), size: it.size, body: Mutex::default(), in_drag: self.in_drag.clone() }.into();
            return Ok(STGMEDIUM { tymed: TYMED_ISTREAM.0 as u32, u: STGMEDIUM_0 { pstm: ManuallyDrop::new(Some(s)) }, pUnkForRelease: ManuallyDrop::new(None) });
        }
        if hglobal && let Some((_, b)) = self.stored.lock().unwrap().iter().find(|(cf, _)| *cf == fe.cfFormat) {
            return hglobal_medium(b);
        }
        Err(DV_E_FORMATETC.into())
    }
}

impl IDataObject_Impl for DataObj_Impl {
    fn GetData(&self, pformatetcin: *const FORMATETC) -> windows_core::Result<STGMEDIUM> {
        self.get(unsafe { &*pformatetcin })
    }
    fn GetDataHere(&self, _: *const FORMATETC, _: *mut STGMEDIUM) -> windows_core::Result<()> {
        Err(E_NOTIMPL.into())
    }
    fn QueryGetData(&self, pformatetc: *const FORMATETC) -> HRESULT {
        let fe = unsafe { &*pformatetc };
        let hglobal = fe.tymed & TYMED_HGLOBAL.0 as u32 != 0;
        let ok = (fe.cfFormat == self.cf_descriptor && hglobal)
            || (fe.cfFormat == self.cf_contents && fe.tymed & TYMED_ISTREAM.0 as u32 != 0)
            || (hglobal && self.stored.lock().unwrap().iter().any(|(cf, _)| *cf == fe.cfFormat));
        if ok { S_OK } else { DV_E_FORMATETC }
    }
    fn GetCanonicalFormatEtc(&self, _: *const FORMATETC, pformatetcout: *mut FORMATETC) -> HRESULT {
        if !pformatetcout.is_null() {
            unsafe { (*pformatetcout).ptd = std::ptr::null_mut() };
        }
        E_NOTIMPL
    }
    fn SetData(&self, pformatetc: *const FORMATETC, pmedium: *const STGMEDIUM, frelease: BOOL) -> windows_core::Result<()> {
        let (fe, med) = unsafe { (&*pformatetc, &*pmedium) };
        if med.tymed != TYMED_HGLOBAL.0 as u32 {
            return Err(E_NOTIMPL.into());
        }
        let bytes = hglobal_bytes(unsafe { med.u.hGlobal });
        if frelease.as_bool() {
            unsafe { ReleaseStgMedium(pmedium as *mut STGMEDIUM) };
        }
        let mut st = self.stored.lock().unwrap();
        st.retain(|(cf, _)| *cf != fe.cfFormat);
        st.push((fe.cfFormat, bytes));
        Ok(())
    }
    fn EnumFormatEtc(&self, dwdirection: u32) -> windows_core::Result<IEnumFORMATETC> {
        if dwdirection != DATADIR_GET.0 as u32 {
            return Err(E_NOTIMPL.into());
        }
        unsafe { SHCreateStdEnumFmtEtc(&[formatetc(self.cf_descriptor, TYMED_HGLOBAL), formatetc(self.cf_contents, TYMED_ISTREAM)]) }
    }
    fn DAdvise(&self, _: *const FORMATETC, _: u32, _: Ref<IAdviseSink>) -> windows_core::Result<u32> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }
    fn DUnadvise(&self, _: u32) -> windows_core::Result<()> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }
    fn EnumDAdvise(&self) -> windows_core::Result<IEnumSTATDATA> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }
}

impl IDataObjectAsyncCapability_Impl for DataObj_Impl {
    fn SetAsyncMode(&self, fdoopasync: BOOL) -> windows_core::Result<()> {
        self.async_mode.store(fdoopasync.as_bool(), Relaxed);
        Ok(())
    }
    fn GetAsyncMode(&self) -> windows_core::Result<BOOL> {
        Ok(self.async_mode.load(Relaxed).into())
    }
    fn StartOperation(&self, _: Ref<IBindCtx>) -> windows_core::Result<()> {
        // 비동기 복사 시작: 곧 DoDragDrop이 돌아오고 Read는 그 뒤에 오므로 JS에 물어도 된다
        self.in_drag.store(false, Relaxed);
        self.in_op.store(true, Relaxed);
        Ok(())
    }
    fn InOperation(&self) -> windows_core::Result<BOOL> {
        Ok(self.in_op.load(Relaxed).into())
    }
    fn EndOperation(&self, hresult: HRESULT, _: Ref<IBindCtx>, _: u32) -> windows_core::Result<()> {
        self.in_op.store(false, Relaxed);
        if hresult.is_err() {
            eprintln!("[dragout] 탐색기 복사가 실패하거나 취소됨: {hresult}");
        }
        Ok(())
    }
}

#[implement(IDropSource)]
struct DropSrc;

impl IDropSource_Impl for DropSrc_Impl {
    fn QueryContinueDrag(&self, fescapepressed: BOOL, grfkeystate: MODIFIERKEYS_FLAGS) -> HRESULT {
        if fescapepressed.as_bool() {
            DRAGDROP_S_CANCEL
        } else if grfkeystate.0 & MK_LBUTTON.0 == 0 {
            // 앱 창 위에 놓으면 취소: 가상 파일이 웹뷰에 떨어져 업로드로 번지지 않게(맥은 WithinApplication으로 막는다)
            if over_own_window() { DRAGDROP_S_CANCEL } else { DRAGDROP_S_DROP }
        } else {
            S_OK
        }
    }
    fn GiveFeedback(&self, _: DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// 커서 아래 최상위 창이 이 프로세스(앱) 것인지
fn over_own_window() -> bool {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_err() {
            return false;
        }
        let hwnd = WindowFromPoint(pt);
        if hwnd.0.is_null() {
            return false;
        }
        let root = GetAncestor(hwnd, GA_ROOT);
        let mut pid = 0u32;
        GetWindowThreadProcessId(if root.0.is_null() { hwnd } else { root }, Some(&mut pid));
        pid == std::process::id()
    }
}

/// 받기용 HTTP 클라이언트 하나를 같이 쓴다(OS 신뢰 저장소를 매번 읽지 않게). async 런타임 밖(RPC 스레드)에서 만든다
fn client() -> Result<&'static reqwest::blocking::Client, String> {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::blocking::Client::builder().build().map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| c))
}

/// 파일 하나의 내용. 첫 Read에서 받기 주소를 얻어 GET을 열고, 이후 Read는 응답 본문을 그대로 넘긴다.
/// 탐색기가 복사를 취소하면 스트림이 해제되며 연결도 끊긴다
#[implement(IStream)]
struct Stream {
    app: AppHandle,
    path: String,
    size: u64,
    body: Mutex<Body>,
    in_drag: Arc<AtomicBool>,
}

#[derive(Default)]
struct Body {
    resp: Option<reqwest::blocking::Response>,
    pos: u64,
}

impl Stream {
    /// buf를 다 채우거나 본문 끝까지 읽는다(덜 채운 Read는 끝으로 여겨질 수 있다)
    fn fill(&self, buf: &mut [u8]) -> Result<usize, String> {
        let mut guard = self.body.lock().unwrap();
        let b = &mut *guard;
        if b.resp.is_none() {
            if self.in_drag.load(Relaxed) {
                return Err("놓기 처리 중에는 받을 수 없습니다(비동기 복사를 하지 않는 대상)".into());
            }
            let url = super::request_url(&self.app, &self.path)?;
            // 오류 상태(403 등)의 본문이 파일 내용이 되지 않게 error_for_status. 오류 문구에 토큰이 담긴 주소는 뺀다
            let resp = client()?.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| e.without_url().to_string())?;
            b.resp = Some(resp);
        }
        let Some(resp) = b.resp.as_mut() else { unreachable!() };
        let mut n = 0;
        while n < buf.len() {
            match resp.read(&mut buf[n..]) {
                Ok(0) => break,
                Ok(k) => n += k,
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        b.pos += n as u64;
        Ok(n)
    }
}

impl ISequentialStream_Impl for Stream_Impl {
    fn Read(&self, pv: *mut c_void, cb: u32, pcbread: *mut u32) -> HRESULT {
        if pv.is_null() {
            return STG_E_INVALIDPOINTER;
        }
        let buf = unsafe { std::slice::from_raw_parts_mut(pv as *mut u8, cb as usize) };
        let (n, hr) = match self.fill(buf) {
            Ok(n) => (n, if n < buf.len() { S_FALSE } else { S_OK }),
            Err(e) => {
                eprintln!("[dragout] {} 받기 실패: {e}", self.path);
                (0, STG_E_READFAULT)
            }
        };
        if !pcbread.is_null() {
            unsafe { *pcbread = n as u32 };
        }
        hr
    }
    fn Write(&self, _: *const c_void, _: u32, _: *mut u32) -> HRESULT {
        STG_E_ACCESSDENIED
    }
}

impl IStream_Impl for Stream_Impl {
    /// 탐색기는 Read 전에 Seek(0,CUR)·Seek(0,SET), 다 읽은 뒤 Seek(0,SET)을 부른다. 제자리와 처음으로만 허용
    fn Seek(&self, dlibmove: i64, dworigin: STREAM_SEEK, plibnewposition: *mut u64) -> windows_core::Result<()> {
        let mut b = self.body.lock().unwrap();
        let base = match dworigin {
            STREAM_SEEK_SET => 0,
            STREAM_SEEK_CUR => b.pos as i64,
            _ => self.size as i64,
        };
        // 넘침은 debug 빌드에서 panic → COM 콜백 안이라 프로세스가 죽는다. checked로 막고 음수와 함께 거절
        let Some(to) = base.checked_add(dlibmove).filter(|t| *t >= 0) else {
            return Err(STG_E_INVALIDFUNCTION.into());
        };
        if to == 0 && b.pos != 0 {
            // 처음으로: 다음 Read에서 새로 받는다
            b.resp = None;
            b.pos = 0;
        } else if to != b.pos as i64 {
            return Err(STG_E_INVALIDFUNCTION.into());
        }
        if !plibnewposition.is_null() {
            unsafe { *plibnewposition = b.pos };
        }
        Ok(())
    }
    fn SetSize(&self, _: u64) -> windows_core::Result<()> {
        Err(E_NOTIMPL.into())
    }
    fn CopyTo(&self, _: Ref<IStream>, _: u64, _: *mut u64, _: *mut u64) -> windows_core::Result<()> {
        Err(E_NOTIMPL.into())
    }
    fn Commit(&self, _: &STGC) -> windows_core::Result<()> {
        Ok(())
    }
    fn Revert(&self) -> windows_core::Result<()> {
        Err(E_NOTIMPL.into())
    }
    fn LockRegion(&self, _: u64, _: u64, _: &LOCKTYPE) -> windows_core::Result<()> {
        Err(STG_E_INVALIDFUNCTION.into())
    }
    fn UnlockRegion(&self, _: u64, _: u64, _: u32) -> windows_core::Result<()> {
        Err(STG_E_INVALIDFUNCTION.into())
    }
    fn Stat(&self, pstatstg: *mut STATSTG, _: &STATFLAG) -> windows_core::Result<()> {
        unsafe { *pstatstg = STATSTG { r#type: STGTY_STREAM.0 as u32, cbSize: self.size, ..Default::default() } };
        Ok(())
    }
    fn Clone(&self) -> windows_core::Result<IStream> {
        Err(E_NOTIMPL.into())
    }
}
