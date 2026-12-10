import type { BackupDirent, BackupLibrary, BackupSource } from "../StorageProvider";
import type { SeafileApi } from "./api";

interface AdminRepoDto { id: string; name: string; owner_email: string; owner_contact_email?: string; group_name?: string; encrypted: boolean }
interface DirentDto { type: "file" | "dir"; name: string; mtime: number }

/**
 * 라이브러리 목록은 관리자 API(api/v2.1/admin), 내용은 일반 API로 읽는다.
 * 관리자 API로 남의 라이브러리 내용을 읽는 건 Pro + ENABLE_SYS_ADMIN_VIEW_REPO에서만 되므로(CE는 'Feature disabled.'),
 * 이 계정이 못 읽는 라이브러리는 관리자 공유 API로 이 계정에 읽기 전용 공유한 뒤 읽는다.
 */
export class SeafileBackupSource implements BackupSource {
  constructor(private api: SeafileApi) {}

  async isAdmin(): Promise<boolean> {
    const r = await this.api.get<{ is_staff?: boolean }>("/api2/account/info/");
    return r.is_staff === true;
  }

  async listAllLibraries(): Promise<BackupLibrary[]> {
    const out: BackupLibrary[] = [];
    for (let page = 1; ; page++) {
      const r = await this.api.get<{ repos: AdminRepoDto[]; page_info: { has_next_page: boolean } }>("/api/v2.1/admin/libraries/", { page: String(page), per_page: "100" });
      for (const d of r.repos) {
        // 그룹 소유는 owner_email이 "<id>@seafile_group"
        const owner = d.group_name || d.owner_contact_email || d.owner_email;
        out.push({ id: d.id, name: d.name, owner, encrypted: !!d.encrypted });
      }
      if (!r.page_info?.has_next_page) break;
    }
    await this.shareToMe(out.filter((l) => !l.encrypted));
    return out;
  }

  /** 아직 못 읽는 라이브러리를 이 계정에 읽기 전용 공유. 실패하면 그 라이브러리는 폴더 조회에서 실패로 기록된다 */
  private async shareToMe(libs: BackupLibrary[]): Promise<void> {
    const me = await this.api.get<{ email: string }>("/api2/account/info/");
    const readable = new Set((await this.api.get<{ id: string }[]>("/api2/repos/")).map((r) => r.id));
    for (const l of libs) {
      if (readable.has(l.id)) continue;
      await this.api
        .postForm("/api/v2.1/admin/shares/", { repo_id: l.id, share_type: "user", share_to: me.email, permission: "r", path: "/" })
        .catch(() => undefined);
    }
  }

  async listDir(libId: string, path: string): Promise<BackupDirent[]> {
    const r = await this.api.get<DirentDto[]>(`/api2/repos/${libId}/dir/`, { p: path });
    return r.map((d) => ({ name: d.name, type: d.type, mtime: String(d.mtime) }));
  }

  async downloadUrl(libId: string, path: string): Promise<string> {
    return this.api.get<string>(`/api2/repos/${libId}/file/`, { p: path });
  }
}
