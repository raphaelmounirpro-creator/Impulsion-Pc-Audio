import { it, expect, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { importM3u, exportM3u } from "./Panels";
import { identify, search } from "./metadata";
import { blank, missingSong } from "./model";
import { pc, rebuild } from "./player";
import { backup, parse, merge } from "./backup";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  ask: vi.fn().mockResolvedValue(true),
}));
const s = {
  ...missingSong("Cœur"),
  path: "C:\\Sons\\01.mp3",
  artist: "Musique",
  album: "Collection",
  duration: 100000,
  credited: true,
};
const r = {
  score: 90,
  title: "coeur",
  length: 103000,
  "artist-credit": [{ name: "Musique" }],
  releases: [{ title: "Autre album", id: "1", date: "2005" }],
};
it("M3U8 conserve l’ordre et la référence absente avec le dialogue isolé", async () => {
  pc.u = blank();
  pc.raw = [s];
  rebuild();
  vi.mocked(invoke).mockResolvedValueOnce({
    name: "Ordre",
    paths: ["C:\\Sons\\absent.flac", s.path],
  });
  await importM3u();
  expect(pc.u.lists[0].ids).toEqual([pc.u.missing[0].id, s.id]);
  await exportM3u(pc.u.lists[0].ids);
  expect(invoke).toHaveBeenLastCalledWith("document", {
    ext: "m3u8",
    body: "#EXTM3U\r\nC:\\Sons\\absent.flac\r\nC:\\Sons\\01.mp3",
  });
});
it("score 90 et durée ±3 secondes, aucune substitution d’album", () => {
  expect(identify(s, r)).toMatchObject({ certain: true, fix: { year: 2005 } });
  expect(identify(s, r).fix.album).toBeUndefined();
  expect(identify(s, { ...r, score: 89 }).certain).toBe(false);
  expect(identify(s, { ...r, length: 103001 }).certain).toBe(false);
  expect(
    identify(s, { ...r, "artist-credit": [{ name: "Autre" }] }).certain,
  ).toBe(false);
});
it("bloque avant envoi si Wi-Fi non vérifié ou nom de fichier seul", async () => {
  vi.mocked(invoke).mockClear();
  pc.u.wifi = true;
  await expect(search(s)).rejects.toThrow();
  pc.u.wifi = false;
  await expect(search({ ...s, credited: false })).rejects.toThrow();
  expect(invoke).not.toHaveBeenCalled();
});
it("garde une référence distincte si deux candidats ont le même q1", () => {
  const incoming = { ...s, fingerprint: "q1:" + "0".repeat(64) };
  const d = parse(backup(blank(), [incoming], false));
  const u = merge(
    blank(),
    [
      { ...incoming, id: "a" },
      { ...incoming, id: "b" },
    ],
    d,
  );
  expect(u.missing).toHaveLength(1);
});
