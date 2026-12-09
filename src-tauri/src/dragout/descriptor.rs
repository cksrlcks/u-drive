//! 창 밖 끌기에서 OS와 무관한 부분: FILEGROUPDESCRIPTORW 바이트, 이름 검사, JS 응답 기다리기

use std::sync::mpsc::Receiver;
use std::time::Duration;

use super::DragItem;

/// JS가 drag_out_url로 돌려준 답
pub struct UrlReply {
    pub url: Option<String>,
    pub error: Option<String>,
}

/// FILEDESCRIPTORW 한 개 크기(packed(1)). 오프셋: dwFlags 0, dwFileAttributes 36, nFileSizeHigh 64, nFileSizeLow 68, cFileName 72
const FD_SIZE: usize = 592;
const FD_ATTRIBUTES: u32 = 0x4;
const FD_FILESIZE: u32 = 0x40;
const FD_PROGRESSUI: u32 = 0x4000;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
const FILE_ATTRIBUTE_NORMAL: u32 = 0x80;
/// cFileName 260자 중 NUL 하나
const MAX_NAME: usize = 259;

/// 탐색기에 줄 FILEGROUPDESCRIPTORW: 항목 수(u32) + 항목마다 FILEDESCRIPTORW. 이름은 끄는 곳 기준 상대경로(`폴더\하위\파일`)
pub fn group_descriptor(items: &[DragItem]) -> Vec<u8> {
    let mut out = (items.len() as u32).to_le_bytes().to_vec();
    for it in items {
        let mut fd = [0u8; FD_SIZE];
        let put = |fd: &mut [u8; FD_SIZE], at: usize, v: u32| fd[at..at + 4].copy_from_slice(&v.to_le_bytes());
        if it.dir {
            put(&mut fd, 0, FD_ATTRIBUTES);
            put(&mut fd, 36, FILE_ATTRIBUTE_DIRECTORY);
        } else {
            // FD_FILESIZE: 탐색기 진행률이 정확해진다
            put(&mut fd, 0, FD_ATTRIBUTES | FD_FILESIZE | FD_PROGRESSUI);
            put(&mut fd, 36, FILE_ATTRIBUTE_NORMAL);
            put(&mut fd, 64, (it.size >> 32) as u32);
            put(&mut fd, 68, it.size as u32);
        }
        // 나머지는 0이라 MAX_NAME에서 잘라도 NUL로 끝난다(긴 이름은 valid_rel에서 먼저 거른다)
        for (i, c) in it.rel.replace('/', "\\").encode_utf16().take(MAX_NAME).enumerate() {
            fd[72 + i * 2..74 + i * 2].copy_from_slice(&c.to_le_bytes());
        }
        out.extend_from_slice(&fd);
    }
    out
}

/// 탐색기가 놓은 폴더 밖에 쓰지 않게: 빈 칸·`.`·`..`·`\`·`:`(대체 데이터 스트림)·너무 긴 이름은 거른다
pub fn valid_rel(rel: &str) -> bool {
    rel.encode_utf16().count() <= MAX_NAME && rel.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && !s.contains(['\\', ':']))
}

/// JS 답(drag_out_url)을 timeout까지 기다린다
pub fn wait_url(rx: &Receiver<UrlReply>, timeout: Duration) -> Result<String, String> {
    match rx.recv_timeout(timeout) {
        Ok(UrlReply { error: Some(e), .. }) => Err(e),
        Ok(UrlReply { url: Some(url), .. }) => Ok(url),
        Ok(_) => Err("받기 주소가 비었습니다".into()),
        Err(_) => Err("받기 주소를 받지 못했습니다(시간 초과)".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    fn item(rel: &str, size: u64, dir: bool) -> DragItem {
        DragItem { rel: rel.into(), path: format!("/{rel}"), size, dir }
    }
    fn u32_at(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }
    fn name_at(b: &[u8], at: usize) -> String {
        let w: Vec<u16> = b[at..at + 520].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&c| c != 0).collect();
        String::from_utf16(&w).unwrap()
    }

    #[test]
    fn dragout_descriptor_layout() {
        let b = group_descriptor(&[item("폴더", 0, true), item("폴더/하위/큰.bin", (5 << 32) | 7, false)]);
        assert_eq!(u32_at(&b, 0), 2);
        assert_eq!(b.len(), 4 + 2 * 592);
        // 폴더: 속성만, 크기 없음
        let d = 4;
        assert_eq!(u32_at(&b, d + 36), 0x10);
        assert_eq!(u32_at(&b, d) & 0x40, 0);
        assert_eq!(name_at(&b, d + 72), "폴더");
        // 파일: FD_FILESIZE와 상·하위 32비트 크기, 이름은 \ 구분 + NUL
        let f = 4 + 592;
        assert_ne!(u32_at(&b, f) & 0x40, 0);
        assert_eq!(u32_at(&b, f + 36) & 0x10, 0);
        assert_eq!((u32_at(&b, f + 64), u32_at(&b, f + 68)), (5, 7));
        assert_eq!(name_at(&b, f + 72), r"폴더\하위\큰.bin");
    }

    /// 손으로 쓴 오프셋이 windows 크레이트의 packed 구조체와 같아야 한다
    #[cfg(windows)]
    #[test]
    fn dragout_descriptor_matches_windows_struct() {
        use windows::Win32::UI::Shell::FILEDESCRIPTORW;
        assert_eq!(std::mem::size_of::<FILEDESCRIPTORW>(), 592);
        let b = group_descriptor(&[item("a/b.txt", 9, false)]);
        let fd: FILEDESCRIPTORW = unsafe { std::ptr::read_unaligned(b[4..].as_ptr() as *const FILEDESCRIPTORW) };
        let (flags, attrs, lo, name) = (fd.dwFlags, fd.dwFileAttributes, fd.nFileSizeLow, fd.cFileName);
        assert_ne!(flags & 0x40, 0);
        assert_eq!(attrs, 0x80);
        assert_eq!(lo, 9);
        assert_eq!(String::from_utf16_lossy(&name[..7]), r"a\b.txt");
    }

    #[test]
    fn dragout_valid_rel() {
        assert!(valid_rel("a"));
        assert!(valid_rel("폴더/하위/파일.txt"));
        for bad in ["", "/a", "a//b", "a/", "..", "a/../b", "./a", r"a\b", "a:b", &"x".repeat(260)] {
            assert!(!valid_rel(bad), "{bad:?}");
        }
    }

    #[test]
    fn dragout_wait_url() {
        let (tx, rx) = channel();
        assert!(wait_url(&rx, Duration::from_millis(20)).is_err(), "시간 초과");
        tx.send(UrlReply { url: None, error: Some("권한 없음".into()) }).unwrap();
        assert_eq!(wait_url(&rx, Duration::from_secs(1)), Err("권한 없음".into()));
        tx.send(UrlReply { url: Some("https://x/f".into()), error: None }).unwrap();
        assert_eq!(wait_url(&rx, Duration::from_secs(1)), Ok("https://x/f".into()));
    }
}
