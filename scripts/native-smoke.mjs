// Ce script ne lance que la compilation locale avec un profil jetable.
import { chromium } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const id = randomUUID(),
  dir = join(tmpdir(), "impulsion-" + id),
  root = join(dir, "audio");
const exe = resolve(
  process.argv[2] || "src-tauri/target/release/impulsion.exe",
);
mkdirSync(root, { recursive: true });
const publicBuild = process.argv.includes("--public");
const captures = publicBuild ? join(dir, "captures") : "docs/captures";
mkdirSync(captures, { recursive: true });
const ff = resolve("src-tauri/binaries/ffmpeg.exe");
for (const [i, ext] of [
  "mp3",
  "m4a",
  "flac",
  "opus",
  "ogg",
  "wav",
  "aac",
].entries()) {
  execFileSync(
    ff,
    [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=" + (220 + i * 42) + ":duration=12",
      "-af",
      "volume=0.08",
      "-metadata",
      "album=Essais de lecture",
      "-metadata",
      "title=École du cœur " + (i + 1),
      "-metadata",
      "track=" + (i + 1),
      join(root, "extrait" + i + "." + ext),
    ],
    { windowsHide: true },
  );
}
async function run(reopen) {
  const child = spawn(exe, [], {
    windowsHide: true,
    env: {
      ...process.env,
      IMPULSION_TEST_ID: id,
      WEBVIEW2_USER_DATA_FOLDER: join(dir, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-port=0 --remote-debugging-address=127.0.0.1",
    },
  });
  const portFile = join(dir, "webview", "EBWebView", "DevToolsActivePort");
  let browser, page;
  try {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null)
        throw Error("Fermeture prématurée " + child.exitCode);
      if (existsSync(portFile)) {
        const port = (await import("node:fs"))
          .readFileSync(portFile, "utf8")
          .split("\n")[0]
          .trim();
        try {
          browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
            timeout: 1300,
          });
          break;
        } catch {}
      }
      await wait(160);
    }
    if (!browser) throw Error("WebView2 indisponible " + dir);
    for (let i = 0; i < 40; i++) {
      page = browser.contexts()[0]?.pages()[0];
      if (page) break;
      await wait(100);
    }
    page.setDefaultTimeout(7500);
    page.on("pageerror", (err) => console.error(err.message));
    const invoke = (cmd, args = {}) =>
      page.evaluate(
        ([cmd, args]) =>
          window.__TAURI_INTERNALS__.invoke(cmd, args).catch((e) => {
            throw Error(JSON.stringify(e));
          }),
        [cmd, args],
      );
    const btn = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const shot = async (n) => {
      await wait(360);
      await page.screenshot({ path: join(captures, n + ".png") });
    };
    await page.locator("nav").waitFor();
    if (!existsSync(join(dir, "profile", "music.sqlite")))
      throw Error("Profil isolé absent");
    if (publicBuild && !reopen) {
      const setup = btn("Télécharger et installer les composants");
      await setup.waitFor();
      assert((await invoke("get_tools")).every((tool) => !tool.ready));
      await setup.click();
      const banner = page.locator(".component-setup");
      await Promise.race([
        banner.waitFor({ state: "hidden", timeout: 600000 }),
        banner.getByRole("alert").waitFor({ timeout: 600000 }),
      ]);
      const tools = await invoke("get_tools");
      console.log("Composants", tools);
      assert(tools.length === 4 && tools.every((tool) => tool.ready));
    }
    if (reopen) {
      const { prefs } = await invoke("collection");
      console.log("Reprise", prefs.queue?.pos, prefs.user?.lists?.[0]?.name);
      assert(
        prefs.queue.pos > 0 &&
          prefs.user.lists[0].name === "Essai local" &&
          prefs.user.lists[0].ids.length === 1,
      );
      assert.equal(
        (await invoke("transport", { action: "status" })).playing,
        false,
      );
      await btn("Paramètres").click();
      await shot("egaliseur");
      const data = await invoke("collection");
      for (const s of data.songs) {
        await invoke("play", {
          id: s.id,
          title: s.title,
          artist: s.artist,
          ms: 1000,
          boost: 0,
        });
        let state;
        for (let i = 0; i < 30; i++) {
          await wait(150);
          state = await invoke("transport", { action: "status" });
          if (state.pos > 1100 || state.error) break;
        }
        console.log("Lecture", s.path.split(".").at(-1), state.pos, state.smtc);
        assert(state.playing && state.pos > 1100 && !state.error);
        await invoke("transport", { action: "stop" });
      }
      const vite = await import("vite");
      const server = await vite.createServer({
        configFile: false,
        server: { watch: null, middlewareMode: true, hmr: false },
        appType: "custom",
        optimizeDeps: { noDiscovery: true },
      });
      try {
        const { backup, parse, merge } =
          await server.ssrLoadModule("/src/backup.ts");
        const { blank } = await server.ssrLoadModule("/src/model.ts");
        const fs = await import("node:fs");
        const target = join(dir, "controle.json");
        fs.writeFileSync(target, backup(data.prefs.user, data.songs, false), {
          flag: "wx",
        });
        const restore = parse(fs.readFileSync(target, "utf8"));
        const once = merge(blank(), data.songs, restore, true);
        const twice = merge(once, data.songs, restore, true);
        assert.deepEqual(twice, once);
        await invoke("store", { key: "user", value: twice });
        assert.deepEqual(
          (await invoke("collection")).prefs.user.lists,
          twice.lists,
        );
        await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
        await btn("Playlists").click();
        await page
          .locator(".quick button")
          .filter({ hasText: "Essai local" })
          .first()
          .waitFor();
        console.log(
          "Sauvegarde JSON v2, restauration et deuxième fusion validées.",
        );
      } finally {
        await server.close();
      }
      if (process.argv.includes("--online")) {
        for (const url of [
          "https://www.deezer.com/fr/playlist/3155776842",
          "https://www.deezer.com/artist/27",
          "https://open.spotify.com/album/7o6CmwqbQ4epcwULBagSaM",
          "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
        ]) {
          try {
            const c = await invoke("import_music_catalog", { url });
            console.log(url, c.tracks.length, c.partial);
          } catch (e) {
            console.error(url, e.message);
          }
        }
        assert.equal((await invoke("get_tasks")).length, 0);
      }
      return;
    }
    await shot("accueil");
    console.log((await page.locator("body").innerText()).slice(-180));
    const result = await invoke("scan", {
      roots: [root],
      except: [],
      full: false,
    });
    console.log(result);
    assert.equal(result.read, 7);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    await btn("Tous les albums").waitFor();
    await page
      .locator(".albums button")
      .filter({ hasText: "Essais de lecture" })
      .first()
      .click();
    await btn("Tout lire").click();
    await wait(1600);
    const status = await invoke("transport", { action: "status" });
    console.log(status);
    assert(status.playing && status.pos > 0 && status.level > 0);
    await btn("En écoute").click();
    await shot("lecteur");
    await page.locator("footer .play").click();
    await wait(500);
    await btn("Musique").click();
    await shot("bibliotheque");
    await page.locator(".row input").first().check();
    await btn("Ajouter à une playlist").click();
    await btn("Nouvelle playlist").click();
    await page.getByLabel("Nom", { exact: true }).fill("Essai local");
    await btn("Enregistrer").click();
    await wait(500);
    await page.keyboard.press("Control+f");
    await page.locator("#search").fill("ecole coeur");
    assert((await page.locator(".rows .row").count()) >= 1);
    const { songs } = await invoke("collection");
    const original = songs.find((s) => s.path.endsWith(".wav"));
    const args = { id: original.id, path: original.path };
    const preview = await invoke("file_action", { ...args, action: "preview" });
    await invoke("file_action", {
      ...args,
      action: "edit",
      edit: {
        revision: preview.revision,
        title: "Essai modifié",
        artist: "Test",
        album: "Vérification",
      },
    });
    const after = (await invoke("collection")).songs.find(
      (s) => s.id === original.id,
    );
    assert(after.title === "Essai modifié" && after.sha256 !== original.sha256);
    const dest = await invoke("file_action", { ...args, action: "flac" });
    assert(existsSync(dest));
    console.log("Édition, UUID et conversion validés.");
  } catch (err) {
    if (page) {
      console.error((await page.locator("body").innerText()).slice(-450));
      await page.screenshot({ path: ".local/erreur.png" }).catch(() => {});
    }
    throw err;
  } finally {
    if (page)
      await page
        .evaluate(() =>
          window.__TAURI_INTERNALS__.invoke("window_action", {
            action: "quit",
          }),
        )
        .catch(() => {});
    if (child.exitCode === null)
      await Promise.race([once(child, "exit"), wait(1500)]);
    if (child.exitCode === null) child.kill();
    await browser?.close().catch(() => {});
  }
}
await run(false);
await run(true);
console.log("Parcours natif terminé.");
