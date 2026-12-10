# 백업 PC 준비

U-Drive의 **설정 → 백업**으로 서버 파일을 받아 둘 Windows PC를 준비하는 순서다. 무인으로 돌리므로 재부팅 뒤에도 앱이 다시 떠서 로그인된 상태여야 한다.

## 1. 디스크

- 백업을 둘 드라이브(기본 `D:`)가 C:와 **다른 물리 디스크**인지, NTFS인지, 서버 전체 용량보다 여유가 충분한지 확인한다. `_변경전`·`_삭제됨`에 30일치가 더 쌓인다.
- 월 1회 디스크 상태를 점검한다(`wmic diskdrive get status` 또는 제조사 도구). 여유가 생기면 외장 HDD에 주 1회 복사한다.

## 2. 꺼지지 않게

관리자 권한 PowerShell:

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change disk-timeout-ac 0
```

- 설정 → Windows 업데이트 → 고급 옵션 → **사용 시간**을 00:00~18:00으로 둬서 업데이트 재부팅이 백업 시각(기본 02:00)과 겹치지 않게 한다.
- 공유기에서 이 PC의 IP를 고정(DHCP 예약)한다.

## 3. 긴 경로·백신

```powershell
reg add HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f
Add-MpPreference -ExclusionPath "D:\backup"
```

## 4. 백업 폴더 권한

모든 사람의 파일이 들어가므로 앱을 돌리는 Windows 사용자와 관리자만 열 수 있게 한다. 앱은 관리자 권한 상승 없이 돌기 때문에 **앱을 돌리는 사용자를 직접** 넣는다(Administrators 그룹만 넣으면 앱이 쓰지 못한다).

```powershell
mkdir D:\backup
icacls D:\backup /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F"
```

## 5. 재부팅 뒤에도 백업이 돌게

1. **Windows 자동 로그온**: 앱을 돌릴 사용자로 자동 로그온을 켠다(`netplwiz` → "사용자 이름과 암호를 입력해야 이 컴퓨터를 사용할 수 있음" 해제. 보이지 않으면 설정 → 계정 → 로그인 옵션에서 "Windows Hello 로그인만 허용"을 끈다).
2. **U-Drive 자동 실행**: U-Drive 설정 → 일반 → "컴퓨터를 켜면 U-Drive 자동 실행" 켜기, "창을 닫아도 트레이에서 계속 실행" 켜기.
3. **U-Drive 자동 로그인**: 백업 전용 시스템 관리자 계정(예: `backup@…`)으로 로그인할 때 "자동 로그인"을 켠다. 백업할 때 이 계정이 못 읽는 라이브러리를 이 계정에 읽기 전용으로 공유하므로, 각 라이브러리 공유 목록에 이 계정이 보인다. 개인 관리자 계정을 쓰면 그 사람의 "나에게 공유됨"에 모든 라이브러리가 쌓이니 전용 계정을 쓴다.
4. U-Drive 설정 → 백업 → 백업 위치 확인 → "주기적으로 백업" 켜고 시각 지정.

## 6. (권장) VSS 섀도 복사본

D:에 시스템 보호(섀도 복사본)를 켜고 매일 만들면 백업 폴더 자체의 이전 시점으로도 되돌릴 수 있다.

```powershell
vssadmin resize shadowstorage /for=D: /on=D: /maxsize=10%
# 작업 스케줄러에 매일 실행: wmic shadowcopy call create Volume=D:\
```

## 7. 확인

- 트레이 아이콘에 마우스를 올리면 "U-Drive · 백업: 오늘 02:47 성공"처럼 보인다. "확인 필요", "실패", "36시간 넘게 성공 없음"이면 원격 데스크톱으로 들어가 설정 → 백업을 연다.
- "확인 필요"는 한 라이브러리에서 파일이 한꺼번에 많이 바뀌거나 사라진 경우다. 서버 파일이 랜섬웨어 등으로 망가진 게 아닌지 먼저 확인한 뒤 "확인하고 계속"을 누른다.
- "서버에 없음"은 서버에서 라이브러리를 지운 경우다. 받아 둔 사본은 그대로 남는다. 이 줄이 남아 있는 동안은 `_변경전`·`_삭제됨`의 30일 정리가 멈추므로, 확인했으면 "목록에서 빼기"를 누른다(사본 폴더는 필요 없으면 직접 지운다).
- 트레이에 "백업 멈춤: 로그인·서버 연결을 확인하세요"가 보이면 U-Drive가 로그아웃됐거나 서버에 닿지 않는 상태다. 서버가 돌아오면 1분 안에 다시 확인한다.
