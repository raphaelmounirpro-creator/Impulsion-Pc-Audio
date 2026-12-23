import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { Importer } from "./Import";
import { pc, confirmAction } from "./player";
import { native } from "./services/native";
import type { Media, Settings, Task } from "./types";

vi.mock("./player", () => ({
  pc: { u: { lists: [] }, songs: [], tasks: [] },
  save: vi.fn(),
  notify: vi.fn(),
  repairImports: vi.fn(),
  confirmAction: vi.fn(),
}));
vi.mock("./services/native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/native")>()),
  desktop: true,
  native: {
    settings: vi.fn(),
    destinationSpace: vi.fn(),
    existingCatalogOutputs: vi.fn(),
    startMusicResolution: vi.fn(),
    cancelMusicResolution: vi.fn(),
    resolveMusic: vi.fn(),
    analyze: vi.fn(),
    enqueue: vi.fn(),
  },
}));

const row = (title: string, id: number) => ({
  title,
  artist: "Artiste",
  duration: 224,
  url: "https://www.deezer.com/track/" + id,
  catalog: true,
  on: true,
});
const thumbnail = "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg";
const media = {
  url: "https://www.youtube.com/watch?v=abcdefghijk",
  duration: 224,
  music: { thumbnail },
  isPlaylist: false,
} as Media;
async function transfer(rows: ReturnType<typeof row>[]) {
  pc.draft = { text: "", name: "Essai", rows, format: "mp3", notes: "" };
  render(<Importer />);
  await screen.findByText("Musique");
  fireEvent.click(screen.getByRole("button", { name: /Ajouter à la file/ }));
  await waitFor(() => expect(screen.queryByText("Arrêter")).toBeNull());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(native.settings).mockResolvedValue({
    destination: "Musique",
  } as Settings);
  vi.mocked(native.existingCatalogOutputs).mockResolvedValue([]);
  vi.mocked(native.destinationSpace).mockResolvedValue(1e10);
  vi.mocked(confirmAction).mockResolvedValue(true);
  vi.mocked(native.startMusicResolution).mockResolvedValue("job");
  vi.mocked(native.cancelMusicResolution).mockResolvedValue(undefined);
  vi.mocked(native.resolveMusic).mockResolvedValue(media);
  vi.mocked(native.enqueue).mockResolvedValue({} as Task);
});

it("regroupe les trois doublons sans chemin ni alerte et conserve les vrais échecs", async () => {
  const raw = String.raw`\\?\C:\Musique\Basique.mp3`;
  vi.mocked(native.resolveMusic)
    .mockRejectedValueOnce({ code: "ISRC_MATCH", message: raw })
    .mockResolvedValueOnce(media)
    .mockResolvedValueOnce(media)
    .mockRejectedValueOnce({
      code: "MEDIA_LOGIN_REQUIRED",
      message: "Connexion requise.",
    })
    .mockResolvedValueOnce(null);
  vi.mocked(native.enqueue)
    .mockRejectedValueOnce({
      code: "ALREADY_DOWNLOADED",
      message: "Confirmez.",
    })
    .mockRejectedValueOnce({ code: "DUPLICATE", message: "Doublon." });
  await transfer(
    ["Basique", "Queen", "Genesis", "Accès", "Version", "Suite"].map(row),
  );
  const summary = screen.getByText("3 doublons ignorés");
  expect(summary.closest(".warn")).toBeNull();
  fireEvent.click(summary);
  expect(screen.getByText("Basique · Déjà enregistré")).not.toHaveClass("warn");
  expect(screen.getByText("Queen · Déjà enregistré")).not.toHaveClass("warn");
  expect(screen.getByText("Genesis · Déjà dans la file")).not.toHaveClass(
    "warn",
  );
  expect(document.body).not.toHaveTextContent(raw);
  expect(document.body).not.toHaveTextContent("Confirmez.");
  expect(screen.getByText("Accès · Connexion requise.")).toHaveClass("warn");
  expect(screen.getByText("Version · Aucune source assez fiable.")).toHaveClass(
    "warn",
  );
  expect(native.enqueue).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole("button", { name: "Effacer" }));
  expect(summary).not.toBeInTheDocument();
  expect(document.querySelector(".warn")).toBeNull();
});

it("ignore les fichiers confirmés sur disque avant la recherche de sources", async () => {
  const saved = row("Basique", 1);
  vi.mocked(native.existingCatalogOutputs).mockResolvedValue([saved.url]);
  await transfer([saved]);
  expect(screen.getByText("1 doublon ignoré")).toBeInTheDocument();
  expect(native.startMusicResolution).not.toHaveBeenCalled();
  expect(confirmAction).not.toHaveBeenCalled();
  expect(native.enqueue).not.toHaveBeenCalled();
});

it("conserve l'identifiant du catalogue, la pochette et la miniature de secours", async () => {
  const saved = row("Basique", 1);
  const next = {
    ...row("Titre", 2),
    coverUrl: "https://cdn-images.dzcdn.net/images/cover/test/500.jpg",
  };
  const old = row("Brouillon", 3);
  vi.mocked(native.existingCatalogOutputs).mockResolvedValue([saved.url]);
  await transfer([saved, next, next, old]);
  expect(native.resolveMusic).toHaveBeenCalledTimes(2);
  expect(native.enqueue).toHaveBeenCalledTimes(2);
  expect(screen.getByText("2 doublons ignorés")).toBeInTheDocument();
  for (const [i, track] of [next, old].entries()) {
    const [request, allowExisting] = vi.mocked(native.enqueue).mock.calls[i];
    expect(allowExisting).toBe(false);
    expect(request.tags?.cover).toEqual({
      kind: "catalog",
      track: track.url,
      url: i === 0 ? next.coverUrl : null,
      fallback: thumbnail,
    });
  }
});

it("conserve la miniature pour les liens directs et écarte les mauvaises durées", async () => {
  vi.mocked(native.resolveMusic).mockResolvedValue({ ...media, duration: 236 });
  vi.mocked(native.analyze).mockResolvedValue(media);
  await transfer([
    row("Clip", 1),
    { ...row("Lien", 2), catalog: false, url: media.url },
  ]);
  expect(screen.getByText("Clip · Aucune source assez fiable.")).toHaveClass(
    "warn",
  );
  expect(native.enqueue).toHaveBeenCalledTimes(1);
  expect(vi.mocked(native.enqueue).mock.calls[0][0].tags?.cover).toEqual({
    kind: "thumbnail",
    url: thumbnail,
  });
});
