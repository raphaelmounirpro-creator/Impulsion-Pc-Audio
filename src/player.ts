import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, ask } from "@tauri-apps/plugin-dialog";
import { desktop, native, errorMessage } from "./services/native";
import {
  blank,
  uid,
  flip,
  move,
  shuffle,
  listenEvent,
  unique,
  reassign,
  type Song,
  type User,
  type PlayEvent,
} from "./model";
import type { Task } from "./types";
export type Queue = {
  ids: string[];
  index: number;
  pos: number;
  random: boolean;
  repeat: number;
  original: string[];
  event?: PlayEvent;
};
type Folders = { roots: string[]; except: string[] };
type Collection = {
  songs: Song[];
  music: string;
  prefs: { user?: User; folders?: Folders; queue?: Queue; draft?: unknown };
  recovery: number;
};
type State = {
  id: string;
  pos: number;
  playing: boolean;
  elapsed: number;
  ended: boolean;
  error: boolean;
  level: number;
  remaining: number;
  sleep_end: boolean;
};
type Scan = {
  read: number;
  cached: number;
  duplicates: number;
  ignored: number;
  problems: string[];
};
const empty: State = {
  id: "",
  pos: 0,
  playing: false,
  elapsed: 0,
  ended: false,
  error: false,
  level: 0,
  remaining: 0,
  sleep_end: false,
};
function signal() {
  let revision = 0;
  const subscribers = new Set<() => void>();
  const sub = (fn: () => void) => {
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  };
  const snap = () => revision;
  return {
    use: () => useSyncExternalStore(sub, snap),
    emit() {
      revision++;
      subscribers.forEach((f) => f());
    },
  };
}
const ui = signal(),
  clock = signal();
export const useUI = ui.use,
  useClock = clock.use,
  update = ui.emit;
export const confirmAction = (message: string) =>
  ask(message, {
    title: "Impulsion Music",
    kind: "warning",
    okLabel: "Confirmer",
    cancelLabel: "Annuler",
  });
let toastTimer = 0;
export function log(component: string, kind?: string) {
  if (desktop)
    void invoke("diagnostic", { action: "record", component, kind }).catch(
      () => {},
    );
}
export function notify(msg: unknown) {
  pc.message = typeof msg === "string" ? msg : errorMessage(msg);
  update();
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    pc.message = "";
    update();
  }, 9000);
}
export function save(key: string, value: unknown) {
  if (desktop) return invoke("store", { key, value }).catch(notify);
}
export const pc = {
  u: blank(),
  q: {
    ids: [],
    index: 0,
    pos: 0,
    random: false,
    repeat: 0,
    original: [],
  } as Queue,
  state: { ...empty },
  music: "",
  raw: [] as Song[],
  songs: [] as Song[],
  byId: new Map<string, Song>(),
  folders: { roots: [], except: [] } as Folders,
  scanning: false,
  progress: "",
  report: "",
  message: "",
  ready: false,
  tasks: [] as Task[],
  outputs: [] as [number, string][],
  draft: undefined as unknown,
  recovery: 0,
};
export const current = () => pc.byId.get(pc.q.ids[pc.q.index]);
export function rebuild() {
  const all = [...pc.raw, ...pc.u.missing];
  const hidden = new Set(pc.u.hidden);
  pc.songs = all
    .filter((s) => !hidden.has(s.id) || s.path)
    .map((s) => ({ ...s, ...pc.u.fix[s.id] }));
  pc.byId = new Map(pc.songs.map((s) => [s.id, s]));
}
export function commit(reload = false) {
  if (reload) rebuild();
  void save("user", pc.u);
  update();
}
export function fav(id: string) {
  pc.u.fav = flip(pc.u.fav, id);
  commit();
}
export function playlist(name: string, ids: string[] = []) {
  const l = { id: uid(), name: name.trim().slice(0, 200), ids: unique(ids) };
  pc.u.lists.push(l);
  commit();
  return l;
}
export function queueSave() {
  void save("queue", pc.q);
}
export const transport = (action: string, args: Record<string, unknown> = {}) =>
  invoke<State>("transport", { action, ...args });
export function mix() {
  const u = pc.u;
  return transport("mix", {
    mix: {
      device: u.device,
      enabled: u.enabled,
      volume: u.muted ? 0 : u.volume,
      gains: u.gains,
    },
  }).catch(notify);
}
let request = 0,
  last = 0,
  waiting = false,
  loaded = false,
  ticks = 0;
