import { it, expect } from "vitest";
import {
  blank,
  match,
  missingSong,
  move,
  known,
  listenEvent,
  shuffle,
  reassign,
} from "./model";
import { parse, backup, merge } from "./backup";
const track = {
  ...missingSong("École du Cœur (live)"),
  artist: "Zoé",
  album: "Nuit",
  duration: 180000,
  credited: true,
  sha256: "a".repeat(64),
  path: "C:\\test.mp3",
};
const u = blank();
u.lists = [{ name: "Tests", id: "list1", ids: [track.id] }];
u.fav = [track.id];
u.mood.Calme = [track.id];
u.events = [{ id: "event", ms: 37000, at: 1, track: track.id, counted: true }];
u.gains = [1, 1, 1, 1, 3, 3, 3, 4, 4, 4];
u.fix[track.id] = { year: 2000, genre: "Test" };
const json = backup(u, [track], false);
it("accents, ligatures, ponctuation et plusieurs préfixes", () => {
  expect(match(track, "ecole coeu zo (live)")).toBe(true);
  expect(match(track, "studio")).toBe(false);
});
it("distingue une version et une durée inconnue", () => {
  expect(known(track, track.title, "Zoé", 181)).toBe(true);
  expect(known(track, track.title, "Zoé", null)).toBe(false);
  expect(known(track, "École du Cœur", "Zoé", 180)).toBe(false);
});
it("préserve les occurrences de la file", () => {
  expect(move(["a", "a", "b"], 0, 2)).toEqual(["a", "b", "a"]);
  expect(shuffle(["a", "a", "b"]).sort()).toEqual(["a", "a", "b"]);
});
it("compte seulement la durée jouée", () => {
  const e = { ...u.events[0], ms: 0, counted: false };
  expect(listenEvent(e, 4999, 10000).counted).toBe(false);
  expect(listenEvent(e, 5000, 10000).counted).toBe(true);
  expect(listenEvent(e, 29999, 90000).counted).toBe(false);
  expect(listenEvent(e, 30000, 0).counted).toBe(true);
});
it("v2 sans chemin ni file avec égaliseur JSON", () => {
  expect(json).not.toContain("test.mp3");
  expect(typeof JSON.parse(json).equalizer).toBe("string");
  expect(parse(json).preferences.gains).toEqual(u.gains);
});
for (const version of [1, 2])
  it("fusion idempotente v" + version, () => {
    const d = parse(JSON.stringify({ ...JSON.parse(json), version }));
    const n = merge(blank(), [track], d);
    expect(merge(n, [track], d)).toEqual(n);
    expect(n.events).toHaveLength(1);
    expect(n.lists).toEqual(u.lists);
    expect(n.missing).toHaveLength(0);
  });
it("playlist seule sans préférences", () => {
  const text = backup(u, [track, missingSong("autre")], true);
  const d = parse(text);
  expect(d.tracks).toHaveLength(1);
  expect(merge(blank(), [], d, true).events).toEqual([]);
  expect(d.preferences).toEqual({});
});
it("restauration avant scan puis rattachement", () => {
  const n = merge(blank(), [], parse(json));
  expect(n.missing).toHaveLength(1);
  reassign(n, track.id, "uuid");
  expect(n.missing).toHaveLength(0);
  expect(n.lists[0].ids).toEqual(["uuid"]);
  expect(n.fav).toEqual(["uuid"]);
  expect(n.events[0].track).toBe("uuid");
});
it("refuse une référence invalide et un JSON tronqué", () => {
  expect(() => parse(json.slice(0, -1))).toThrow();
  expect(() =>
    parse(JSON.stringify({ ...JSON.parse(json), favorites: ["absent"] })),
  ).toThrow();
});
it("refuse les doublons de position et les profils hors plage", () => {
  const doc = JSON.parse(json);
  doc.entries.push(doc.entries[0]);
  expect(() => parse(JSON.stringify(doc))).toThrow();
  doc.entries.pop();
  doc.equalizer = JSON.stringify({ ...JSON.parse(doc.equalizer), mid: 90 });
  expect(() => parse(JSON.stringify(doc))).toThrow();
});
it("recherche sur 10 000 titres", () => {
  const songs = Array.from({ length: 10000 }, (_, i) => ({
    ...track,
    title: track.title + " " + i,
  }));
  const t = performance.now();
  expect(songs.filter((s) => match(s, "coeur 9999"))).toHaveLength(1);
  console.log("Recherche 10 000", performance.now() - t, "ms");
});
