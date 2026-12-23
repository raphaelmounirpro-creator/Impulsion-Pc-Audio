import { invoke } from "@tauri-apps/api/core";
import type { Fix, Song } from "./model";
import { norm } from "./model";
import { pc, commit, update, notify, confirmAction } from "./player";
export type Recording = {
  score: number;
  title: string;
  length: number;
  "artist-credit"?: { name: string; joinphrase?: string }[];
  releases?: {
    title: string;
    id: string;
    date?: string;
    "release-group"?: {
      id: string;
      "primary-type"?: string;
      "secondary-types"?: string[];
    };
  }[];
};
export type Suggestion = {
  id: string;
  data: Fix;
  score: number;
  release?: string;
};
export const meta = {
  running: false,
  auto: false,
  step: 0,
  total: 0,
  identified: 0,
  missed: 0,
  cancel: false,
  status: "",
  results: [] as Suggestion[],
};
let next = 0;
const pause = (n: number) => new Promise((resolve) => setTimeout(resolve, n));
async function waitForLookup() {
  const scheduled = Math.max(Date.now(), next);
  next = scheduled + 1200;
  await pause(scheduled - Date.now());
}
export async function search(s: Song, stopped = () => false) {
  if (!s.credited && !pc.u.fix[s.id]?.title)
    throw Error(
      "Indiquez un titre confirmé avant la recherche pour ne pas envoyer le nom du fichier.",
    );
  if (pc.u.wifi) throw Error("Le trajet Wi-Fi ne peut pas être vérifié.");
  const request = async () => {
    await waitForLookup();
    if (pc.u.wifi || stopped()) throw Error("Recherche interrompue.");
    return (
      (await invoke<Recording[]>("lookup", {
        title: s.title,
        artist: s.artist === "Artiste inconnu" ? "" : s.artist,
        album: s.album === "Album inconnu" ? "" : s.album,
        wifi: pc.u.wifi,
      })) || []
    );
  };
  try {
    return await request();
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== "NETWORK_ERROR" || stopped())
      throw e;
    await pause(1600);
    return request();
  }
}
const key = (s: string) => norm(s).replace(/[’‘]/g, "'").replace(/\s+/gu, " ");
const knownAlbum = (s: Song) => !!s.album && s.album !== "Album inconnu";
export function artistCredit(r: Recording) {
  const artists = r["artist-credit"] ?? [];
  return artists
    .map(
      (a, i) => a.name + (a.joinphrase ?? (i + 1 < artists.length ? ", " : "")),
    )
    .join("");
}
export function preferredRelease(s: Song, r: Recording) {
  const editions = r.releases ?? [];
  const match = knownAlbum(s)
    ? editions.find((e) => key(e.title) === key(s.album))
    : editions.find((e) => {
        const group = e["release-group"];
        return (
          group?.["primary-type"] === "Album" &&
          !group["secondary-types"]?.length
        );
      });
  return match ?? editions[0];
}

