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
      )
      .mockResolvedValueOnce(json({ email: "me@auth.local", is_staff: true }))
      .mockResolvedValueOnce(json([{ id: "r1" }, { id: "r3" }]));
    const libs = await source().listAllLibraries();
    expect(libs).toEqual([
      { id: "r1", name: "영업팀", owner: "kim@x.com", encrypted: false },
      { id: "r2", name: "비밀", owner: "lee@x.com", encrypted: true },
      { id: "r3", name: "공용", owner: "디자인팀", encrypted: false },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api/v2.1/admin/libraries/?page=1&per_page=100");
    expect(fetchMock.mock.calls[1][0]).toBe("https://host.example/api/v2.1/admin/libraries/?page=2&per_page=100");
  });

  it("listAllLibraries shares libraries this account cannot read yet, read-only", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          page_info: { has_next_page: false },
          repos: [
            { id: "r1", name: "내 것", owner_email: "me@auth.local", encrypted: false },
            { id: "r2", name: "이미 공유됨", owner_email: "a@x", encrypted: false },
            { id: "r3", name: "새로", owner_email: "b@x", encrypted: false },
            { id: "r4", name: "비밀", owner_email: "c@x", encrypted: true },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ email: "me@auth.local", contact_email: "me@x.com", is_staff: true }))
      .mockResolvedValueOnce(json([{ id: "r1", type: "repo" }, { id: "r2", type: "srepo" }]))
      .mockResolvedValueOnce(json({ success: [{ repo_id: "r3" }], failed: [] }));
    expect((await source().listAllLibraries()).map((l) => l.id)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [url, init] = fetchMock.mock.calls[3];
    expect(url).toBe("https://host.example/api/v2.1/admin/shares/");
    expect(init.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({ repo_id: "r3", share_type: "user", share_to: "me@auth.local", permission: "r", path: "/" });
  });

  it("listDir reads through the user API", async () => {
    fetchMock.mockResolvedValue(
      json([
        { id: "f1", type: "file", name: "x", mtime: 1764550800, size: 3 },
        { id: "d1", type: "dir", name: "d", mtime: 1761958800 },
      ]),
    );
    expect(await source().listDir("r1", "/a b")).toEqual([
      { name: "x", type: "file", mtime: "1764550800" },
      { name: "d", type: "dir", mtime: "1761958800" },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api2/repos/r1/dir/?p=%2Fa+b");
  });

  it("downloadUrl asks the user file API for a link", async () => {
    fetchMock.mockResolvedValue(json("https://f/x"));
    expect(await source().downloadUrl("r1", "/a/x.psd")).toBe("https://f/x");
    expect(fetchMock.mock.calls[0][0]).toBe("https://host.example/api2/repos/r1/file/?p=%2Fa%2Fx.psd");
  });
});
