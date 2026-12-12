export type Song = {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  year: number;
  duration: number;
  disc: number;
  track: number;
  added: number;
  path: string | null;
  copies: number;
  sha256: string;
  fingerprint: string;
  gain: number;
  isrc: string;
  credited?: boolean;
  playlistPath?: string;
};
export type Fix = Partial<
  Pick<Song, "title" | "artist" | "album" | "albumArtist" | "genre" | "year">
>;
export type List = { id: string; name: string; ids: string[] };
export type PlayEvent = {
  id: string;
  track: string;
  at: number;
  ms: number;
  counted: boolean;
};
export const moods = ["Calme", "Énergie", "Concentration", "Entraînement"];
export const sorts = {
  Title: "Titre",
  Artist: "Artiste",
  Album: "Album",
  Recent: "Ajout récent",
  Duration: "Durée",
};
export const uid = () => crypto.randomUUID();
export const unique = <T>(a: T[]) => [...new Set(a)];
export const flip = (a: string[], id: string) =>
  a.includes(id) ? a.filter((x) => x !== id) : [...a, id];
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("œ", "oe")
    .replaceAll("æ", "ae")
    .trim();
export const match = (s: Song, q: string) => {
  const a = norm([s.title, s.artist, s.album].join(" "));
  const words = a.split(/[\s\p{P}]+/u);
  return norm(q)
    .split(/\s+/)
    .every((t) => words.some((w) => w.startsWith(t)) || a.includes(t));
};
export const time = (ms: number) => {
  const n = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
};
export const neutral = () => Array<number>(10).fill(0);
export type Profile = { id: string; name: string; gains: number[] };
export type User = {
  auto?: boolean;
  autoArt?: boolean;
  cached?: Record<string, string>;
  lists: List[];
  fav: string[];
  mood: Record<string, string[]>;
  events: PlayEvent[];
  fix: Record<string, Fix>;
  missing: Song[];
  hidden: string[];
  art: Record<string, string>;
  profiles: Profile[];
  sort: keyof typeof sorts;
  restore: boolean;
  enabled: boolean;
  gains: number[];
  volume: number;
  muted: boolean;
  device: number;
  replay: boolean;
  wifi: boolean;
  allWifi: boolean;
  watch: boolean;
};
export function blank(): User {
  return {
    lists: [],
    fav: [],
    mood: {},
    events: [],
    fix: {},
    missing: [],
    hidden: [],
    art: {},
    profiles: [],
    sort: "Title",
    restore: true,
    enabled: false,
    gains: neutral(),
    volume: 0.56,
    muted: false,
    device: 4294967295,
    replay: false,
    wifi: false,
    allWifi: false,
    watch: false,
  };
}
export function shuffle<T>(list: T[]) {
  let a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function move<T>(a: T[], i: number, j: number) {
  const b = a.slice();
  if (i >= 0 && i < b.length && j >= 0 && j < b.length)
    b.splice(j, 0, ...b.splice(i, 1));
  return b;
}
export function listenEvent(event: PlayEvent, delta: number, duration: number) {
  const ms = event.ms + delta;
  return {
    ...event,
    ms,
    counted:
      event.counted ||
      ms >= Math.min(30000, duration > 0 ? duration / 2 : Infinity),
  };
}
export function missingSong(title: string, path?: string): Song {
  const id = uid();
  return {
    id,
    title,
    artist: "",
    album: "",
    albumArtist: "",
    genre: "",
    year: 0,
    track: 0,
    disc: 0,
    duration: 0,
    added: 0,
    path: null,
    copies: 0,
    sha256: "",
    fingerprint: "missing:" + id,
    isrc: "",
    gain: 0,
    playlistPath: path,
  };
}
export function reassign(u: User, old: string, id?: string) {
  const map = (ids: string[]) =>
    unique(ids.flatMap((i) => (i !== old ? [i] : id ? [id] : [])));
  u.lists = u.lists.map((l) => ({ ...l, ids: map(l.ids) }));
  u.fav = map(u.fav);
  for (const m of moods) u.mood[m] = map(u.mood[m] || []);
  u.events = u.events.flatMap((e) =>
    e.track !== old ? [e] : id ? [{ ...e, track: id }] : [],
  );
  if (id) {
    if (u.fix[old]) u.fix[id] ??= u.fix[old];
    if (u.art[old]) u.art[id] ??= u.art[old];
  }
  delete u.fix[old];
  delete u.art[old];
  u.missing = u.missing.filter((s) => s.id !== old);
  u.hidden = unique([...u.hidden, old]);
}
export function known(
  s: Song,
  t: string,
  a: string | null,
  seconds: number | null,
) {
  return (
    !!s.path &&
    !!s.credited &&
    !!a &&
    !!seconds &&
    !!s.duration &&
    norm(s.title) === norm(t) &&
    norm(s.artist) === norm(a) &&
    Math.abs(s.duration - seconds * 1000) <= 2000
  );
}