function record() {
  const ev = pc.q.event;
  if (!ev) return;
  const i = pc.u.events.findIndex((e) => e.id === ev.id);
  if (i < 0) {
    if (ev.ms) pc.u.events.unshift(ev);
  } else pc.u.events[i] = ev;
}
export async function playAt(index: number, pos = 0, resume = false) {
  const q = pc.q,
    s = pc.byId.get(q.ids[index]);
  if (!s) return;
  const token = ++request;
  waiting = true;
  record();
  if (!resume || q.event?.track !== s.id)
    q.event = { id: uid(), track: s.id, at: Date.now(), ms: 0, counted: false };
  q.index = index;
  q.pos = pos;
  last = 0;
  loaded = false;
  pc.state = { ...empty, pos, id: s.id };
  update();
  clock.emit();
  try {
    if (!s.path)
      throw Error("Titre indisponible. Rebranchez le disque puis actualisez.");
    await invoke("play", {
      id: s.id,
      ms: Math.round(pos),
      title: s.title,
      artist: s.artist,
      boost: pc.u.replay ? s.gain : 0,
    });
    if (token === request) loaded = true;
  } catch (e) {
    if (token === request) {
      await transport("stop");
      pc.state.error = true;
      notify(e);
    }
  } finally {
    if (token === request) {
      waiting = false;
      queueSave();
      commit();
    }
  }
}
export function start(ids: string[], random = false, index = 0) {
  if (!ids.length) return;
  record();
  pc.q.event = undefined;
  pc.q.original = ids.slice();
  pc.q.ids = random ? shuffle(ids) : ids.slice();
  pc.q.random = random;
  return playAt(index);
}
export function append(ids: string[]) {
  pc.q.ids.push(...ids);
  pc.q.original.push(...ids);
  queueSave();
  notify("Ajout à la file effectué.");
}
export async function stop() {
  request++;
  loaded = false;
  waiting = false;
  record();
  await transport("stop");
  pc.state = { ...empty };
  pc.q.pos = 0;
  pc.q.event = undefined;
  queueSave();
  commit();
  clock.emit();
}
export function toggle() {
  if (!current())
    return start(
      pc.songs.filter((s) => s.path).map((s) => s.id),
      true,
    );
  if (!loaded || pc.state.ended || pc.state.error)
    return playAt(pc.q.index, pc.state.ended ? 0 : pc.q.pos, !pc.state.ended);
  return transport(pc.state.playing ? "pause" : "resume").catch(notify);
}
export function seek(ms: number) {
  ms = Math.max(0, Math.min(ms, (current()?.duration || 1) - 1));
  if (pc.state.playing) return playAt(pc.q.index, ms, true);
  loaded = false;
  pc.q.pos = ms;
  pc.state = { ...empty, pos: ms };
  queueSave();
  clock.emit();
}
export function step(delta: number, auto = false) {
  const q = pc.q;
  if (!q.ids.length) return;
  if (delta < 0 && q.pos > 3500) return seek(0);
  let i = auto && q.repeat === 1 ? q.index : q.index + delta;
  if (i >= q.ids.length || i < 0) {
    if (q.repeat === 2) i = (i + q.ids.length) % q.ids.length;
    else if (i < 0) i = 0;
    else return stop();
  }
  return playAt(i);
}
export function changeQueue(i: number, j?: number) {
  const q = pc.q;
  if (j === undefined) {
    q.ids.splice(i, 1);
    if (i === q.index) {
      q.index = Math.max(0, Math.min(i, q.ids.length - 1));
      void stop();
    } else if (i < q.index) q.index--;
  } else if (j >= 0 && j < q.ids.length) {
    const indices = move(
      q.ids.map((_, k) => k),
      i,
      j,
    );
    q.index = indices.indexOf(q.index);
    q.ids = move(q.ids, i, j);
  }
  q.original = q.ids.slice();
  queueSave();
  update();
}
export function randomize() {
  const q = pc.q;
  const id = current()?.id;
  if (!id) return;
  if (!q.random) {
    q.original = q.ids.slice();
    q.ids = [id, ...shuffle(q.ids.filter((_, k) => k !== q.index))];
    q.index = 0;
  } else {
    q.ids = q.original.slice();
    q.index = Math.max(0, q.ids.indexOf(id));
  }
  q.random = !q.random;
  queueSave();
  update();
}
async function tick() {
  if (waiting) return;
  const token = request;
  const state = await transport("status");
  if (token !== request || waiting) return;
  const before = pc.state;
  if (loaded && state.id === current()?.id) {
    pc.state = state;
    pc.q.pos = state.pos;
    if (pc.q.event && state.elapsed > last) {
      pc.q.event = listenEvent(
        pc.q.event,
        state.elapsed - last,
        current()!.duration,
      );
      last = state.elapsed;
    }
    if (
      !state.playing &&
      !state.ended &&
      !state.error &&
      state.pos >= Math.max(1, (current()?.duration || 0) - 50)
    ) {
      loaded = false;
      pc.q.pos = 0;
      record();
      commit();
    }
    if (state.ended) {
      loaded = false;
      record();
      void step(1, true);
      return;
    }
    if (state.error) {
      log("audio", "PLAYBACK");
      loaded = false;
      notify("Lecture impossible. Vérifiez le fichier et la sortie audio.");
    }
    if (before.playing !== state.playing || before.error !== state.error) {
      record();
      queueSave();
      commit();
    }
    if (state.playing && ++ticks % 8 === 0) {
      record();
      queueSave();
      void save("user", pc.u);
    }
  } else {
    pc.state.remaining = state.remaining;
    pc.state.sleep_end = state.sleep_end;
  }
  clock.emit();
}
export async function reload(initial = false) {
  const data = await invoke<Collection>("collection");
  pc.music = data.music;
  pc.raw = data.songs;
  pc.recovery = data.recovery;
  if (initial) {
    pc.u = { ...blank(), ...data.prefs.user };
    if (pc.u.restore && data.prefs.queue) pc.q = data.prefs.queue;
    pc.state.pos = pc.q.pos;
    pc.draft = data.prefs.draft;
  }
  pc.folders = data.prefs.folders || pc.folders;
  let changed = false;
  const hashes = new Map(pc.raw.map((s) => [s.sha256, s]));
  for (const s of pc.u.missing.slice()) {
    const found =
      hashes.get(s.sha256) ??
      pc.raw.find(
        (t) =>
          s.playlistPath &&
          t.path?.toLowerCase() === s.playlistPath.toLowerCase(),
      );
    if (found) {
      reassign(pc.u, s.id, found.id);
      changed = true;
    }
  }
  rebuild();
  if (changed) commit();
  update();
}
export async function scan(
  roots = pc.folders.roots,
  except = pc.folders.except,
  full = false,
  quiet = false,
) {
  if (pc.scanning) return;
  pc.scanning = true;
  pc.progress = "Préparation de l’analyse…";
  if (!quiet) update();
  try {
    const r = await invoke<Scan>("scan", {
      roots: unique(roots),
      except,
      full,
    });
    pc.report =
      r.read +
      " fichiers lus · " +
      r.cached +
      " empreintes réutilisées · " +
      r.duplicates +
      " doublons · " +
      r.ignored +
      " ignorés. " +
      r.problems.join(" ");
    await reload();
    if (pc.u.auto && (!quiet || r.read > r.cached))
      void import("./metadata").then((m) => m.complete(false, true));
    if (!quiet) notify(pc.report);
  } catch (e) {
    log("scan");
    notify(e);
  } finally {
    pc.scanning = false;
    update();
  }
}
export async function choose(folder = true) {
  const v = await open({
    multiple: true,
    directory: folder,
    title: folder
      ? "Ajouter des dossiers musicaux"
      : "Ouvrir des fichiers audio",
    filters: folder
      ? []
      : [
          {
            name: "Audio",
            extensions: ["mp3", "aac", "flac", "m4a", "opus", "ogg", "wav"],
          },
        ],
  });
  if (v) {
    const paths = Array.isArray(v) ? v : [v];
    await scan([...pc.folders.roots, ...paths]);
    if (!folder)
      void start(
        pc.songs
          .filter((s) => s.path && paths.includes(s.path))
          .map((s) => s.id),
      );
  }
}
let taskTimer = 0;
function task(t: Task) {
  const prev = pc.tasks.find((x) => x.id === t.id);
  pc.tasks = [t, ...pc.tasks.filter((x) => x.id !== t.id)];
  update();
  if (t.status === "failed" && prev?.status !== "failed")
    log("import", t.errorCode || undefined);
  if (t.status === "completed" && prev?.status !== "completed" && t.path) {
    clearTimeout(taskTimer);
    taskTimer = window.setTimeout(() => {
      void repairImports();
    }, 900);
  }
}
export async function repairImports() {
  const paths = pc.tasks.flatMap((x) =>
    x.path && x.status === "completed" ? [x.path.replace(/^\\\\\?\\/, "")] : [],
  );
  if (paths.length) await scan([...pc.folders.roots, ...paths]);
}
export async function init() {
  if (!desktop) {
    pc.ready = true;
    update();
    return;
  }
  await reload(true);
  pc.outputs = await invoke("outputs");
  pc.tasks = await native.tasks();
  await mix();
  await native.subscribe(task);
  await listen<[number, number]>("indexing", (e) => {
    pc.progress = "Analyse de " + e.payload[0] + " sur " + e.payload[1];
    update();
  });
  await listen<string>("transport", (e) => {
    switch (e.payload) {
      case "play":
        if (!pc.state.playing) void toggle();
        break;
      case "pause":
        if (pc.state.playing) void toggle();
        break;
      case "toggle":
        void toggle();
        break;
      case "next":
        void step(1);
        break;
      case "previous":
        void step(-1);
    }
  });
  await getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type === "drop")
      void scan([...pc.folders.roots, ...e.payload.paths]);
  });
  setInterval(() => {
    if (pc.u.watch && pc.folders.roots.length && !pc.scanning)
      void scan(undefined, undefined, false, true);
  }, 60000);
  const poll = async () => {
    try {
      await tick();
    } catch (e) {
      notify(e);
    } finally {
      setTimeout(poll, 230);
    }
  };
  void poll();
  pc.ready = true;
  update();
}
