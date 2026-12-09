import { afterEach, describe, expect, it, vi } from "vitest";
import { SeafileProvider } from "./SeafileProvider";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => fetchMock.mockReset());

const source = () => new SeafileProvider("https://host.example", "t").backupSource();

describe("SeafileBackupSource", () => {
  it("isAdmin reads is_staff", async () => {
    fetchMock.mockResolvedValueOnce(json({ email: "a@x", is_staff: true })).mockResolvedValueOnce(json({ email: "a@x" }));
    const s = source();
    expect(await s.isAdmin()).toBe(true);
    expect(await s.isAdmin()).toBe(false);
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api2/account/info/");
  });

  it("listAllLibraries walks every page and picks a readable owner", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          page_info: { has_next_page: true, current_page: 1 },
          repos: [
            { id: "r1", name: "영업팀", owner_email: "x1@auth.local", owner_contact_email: "kim@x.com", encrypted: false },
            { id: "r2", name: "비밀", owner_email: "lee@x.com", owner_contact_email: "", encrypted: true },
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({
          page_info: { has_next_page: false, current_page: 2 },
          repos: [{ id: "r3", name: "공용", owner_email: "7@seafile_group", owner_contact_email: "7@seafile_group", group_name: "디자인팀", encrypted: false }],
        }),
      );
    const libs = await source().listAllLibraries();
    expect(libs).toEqual([
      { id: "r1", name: "영업팀", owner: "kim@x.com", encrypted: false },
      { id: "r2", name: "비밀", owner: "lee@x.com", encrypted: true },
      { id: "r3", name: "공용", owner: "디자인팀", encrypted: false },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api/v2.1/admin/libraries/?page=1&per_page=100");
    expect(fetchMock.mock.calls[1][0]).toBe("https://host.example/api/v2.1/admin/libraries/?page=2&per_page=100");
  });

  it("listDir maps admin dirents", async () => {
    fetchMock.mockResolvedValue(
      json({
        dirent_list: [
          { is_file: true, obj_name: "x", last_update: "2026-12-01T10:00:00+09:00", file_size: "1.2 MB" },
          { is_file: false, obj_name: "d", last_update: "2026-11-01T10:00:00+09:00", file_size: "" },
        ],
      }),
    );
    expect(await source().listDir("r1", "/a b")).toEqual([
      { name: "x", type: "file", mtime: "2026-12-01T10:00:00+09:00" },
      { name: "d", type: "dir", mtime: "2026-11-01T10:00:00+09:00" },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api/v2.1/admin/libraries/r1/dirents/?parent_dir=%2Fa+b");
  });

  it("downloadUrl asks the admin dirent API for a link", async () => {
    fetchMock.mockResolvedValue(json({ download_url: "https://f/x" }));
    expect(await source().downloadUrl("r1", "/a/x.psd")).toBe("https://f/x");
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api/v2.1/admin/libraries/r1/dirent/?path=%2Fa%2Fx.psd&dl=1");
  });
});
