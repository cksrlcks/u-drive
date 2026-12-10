//! 서버 파일 백업(설정 → 백업)의 로컬 파일 작업. 백업 로직은 화면(TS) 쪽에 있고 여기는 옮기기·정리·저장만 한다.

use std::io;
use std::path::{Path, PathBuf};

/// 화면이 디스크 가득 참을 알아보고 실행 전체를 멈출 수 있게 앞에 표시를 붙인다
fn err_string(e: io::Error) -> String {
    // Windows ERROR_DISK_FULL(112)·ERROR_HANDLE_DISK_FULL(39), unix ENOSPC(28)
    let full = matches!(e.raw_os_error(), Some(code) if if cfg!(windows) { code == 112 || code == 39 } else { code == 28 });
    if full {
        format!("DISK_FULL: {e}")
    } else if e.kind() == io::ErrorKind::NotFound {
        // 옮길 파일이 이미 없다(처음 받는 파일). 화면은 이것만 무시하고 잠김 등 다른 오류는 실패로 기록한다
        format!("NOT_FOUND: {e}")
    } else {
        e.to_string()
    }
}

/// "a.txt" → "a (2).txt", 폴더는 "영업.팀 (2)"
fn numbered(to: &Path, n: u32, is_dir: bool) -> PathBuf {
    let name = to.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let dot = if is_dir { None } else { name.rfind('.').filter(|&i| i > 0) };
    let new = match dot {
        Some(i) => format!("{} ({n}){}", &name[..i], &name[i..]),
        None => format!("{name} ({n})"),
    };
    to.with_file_name(new)
}

/// to의 부모를 만들고 옮긴다. to가 있으면 덮어쓰지 않고 번호를 붙인다. 실제 옮긴 경로
fn move_free(from: &Path, to: &Path) -> io::Result<PathBuf> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let is_dir = from.is_dir();
    let mut target = to.to_path_buf();
    let mut n = 2;
    while target.exists() {
        target = numbered(to, n, is_dir);
        n += 1;
    }
    std::fs::rename(from, &target)?;
    Ok(target)
}

/// 백업 폴더 기본 구조를 만들고, 지난 실행이 남긴 받다 만 파일(_tmp)을 지운다
fn prepare(root: &Path) -> io::Result<()> {
    std::fs::create_dir_all(root.join("_manifest"))?;
    let tmp = root.join("_tmp");
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp)
}

fn is_day(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// _변경전·_삭제됨 아래 YYYY-MM-DD 폴더 중 cutoff보다 이른 날짜를 지운다. 지운 개수
fn prune(root: &Path, cutoff: &str) -> io::Result<u32> {
    let mut n = 0;
    for keep in ["_변경전", "_삭제됨"] {
        let Ok(entries) = std::fs::read_dir(root.join(keep)) else { continue };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if is_day(&name) && name.as_str() < cutoff && e.path().is_dir() {
                std::fs::remove_dir_all(e.path())?;
                n += 1;
            }
        }
    }
    Ok(n)
}

fn read_opt(path: &Path) -> io::Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// 쓰다 끊겨도 기존 내용이 남게 임시 파일에 쓰고 바꿔치기
fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

