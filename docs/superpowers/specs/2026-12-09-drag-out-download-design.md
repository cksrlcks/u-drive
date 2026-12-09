# 창 밖으로 끌어서 받기 (drag-out download) 설계

## 목적

파일 목록(리스트·아이콘 보기)에서 선택한 항목을 끌어 앱 창 밖(바탕화면, 탐색기·Finder 폴더)에 놓으면 그 자리에 받아지게 한다. 우클릭 → 받기 → 저장 위치 고르기를 거치지 않고, 놓은 곳이 곧 저장 위치가 되게 하는 것이 목적이다.

반대 방향(OS → 앱, 끌어서 올리기)은 이미 있다([DropZone.tsx](../../../src/features/upload/DropZone.tsx)). 이번 작업과 별개다.

## 목표 / 비목표 / 실패 기준

**목표**
- Windows, macOS 둘 다 지원한다.
- 파일과 폴더 둘 다 지원한다. 폴더는 하위 구조 그대로 받아진다.
- 큰 파일도 끌기 시작할 때 기다리지 않는다. 내용은 **놓은 뒤에** 받는다.
- 읽기 전용 저장소에서도 된다(받기일 뿐이므로).
- macOS: Finder 밖의 앱(Mail, Slack 등)에 놓아도 다 받아진 파일이 들어간다. 이런 앱에서는 받기가 끝날 때까지 놓기가 기다리는 것을 허용한다.
- Windows: 탐색기·바탕화면, 그리고 가상 파일을 비동기로 받는 앱에 놓으면 받아진다.
  - 한계(구현 중 확인): 받기 주소를 이벤트로 JS에 묻는데, OS 끌기가 도는 동안에는 그 이벤트가 끌기가 끝날 때까지 전달되지 않는다. 그래서 놓는 순간 동기로 내용을 읽는 앱(Outlook이 그럴 수 있음)은 받지 못할 수 있다. 또 앞 복사가 진행 중일 때 새 끌기를 30초 넘게 붙잡고 있으면 앞 복사의 다음 파일 하나가 실패한다.

**비목표**
- Linux. 창 밖으로 나가도 아무 일도 없다(지금과 같다).
- 앱 받기 패널([DownloadPanel.tsx](../../../src/features/download/DownloadPanel.tsx))에 Windows 진행 상황 띄우기. Windows는 탐색기 복사 창이 진행률을 보여준다.
- Windows에서 경로만 받는 앱(Slack, Teams, Chrome 등)에 놓기. `CF_HDROP`을 내놓지 않으므로 그런 앱은 놓기를 거부한다(아래 "시험 결과").

**실패 기준**(동작해도 실패로 본다)
- 앱 안에서 폴더로 끌어 옮기기, 드래그 선택이 지금과 다르게 동작한다.
- 창 밖으로 끌었다가 다시 앱 창에 놓으면 같은 파일이 업로드된다.
- 받는 동안 앱 화면이 멈춘다.
- 탐색기에 놓을 때 큰 파일을 다 받을 때까지 놓기가 멈춘다.
- macOS에서 다른 앱이 빈 파일이나 덜 받은 파일을 받는다.

## 제약

- 탐색기·Finder는 놓는 순간 실제 파일을 요구한다. 서버 파일을 미리 받지 않으려면 OS별 "나중에 채우는" 방식을 써야 한다.
  - Windows: 가상 파일. `IDataObject`에 `CFSTR_FILEDESCRIPTORW` + `CFSTR_FILECONTENTS`(`IStream`)를 담아 `DoDragDrop`.
  - macOS: 파일 약속. `NSFilePromiseProvider`로 끌기 세션을 시작하고, Finder가 `writePromiseTo:` 로 목적지 URL을 주면 거기에 쓴다.
- 받기 주소는 파일마다 서버 API로 얻는다(`storage.downloadUrl(libId, path)`, JS 쪽). 토큰이 담긴 링크라 오래 두면 만료될 수 있다.
- 서버 인증서는 자체 서명 CA일 수 있다. Rust에서 HTTP로 받을 때 OS 신뢰 저장소를 써야 웹뷰·`tauri-plugin-upload`와 결과가 같다.
- Windows `dragDropEnabled: false`라 WebView2가 HTML5 drop을 직접 받는다. Chromium은 가상 파일 drop도 `File`로 만들어 넘기므로 react-dropzone이 업로드를 시작할 수 있다(실패 기준 2).
- `DoDragDrop`·`beginDraggingSession`은 메인(UI) 스레드에서, 마우스 버튼이 눌린 상태에서 시작해야 한다.
- 메인 스레드에서 JS 응답을 기다리며 막으면 웹뷰가 멈춘다(교착).

## 접근 방식

검토한 방식:

