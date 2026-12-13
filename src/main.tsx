import { createRoot } from "react-dom/client";
import { useEffect, useState, useMemo, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  House,
  Library,
  Search,
  ListMusic,
  Download,
  ChartNoAxesColumn,
  Settings2,
  PanelLeft,
  Heart,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  ListEnd,
  Maximize2,
  Minimize2,
  Ellipsis,
  ChevronLeft,
  FolderPlus,
  RefreshCw,
  Plus,
  ChevronUp,
  ChevronDown,
  X,
  Timer,
  Wind,
  Zap,
  Brain,
  Activity,
  Disc3,
  Music2,
  MoreHorizontal,
  Power,
  PanelBottomClose,
  PictureInPicture2,
  ArrowRight,
  Trash2,
  ArrowUpDown,
  Check,
} from "lucide-react";
import {
  useUI,
  useClock,
  pc,
  init,
  current,
  notify,
  update,
  scan,
  choose,
  start,
  step,
  seek,
  toggle,
  playAt,
  randomize,
  queueSave,
  commit,
  confirmAction,
  mix,
  transport,
  changeQueue,
  append,
  playlist,
  fav,
} from "./player";
import {
  moods,
  sorts,
  time,
  match,
  move,
  unique,
  flip,
  type Song,
  type List,
} from "./model";
import {
  Actions,
  Settings,
  Name,
  exportM3u,
  importM3u,
  Dialog,
} from "./Panels";
import { Importer } from "./Import";
import { ComponentSetup } from "./ComponentSetup";
import { desktop } from "./services/native";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./style.css";

const pages = [
  "Accueil",
  "Musique",
  "Recherche",
  "Playlists",
  "Importer",
  "Vos écoutes",
  "Paramètres",
  "En écoute",
];
const icons = [
  House,
  Library,
  Search,
  ListMusic,
  Download,
  ChartNoAxesColumn,
  Settings2,
];
const view = {
  page: 0,
  tab: "Titres",
  query: "",
  group: "",
  list: "",
  selected: [] as string[],
  queue: false,
  compact: false,
  mini: false,
  song: "",
  dialog: "",
  period: 0,
  history: [] as {
    page: number;
    group: string;
    tab: string;
    list: string;
    y: number;
  }[],
};
function nav(page: number, tab = "Titres", group = "", list = "") {
  const { page: old, group: g, tab: t, list: l } = view;
  view.history.push({
    page: old,
    group: g,
    tab: t,
    list: l,
    y: document.querySelector("main")?.scrollTop || 0,
  });
  Object.assign(view, { page, tab, group, list });
  update();
  requestAnimationFrame(() => {
    document.querySelector("main")?.scrollTo(0, 0);
    if (page === 2)
      document.querySelector<HTMLInputElement>("#search")?.focus();
  });
}
function back() {
  const prev = view.history.pop();
  if (!prev) return nav(0);
  Object.assign(view, prev);
  update();
  requestAnimationFrame(() =>
    document.querySelector("main")?.scrollTo(0, prev.y),
  );
}
function menu(s: Song) {
  view.song = s.id;
  update();
}
function dialog(s: string) {
  view.dialog = s;
  update();
}
function close() {
  view.dialog = "";
  view.song = "";
  update();
}
const label = (s: Song) => s.artist || "Artiste inconnu";
const album = (s: Song) =>
  (s.album || "Album inconnu") + " · " + (s.albumArtist || label(s));
