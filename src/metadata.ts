import { invoke } from "@tauri-apps/api/core";
import type { Fix, Song } from "./model";
import { norm } from "./model";
import { pc, commit, update, notify, confirmAction } from "./player";
export type Recording = {
  score: number;
  title: string;
  length: number;
  "artist-credit"?: { name: string }[];
  releases?: {
    title: string;
    id: string;
    date?: string;
    "release-group"?: { id: string };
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
export async function search(s: Song) {
  if (!s.credited && !pc.u.fix[s.id]?.title)
    throw Error(
      "Indiquez un titre confirmé avant la recherche pour ne pas envoyer le nom du fichier.",
    );
  if (pc.u.wifi) throw Error("Le trajet Wi-Fi ne peut pas être vérifié.");
  const scheduled = Math.max(Date.now(), next);
  next = scheduled + 1200;
  await pause(scheduled - Date.now());
  if (pc.u.wifi || (meta.cancel && meta.running))
    throw Error("Recherche interrompue.");
  return (
    (await invoke<Recording[]>("lookup", {
      title: s.title,
      artist: s.artist === "Artiste inconnu" ? "" : s.artist,
      album: s.album === "Album inconnu" ? "" : s.album,
      wifi: pc.u.wifi,
    })) || []
  );
}
export function identify(s: Song, r: Recording) {
  const artist = r["artist-credit"]?.[0]?.name || "",
    album = r.releases?.[0];
  const data: Fix = {};
  if (!s.artist || s.artist === "Artiste inconnu") data.artist = artist;
  if (!s.album || s.album === "Album inconnu") data.album = album?.title;
  const year = Number(album?.date?.slice(0, 4));
  if (!s.year && year > 0 && year <= 9999) data.year = year;
  const certain =
    r.score >= 90 &&
    !!s.artist &&
    !!artist &&
    norm(artist) === norm(s.artist) &&
    norm(r.title) === norm(s.title) &&
    !!r.length &&
    !!s.duration &&
    Math.abs(r.length - s.duration) <= 3000;
  return {
    certain,
    fix: Object.fromEntries(Object.entries(data).filter(([, v]) => v)) as Fix,
    release: album?.id,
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
        let results: Recording[];
        try {
          results = await search(s);
        } catch {
          await pause(1600);
          if (stopped()) break;
          results = await search(s);
        }
        if (stopped()) break;
        const r = results.find((v) => v.score >= 60);
        if (!r) {
          meta.missed++;
          continue;
        }
        const { certain, fix, release } = identify(s, r);
        if (certain) {
          const u = pc.u;
          meta.identified++;
          if (Object.keys(fix).length) u.fix[s.id] = { ...fix, ...u.fix[s.id] };
          if (
            release &&
            u.autoArt &&
            !u.art[s.id] &&
            !u.cached?.[s.id] &&
            !(await invoke("artwork", { id: s.id })) &&
            !stopped()
          ) {
            try {
              const image = await invoke<string>("lookup", {
                title: "",
                artist: "",
                album: "",
                release,
                wifi: pc.u.wifi,
              });
              if (!stopped() && u.autoArt) {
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
              artist: r["artist-credit"]?.[0]?.name,
              album: r.releases?.[0]?.title,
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