1. **창 경계에서 넘기기 (채택)**: 지금 pointer 이벤트 기반 끌기([useDragMove.ts](../../../src/features/browse/useDragMove.ts))를 그대로 두고, 포인터가 창 밖으로 나가는 순간 Rust 커맨드로 OS 끌기를 시작한다. 앱 안 이동·드래그 선택은 손대지 않는다. 같은 방식이 CrabNebula `drag` 크레이트(경로 기반)로 Tauri에서 동작하는 선례가 있다.
2. **처음부터 OS 끌기**: 끌기 시작부터 네이티브 드래그를 쓰고 앱 안 놓기도 OS drop으로 받는다. 앱 안 이동·업로드 드롭 처리를 다시 짜야 하고 `dragDropEnabled` 설정과 엮여 위험이 크다. 제외.
3. **임시 폴더에 먼저 받고 경로로 끌기**: 가장 간단하지만 큰 파일은 끌기 전에 기다려야 한다. 사용자가 명시적으로 거절했다(놓은 뒤 받기를 원함).

4. **놓인 위치를 알아내 기존 받기 큐로 받기 (WinSCP·FileZilla 방식)**: 더미 폴더를 끌게 하고 탐색기 CopyHook 셸 확장으로 목적지를 가로챈다. 셸 확장 DLL을 따로 만들고 설치기에서 등록해야 하며, 탐색기에만 놓을 수 있고, FileZilla는 Windows 업데이트 뒤 깨진 사례가 있다. Windows에서는 제외. macOS는 파일 약속이 원래 목적지를 알려주므로 이 흐름(목적지 → 기존 받기 큐)을 그대로 쓴다.

Windows 가상 파일은 Outlook 첨부, Windows 압축 폴더, Chrome `DownloadURL`(Gmail·Box)이 쓰는 방식이고 Microsoft가 권장한다. Chrome `DownloadURL`을 웹뷰에서 바로 쓰는 방법은 한 번에 파일 1개만 되고 WebView2 지원이 확인되지 않아 제외.

사용자는 1(Windows 가상 파일 + macOS 파일 약속)을 골랐고, Mac 지원과 폴더 지원을 요구했다.

### 시험 결과 (Windows, 2026-12-09)

작은 시험 프로그램(windows-rs, `DoDragDrop` + 직접 만든 `IDataObject`)으로 확인했다.
- **가상 파일 + `CF_HDROP`(지연 렌더링)을 같이 내놓으면**: 탐색기(바탕화면)와 Chromium 앱 모두 **놓기 전 마우스를 올려둔 동안** `GetData(CF_HDROP)`를 불렀다. 그래서 전체를 받을 때까지 끌기가 멈췄고 `FileContents`는 읽지 않았다. 가상 파일을 먼저 나열한 상태에서 나온 결과다. → 다른 앱용 경로 대비책은 탐색기 즉시 받기를 깨므로 **빼기로 했다**(사용자 결정).
- **가상 파일만 내놓으면**: 탐색기가 `GetData(FileGroupDescriptorW)` → 놓으면 `GetAsyncMode`=true, `StartOperation` → `DoDragDrop`이 바로 돌아오고 → `GetData(FileContents)` → `IStream::Read`를 **UI가 아닌 RPC 스레드들**에서 불렀다. 200MB가 10.9초에 바탕화면에 정상 생성됐다.
- 구현 메모는 시험 프로그램 메모(아래 "빌더 참고")에 있다.

## 정한 내용

### 흐름

1. 사용자가 항목의 `[data-drag]` 부분을 끌기 시작한다(기존 문턱 4px).
2. 끌기가 시작되면(문턱을 넘는 순간) JS가 **백그라운드로 목록을 준비**한다. 폴더가 있으면 `storage.listDir`로 하위 전체를 훑어 `{상대경로, 크기, 폴더 여부, 원본 path}` 목록을 만든다. 창 밖으로 나가기 전에 대부분 끝나게 하려는 것이다.
3. 포인터가 창 밖(`clientX/Y`가 `0..innerWidth/innerHeight` 밖)으로 나가면:
   - 앱 안 끌기 UI(`dragMove.drag`)를 끄고,
   - 목록 준비가 끝나길 기다린 뒤(대개 이미 끝남),
   - Rust 커맨드 `start_drag_out(items)`를 호출한다. Rust는 메인 스레드에서 OS 끌기를 시작한다.
4. 앱 창 위에서 놓거나 Esc로 취소하면 아무것도 하지 않는다. 그 동안 업로드 드롭은 무시한다(아래 "자기 자신에 놓기").
5. 창 밖에 놓으면 OS별로 받는다(아래).

### Windows: 가상 파일