/** Try the selected edition, its release group, then one other edition of the same album. */
export async function albumCover(s: Song, r: Recording, stopped = () => false) {
  const edition = preferredRelease(s, r);
  if (!edition) throw Error("Aucun album associé à ce titre.");
  const group = edition["release-group"]?.id;
  const other = r.releases?.find(
    (e) =>
      e.id !== edition.id &&
      key(e.title) === key(edition.title) &&
      (!group || e["release-group"]?.id === group),
  );
  const choices = [
    { release: edition.id },
    ...(group ? [{ releaseGroup: group }] : []),
    ...(other ? [{ release: other.id }] : []),
  ];
  const check = () => {
    if (pc.u.wifi) throw Error("Le trajet Wi-Fi ne peut pas être vérifié.");
    if (stopped()) throw Error("Recherche interrompue.");
  };
  for (const choice of choices) {
    check();
    await waitForLookup();
    check();
    try {
      const image = await invoke<string>("lookup", {
        title: "",
        artist: "",
        album: "",
        ...choice,
        wifi: pc.u.wifi,
      });
      check();
      return image;
    } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      if (code !== "MEDIA_UNAVAILABLE" && code !== "INVALID_MEDIA") throw e;
    }
  }
  throw Error("Aucune pochette disponible pour cet album.");
}
export function identify(s: Song, r: Recording) {
  const artist = artistCredit(r),
    names = (r["artist-credit"] ?? []).map((a) => a.name).join(", "),
    album = preferredRelease(s, r);
  const data: Fix = {};
  if (!s.artist || s.artist === "Artiste inconnu") data.artist = artist;
  if (!knownAlbum(s)) data.album = album?.title;
  const year = Number(album?.date?.slice(0, 4));
  if (!s.year && year > 0 && year <= 9999) data.year = year;
  const certain =
    r.score >= 90 &&
    !!s.artist &&
    s.artist !== "Artiste inconnu" &&
    !!artist &&
    (key(artist) === key(s.artist) || key(names) === key(s.artist)) &&
    key(r.title) === key(s.title) &&
    !!r.length &&
    !!s.duration &&
    Math.abs(r.length - s.duration) <= 3000;
  return {
    certain,
    fix: Object.fromEntries(Object.entries(data).filter(([, v]) => v)) as Fix,
    release:
      album && (!knownAlbum(s) || key(album.title) === key(s.album))
        ? album.id
        : undefined,
  };
}
export const cacheSize = () =>
  Object.values(pc.u.cached || {}).reduce((n, s) => n + s.length, 0);
export async function clearCache() {
  if (
    await confirmAction(
      "Supprimer uniquement les pochettes temporaires téléchargées ? Les images choisies manuellement resteront disponibles.",
    )
  ) {
    pc.u.cached = {};
    commit();
  }
}
export function cancelMeta() {
  meta.cancel = true;
  meta.status = "Arrêt demandé";
  update();
}
export async function complete(all: boolean, auto = false) {
  if (meta.running || !pc.ready) return;
  const songs = pc.songs.filter(
    (s) =>
      s.path &&
      (s.credited || pc.u.fix[s.id]?.title) &&
      (all || !s.artist || !s.album || !s.year || pc.u.autoArt),
  );
  Object.assign(meta, {
    running: true,
    cancel: false,
    auto,
    step: 0,
    total: songs.length,
    missed: 0,
    identified: 0,
    status: "Recherche en cours",
    results: [],
  });
  update();
  const stopped = () => meta.cancel || (auto && !pc.u.auto) || pc.u.wifi;
  try {
    for (const s of songs) {
      if (stopped()) break;
      meta.step++;
      update();
      try {
        const results = await search(s, stopped);
        if (stopped()) break;
        const matches = results
          .filter((r) => r.score >= 60)
          .map((r) => ({ r, ...identify(s, r) }));
        const match =
          matches.find((m) => m.certain && m.release) ??
          matches.find((m) => m.certain) ??
          matches[0];
        if (!match) {
          meta.missed++;
          continue;
        }
        const { r, certain, fix, release } = match;
        if (certain) {
          const u = pc.u;
          meta.identified++;
          if (Object.keys(fix).length) u.fix[s.id] = { ...fix, ...u.fix[s.id] };
          const skipArt = () =>
            stopped() ||
            pc.u !== u ||
            !u.autoArt ||
            !!u.art[s.id] ||
            !!u.cached?.[s.id];
          if (release && !skipArt()) {
            try {
              if (!(await invoke("artwork", { id: s.id }))) {
                const image = await albumCover(s, r, skipArt);
                u.cached ??= {};
                u.cached[s.id] = image;
                while (cacheSize() > 16 * 1024 * 1024)
                  delete u.cached[Object.keys(u.cached)[0]];
              }
            } catch {
              /* Une sortie peut ne pas avoir de pochette. */
            }
          }
          commit(true);
        } else {
          meta.results.push({
            id: s.id,
            data: {
              title: r.title,
              artist: artistCredit(r),
              album: preferredRelease(s, r)?.title,
              ...fix,
            },
            score: r.score,
            release,
          });
        }
      } catch {
        meta.missed++;
      }
    }
  } finally {
    meta.running = false;
    meta.status = pc.u.wifi
      ? "En attente du Wi-Fi"
      : meta.cancel
        ? "Recherche arrêtée"
        : "Recherche terminée";
    if (!auto) notify(meta.status);
    update();
  }
}
