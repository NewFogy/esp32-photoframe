import { expect, openApp, test } from "./support/fixtures.js";

// The sync session the BOOT button starts. The mock frame answers 404 until a
// test turns it on, like firmware from before sync.

const PHOTO = new URL("./fixtures/photo.jpg", import.meta.url).pathname;
const uploadInput = (page) => page.locator('input[type="file"][accept="image/*"]').first();
const banner = (page) => page.getByRole("region", { name: "Sync with the frame" });
const endButton = (page) => banner(page).getByRole("button", { name: "End Sync" });
// The page polls every few seconds
const SLOW = { timeout: 10_000 };

async function openWithSync(page, mock, sync = {}) {
  await mock.patch({ sync: { supported: true, active: true, ...sync } });
  await openApp(page);
}

test.describe("sync mode @mock", () => {
  test("a frame without sync shows no banner", async ({ page }) => {
    await openApp(page);
    await expect(page.getByText("Upload Image")).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
  });

  test("while a sync runs the page says so and offers End Sync", async ({ page, mock }) => {
    await openWithSync(page, mock);
    await expect(banner(page).getByText("Adding photos")).toBeVisible(SLOW);
    await expect(banner(page).getByText("The screen shows the frame's address")).toBeVisible();
    await expect(endButton(page)).toBeEnabled();
  });

  test("End Sync tells the frame and counts down to the picture coming back", async ({
    page,
    mock,
  }) => {
    await openWithSync(page, mock, { refreshWait: 161 });
    await endButton(page).click({ ...SLOW });

    await expect(banner(page).getByText("Ending sync")).toBeVisible(SLOW);
    await expect(banner(page).getByText(/The screen changes in 2:4\d/)).toBeVisible(SLOW);
    expect(await mock.requests({ method: "POST", path: "/api/sync/end" })).toHaveLength(1);
  });

  test("the frame ending the sync shows Done", async ({ page, mock }) => {
    await openWithSync(page, mock);
    await expect(banner(page).getByText("Adding photos")).toBeVisible(SLOW);
    await mock.patch({ sync: { active: false, done: true, sleeping: true } });
    await expect(banner(page).getByText("Done")).toBeVisible(SLOW);
    await expect(banner(page).getByText(/going to sleep/)).toBeVisible();
  });

  test("a photo being saved on the frame holds End Sync back", async ({ page, mock }) => {
    await openWithSync(page, mock, { uploading: true });
    await expect(banner(page).getByText("A photo is still being saved.")).toBeVisible(SLOW);
    await expect(endButton(page)).toBeDisabled();

    await mock.patch({ sync: { uploading: false } });
    await expect(endButton(page)).toBeEnabled(SLOW);
  });

  test("a photo open for editing keeps End Sync off and the frame told", async ({ page, mock }) => {
    await openWithSync(page, mock);
    await expect(endButton(page)).toBeEnabled(SLOW);

    await uploadInput(page).setInputFiles(PHOTO);
    await expect(page.getByText("Processed →")).toBeVisible();
    await expect(banner(page).getByText("A photo is still open for editing.")).toBeVisible();
    await expect(endButton(page)).toBeDisabled();
    await expect.poll(async () => (await mock.state()).sync.pageBusy).toBe(true);

    // Uploading it frees both, and the page counts the photo
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect.poll(async () => (await mock.state()).sync.pageBusy, SLOW).toBe(false);
    await expect(banner(page).getByText("1 photo added.")).toBeVisible(SLOW);
    await expect(endButton(page)).toBeEnabled(SLOW);
  });

  test("a frame that stops answering is reported, and End Sync is off", async ({ page, mock }) => {
    await openWithSync(page, mock);
    await expect(endButton(page)).toBeEnabled(SLOW);

    await page.route("**/api/sync", (route) => route.abort());
    await expect(banner(page).getByText(/Cannot reach the frame/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(endButton(page)).toBeDisabled();
  });
});
