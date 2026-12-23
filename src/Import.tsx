import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Clipboard,
  FolderOpen,
  Search,
  Square,
  Trash2,
  FileText,
  Download,
  RefreshCw,
  X,
  ListPlus,
} from "lucide-react";
import {
  pc,
  repairImports,
  save,
  notify,
  confirmAction,
  playlist,
  commit,
} from "./player";
import { known, norm, unique, time, type Song } from "./model";
import { desktop, native, errorMessage } from "./services/native";
import type { CatalogTrack, Cover, OutputOptions, Task } from "./types";
import { statuses, size, terminal } from "./utils";
type Row = CatalogTrack & { catalog: boolean; on: boolean };
type Draft = {
  text: string;
  format: string;
  rows: Row[];
  name: string;
  notes: string;
};
const empty: Draft = { text: "", format: "mp3", rows: [], name: "", notes: "" };
function libraryMatches(songs: Song[]) {
  const byTitle = new Map<string, Song[]>();
  for (const song of songs) {
    const key = norm(song.title);
    const group = byTitle.get(key);
    if (group) group.push(song);
    else byTitle.set(key, [song]);
  }
  return (r: CatalogTrack) =>
    byTitle
      .get(norm(r.title))
      ?.find((s) => known(s, r.title, r.artist, r.duration));
}
function duplicateReason(error: unknown) {
  if (typeof error !== "object" || !error || !("code" in error)) return;
  switch (error.code) {
    case "ISRC_MATCH":
    case "ALREADY_DOWNLOADED":
      return "Déjà enregistré";
    case "DUPLICATE":
      return "Déjà dans la file";
  }
}
function mp3Cover(row: Row, thumbnail?: string | null): Cover | null {
  if (row.catalog) {
    return {
      kind: "catalog",
      track: row.url,
      url: row.coverUrl ?? null,
      fallback: thumbnail ?? null,
    };
  }
  return thumbnail ? { kind: "thumbnail", url: thumbnail } : null;
}
function blocked() {
  return pc.u.wifi && pc.u.allWifi;
}
export function Importer() {
  const [draft, set] = useState((pc.draft as Draft) || empty),
    [destination, folder] = useState(""),
    [busy, progress] = useState(""),
    [errors, setErrors] = useState<string[]>([]),
    [skipped, setSkipped] = useState<string[]>([]),
    [list, select] = useState("");
  const present = useMemo(() => libraryMatches(pc.songs), [pc.songs]);
  const job = useRef(""),
    cancel = useRef(false);
  function patch(v: Partial<Draft>) {
    set((d) => ({ ...d, ...v }));
  }
  useEffect(() => {
    pc.draft = draft;
    const t = setTimeout(() => save("draft", draft), 250);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => {
    if (desktop)
      native
        .settings()
        .then((s) => folder(s.destination))
        .catch(notify);
  }, []);
  const { text, rows, format, name, notes } = draft,
    chosen = rows.filter((r) => r.on);
  const fail = (e: unknown) =>
    setErrors((a) => [...a, errorMessage(e)].slice(-30));
  async function stop() {
    cancel.current = true;
    if (job.current)
      await native.cancelMusicResolution(job.current).catch(notify);
    progress("Annulation…");
  }
  async function run(transfer: boolean) {
    if (blocked())
      return notify(
        "En attente du Wi-Fi. Impossible de garantir la route réseau.",
      );
    const links = unique(
      text
        .split(/\r?\n/)
        .filter((l) => !l.trim().startsWith("#"))
        .flatMap((l) => l.match(/https:\/\/[^\s<>"“”]+/gi) || [])
        .map((l) => l.replace(/[),.;]+$/, "")),
    ).slice(0, 2000);
    if (!transfer && !links.length)
      return notify("Collez un lien HTTPS public.");
    if (transfer && !destination) return notify("Choisissez un dossier.");
    const output: OutputOptions = {
      kind: "audio",
      format,
      quality: 0,
      bitrate: 320,
      destination,
      metadata: true,
    };
    cancel.current = false;
    setErrors([]);
    setSkipped([]);
    progress("Préparation…");
    try {
      let pending = chosen;
      if (transfer) {
        if (!chosen.length || !destination) return;
        if (destination === pc.music + "\\Impulsion")
          await invoke("destination");
        const catalog = chosen.filter((r) => r.catalog);
        const existing = new Set<string>();
        for (let i = 0; i < catalog.length; i += 5000) {
          const urls = await native.existingCatalogOutputs(
            catalog.slice(i, i + 5000),
            output,
          );
          if (cancel.current || blocked()) return;
          urls.forEach((url) => existing.add(url));
        }
        if (existing.size) {
          const saved = (r: Row) => r.catalog && existing.has(r.url);
          setSkipped(
            chosen.filter(saved).map((r) => r.title + " · Déjà enregistré"),
          );
          pending = chosen.filter((r) => !saved(r));
          if (!pending.length) return;
        }
        const free = await native.destinationSpace(destination);
        const total = pending.reduce(
          (n, r) =>
            n + (r.duration || 240) * (format === "flac" ? 150000 : 40000),
          0,
        );
        if (
          !(await confirmAction(
            "Enregistrer " +
              pending.length +
              " titre(s) en " +
              format.toUpperCase() +
              " dans " +
              destination +
              " ?\nEstimation " +
              size(total) +
              " · Espace libre " +
              size(free) +
              "\nConfirmez que vous avez le droit de les enregistrer et que la source l’autorise.",
          ))
        )
          return;
        if (total > free) return notify("Espace libre insuffisant.");
      }
      if (cancel.current || blocked()) return;
      job.current = await native.startMusicResolution(
        transfer ? output : undefined,
      );
      if (!transfer) {
        const results: Row[] = [];
        let title = "",
          partial = false;
        const add = (t: CatalogTrack, catalog: boolean) =>
          results.push({ ...t, catalog, on: !present(t) });
        for (const [i, url] of links.entries()) {
          if (cancel.current || blocked()) break;
          progress("Analyse du lien " + (i + 1) + " sur " + links.length);
          try {
            const h = new URL(url).hostname;
            if (
              /(^|\.)(spotify\.com|spotify\.link|spotify\.app\.link|spoti\.fi|deezer\.com|deezer\.page\.link|dzr\.page\.link)$/.test(
                h,
              )
            ) {
              const c = await native.importCatalog(url, job.current);
              title ||= c.title;
              partial ||= c.partial;
              const seen = new Set<string>();
              for (const t of c.tracks) {
                if (c.url.includes("deezer.com") && seen.has(t.url)) continue;
                seen.add(t.url);
                add(t, true);
              }
            } else {
              let start: number | undefined = 1,
                remaining = 2000;
              while (start && remaining > 0 && !cancel.current) {
                const m = await native.analyze(url, start, job.current);
                title ||= m.title;
                if (!m.isPlaylist) {
                  add(
                    {
                      title: m.music?.track || m.title,
                      url: m.url,
                      artist: m.music?.artist || null,
                      duration: m.duration,
                    },
                    false,
                  );
                  break;
                }
                for (const e of m.entries.slice(0, remaining))
                  add(
                    {
                      title: e.title,
                      artist: null,
                      duration: e.duration,
                      url: e.url,
                    },
                    false,
                  );
                remaining -= m.entries.length;
                start =
                  m.nextStart && m.nextStart > start ? m.nextStart : undefined;
              }
            }
          } catch (e) {
            partial = true;
            fail(e);
          }
        }
        if (!cancel.current)
          patch({
            rows: results,
            name: title,
            notes: partial
              ? "Résultats partiels. Certaines sources sont indisponibles ou limitées."
              : "",
          });
      } else {
        const queued = new Set<string>();
        for (const [i, r] of pending.entries()) {
          if (cancel.current || blocked()) break;
          if (queued.has(r.url)) {
            setSkipped((a) => [...a, r.title + " · Déjà dans la file"]);
            continue;
          }
          progress(
            "Recherche de la source " + (i + 1) + " sur " + pending.length,
          );
          try {
            if (r.catalog && (!r.artist || !r.duration))
              throw Error(
                "Artiste ou durée inconnus. Association automatique impossible.",
              );
            const media = r.catalog
              ? await native.resolveMusic(r, true, job.current)
              : await native.analyze(r.url, 1, job.current);
            if (
              !media ||
              media.isPlaylist ||
              (r.catalog &&
                (!media.duration || Math.abs(media.duration - r.duration!) > 5))
            )
              throw Error("Aucune source assez fiable.");
            if (cancel.current || blocked()) break;
            const artist = r.artist || media.music?.artist || null;
            const tags =
              format === "mp3"
                ? {
                    title: r.title,
                    artist,
                    cover: mp3Cover(r, media.music?.thumbnail),
                  }
                : null;
            await native.enqueue(
              { ...output, url: media.url, title: r.title, tags },
              false,
              {
                creator: artist,
                duration: r.duration,
                catalogTrack: r.catalog ? r.url : undefined,
              },
            );
            queued.add(r.url);
          } catch (e) {
            if (cancel.current) break;
            const reason = duplicateReason(e);
            if (reason) setSkipped((a) => [...a, r.title + " · " + reason]);
            else fail(r.title + " · " + errorMessage(e));
          }
        }
      }
    } catch (error) {
      if (!cancel.current) fail(error);
    } finally {
      if (job.current)
        await native.cancelMusicResolution(job.current).catch(() => {});
      job.current = "";
      progress("");
      if (cancel.current) notify("Opération annulée.");
    }
  }
  async function local() {
    const ids = unique(
      rows.flatMap((r) => {
        const s = present(r);
        return s ? [s.id] : [];
      }),
    );
    if (
      !(await confirmAction(
        ids.length +
          " titres locaux distincts sur " +
          rows.length +
          " entrées. Les absences seront ignorées. Aucun téléchargement.",
      ))
    )
      return;
    const target = pc.u.lists.find((l) => l.id === list);
    if (target) {
      target.ids = unique([...target.ids, ...ids]);
      commit();
    } else playlist(name || "Import", ids);
    notify("Playlist enregistrée. " + ids.length + " titres locaux.");
  }
  const jobs = pc.tasks,
    failed = jobs.filter((t) => ["failed", "interrupted"].includes(t.status)),
    pending = jobs.filter((t) => !terminal(t.status));
  const retry = (t: Task) =>
    blocked()
      ? notify("Wi-Fi non vérifiable.")
      : native.retry(t.id).catch(notify);
  return (
    <>
      <h1>Importer</h1>
      <p>Analysez un lien public avant de choisir les titres à enregistrer.</p>
      <textarea
        aria-label="Liens publics"
        placeholder="Collez un lien Spotify, Deezer, YouTube, SoundCloud…"
        value={text}
        onChange={(e) => patch({ text: e.target.value })}
      />
      <div className="tools">
        <button
          onClick={async () =>
            patch({ text: await navigator.clipboard.readText() })
          }
        >
          <Clipboard />
          Coller
        </button>
        <button
          onClick={() => {
            set(empty);
            setSkipped([]);
            setErrors([]);
          }}
          disabled={!!busy}
        >
          <Trash2 />
          Effacer
        </button>
        <button
          onClick={async () => {
            const text = await native.importLinks();
            if (text) patch({ text });
          }}
        >
          <FileText />
          Liste TXT ou M3U
        </button>
        {busy ? (
          <button onClick={stop}>
            <Square />
            Arrêter
          </button>
        ) : (
          <button className="primary" onClick={() => run(false)}>
            <Search />
            Analyser
          </button>
        )}
      </div>
      <details>
        <summary>Partager une playlist Spotify ou Deezer</summary>
        <p>
          Ouvrez une playlist publique dans l’application ou le navigateur. Dans
          son menu, choisissez Partager puis Copier le lien. Revenez ici,
          choisissez Coller puis Analyser. Un lien de titre vise un morceau, un
          album vise une sortie et un artiste donne une sélection populaire
          parfois incomplète. Si le lien court échoue, copiez l’adresse
          complète. Les catalogues servent à identifier la musique. Aucun son
          protégé n’en est extrait.
        </p>
      </details>
      <p role="status">{busy || notes}</p>
      {skipped.length > 0 && (
        <details>
          <summary>
            {skipped.length === 1
              ? "1 doublon ignoré"
              : skipped.length + " doublons ignorés"}
          </summary>
          <ul className="results">
            {skipped.map((entry, i) => (
              <li key={i}>{entry}</li>
            ))}
          </ul>
        </details>
      )}
      {errors.map((e, i) => (
        <p className="warn" key={i}>
          {e}
        </p>
      ))}
      {rows.length > 0 && (
        <>
          <h2>
            {name} · {rows.length}
          </h2>
          <div className="tools">
            <button
              onClick={() =>
                patch({ rows: rows.map((r) => ({ ...r, on: true })) })
              }
            >
              Tout cocher
            </button>
            <button
              onClick={() =>
                patch({ rows: rows.map((r) => ({ ...r, on: false })) })
              }
            >
              Tout décocher
            </button>
            <select
              aria-label="Playlist cible"
              value={list}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">Nouvelle playlist</option>
              {pc.u.lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <button onClick={local}>
              <ListPlus />
              {list ? "Ajouter à la playlist" : "Créer une playlist locale"}
            </button>
          </div>
          <div className="results">
            {rows.map((r, i) => (
              <label className="result" key={i}>
                <input
                  type="checkbox"
                  checked={r.on}
                  onChange={() =>
                    patch({
                      rows: rows.map((x, j) =>
                        j === i ? { ...x, on: !x.on } : x,
                      ),
                    })
                  }
                />
                <span>
                  {r.title}
                  <small>
                    {r.artist || "Artiste inconnu"} · {new URL(r.url).hostname}
                  </small>
                </span>
                {present(r) && (
                  <small>Déjà présent · titre, artiste et durée</small>
                )}
                {r.duration ? time(r.duration * 1000) : "?"}
              </label>
            ))}
          </div>
        </>
      )}
      <h2>Destination</h2>
      <button
        className="path"
        onClick={async () => {
          const p = await native.folder();
          if (p) {
            await native.saveSettings({
              ...(await native.settings()),
              destination: p,
            });
            folder(p);
          }
        }}
      >
        <FolderOpen />
        {destination || "Choisir un dossier"}
      </button>
      <div className="tools">
        <select
          aria-label="Format"
          value={format}
          onChange={(e) => patch({ format: e.target.value })}
        >
          {["mp3", "m4a", "opus", "flac"].map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
        <button
          className="primary"
          disabled={!chosen.length || !!busy}
          onClick={() => run(true)}
        >
          <Download />
          Ajouter à la file ({chosen.length})
        </button>
      </div>
      <h2>
        Transferts · {jobs.filter((t) => t.status === "completed").length} sur{" "}
        {jobs.length}
      </h2>
      <div className="tools">
        <button disabled={!failed.length} onClick={() => failed.forEach(retry)}>
          Tout reprendre
        </button>
        <button onClick={repairImports}>Réindexer les fichiers terminés</button>
        <button
          disabled={!pending.length}
          onClick={async () => {
            if (await confirmAction("Annuler tous les transferts en cours ?"))
              for (const t of pending) await native.cancel(t.id);
          }}
        >
          Tout annuler
        </button>
        <button
          onClick={async () => {
            if (
              await confirmAction(
                "Effacer l’historique des transferts terminés sans effacer les fichiers ?",
              )
            ) {
              for (const t of jobs.filter((t) => t.status === "completed"))
                await native.remove(t.id);
              pc.tasks = await native.tasks();
              notify("Historique actualisé.");
            }
          }}
        >
          Effacer terminés
        </button>
      </div>
      {jobs.map((t) => (
        <div key={t.id} className="result">
          <span>
            {t.request.title}
            <small>
              {statuses[t.status]} · {t.request.format.toUpperCase()} ·{" "}
              {t.error || t.warning}
            </small>
          </span>
          <progress value={t.progress} max={100} />
          {t.status === "completed" ? (
            <button
              title="Ouvrir le dossier"
              onClick={() => native.open(t.id, true)}
            >
              <FolderOpen />
            </button>
          ) : terminal(t.status) ? (
            <button title="Réessayer" onClick={() => retry(t)}>
              <RefreshCw />
            </button>
          ) : (
            <button title="Annuler" onClick={() => native.cancel(t.id)}>
              <X />
            </button>
          )}
        </div>
      ))}
    </>
  );
}