fn list_names(dir: &Path) -> io::Result<Vec<String>> {
    match std::fs::read_dir(dir) {
        Ok(entries) => Ok(entries.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn backup_prepare(root: String) -> Result<(), String> {
    prepare(Path::new(&root)).map_err(err_string)
}

#[tauri::command]
pub async fn backup_move(from: String, to: String) -> Result<String, String> {
    move_free(Path::new(&from), Path::new(&to)).map(|p| p.to_string_lossy().into_owned()).map_err(err_string)
}

#[tauri::command]
pub async fn backup_read(path: String) -> Result<Option<String>, String> {
    read_opt(Path::new(&path)).map_err(err_string)
}

#[tauri::command]
pub async fn backup_write(path: String, text: String) -> Result<(), String> {
    write_atomic(Path::new(&path), &text).map_err(err_string)
}

#[tauri::command]
pub async fn backup_list(dir: String) -> Result<Vec<String>, String> {
    list_names(Path::new(&dir)).map_err(err_string)
}

#[tauri::command]
pub async fn backup_prune(root: String, cutoff: String) -> Result<u32, String> {
    prune(Path::new(&root), &cutoff).map_err(err_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("seadrive-backupfs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn move_creates_parent_and_avoids_overwrite() {
        let d = temp_dir("move");
        std::fs::write(d.join("a.txt"), "first").unwrap();
        std::fs::write(d.join("b.txt"), "second").unwrap();
        let to = d.join("x/y/a.txt");
        assert_eq!(move_free(&d.join("a.txt"), &to).unwrap(), to);
        assert_eq!(move_free(&d.join("b.txt"), &to).unwrap(), d.join("x/y/a (2).txt"));
        assert_eq!(std::fs::read_to_string(&to).unwrap(), "first");
        assert_eq!(std::fs::read_to_string(d.join("x/y/a (2).txt")).unwrap(), "second");
    }

    #[test]
    fn move_folder_without_extension_numbering() {
        let d = temp_dir("movedir");
        std::fs::create_dir_all(d.join("src1")).unwrap();
        std::fs::create_dir_all(d.join("src2")).unwrap();
        std::fs::create_dir_all(d.join("dst/영업.팀")).unwrap();
        assert_eq!(move_free(&d.join("src1"), &d.join("dst/영업.팀")).unwrap(), d.join("dst/영업.팀 (2)"));
    }

    #[test]
    fn prepare_clears_tmp() {
        let d = temp_dir("prepare");
        std::fs::create_dir_all(d.join("_tmp")).unwrap();
        std::fs::write(d.join("_tmp/z.part"), "x").unwrap();
        prepare(&d).unwrap();
        assert_eq!(std::fs::read_dir(d.join("_tmp")).unwrap().count(), 0);
        assert!(d.join("_manifest").is_dir());
    }

    #[test]
    fn prune_removes_only_old_dated_dirs() {
        let d = temp_dir("prune");
        for p in ["_삭제됨/2026-11-01", "_삭제됨/2026-11-20", "_변경전/2026-10-01", "_삭제됨/메모"] {
            std::fs::create_dir_all(d.join(p)).unwrap();
        }
        std::fs::write(d.join("_삭제됨/2026-11-01/a.txt"), "x").unwrap();
        assert_eq!(prune(&d, "2026-11-10").unwrap(), 2);
        assert!(!d.join("_삭제됨/2026-11-01").exists());
        assert!(!d.join("_변경전/2026-10-01").exists());
        assert!(d.join("_삭제됨/2026-11-20").exists());
        assert!(d.join("_삭제됨/메모").exists());
    }

    #[test]
    fn write_then_read_roundtrip() {
        let d = temp_dir("rw");
        let p = d.join("_manifest/r1.json");
        write_atomic(&p, "{\"a\":1}").unwrap();
        assert_eq!(read_opt(&p).unwrap().as_deref(), Some("{\"a\":1}"));
    }

    #[test]
    fn read_missing_is_none() {
        let d = temp_dir("readmissing");
        assert_eq!(read_opt(&d.join("없음.json")).unwrap(), None);
    }

    #[test]
    fn list_missing_dir_is_empty() {
        let d = temp_dir("list");
        assert!(list_names(&d.join("없음")).unwrap().is_empty());
        std::fs::write(d.join("r1.json"), "").unwrap();
        assert_eq!(list_names(&d).unwrap(), ["r1.json"]);
    }

    #[test]
    fn disk_full_errors_are_marked() {
        assert!(err_string(std::io::Error::from_raw_os_error(if cfg!(windows) { 112 } else { 28 })).starts_with("DISK_FULL: "));
        assert!(!err_string(std::io::Error::from(std::io::ErrorKind::NotFound)).starts_with("DISK_FULL"));
    }

    #[test]
    fn missing_source_is_marked_not_found() {
        let d = temp_dir("notfound");
        let e = move_free(&d.join("없음.txt"), &d.join("b.txt")).unwrap_err();
        assert!(err_string(e).starts_with("NOT_FOUND: "));
        assert!(!err_string(std::io::Error::from(std::io::ErrorKind::PermissionDenied)).starts_with("NOT_FOUND"));
    }
}
