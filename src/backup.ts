import {
  type Song,
  type User,
  type PlayEvent,
  type Fix,
  missingSong,
  sorts,
  moods,
  unique,
  uid,
} from "./model";
const avg = (g: number[]) =>
  Math.round(g.reduce((v, n) => v + n, 0) / g.length);
const bands = (g: number[]) => ({
  bass: avg(g.slice(0, 4)),
  mid: avg(g.slice(4, 7)),
  treble: avg(g.slice(7)),
});
export function backup(u: User, songs: Song[], only: boolean) {
  const linked = new Set(u.lists.flatMap((l) => l.ids));
  const tracks = songs
    .filter((s) => !only || linked.has(s.id))
    .map((s) => ({
      id: s.id,
      source: s.playlistPath ? "local:m3u8" : "local:windows",
      external: s.id,
      title: s.title || "Titre inconnu",
      artist: s.artist || "Artiste inconnu",
      album: s.album || "Album inconnu",
      duration: s.duration,
      fingerprint: s.fingerprint,
      sha256: s.sha256 || undefined,
      playlistPath: s.playlistPath,
    }));
  const doc = {
    format: "PulseMusic",
    version: 2,
    playlistsOnly: only,
    tracks,
    playlists: u.lists.map(({ id, name }) => ({ id, name })),
    entries: u.lists.flatMap((l) =>
      l.ids.map((track, position) => ({ track, playlist: l.id, position })),
    ),
    favorites: only ? [] : u.fav,
    events: only ? [] : u.events,
    moods: only
      ? []
      : moods.flatMap((mood) =>
          (u.mood[mood] || []).map((track) => ({ track, mood })),
        ),
    corrections: only
      ? []
      : Object.entries(u.fix).map(([track, v]) => ({ track, ...v })),
    ...(only
      ? {}
      : {
          restoreQueue: u.restore,
          sort: u.sort,
          equalizer: JSON.stringify({
            enabled: u.enabled,
            ...bands(u.gains),
            profiles: u.profiles.map(({ id, name, gains }) => ({
              id,
              name,
              ...bands(gains),
            })),
          }),
        }),
  };
  const text = JSON.stringify(doc);
  parse(text);
  return text;
}
type Rec = Record<string, unknown>;
function check(ok: unknown): asserts ok {
  if (!ok)
    throw Error(
      "Sauvegarde invalide ou trop grande. Aucune modification appliquée.",
    );
}
function str(v: unknown, n = 160): string {
  check(
    typeof v === "string" &&
      v.trim() &&
      v.length <= n &&
      !["__proto__", "constructor", "prototype"].includes(v),
  );
  return v;
}
function num(v: unknown) {
  check(typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
  return v;
}
function rows(v: unknown, n: number): Rec[] {
  check(
    Array.isArray(v) &&
      v.length <= n &&
      v.every((o) => o && typeof o === "object" && !Array.isArray(o)),
  );
  return v;
}
function one(ids: string[]) {
  check(new Set(ids).size === ids.length);
  return new Set(ids);
}
function eq(v: Rec) {
  const vals = [v.bass, v.mid, v.treble].map((g) => {
    check(typeof g === "number" && Number.isInteger(g) && Math.abs(g) <= 12);
    return g;
  });
  return Array.from({ length: 10 }, (_, i) => vals[i < 4 ? 0 : i < 7 ? 1 : 2]);
}
export function parse(text: string) {
  check(new TextEncoder().encode(text).length <= 32 * 1024 * 1024);
  let d: Rec;
  try {
    d = JSON.parse(text);
  } catch {
    throw Error("Le JSON est incomplet ou illisible.");
  }
  check(
    d &&
      d.format === "PulseMusic" &&
      (d.version === 1 || d.version === 2) &&
      (d.playlistsOnly === undefined || typeof d.playlistsOnly === "boolean"),
  );
  const tracks = rows(d.tracks, 100000).map((t) => {
    const id = str(t.id),
      source = str(t.source),
      fingerprint = str(t.fingerprint);
    str(t.external);
    const sha256 = t.sha256
      ? str(t.sha256)
      : /^[a-f0-9]{64}$/i.test(fingerprint)
        ? fingerprint
        : "";
    check(!sha256 || /^[a-f0-9]{64}$/i.test(sha256));
    const s = missingSong(
      str(t.title, 2048),
      source === "local:m3u8" && t.playlistPath
        ? str(t.playlistPath, 4096)
        : undefined,
    );
    return {
      ...s,
      id,
      fingerprint,
      sha256,
      artist: str(t.artist, 2048),
      album: str(t.album, 2048),
      duration: num(t.duration),
    };
  });
  const ids = one(tracks.map((s) => s.id));
  const track = (v: unknown) => {
    const id = str(v);
    check(ids.has(id));
    return id;
  };
  const playlists = rows(d.playlists, 10000).map((l) => ({
    id: str(l.id),
    name: str(l.name, 200),
  }));
  const lists = one(playlists.map((l) => l.id));
  const entries = rows(d.entries, 300000)
    .map((e) => {
      const playlist = str(e.playlist);
      check(lists.has(playlist));
      return { playlist, track: track(e.track), position: num(e.position) };
    })
    .sort((a, b) => a.position - b.position);
  one(entries.map((e) => JSON.stringify([e.playlist, e.track])));
  one(entries.map((e) => JSON.stringify([e.playlist, e.position])));
  check(Array.isArray(d.favorites) && d.favorites.length <= 100000);
  const fav = d.favorites.map(track);
  const events: PlayEvent[] = rows(d.events, 200000).map((e) => {
    check(typeof e.counted === "boolean");
    return {
      id: str(e.id),
      track: track(e.track),
      ms: num(e.ms),
      at: num(e.at),
      counted: e.counted,
    };
  });
  one(events.map((e) => e.id));
  const tags = rows(d.moods ?? [], 400000).map((m) => {
    const mood = str(m.mood);
    check(moods.includes(mood));
    return { mood, track: track(m.track) };
  });
  const corrections = rows(d.version === 1 ? [] : d.corrections, 100000).map(
    (v) => {
      const fix: Fix = {};
      for (const k of [
        "title",
        "artist",
        "album",
        "albumArtist",
        "genre",
      ] as const)
        if (v[k] != null && v[k] !== "") fix[k] = str(v[k], 2048);
      if (v.year != null) {
        fix.year = num(v.year);
        check(fix.year <= 9999);
      }
      return { id: track(v.track), fix };
    },
  );
  one(corrections.map((c) => c.id));
  const preferences: Partial<User> = {};
  if (!d.playlistsOnly) {
    if (d.restoreQueue != null) {
      check(typeof d.restoreQueue === "boolean");
      preferences.restore = d.restoreQueue;
    }
    if (d.version === 2 && d.sort) {
      check(typeof d.sort === "string" && Object.hasOwn(sorts, d.sort));
      preferences.sort = d.sort as User["sort"];
    }
    if (d.equalizer) {
      let e: Rec;
      try {
        e = JSON.parse(str(d.equalizer, 1024 * 1024));
      } catch {
        throw Error("Égaliseur invalide.");
      }
      check(e && typeof e.enabled === "boolean");
      preferences.enabled = e.enabled;
      preferences.gains = eq(e);
      preferences.profiles = rows(e.profiles, 50).map((p) => ({
        id: str(p.id),
        name: str(p.name, 100),
        gains: eq(p),
      }));
    }
  }
  return {
    tracks,
    entries,
    playlists,
    fav,
    events,
    tags,
    corrections,
    preferences,
    only: !!d.playlistsOnly,
  };
}
export function merge(
  u: User,
  songs: Song[],
  d: ReturnType<typeof parse>,
  settings = false,
) {
  const n = structuredClone(u),
    mapping = new Map<string, string>(),
    byId = new Map(songs.map((s) => [s.id, s])),
    byHash = new Map(songs.filter((s) => s.sha256).map((s) => [s.sha256, s])),
    byQuick = new Map<string, Song[]>();
  for (const s of songs) {
    const a = byQuick.get(s.fingerprint) || [];
    a.push(s);
    byQuick.set(s.fingerprint, a);
  }
  const referenced = new Set(d.entries.map((e) => e.track));
  for (const s of d.tracks) {
    if (d.only && !referenced.has(s.id)) continue;
    const q = byQuick.get(s.fingerprint) || [],
      same = byId.get(s.id);
    const other =
      (s.sha256 ? byHash.get(s.sha256) : q.length === 1 ? q[0] : undefined) ??
      (same && same.fingerprint === s.fingerprint && same.sha256 === s.sha256
        ? same
        : undefined);
    const id = other?.id ?? (same ? uid() : s.id);
    mapping.set(s.id, id);
    if (!other) n.missing.push({ ...s, id });
  }
  const id = (i: string) => mapping.get(i)!;
  const map = new Map(n.lists.map((l) => [l.id, l]));
  for (const l of d.playlists)
    if (!map.has(l.id)) {
      const list = { ...l, ids: [] as string[] };
      map.set(l.id, list);
      n.lists.push(list);
    }
  for (const e of d.entries) map.get(e.playlist)!.ids.push(id(e.track));
  for (const l of n.lists) l.ids = unique(l.ids);
  if (!d.only) {
    n.fav = unique([...n.fav, ...d.fav.map(id)]);
    const existing = new Set(n.events.map((e) => e.id));
    for (const e of d.events)
      if (!existing.has(e.id)) n.events.push({ ...e, track: id(e.track) });
    for (const m of d.tags) (n.mood[m.mood] ??= []).push(id(m.track));
    for (const m of moods) n.mood[m] = unique(n.mood[m] || []);
    for (const c of d.corrections) n.fix[id(c.id)] ??= c.fix;
    if (settings) Object.assign(n, d.preferences);
  }
  return n;
}
