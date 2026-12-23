import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Actions } from "./Panels";
import { invoke } from "@tauri-apps/api/core";
import {
  cancelMeta,
  complete,
  identify,
  meta,
  search,
  type Recording,
} from "./metadata";
import { blank, missingSong } from "./model";
import { pc, rebuild } from "./player";
import type { Task } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(),
}));

const song = {
  ...missingSong("Basique"),
  artist: "Orelsan",
  path: "C:\\Music\\track.mp3",
  credited: true,
  duration: 163000,
};
const album = {
  title: "La fête est finie",
  id: "album",
  "release-group": { id: "group", "primary-type": "Album" },
};
const recording: Recording = {
  title: song.title,
  length: song.duration,
  score: 98,
  "artist-credit": [{ name: song.artist }],
  releases: [
    { id: "single", title: "Basique" },
    album,
    { ...album, id: "edition" },
  ],
};
const image = "data:image/jpeg;base64,/9j/";
const unavailable = { code: "MEDIA_UNAVAILABLE" };
const native = vi.mocked(invoke);
beforeEach(() => {
  vi.useFakeTimers();
  native.mockReset();
  pc.u = { ...blank(), autoArt: true };
  pc.raw = [song];
  pc.tasks = [];
  pc.ready = true;
  rebuild();
});
afterEach(() => vi.useRealTimers());

async function lookup() {
  const task = complete(false);
  await vi.runAllTimersAsync();
  await task;
}

it("réessaie une fois la recherche manuelle si MusicBrainz est occupé", async () => {
  native
    .mockRejectedValueOnce({ code: "NETWORK_ERROR" })
    .mockResolvedValueOnce([recording]);
  const task = search(song);
  await vi.runAllTimersAsync();
  expect(await task).toEqual([recording]);
  expect(native).toHaveBeenCalledTimes(2);
  expect(native.mock.calls[0]).toEqual(native.mock.calls[1]);
});

it("cherche le bon album après un résultat incertain et essaie le groupe si l’édition n’a pas d’image", async () => {
  native
    .mockResolvedValueOnce([
      { ...recording, title: "Basique (live)" },
      recording,
    ])
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(unavailable)
    .mockResolvedValueOnce(image);
  await lookup();
  expect(meta.identified).toBe(1);
  expect(pc.u.fix[song.id].album).toBe(album.title);
  expect(native.mock.calls.slice(1)).toEqual([
    ["artwork", { id: song.id }],
    [
      "lookup",
      { title: "", artist: "", album: "", release: album.id, wifi: false },
    ],
    [
      "lookup",
      { title: "", artist: "", album: "", releaseGroup: "group", wifi: false },
    ],
  ]);
  expect(pc.u.cached?.[song.id]).toBe(image);
});

function openMenu() {
  const close = vi.fn();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  render(<Actions song={song} close={close} />);
  return close;
}
afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

it("retrouve le catalogue du bon fichier malgré le préfixe Windows et ne change que l’affichage", async () => {
  const track = "https://open.spotify.com/track/45T3Ee5uw32XI2X1VNsJqn";
  pc.tasks = [
    {
      status: "completed",
      path: "C:\\Autre\\track.mp3",
      details: { catalogTrack: "autre" },
    },
    { status: "failed", path: song.path, details: { catalogTrack: "échec" } },
    {
      status: "completed",
      path: "\\\\?\\" + song.path,
      details: { catalogTrack: track },
    },
  ] as Task[];
  native.mockResolvedValue(image);
  const close = openMenu();
  fireEvent.click(
    screen.getByRole("button", { name: "Pochette du catalogue" }),
  );
  await act(() => vi.runAllTimersAsync());
  expect(native).toHaveBeenCalledWith("catalog_cover", { track, wifi: false });
  expect(
    screen.getByRole("img", { name: "Pochette proposée" }),
  ).toHaveAttribute("src", image);
  expect(pc.u.art[song.id]).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Accepter" }));
  expect(close).toHaveBeenCalledOnce();
  expect(pc.u.art[song.id]).toBe(image);
  expect(native).toHaveBeenCalledTimes(1);
});

it("propose une autre édition en manuel et attend l’accord avant de changer l’affichage", async () => {
  native
    .mockResolvedValueOnce([recording])
    .mockRejectedValueOnce(unavailable)
    .mockRejectedValueOnce(unavailable)
    .mockResolvedValueOnce(image);
  const close = openMenu();
  fireEvent.click(screen.getByRole("button", { name: /MusicBrainz/ }));
  await act(() => vi.runAllTimersAsync());
  fireEvent.click(screen.getByRole("button", { name: "Pochette" }));
  await act(() => vi.runAllTimersAsync());
  expect(
    screen.getByRole("img", { name: "Pochette proposée" }),
  ).toHaveAttribute("src", image);
  expect(native).toHaveBeenLastCalledWith(
    "lookup",
    expect.objectContaining({ release: "edition" }),
  );
  expect(pc.u.art[song.id]).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Accepter" }));
  expect(close).toHaveBeenCalledOnce();
  expect(pc.u.art[song.id]).toBe(image);
  expect(pc.u.cached).toBeUndefined();
  expect(native).toHaveBeenCalledTimes(4);
});

it("préserve une image intégrée et les choix manuels ou en cache", async () => {
  native.mockResolvedValueOnce([recording]).mockResolvedValueOnce(image);
  await lookup();
  expect(native).toHaveBeenCalledTimes(2);
  expect(pc.u.cached).toBeUndefined();
  pc.u.art[song.id] = image;
  native.mockResolvedValueOnce([recording]);
  await lookup();
  expect(native).toHaveBeenCalledTimes(3);
  delete pc.u.art[song.id];
  pc.u.cached = { [song.id]: image };
  native.mockResolvedValueOnce([recording]);
  await lookup();
  expect(native).toHaveBeenCalledTimes(4);
});

it("ne prend pas la pochette d’un autre album et vérifie tous les artistes", () => {
  expect(
    identify({ ...song, album: "Autre" }, recording).release,
  ).toBeUndefined();
  expect(identify({ ...song, album: "Basique" }, recording).release).toBe(
    "single",
  );
  const duo = {
    ...recording,
    "artist-credit": [
      { name: "Orelsan", joinphrase: " feat. " },
      { name: "GIMS" },
    ],
  };
  expect(identify(song, duo).certain).toBe(false);
  expect(identify({ ...song, artist: "Orelsan,\u00a0GIMS" }, duo).certain).toBe(
    true,
  );
});

it.each(["arrêt", "wi-fi", "désactivation", "limite réseau"])(
  "ne relance pas une demande de pochette après %s",
  async (reason) => {
    native
      .mockResolvedValueOnce([recording])
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        if (reason === "arrêt") cancelMeta();
        if (reason === "wi-fi") pc.u.wifi = true;
        if (reason === "désactivation") pc.u.autoArt = false;
        if (reason === "limite réseau") throw { code: "MEDIA_RATE_LIMITED" };
        throw unavailable;
      });
    await lookup();
    expect(native).toHaveBeenCalledTimes(3);
    expect(pc.u.cached).toBeUndefined();
  },
);
