import {
  albumCover,
  artistCredit,
  preferredRelease,
  search,
  meta,
  cacheSize,
  cancelMeta,
  complete,
  clearCache,
  type Recording,
} from "./metadata";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  X,
  FolderPlus,
  RotateCcw,
  Heart,
  Check,
  Plus,
  Trash2,
  ArrowRight,
} from "lucide-react";
import {
  pc,
  playAt,
  seek,
  commit,
  mix,
  scan,
  confirmAction,
  choose,
  notify,
  append,
  fav,
  playlist,
  update,
  stop,
  current,
  queueSave,
} from "./player";
import { backup, merge, parse } from "./backup";
import {
  type Song,
  type Fix,
  flip,
  moods,
  uid,
  neutral,
  reassign,
  unique,
  norm,
  missingSong,
} from "./model";
import { errorMessage, native } from "./services/native";
import type { LocalCover, LibraryTagPreview } from "./types";
export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button aria-label="Fermer" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Name({
  title,
  initial = "",
  done,
  close,
}: {
  title: string;
  initial?: string;
  done: (v: string) => void;
  close: () => void;
}) {
  const [name, set] = useState(initial);
  return (
    <Dialog title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            done(name.trim());
            close();
          }
        }}
      >
        <input
          autoFocus
          aria-label="Nom"
          placeholder="Nom…"
          maxLength={100}
          value={name}
          onChange={(e) => set(e.target.value)}
        />
        <button className="primary" disabled={!name.trim()}>
          Enregistrer
        </button>
      </form>
    </Dialog>
  );
}
function eq() {
  commit();
  void mix();
}
export function Equalizer() {
  const u = pc.u,
    [n, set] = useState(false);
  const apply = (v: number[]) => {
    u.gains = v.slice();
    u.enabled = true;
    eq();
  };
  return (
    <>
      <header>
        <h2>Égaliseur</h2>
        <label>
          <input
            type="checkbox"
            checked={u.enabled}
            onChange={() => {
              u.enabled = !u.enabled;
              eq();
            }}
          />{" "}
          Actif
        </label>
      </header>
      <div className="bands">
        {["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"].map(
          (f, i) => (
            <label key={f}>
              <b>
                {u.gains[i] > 0 ? "+" : ""}
                {u.gains[i]}
              </b>
              <input
                type="range"
                min={-12}
                max={12}
                value={u.gains[i]}
                aria-label={f + " Hz"}
                onChange={(e) => {
                  u.gains[i] = Number(e.target.value);
                  apply(u.gains);
                }}
              />
              {f}
            </label>
          ),
        )}
      </div>
      <small>Fréquence en Hz · Gain de −12 à +12 dB</small>
      {u.gains.some((g) => g > 0) && (
        <p className="warn">
          Un gain positif peut saturer le son. Baissez le volume si nécessaire.
        </p>
      )}
      <div className="tools">
        <button onClick={() => apply(neutral())}>
          <RotateCcw />
          Neutre
        </button>
        <button disabled={u.profiles.length >= 50} onClick={() => set(true)}>
          <Plus />
          Profil
        </button>
        {u.profiles.map((p) => (
          <span className="tools" key={p.id}>
            <button onClick={() => apply(p.gains)}>{p.name}</button>
            <button
              title="Supprimer le profil"
              onClick={async () => {
                if (
                  await confirmAction("Supprimer le profil " + p.name + " ?")
                ) {
                  u.profiles = u.profiles.filter((v) => v !== p);
                  commit();
                }
              }}
            >
              <Trash2 />
            </button>
          </span>
        ))}
      </div>
      {n && (
        <Name
          title="Enregistrer le profil"
          close={() => set(false)}
          done={(name) => {
            u.profiles.push({ id: uid(), name, gains: u.gains.slice() });
            commit();
          }}
        />
      )}
      <h2>Sortie audio</h2>
      <select
        aria-label="Sortie audio"
        value={u.device}
        onFocus={async () => {
          pc.outputs = await invoke("outputs");
          update();
        }}
        onChange={async (e) => {
          const next = Number(e.target.value);
          u.device = next;
          commit();
          await mix();
          if (pc.state.playing) void playAt(pc.q.index, pc.q.pos, true);
          else seek(pc.q.pos);
        }}
      >
        {pc.outputs.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <Option
        field="replay"
        text="Appliquer ReplayGain à la prochaine lecture si le tag existe"
      />
    </>
  );
}
function Option({
  field,
  text,
}: {
  field:
    "auto" | "autoArt" | "replay" | "watch" | "restore" | "wifi" | "allWifi";
  text: string;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={pc.u[field]}
        onChange={() => {
          pc.u[field] = !pc.u[field];
          if (
            meta.running &&
            ((field === "auto" && meta.auto && !pc.u.auto) ||
              (field === "wifi" && pc.u.wifi))
          )
            cancelMeta();
          commit();
        }}
      />
      {text}
    </label>
  );
}
export async function exportJson(only: boolean) {
  const body = backup(
    pc.u,
    [...pc.raw, ...pc.u.missing].filter((s) => pc.byId.has(s.id)),
    only,
  );
  if (await invoke("document", { body, ext: "json" }))
    notify("Sauvegarde vérifiée et enregistrée.");
}
export async function importJson() {
  const text = await invoke<string | null>("document", { ext: "json" });
  if (!text) return;
  const d = parse(text);
  if (
    !(await confirmAction(
      "Fusionner " +
        d.playlists.length +
        " playlists et " +
        d.tracks.length +
        " références ? Les entrées locales sont conservées. " +
        (d.only
          ? "Playlists seules."
          : d.events.length + " événements d’écoute."),
    ))
  )
    return;
  const settings =
    !d.only &&
    !!Object.keys(d.preferences).length &&
    (await confirmAction(
      "Remplacer les réglages de tri, de reprise et les profils audio présents dans la sauvegarde ? Annuler conserve les réglages PC.",
    ));
  const u = merge(pc.u, pc.songs, d, settings);
  await invoke("store", { key: "user", value: u });
  pc.u = u;
  commit(true);
  void mix();
  notify("Fusion terminée. " + u.missing.length + " références à relier.");
}
export async function importM3u() {
  const data = await invoke<{ name: string; paths: string[] } | null>(
    "document",
    { ext: "m3u8" },
  );
  if (!data) return;
  const available = pc.songs.filter((s) => s.path);
  const ids: string[] = [],
    missing: Song[] = [];
  for (const path of data.paths) {
    const name = path.split(/[\\/]/).pop()!;
    let found = available.find(
      (s) => s.path!.toLowerCase() === path.toLowerCase(),
    );
    if (!found) {
      for (const s of available.filter(
        (s) =>
          s.path!.split(/[\\/]/).pop()!.toLowerCase() === name.toLowerCase(),
      ))
        if (
          await confirmAction(
            "Correspondance incertaine pour " +
              path +
              "\nAssocier à " +
              s.path +
              " ?",
          )
        ) {
          found = s;
          break;
        }
    }
    if (!found) {
      found = missingSong(name, path);
      missing.push(found);
    }
    ids.push(found.id);
  }
  if (
    await confirmAction(
      "Importer « " +
        data.name +
        " » ? " +
        (ids.length - missing.length) +
        " retrouvés et " +
        missing.length +
        " indisponibles.",
    )
  ) {
    pc.u.missing.push(...missing);
    playlist(data.name, ids);
    commit(true);
  }
}
export async function exportM3u(ids: string[]) {
  if (
    !(await confirmAction(
      "Exporter en M3U8 ? Les chemins hors du dossier de destination peuvent révéler vos dossiers privés.",
    ))
  )
    return;
  const lines = ids.map((id) => {
    const s = pc.byId.get(id);
    return (s?.path || s?.playlistPath || s?.title || id).replace(
      /[\r\n]/g,
      " ",
    );
  });
  if (
    await invoke("document", {
      ext: "m3u8",
      body: ["#EXTM3U", ...lines].join("\r\n"),
    })
  )
    notify("Playlist enregistrée.");
}
export function Settings() {
  const { roots, except } = pc.folders;
  return (
    <>
      <h1>Paramètres</h1>
      <Equalizer />
      <Option field="restore" text="Retrouver la file au démarrage, en pause" />
      <h2>Dossiers</h2>
      <div className="tools">
        <button onClick={() => choose()}>
          <FolderPlus />
          Ajouter
        </button>
        <button onClick={() => scan([...roots, pc.music])}>
          Musique Windows
        </button>
        <button onClick={() => scan(roots, except, true)}>
          Analyse complète
        </button>
        <button
          onClick={async () => {
            const p = await open({ directory: true });
            if (p) void scan(roots, [...except, p]);
          }}
        >
          Exclure un dossier
        </button>
      </div>
      {unique([...roots, ...except]).map((p) => (
        <div key={p} className="result">
          <span>{p}</span>
          <button onClick={() => scan(roots, flip(except, p))}>
            {except.includes(p) ? "Réintégrer" : "Masquer"}
          </button>
        </div>
      ))}
      <Option field="watch" text="Actualiser les dossiers toutes les minutes" />
      <p>{pc.report}</p>
      <h2>Sauvegardes Android</h2>
      <p>
        Le JSON contient les références, playlists, favoris, humeurs,
        corrections, préférences compatibles et historique privé. Copiez la
        musique séparément. Les dix bandes sont regroupées en trois valeurs.
      </p>
      <div className="tools">
        <button onClick={() => exportJson(false)}>Tout sauvegarder</button>
        <button onClick={() => exportJson(true)}>Exporter les playlists</button>
        <button onClick={importJson}>Importer une sauvegarde</button>
      </div>
      <h2>Métadonnées et réseau</h2>
      <p>
        Dans le menu d’un titre, choisissez MusicBrainz pour proposer des
        informations et des pochettes. Seuls le titre, l’artiste et l’album sont
        utilisés pour la recherche.
      </p>
      <Option
        field="auto"
        text="Recherche automatique après actualisation pour les titres confirmés"
      />
      <Option
        field="autoArt"
        text="Pochettes automatiques pour les résultats fiables"
      />
      <div className="tools">
        <button disabled={meta.running} onClick={() => complete(false)}>
          Compléter les infos manquantes
        </button>
        <button disabled={meta.running} onClick={() => complete(true)}>
          Analyser toute la bibliothèque
        </button>
        <button disabled={!meta.running} onClick={cancelMeta}>
          Arrêter
        </button>
        <button onClick={clearCache}>
          Vider le cache ({(cacheSize() / 1048576).toFixed(1)} Mio)
        </button>
      </div>
      {meta.status && (
        <p role="status">
          {meta.status} · {meta.step}/{meta.total} · {meta.identified}{" "}
          identifiés · {meta.missed} sans résultat · {meta.results.length} à
          confirmer
        </p>
      )}
      {meta.results.map((r) => {
        const s = pc.byId.get(r.id);
        if (!s) return null;
        function decide(accept: boolean) {
          if (accept) {
            const entries = Object.entries(r.data).filter(([, v]) => v);
            pc.u.fix[r.id] = {
              ...Object.fromEntries(entries),
              ...pc.u.fix[r.id],
            };
          }
          meta.results = meta.results.filter((x) => x !== r);
          commit(true);
        }
        return (
          <div key={s.id} className="result">
            <span>
              {s.title} · {s.artist} · {s.album}
            </span>
            <span>
              {r.data.title} · {r.data.artist} · {r.data.album} ({r.score} %)
            </span>
            <button onClick={() => decide(true)}>Accepter</button>
            <button onClick={() => decide(false)}>Refuser</button>
          </div>
        );
      })}
      <Option
        field="wifi"
        text="Wi-Fi uniquement pour les informations et les pochettes"
      />
      <Option
        field="allWifi"
        text="Étendre la restriction aux nouveaux imports"
      />
      {pc.u.wifi && (
        <p className="warn">
          Le trajet Wi-Fi ne peut pas être certifié. Les recherches concernées
          restent bloquées. Arrêtez vous-même les transferts déjà en cours.
        </p>
      )}
      <h2>À propos et diagnostic</h2>
      <p>
        Impulsion Music PC 0.1.0 · Sources locales sous licence MIT. Moteur
        AudioForge, FFmpeg et yt-dlp. Notices dans les dossiers notices et
        binaries du programme.
      </p>
      <p>
        {pc.songs.length} titres référencés · {pc.recovery} opération(s) à
        vérifier.{" "}
        {pc.recovery
          ? "Conservez les fichiers .impulsion-original du dossier musical."
          : ""}
      </p>
      <button
        onClick={async () => {
          const info = await native.tools();
          notify(
            info
              .map((t) => t.name + " " + t.version + " · " + t.detail)
              .join(" / "),
          );
        }}
      >
        Vérifier les composants
      </button>
      <div className="tools">
        <button
          onClick={async () => {
            const body = await invoke<string>("diagnostic", { action: "read" });
            if (body) await invoke("document", { body, ext: "txt" });
            else notify("Le journal est vide.");
          }}
        >
          Exporter le journal
        </button>
        <button
          onClick={async () => {
            if (
              await confirmAction(
                "Supprimer les 300 dernières erreurs locales au maximum ?",
              )
            ) {
              await invoke("diagnostic", { action: "clear" });
              notify("Journal effacé.");
            }
          }}
        >
          Effacer le journal
        </button>
      </div>
    </>
  );
}

export function Actions({ song: s, close }: { song: Song; close: () => void }) {
  const u = pc.u,
    [mode, set] = useState("menu"),
    [form, change] = useState<Fix>({
      title: s.title,
      artist: s.artist,
      album: s.album,
      genre: s.genre,
      year: s.year,
      albumArtist: s.albumArtist,
    }),
    [preview, revision] = useState<LibraryTagPreview>(),
    [image, cover] = useState<LocalCover>(),
    [results, show] = useState<Recording[]>([]),
    [busy, wait] = useState(false),
    [coverError, setCoverError] = useState(""),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const raw = pc.raw.find((x) => x.id === s.id) || s;
  const fileKey = (path: string) => path.replace(/^\\\\\?\\/, "").toLowerCase();
  const catalogTrack =
    s.path &&
    pc.tasks.find(
      (t) =>
        t.status === "completed" &&
        t.details?.catalogTrack &&
        t.path &&
        fileKey(t.path) === fileKey(s.path!),
    )?.details?.catalogTrack;
  const action = (action: string, edit?: unknown) =>
    invoke("file_action", { action, id: s.id, path: s.path, edit });
  const candidates = pc.songs.filter(
    (x) =>
      x.path &&
      norm(x.title) === norm(s.title) &&
      x.artist &&
      norm(x.artist) === norm(s.artist) &&
      Math.abs(s.duration - x.duration) <= 2000,
  );
  async function run(fn: () => Promise<void>) {
    wait(true);
    try {
      await fn();
    } catch (e) {
      notify(e);
      close();
    } finally {
      wait(false);
    }
  }
  async function file(op: string) {
    if (
      !(await confirmAction(
        (op === "trash"
          ? "Envoyer ce fichier dans la Corbeille ?"
          : op === "edit"
            ? "Remplacer les tags par " +
              form.title +
              " / " +
              form.artist +
              " / " +
              form.album +
              (image ? " avec la nouvelle image" : "") +
              " ?"
            : "Créer une copie " +
              op.toUpperCase() +
              " dans le même dossier ?") +
          "\n" +
          s.path,
      ))
    )
      return;
    await run(async () => {
      const dest = await action(
        op,
        op === "edit"
          ? {
              title: form.title,
              artist: form.artist,
              album: form.album,
              revision: preview?.revision,
              cover: image
                ? { path: image.path, fingerprint: image.fingerprint }
                : null,
            }
          : undefined,
      );
      if (op === "edit") {
        for (const k of ["title", "artist", "album"] as const)
          if (u.fix[s.id]?.[k] === form[k]) delete u.fix[s.id][k];
        commit();
      }
      close();
      await scan(
        typeof dest === "string" ? [...pc.folders.roots, dest] : undefined,
      );
      if (dest) notify("Copie créée dans " + dest);
    });
  }
  function link(id?: string) {
    reassign(u, s.id, id);
    const q = pc.q;
    const map = (v: string[]) =>
      v.flatMap((i) => (i === s.id ? (id ? [id] : []) : [i]));
    const active = current()?.id;
    q.ids = map(q.ids);
    q.original = map(q.original);
    q.index = Math.max(0, q.ids.indexOf(active || ""));
    if (q.event?.track === s.id) delete q.event;
    queueSave();
    commit(true);
    close();
  }
  return (
    <Dialog title={s.title} close={close}>
      {busy ? (
        <p>Opération en cours…</p>
      ) : mode === "menu" ? (
        <>
          <small>
            {s.artist || "Artiste inconnu"} · {s.album || "Album inconnu"}
          </small>
          <p className="path">
            {s.path || s.playlistPath || "Fichier indisponible"}
          </p>
          <div className="tools">
            <button onClick={() => fav(s.id)}>
              <Heart fill={u.fav.includes(s.id) ? "currentColor" : "none"} />
              Favori
            </button>
            <button
              onClick={() => {
                append([s.id]);
                close();
              }}
            >
              Ajouter à la file
            </button>
            {current()?.id === s.id && (
              <button onClick={stop}>Arrêter la lecture</button>
            )}
          </div>
          <h3>Playlists</h3>
          <div className="tools">
            {u.lists.map((l) => (
              <button
                key={l.id}
                onClick={() => {
                  l.ids = flip(l.ids, s.id);
                  commit();
                }}
              >
                {l.ids.includes(s.id) && <Check />}
                {l.name}
              </button>
            ))}
            <button onClick={() => set("new")}>
              <Plus />
              Créer
            </button>
          </div>
          <h3>Humeurs</h3>
          <div className="tools">
            {moods.map((m) => (
              <button
                key={m}
                className={u.mood[m]?.includes(s.id) ? "active" : ""}
                onClick={() => {
                  u.mood[m] = flip(u.mood[m] || [], s.id);
                  commit();
                }}
              >
                {m}
              </button>
            ))}
          </div>
          <h3>Informations</h3>
          <div className="tools">
            <button onClick={() => set("local")}>
              Modifier les informations affichées
            </button>
            <button
              onClick={async () => {
                const img = await native.chooseCover();
                if (img) {
                  u.art[s.id] = img.preview;
                  commit();
                  close();
                }
              }}
            >
              Changer la pochette
            </button>
            {catalogTrack && (
              <button
                onClick={() =>
                  run(async () => {
                    if (u.wifi)
                      throw Error("Le trajet Wi-Fi ne peut pas être vérifié.");
                    const preview = await invoke<string>("catalog_cover", {
                      track: catalogTrack,
                      wifi: u.wifi,
                    });
                    if (!active.current || u.wifi) return;
                    cover({ preview, path: "", fingerprint: "" });
                    set("catalogArt");
                  })
                }
              >
                Pochette du catalogue
              </button>
            )}
            <button
              onClick={() =>
                run(async () => {
                  show(await search(s, () => !active.current));
                  set("lookup");
                })
              }
            >
              MusicBrainz · Infos et pochettes
            </button>
            <button
              onClick={async () => {
                if (
                  await confirmAction(
                    "Rétablir les informations et la pochette du fichier ?",
                  )
                ) {
                  delete u.fix[s.id];
                  delete u.art[s.id];
                  commit(true);
                  close();
                }
              }}
            >
              Rétablir les informations du fichier
            </button>
          </div>
          {s.path ? (
            <>
              <h3>Fichier sur le PC</h3>
              <div className="tools">
                <button
                  onClick={() =>
                    run(async () => {
                      revision((await action("preview")) as LibraryTagPreview);
                      change({
                        title: raw.title,
                        artist: raw.artist,
                        album: raw.album,
                      });
                      set("edit");
                    })
                  }
                >
                  Modifier le fichier audio
                </button>
                <button onClick={() => set("convert")}>Convertir</button>
                <button className="danger" onClick={() => file("trash")}>
                  Corbeille
                </button>
              </div>
            </>
          ) : (
            <>
              <h3>Relier à un fichier présent</h3>
              {candidates.map((x) => (
                <button
                  key={x.id}
                  onClick={async () => {
                    if (
                      await confirmAction(
                        "Associer les références à " + x.path + " ?",
                      )
                    )
                      link(x.id);
                  }}
                >
                  {x.path}
                </button>
              ))}
              {!candidates.length && (
                <p>Aucun titre et artiste compatibles à deux secondes près.</p>
              )}
              <button
                onClick={async () => {
                  if (
                    await confirmAction(
                      "Retirer les références de ce morceau, ses favoris, ses humeurs et ses " +
                        u.events.filter((e) => e.track === s.id).length +
                        " événements ? Aucun fichier ne sera effacé.",
                    )
                  )
                    link();
                }}
              >
                Retirer cette référence
              </button>
            </>
          )}
        </>
      ) : mode === "new" ? (
        <Name
          title="Nouvelle playlist"
          done={(name) => playlist(name, [s.id])}
          close={close}
        />
      ) : mode === "convert" ? (
        <>
          <p>
            La conversion vers FLAC ne restaure pas les informations perdues.
          </p>
          <div className="tools">
            {["mp3", "m4a", "opus", "flac"].map((f, i) => (
              <button key={f} onClick={() => file(f)}>
                {["MP3 V0", "M4A 256", "Opus 160", "FLAC"][i]}
              </button>
            ))}
          </div>
        </>
      ) : mode === "lookup" ? (
        <>
          <p>
            {s.title} · {s.artist} · {s.album}
          </p>
          {coverError && <p role="status">{coverError}</p>}
          {results
            .filter((r) => r.score >= 60)
            .map((r, i) => {
              const a = artistCredit(r),
                l = preferredRelease(s, r);
              return (
                <div key={i} className="result">
                  <span>
                    {r.title} · {a} · {l?.title} ({r.score} %)
                  </span>
                  <button
                    onClick={() => {
                      change({
                        ...form,
                        title: r.title,
                        artist: a || s.artist,
                        album: l?.title || s.album,
                      });
                      set("local");
                    }}
                  >
                    <ArrowRight />
                    Examiner
                  </button>
                  {l && (
                    <button
                      onClick={() =>
                        run(async () => {
                          setCoverError("");
                          try {
                            const url = await albumCover(
                              s,
                              r,
                              () => !active.current,
                            );
                            cover({ preview: url, path: "", fingerprint: "" });
                            set("art");
                          } catch (e) {
                            setCoverError(errorMessage(e));
                          }
                        })
                      }
                    >
                      Pochette
                    </button>
                  )}
                </div>
              );
            })}
          {!results.some((r) => r.score >= 60) && <p>Aucun résultat fiable.</p>}
        </>
      ) : mode === "art" || mode === "catalogArt" ? (
        <>
          <img alt="Pochette proposée" width="240" src={image?.preview} />
          <p>
            Cette pochette s’affichera dans Impulsion. Le fichier audio restera
            intact.
          </p>
          <button
            onClick={() => {
              cover(undefined);
              set(mode === "catalogArt" ? "menu" : "lookup");
            }}
          >
            {mode === "catalogArt" ? "Retour" : "Retour aux résultats"}
          </button>
          <button
            onClick={() => {
              u.art[s.id] = image!.preview;
              commit();
              close();
            }}
          >
            Accepter
          </button>
        </>
      ) : (
        <>
          <p>
            {mode === "edit"
              ? "Écriture sur disque après confirmation"
              : "Modification locale sans écriture sur le fichier"}
          </p>
          {Object.entries({
            title: "Titre",
            artist: "Artiste",
            album: "Album",
            albumArtist: "Artiste de l’album",
            genre: "Genre",
            year: "Année",
          })
            .slice(0, mode === "edit" ? 3 : 6)
            .map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  maxLength={500}
                  type={k === "year" ? "number" : "text"}
                  value={form[k as keyof Fix] || ""}
                  onChange={(e) =>
                    change({
                      ...form,
                      [k]:
                        k === "year" ? Number(e.target.value) : e.target.value,
                    })
                  }
                />
              </label>
            ))}
          {mode === "edit" && (
            <button
              onClick={async () =>
                cover((await native.chooseCover()) || undefined)
              }
            >
              {image ? "Pochette sélectionnée" : "Choisir une pochette"}
            </button>
          )}
          <button
            className="primary"
            disabled={
              !form.title?.trim() ||
              (form.year || 0) > 9999 ||
              (form.year || 0) < 0
            }
            onClick={() => {
              if (mode === "edit") return file("edit");
              u.fix[s.id] = Object.fromEntries(
                Object.entries(form).filter(
                  ([k, v]) => v !== "" && v !== raw[k as keyof Fix],
                ),
              );
              commit(true);
              close();
            }}
          >
            Enregistrer
          </button>
        </>
      )}
    </Dialog>
  );
}
