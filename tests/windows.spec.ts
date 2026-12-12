import { test, expect } from "@playwright/test";
for (const [width, height] of [
  [1280, 820],
  [860, 605],
  [600, 460],
])
  test("navigation locale " + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    const click = async (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await expect(page.getByText("Votre univers.")).toBeVisible();
    await page.keyboard.press("Control+f");
    await expect(page.locator("#search")).toBeFocused();
    await page.keyboard.type("une recherche");
    await expect(page.locator("#search")).toHaveValue("une recherche");
    await click("Playlists");
    await click("Nouvelle playlist");
    await page.getByLabel("Nom", { exact: true }).fill("À écouter");
    await click("Enregistrer");
    await expect(page.locator(".quick")).toContainText("À écouter");
    await click("Paramètres");
    await expect(page.locator(".bands input")).toHaveCount(10);
    await click("Importer");
    await page
      .locator("textarea")
      .fill("https://www.deezer.com/fr/playlist/3155776842");
    await click("Accueil");
    await click("Importer");
    await expect(page.locator("textarea")).toHaveValue(/3155776842/);
    await click("File d’attente");
    await expect(page.locator("aside")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("aside")).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(
      await page
        .locator("main")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(2);
  });
