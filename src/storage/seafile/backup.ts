import type { BackupDirent, BackupLibrary, BackupSource } from "../StorageProvider";
import type { SeafileApi } from "./api";

interface AdminRepoDto { id: string; name: string; owner_email: string; owner_contact_email?: string; group_name?: string; encrypted: boolean }
interface AdminDirentDto { is_file: boolean; obj_name: string; last_update: string }

/** Seahub 관리자 API(api/v2.1/admin). 권한: 시스템 관리자 + 라이브러리 관리 역할 */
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
      if (!r.page_info?.has_next_page) return out;
    }
  }

  async listDir(libId: string, path: string): Promise<BackupDirent[]> {
    const r = await this.api.get<{ dirent_list: AdminDirentDto[] }>(`/api/v2.1/admin/libraries/${libId}/dirents/`, { parent_dir: path });
    return r.dirent_list.map((d) => ({ name: d.obj_name, type: d.is_file ? "file" : "dir", mtime: d.last_update }));
  }

  async downloadUrl(libId: string, path: string): Promise<string> {
    const r = await this.api.get<{ download_url: string }>(`/api/v2.1/admin/libraries/${libId}/dirent/`, { path, dl: "1" });
    return r.download_url;
  }
}