- `IDataObject` 구현: `CFSTR_FILEDESCRIPTORW`(전체 목록, 폴더는 `FILE_ATTRIBUTE_DIRECTORY`, 이름은 `폴더\하위\파일` 상대경로, `FD_FILESIZE`로 크기 표시 → 탐색기 진행률이 정확), `CFSTR_FILECONTENTS`(`lindex`별 `IStream`).
- `IDataObjectAsyncCapability`를 구현해 탐색기가 백그라운드 스레드에서 복사하게 한다(앱 멈춤 방지).
- `IStream::Read`가 처음 불릴 때 그 파일의 받기 주소를 얻고 HTTP GET을 연다. 이후 Read는 응답 본문을 그대로 넘긴다.
- **받기 주소 얻기**: Rust → JS 이벤트로 `{ requestId, path }`를 보내고, JS가 `storage.downloadUrl`을 불러 커맨드로 응답하면 Rust가 채널로 받는다. 시험에서 탐색기의 `Read`는 메인 스레드가 아닌 RPC 스레드에서 불렸다(windows-rs `#[implement]` 기본). 그래도 `Read`가 메인 스레드에서 불리는 경우가 생기면 교착이므로, 그때는 기다리지 말고 실패를 돌려준다.
- 비동기 복사는 `DoDragDrop`이 돌아온 뒤에도 계속된다. `EndOperation`까지 데이터 객체와 앱이 살아 있어야 한다.
- 탐색기에서 복사 취소 → 스트림 해제 → HTTP 연결 끊기.
- HTTP 오류는 `Read`가 실패를 돌려주면 탐색기가 오류 창을 띄운다.
- HTTP 클라이언트는 이미 의존성 트리에 있는 `reqwest`(rustls)를 쓰고, 신뢰 저장소는 OS 것을 쓴다.

### macOS: 파일 약속

- 끄는 최상위 항목마다 `NSFilePromiseProvider` 하나. 파일 이름과 UTType을 준다.
- Finder가 `writePromiseTo:` 로 목적지 URL을 주면, 그 경로를 JS로 보내고 **기존 받기 큐**(`downloads.add` / `downloadTree`와 같은 방식)에 넣는다. 진행률은 앱 받기 패널에 뜬다.
- 폴더는 목적지 아래에 같은 구조로 만든다(지금 `downloadTree`가 하는 것과 같음, `free_path` 사용).
- completion handler는 받기가 끝난 뒤 부른다(아래 "완료 알림을 받기 뒤로").
- 끌기 시작에 쓸 `NSEvent`는 `NSApp.currentEvent`를 쓴다(창 밖으로 나가는 시점의 드래그 이벤트).

### macOS: 완료 알림을 받기 뒤로

- `writePromiseTo:`의 completion handler는 그 항목의 받기가 **모두 끝난 뒤**(폴더면 하위 파일 전부) 부른다. 실패하면 error를 넘긴다.
- 이를 위해 받기 큐([downloadQueue.ts](../../../src/features/download/downloadQueue.ts))에서 작업 묶음별 완료·실패를 알 수 있어야 하고, JS가 그 결과를 Rust 커맨드로 돌려준다(약속 요청 id 기준).
- Finder에서는 받는 동안 진행 중으로 보이다가 끝나면 파일이 나타난다. 앱 받기 패널에도 같은 진행이 뜬다.

### 자기 자신에 놓기

- 창 밖 끌기가 진행 중인 동안 전역 플래그를 켜고, [DropZone.tsx](../../../src/features/upload/DropZone.tsx)의 `onDrop`은 플래그가 켜져 있으면 무시한다. 끌기가 끝나면(Rust 커맨드가 돌아오면) 끈다.

### 앱 안 끌기와의 관계

- `useDragMove`의 `disabled`(지금 읽기 전용이면 끔)를 둘로 나눈다. 읽기 전용이면 앱 안 이동은 막고 창 밖 끌기는 허용한다.
- 앱 안에서 폴더 위에 놓기, 드래그 선택, Esc 취소, 끈 뒤 click 무시는 그대로 유지한다.

## 빌더에게 맡기는 것

- Rust 모듈 구성(예: `dragout.rs` + `cfg(windows)` / `cfg(target_os = "macos")` 분리), `windows` 크레이트에 추가할 feature, `objc2` 쪽 선언 방식.
- 끌기 이미지(OS 기본 또는 `SHDoDragDrop`·`IDragSourceHelper`로 셸 기본 이미지).
- 받기 주소 요청 이벤트의 형식과 시간 제한.
- 목록 준비가 오래 걸릴 때(아주 큰 폴더) 창 밖에서 기다리는 동안의 표시.

## 빌더 참고

- 시험 프로그램 메모(windows 0.62에서 `implement` 쓰는 법, `packed(1)` 구조체 복사, `SetData`로 들어오는 셸 형식 저장, `GetAsyncMode` 기본 TRUE 등): `C:UserschangAppDataLocalTempclaudes*455081704scratchpaddragspikeNOTES.md`, 소스 `...dragspikesrcmain.rs`. 임시 폴더라 지워질 수 있으니 구현 계획에 필요한 내용을 옮겨 적는다.