function Icon({
  name,
  children,
  run,
  active = false,
  disabled = false,
}: {
  name: string;
  children: ReactNode;
  run: () => unknown;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      className={"icon " + (active ? "active" : "")}
      aria-label={name}
      title={name}
      onClick={run}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
const covers = new Map<string, Promise<string | null>>();
function Cover({ song: s, vinyl = false }: { song?: Song; vinyl?: boolean }) {
  const [img, set] = useState<string | null>(null);
  const manual = s && pc.u.art[s.id];
  useEffect(() => {
    set(null);
    if (!s?.path || manual || !desktop) return;
    const k = s.sha256;
    let alive = true;
    if (!covers.has(k)) {
      if (covers.size >= 40) covers.delete(covers.keys().next().value!);
      covers.set(
        k,
        invoke<string | null>("artwork", { id: s.id }).catch(() => null),
      );
    }
    covers.get(k)?.then((v) => {
      if (alive) set(v);
    });
    return () => {
      alive = false;
    };
  }, [s?.sha256, s?.path, manual]);
  const src = manual || img || (s && pc.u.cached?.[s.id]);
  return (
    <span aria-hidden="true" className={vinyl ? "vinyl" : "cover"}>
      {src ? <img alt="" src={src} /> : vinyl ? <i /> : <Disc3 />}
    </span>
  );
}
function Favorite({ s }: { s: Song }) {
  const on = pc.u.fav.includes(s.id);
  return (
    <Icon
      name={on ? "Retirer des favoris" : "Ajouter aux favoris"}
      run={() => fav(s.id)}
    >
      <Heart
        className={on ? "heart" : ""}
        fill={on ? "currentColor" : "none"}
      />
    </Icon>
  );
}
function Controls() {
  const q = pc.q;
  return (
    <div className="controls">
      <Icon name="Aléatoire" active={q.random} run={randomize}>
        <Shuffle />
      </Icon>
      <Icon name="Précédent" run={() => step(-1)}>
        <SkipBack fill="currentColor" />
      </Icon>
      <button
        className="play"
        aria-label={pc.state.playing ? "Pause" : "Lecture"}
        onClick={toggle}
      >
        {pc.state.playing ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <Icon name="Suivant" run={() => step(1)}>
        <SkipForward fill="currentColor" />
      </Icon>
      <Icon
        name={
          "Répétition · " +
          ["désactivée", "un titre", "toute la file"][q.repeat]
        }
        active={!!q.repeat}
        run={() => {
          q.repeat = (q.repeat + 1) % 3;
          queueSave();
          update();
        }}
      >
        {q.repeat === 1 ? <Repeat1 /> : <Repeat />}
      </Icon>
    </div>
  );
}
function Timeline() {
  useClock();
  const d = current()?.duration || 0;
  const [left, remaining] = useState(false);
  const p = pc.state.pos;
  return (
    <div className="timeline">
      <span>{time(p)}</span>
      <input
        aria-label="Position de lecture"
        type="range"
        min={0}
        max={d || 1}
        step={100}
        disabled={!d}
        value={p}
        style={{
          background:
            "linear-gradient(to right,#b69bff " +
            (p / (d || 1)) * 100 +
            "%,#504566 0)",
        }}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <button onClick={() => remaining(!left)}>
        {left ? "−" + time(d - p) : time(d)}
      </button>
    </div>
  );
}
function mini() {
  view.mini = !view.mini;
  update();
  void invoke("window_action", { action: view.mini ? "float" : "normal" });
}
function Footer() {
  const s = current(),
    u = pc.u;
  return (
    <footer>
      <div className="identity">
        <button onClick={() => nav(7)}>
          <Cover song={s} />
          <span>
            <b>{s?.title || "Aucun titre en cours"}</b>
            <small>{s ? label(s) : "Impulsion Music"}</small>
          </span>
        </button>
        {s && <Favorite s={s} />}
      </div>
      <div>
        <Controls />
        <Timeline />
      </div>
      <div className="right">
        <Icon
          name={u.muted ? "Rétablir le son" : "Couper le son"}
          run={() => {
            u.muted = !u.muted;
            commit();
            void mix();
          }}
        >
          {u.muted ? <VolumeX /> : <Volume2 />}
        </Icon>
        <input
          aria-label="Volume"
          type="range"
          step=".01"
          min="0"
          max="1"
          value={u.muted ? 0 : u.volume}
          onChange={(e) => {
            u.volume = Number(e.target.value);
            u.muted = false;
            commit();
            void mix();
          }}
        />
        <Icon
          name="File d’attente"
          active={view.queue}
          run={() => {
            view.queue = !view.queue;
            update();
          }}
        >
          <ListEnd />
        </Icon>
        <Icon name={view.mini ? "Fenêtre normale" : "Mini-lecteur"} run={mini}>
          <PictureInPicture2 />
        </Icon>
        {!view.mini && (
          <Icon
            name="En écoute"
            run={() => (view.page === 7 ? back() : nav(7))}
          >
            {view.page === 7 ? <Minimize2 /> : <Maximize2 />}
          </Icon>
        )}
      </div>
    </footer>
  );
}
function Vinyl() {
  useClock();
  const s = current(),
    p = (pc.state.pos / (s?.duration || 1)) * 100;
  const [drag, dragTo] = useState<number>();
  function angle(e: React.PointerEvent) {
    const r = e.currentTarget.getBoundingClientRect();
    return (
      ((Math.atan2(
        e.clientX - r.left - r.width / 2,
        r.top + r.height / 2 - e.clientY,
      ) *
        50) /
        Math.PI +
        100) %
      100
    );
  }
  return (
    <div className="deck">
      <div
        className={"ring " + (pc.state.playing ? "spinning" : "")}
        style={{
          background: "conic-gradient(#ec4899 " + (drag ?? p) + "%,#55476d 0)",
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragTo(angle(e));
        }}
        onPointerMove={(e) => {
          if (drag !== undefined) dragTo(angle(e));
        }}
        onPointerCancel={() => dragTo(undefined)}
        onPointerUp={(e) => {
          if (s) seek((angle(e) * s.duration) / 100);
          dragTo(undefined);
        }}
      >
        <Cover song={s} vinyl />
      </div>
      <div className="arm" />
    </div>
  );
}
function Lyrics() {
  useClock();
  const id = current()?.id;
  const [lines, set] = useState<[number, string][]>([]);
  useEffect(() => {
    set([]);
    if (id)
      invoke<string>("lyrics", { id })
        .then((text) =>
          set(
            text.split(/\r?\n/).flatMap<[number, string]>((l) => {
              const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.+)$/);
              return m
                ? [[Number(m[1]) * 60000 + Number(m[2]) * 1000, m[3]]]
                : [];
            }),
          ),
        )
        .catch(() => {});
  }, [id]);
  return (
    <>
      <p className="lyric">
        {lines.filter(([ms]) => ms <= pc.state.pos).at(-1)?.[1]}
      </p>
      <div className="levels" aria-label="Niveau sonore">
        {Array.from({ length: 24 }, (_, i) => (
          <i
            key={i}
            style={{
              opacity:
                pc.state.playing && Math.sqrt(pc.state.level) * 30 > i
                  ? 1
                  : 0.22,
            }}
          />
        ))}
      </div>
      <small>
        {pc.state.remaining
          ? "Pause dans " + time(pc.state.remaining * 1000)
          : pc.state.sleep_end
            ? "Pause en fin de titre"
            : ""}
      </small>
    </>
  );
}
function Now() {
  const s = current();
  return (
    <>
      <h1>En écoute</h1>
      <div className="now">
        <Vinyl />
        <div>
          <h2>{s?.title || "Aucun titre en cours"}</h2>
          <p>
            {s
              ? label(s) + " · " + s.album
              : "Choisissez un titre dans Musique."}
          </p>
          <Controls />
          <Timeline />
          <Lyrics />
          <div className="tools">
            <button onClick={() => dialog("timer")}>
              <Timer />
              Minuterie
            </button>
            {s && (
              <>
                <Favorite s={s} />
                <Icon name="Actions" run={() => menu(s)}>
                  <Ellipsis />
                </Icon>
              </>
            )}
          </div>
        </div>
      </div>
      <Queue />
    </>
  );
}
function Queue() {
  const q = pc.q;
  return (
    <section className="queue">
      <header>
        <h2>File d’attente · {q.ids.length}</h2>
        {view.queue && (
          <Icon
            name="Fermer la file"
            run={() => {
              view.queue = false;
              update();
            }}
          >
            <X />
          </Icon>
        )}
      </header>
      {!q.ids.length && <p>Ajoutez des titres depuis votre bibliothèque.</p>}
      <Rows items={q.ids.map((id) => pc.byId.get(id)!)} queue />
    </section>
  );
}
function Rows({
  items,
  queue = false,
  list,
}: {
  items: Song[];
  queue?: boolean;
  list?: List;
}) {
  const [offset, set] = useState(0);
  const h = 64;
  const from = Math.min(
    Math.max(0, Math.floor(offset / h) - 5),
    Math.max(0, items.length - 24),
  );
  function reorder(i: number, j: number) {
    if (queue) changeQueue(i, j);
    else if (list) {
      list.ids = move(list.ids, i, j);
      commit();
    }
  }
  return (
    <div
      className={"rows " + (queue ? "qrows" : "")}
      onScroll={(e) => set(e.currentTarget.scrollTop)}
    >
      <div style={{ height: items.length * h, paddingTop: from * h }}>
        {items.slice(from, from + 30).map((s, k) => {
          if (!s) return null;
          const i = k + from;
          const active = queue ? pc.q.index === i : current()?.id === s.id,
            selected = view.selected.includes(s.id);
          const play = () =>
            queue
              ? playAt(i)
              : start(
                  items.map((x) => x.id),
                  false,
                  i,
                );
          return (
            <div
              key={s.id + i}
              className={
                "row " +
                (active ? "playing " : "") +
                (selected && !queue ? "selected" : "")
              }
              draggable={queue || !!list}
              onDragStart={(e) =>
                e.dataTransfer.setData("text/plain", String(i))
              }
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const text = e.dataTransfer.getData("text/plain");
                if (/^\d+$/.test(text)) reorder(Number(text), i);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                menu(s);
              }}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).closest(".icon")) void play();
              }}
            >
              {!queue && !list && (
                <input
                  type="checkbox"
                  aria-label={"Sélectionner " + s.title}
                  checked={selected}
                  onChange={() => {
                    view.selected = flip(view.selected, s.id);
                    update();
                  }}
                />
              )}
              <button
                className="track"
                onClick={(e) => {
                  if (e.detail <= 1) void play();
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <Cover song={s} />
                <span>
                  <b>{s.title}</b>
                  <small>{s.path ? label(s) : "Indisponible"}</small>
                </span>
              </button>
              {!queue && (
                <>
                  <small className="album">{s.album || "Album inconnu"}</small>
                  <small>{time(s.duration)}</small>
                  <Favorite s={s} />
                </>
              )}
              {(queue || list) && (
                <>
                  <Icon
                    name="Remonter"
                    run={() => reorder(i, i - 1)}
                    disabled={!i}
                  >
                    <ChevronUp />
                  </Icon>
                  <Icon
                    name="Descendre"
                    run={() => reorder(i, i + 1)}
                    disabled={i === items.length - 1}
                  >
                    <ChevronDown />
                  </Icon>
                  <Icon
                    name="Retirer"
                    run={() => {
                      if (queue) changeQueue(i);
                      else if (list) {
                        list.ids.splice(i, 1);
                        commit();
                      }
                    }}
                  >
                    <X />
                  </Icon>
                </>
              )}
              {!queue && (
                <Icon name={"Actions de " + s.title} run={() => menu(s)}>
                  <MoreHorizontal />
                </Icon>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
function Wave() {
  return (
    <svg
      className="wave"
      viewBox="0 0 760 260"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#b69bff" stopOpacity="0" />
          <stop offset=".48" stopColor="#b69bff" />
          <stop offset="1" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      {Array.from({ length: 36 }, (_, i) => (
        <path
          key={i}
          d={
            "M0 180 Q170 " +
            (70 + i * 5) +
            " 300 167 T480 " +
            (112 + i * 2) +
            " T620 " +
            (162 - i * 3) +
            " T780 " +
            (35 + i * 6)
          }
          fill="none"
          stroke="url(#wave)"
          strokeOpacity=".38"
        />
      ))}
    </svg>
  );
}
function Albums({ items }: { items: Song[] }) {
  return (
    <div className="albums">
      {items.map((s) => (
        <button key={s.id} onClick={() => nav(1, "Albums", album(s))}>
          <Cover song={s} vinyl />
          <b>{s.album || "Album inconnu"}</b>
          <small>{s.albumArtist || label(s)}</small>
        </button>
      ))}
    </div>
  );
}
const groupBy = (songs: Song[], fn: (s: Song) => string) => [
  ...new Map(songs.map((s) => [fn(s), s])).values(),
];
function Home({ songs }: { songs: Song[] }) {
  const recent = unique(pc.u.events.map((e) => e.track))
    .map((id) => pc.byId.get(id)!)
    .filter((s) => s?.path)
    .slice(0, 8);
  const mixIcons = [Wind, Zap, Brain, Activity];
  return (
    <>
      <section className="intro">
        <Wave />
        <div className="heroRecord">
          <Cover vinyl song={current() || songs[0]} />
        </div>
        <div>
          <h1>
            Votre musique.
            <br />
            <em>Votre univers.</em>
          </h1>
          <p>
            {songs.length
              ? songs.length +
                " titre" +
                (songs.length > 1 ? "s" : "") +
                " disponibles sur ce PC"
              : "Ajoutez un dossier pour écouter votre musique hors ligne."}
          </p>
          <div className="tools">
            {songs.length ? (
              <>
                <button
                  className="primary"
                  onClick={() =>
                    current()
                      ? toggle()
                      : start(
                          songs.map((s) => s.id),
                          true,
                        )
                  }
                >
                  {current() ? <Play /> : <Shuffle />}
                  {current()
                    ? pc.state.playing
                      ? "Pause"
                      : "Reprendre"
                    : "Aléatoire"}
                </button>
                <button onClick={() => nav(1)}>Bibliothèque</button>
              </>
            ) : (
              <>
                <button className="primary" onClick={() => choose()}>
                  <FolderPlus />
                  Ajouter un dossier
                </button>
                <button onClick={() => choose(false)}>Ouvrir un fichier</button>
              </>
            )}
          </div>
        </div>
      </section>
      {songs.length > 0 && (
        <>
          <header>
            <h2>Vos vinyles</h2>
            <button className="link" onClick={() => nav(1, "Albums")}>
              Tous les albums <ArrowRight />
            </button>
          </header>
          <Albums items={groupBy(songs, album).slice(0, 5)} />
        </>
      )}
      {!songs.length && (
        <>
          <h2>Votre bibliothèque</h2>
          <div className="quick">
            <button onClick={() => scan([pc.music])}>
              <Library />
              <span>
                <b>Musique Windows</b>
                <small>Analyser le dossier Musique</small>
              </span>
              <ArrowRight />
            </button>
            <button onClick={() => nav(4)}>
              <Download />
              <span>
                <b>Importer des liens</b>
                <small>Spotify, Deezer et autres sources</small>
              </span>
              <ArrowRight />
            </button>
            <button onClick={() => nav(6)}>
              <ListMusic />
              <span>
                <b>Depuis Android</b>
                <small>Fusionner une sauvegarde JSON</small>
              </span>
              <ArrowRight />
            </button>
          </div>
        </>
      )}
      <h2>Mix par humeur</h2>
      <div className="moods">
        {moods.map((m, i) => {
          const ids = (pc.u.mood[m] || []).filter(
            (id) => pc.byId.get(id)?.path,
          );
          const Icon = mixIcons[i];
          return (
            <button
              key={m}
              onClick={() =>
                ids.length
                  ? start(ids, true)
                  : notify(
                      "Ouvrez le menu d’un titre et choisissez « " + m + " ».",
                    )
              }
            >
              <Icon />
              <b>{m}</b>
              <small>
                {ids.length} titre{ids.length > 1 ? "s" : ""}
              </small>
            </button>
          );
        })}
      </div>
      {songs.length > 0 && (
        <>
          <header>
            <h2>{recent.length ? "Dernières écoutes" : "Ajouts récents"}</h2>
            <button className="link" onClick={() => nav(5)}>
              Vos écoutes <ArrowRight />
            </button>
          </header>
          <Rows
            items={
              recent.length
                ? recent
                : songs
                    .slice()
                    .sort((a, b) => b.added - a.added)
                    .slice(0, 8)
            }
          />
        </>
      )}
    </>
  );
}
function LibraryPage({ songs, list }: { songs: Song[]; list?: List }) {
  const { tab, query, group, page } = view,
    u = pc.u,
    search = page === 2;
  const all = useMemo(() => {
    if (list) return list.ids.map((id) => pc.byId.get(id)!).filter(Boolean);
    let a = tab === "Indisponibles" ? pc.songs.filter((s) => !s.path) : songs;
    if (tab === "Favoris") a = a.filter((s) => u.fav.includes(s.id));
    if (search && query) a = a.filter((s) => match(s, query));
    if (group)
      a = a.filter((s) => (tab === "Albums" ? album(s) : label(s)) === group);
    const cmp = (a: string, b: string) =>
      a.localeCompare(b, "fr", { numeric: true });
    return a
      .slice()
      .sort((a, b) =>
        group && tab === "Albums"
          ? a.disc - b.disc || a.track - b.track
          : {
              Title: 0,
              Artist: cmp(a.artist, b.artist),
              Album: cmp(a.album, b.album),
              Recent: b.added - a.added,
              Duration: a.duration - b.duration,
            }[u.sort] || cmp(a.title, b.title),
      );
  }, [list, list?.ids, songs, tab, query, group, u.sort, u.fav, search]);
  const ids = all.filter((s) => s.path).map((s) => s.id);
  const chosen = ids.filter((id) => view.selected.includes(id));
  const play = chosen.length ? chosen : ids;
  return (
    <>
      <header>
        <h1>{list?.name || group || pages[page]}</h1>
        {list ? (
          <div className="tools">
            <button onClick={() => dialog("rename")}>Renommer</button>
            <button onClick={() => exportM3u(list.ids)}>M3U8</button>
            <Icon
              name="Supprimer la playlist"
              run={async () => {
                if (
                  await confirmAction(
                    "Supprimer la playlist « " +
                      list.name +
                      " » ? Les fichiers resteront sur le PC.",
                  )
                ) {
                  u.lists = u.lists.filter((l) => l !== list);
                  commit();
                  nav(3);
                }
              }}
            >
              <Trash2 />
            </Icon>
          </div>
        ) : (
          <button onClick={() => choose()}>
            <FolderPlus />
            Ajouter
          </button>
        )}
      </header>
      {search ? (
        <input
          id="search"
          autoFocus
          aria-label="Rechercher"
          placeholder="Titre, artiste ou album…"
          value={query}
          onChange={(e) => {
            view.query = e.target.value;
            update();
          }}
        />
      ) : (
        !list && (
          <div className="tabs">
            {["Titres", "Albums", "Artistes", "Favoris", "Indisponibles"].map(
              (t) => (
                <button
                  key={t}
                  className={tab === t ? "active" : ""}
                  onClick={() => nav(1, t)}
                >
                  {t}
                </button>
              ),
            )}
          </div>
        )
      )}
      <div className="tools">
        <button
          className="primary"
          disabled={!play.length}
          onClick={() => start(play)}
        >
          <Play />
          {chosen.length ? "Lire la sélection" : "Tout lire"}
        </button>
        <button disabled={!play.length} onClick={() => start(play, true)}>
          <Shuffle />
          Aléatoire
        </button>
        {!list && !group && (
          <>
            <ArrowUpDown />
            <select
              aria-label="Trier par"
              value={u.sort}
              onChange={(e) => {
                u.sort = e.target.value as typeof u.sort;
                commit();
              }}
            >
              {Object.entries(sorts).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </>
        )}
        <small>{all.length} titres</small>
      </div>
      {!!chosen.length && (
        <div className="tools">
          <button onClick={() => append(chosen)}>File ({chosen.length})</button>
          <button onClick={() => dialog("add")}>Ajouter à une playlist</button>
          <button
            onClick={() => {
              view.selected = [];
              update();
            }}
          >
            Désélectionner
          </button>
        </div>
      )}
      {view.dialog === "add" && (
        <Dialog title="Ajouter à une playlist" close={close}>
          {u.lists.map((l) => (
            <button
              key={l.id}
              onClick={() => {
                l.ids = unique([...l.ids, ...chosen]);
                commit();
                close();
              }}
            >
              {l.name}
            </button>
          ))}
          <button onClick={() => dialog("newSelection")}>
            Nouvelle playlist
          </button>
        </Dialog>
      )}
      {view.dialog === "newSelection" && (
        <Name
          title="Nouvelle playlist"
          done={(name) => playlist(name, chosen)}
          close={close}
        />
      )}
      {!all.length ? (
        <p>
          {list
            ? "Choisissez des morceaux dans Musique puis ajoutez-les ici."
            : search
              ? "Aucun titre ne correspond à la recherche."
              : "Aucun titre dans cette vue."}
        </p>
      ) : tab === "Albums" && !group ? (
        <Albums items={groupBy(all, album)} />
      ) : tab === "Artistes" && !group ? (
        <div className="quick">
          {groupBy(all, label).map((s) => (
            <button key={s.id} onClick={() => nav(1, "Artistes", label(s))}>
              <Cover song={s} />
              {label(s)}
            </button>
          ))}
        </div>
      ) : (
        <Rows items={all} list={list} />
      )}
    </>
  );
}
function Stats() {
  const now = new Date(),
    date = [
      Date.now() - 604800000,
      +new Date(now.getFullYear(), now.getMonth(), 1),
      +new Date(now.getFullYear(), 0, 1),
      0,
    ][view.period];
  const a = pc.u.events.filter((e) => e.at >= date).sort((a, b) => b.at - a.at),
    played = a.filter((e) => e.counted);
  function top(artist: boolean) {
    const m = new Map<string, number>();
    for (const e of played) {
      const s = pc.byId.get(e.track);
      if (!s) continue;
      const k = artist ? label(s) : s.title + " · " + label(s);
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, n]) => (
        <p key={name}>
          {name} · {n}
        </p>
      ));
  }
  return (
    <>
      <h1>Vos écoutes</h1>
      <div className="tabs">
        {["7 jours", "Ce mois", "Cette année", "Tout"].map((t, i) => (
          <button
            key={t}
            className={i === view.period ? "active" : ""}
            onClick={() => {
              view.period = i;
              update();
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <h2>
        {played.length} écoutes · {time(a.reduce((sum, e) => sum + e.ms, 0))}{" "}
        min
      </h2>
      <div className="split">
        <section>
          <h3>Titres les plus écoutés</h3>
          {top(false)}
        </section>
        <section>
          <h3>Artistes</h3>
          {top(true)}
        </section>
      </div>
      <h2>Historique</h2>
      {a.map((e) => (
        <button key={e.id} className="result" onClick={() => start([e.track])}>
          {pc.byId.get(e.track)?.title}
          <small>
            {new Date(e.at).toLocaleString("fr-BE")} · {time(e.ms)}
          </small>
        </button>
      ))}
    </>
  );
}
function App() {
  useUI();
  const { page, queue, compact, dialog: d } = view,
    u = pc.u;
  const songs = useMemo(() => pc.songs.filter((s) => s.path), [pc.songs]);
  const list = u.lists.find((l) => l.id === view.list),
    s = pc.byId.get(view.song);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (view.mini) mini();
        else if (view.queue) {
          view.queue = false;
          update();
        } else back();
        return;
      }
      if (e.ctrlKey && e.key === "f") {
        e.preventDefault();
        nav(2);
        return;
      }
      if (e.ctrlKey && e.key === "o") {
        e.preventDefault();
        void choose(false);
        return;
      }
      if (
        (e.target as Element).closest(
          "input,textarea,select,button,[contenteditable]",
        )
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        void toggle();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!pc.ready) return <p role="status">Ouverture de la bibliothèque…</p>;
  return (
    <div
      className={
        "app " +
        (compact ? "compact " : "") +
        (view.mini ? "mini " : "") +
        (queue && page !== 7 ? "withQueue" : "")
      }
    >
      <a className="skip" href="#content">
        Aller au contenu
      </a>
      <nav>
        <button
          className="brand"
          aria-label="Impulsion Music"
          onClick={() => nav(0)}
        >
          <img alt="" src="/pulse.svg" />
          <span>
            Impulsion<small>Music</small>
          </span>
        </button>
        {icons.map((Icon, i) => (
          <button
            key={i}
            title={pages[i]}
            aria-label={pages[i]}
            className={page === i ? "active" : ""}
            onClick={() => nav(i)}
          >
            <Icon />
            <span>{pages[i]}</span>
          </button>
        ))}
        <div className="shortcuts">
          {u.lists.slice(0, 5).map((l) => (
            <button key={l.id} onClick={() => nav(3, "Titres", "", l.id)}>
              <Music2 />
              {l.name}
            </button>
          ))}
        </div>
        <div className="tools">
          <Icon
            name="Réduire dans la zone de notification"
            run={() => invoke("window_action", { action: "hide" })}
          >
            <PanelBottomClose />
          </Icon>
          <Icon
            name="Quitter"
            run={() => invoke("window_action", { action: "quit" })}
          >
            <Power />
          </Icon>
        </div>
      </nav>
      <main id="content">
        <div className="top">
          <Icon
            name="Replier la navigation"
            run={() => {
              view.compact = !compact;
              update();
            }}
          >
            <PanelLeft />
          </Icon>
          <Icon name="Retour" disabled={!view.history.length} run={back}>
            <ChevronLeft />
          </Icon>
          <button className="search" onClick={() => nav(2)}>
            <Search />
            Rechercher <kbd>Ctrl F</kbd>
          </button>
          <Icon name="Actualiser" disabled={pc.scanning} run={() => scan()}>
            <RefreshCw />
          </Icon>
          <Icon name="Égaliseur" run={() => nav(6)}>
            <Settings2 />
          </Icon>
        </div>
        {desktop && <ComponentSetup />}
        {pc.scanning && (
          <div className="tools" role="status">
            {pc.progress}
            <button onClick={() => invoke("cancel_scan")}>Annuler</button>
          </div>
        )}
        {pc.state.error && (
          <div className="tools warn">
            Lecture impossible{" "}
            <button onClick={() => toggle()}>Réessayer</button>
            <button onClick={() => step(1)}>Passer le titre</button>
          </div>
        )}
        {page === 0 && <Home songs={songs} />}
        {(page === 1 || page === 2 || (page === 3 && list)) && (
          <LibraryPage songs={songs} list={list} />
        )}
        {page === 3 && !list && (
          <>
            <h1>Playlists</h1>
            <div className="tools">
              <button className="primary" onClick={() => dialog("new")}>
                <Plus />
                Nouvelle playlist
              </button>
              <button onClick={importM3u}>Importer M3U8</button>
            </div>
            <div className="quick">
              {u.lists.map((l) => (
                <button key={l.id} onClick={() => nav(3, "Titres", "", l.id)}>
                  <ListMusic />
                  <span>
                    <b>{l.name}</b>
                    <small>{l.ids.length} titres</small>
                  </span>
                  <ArrowRight />
                </button>
              ))}
            </div>
            {!u.lists.length && (
              <p>Créez une playlist puis ajoutez des titres depuis Musique.</p>
            )}
          </>
        )}
        <div hidden={page !== 4}>
          <Importer />
        </div>
        {page === 5 && <Stats />}
        {page === 6 && <Settings />}
        {page === 7 && <Now />}
      </main>
      {queue && page !== 7 && (
        <aside>
          <Queue />
        </aside>
      )}
      <Footer />
      {d === "timer" && (
        <Dialog title="Minuterie de sommeil" close={close}>
          <div className="tools">
            {[15, 30, 45, 60, -1, 0].map((n) => (
              <button
                key={n}
                onClick={() => {
                  void transport("timer", { minutes: n });
                  close();
                }}
              >
                {n === 0 ? "Annuler" : n === -1 ? "Fin du titre" : n + " min"}
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {d === "new" && (
        <Name
          title="Nouvelle playlist"
          done={(name) => playlist(name)}
          close={close}
        />
      )}
      {d === "rename" && list && (
        <Name
          title="Renommer la playlist"
          initial={list.name}
          done={(name) => {
            list.name = name;
            commit();
          }}
          close={close}
        />
      )}
      {s && <Actions song={s} close={close} />}
      {pc.message && (
        <button className="toast" role="status" onClick={() => notify("")}>
          <Check />
          {pc.message}
          <X />
        </button>
      )}
    </div>
  );
}
window.addEventListener("unhandledrejection", (e) => {
  e.preventDefault();
  notify(e.reason);
});
createRoot(document.getElementById("root")!).render(<App />);
void init().catch((e) => {
  pc.ready = true;
  notify(e);
});
