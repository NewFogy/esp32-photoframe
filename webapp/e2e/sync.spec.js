import { expect, openApp, selectOption, test, uploadCard } from "./support/fixtures.js";

// The sync session the BOOT button starts. The mock frame answers 404 until a
// test turns it on, like firmware from before sync.

const PHOTO = new URL("./fixtures/photo.jpg", import.meta.url).pathname;
const PHOTO_PNG = new URL("./fixtures/photo.png", import.meta.url).pathname;
const uploadInput = (page) => page.locator('input[type="file"][accept="image/*"]').first();
const banner = (page) => page.getByRole("region", { name: "Sync with the frame" });
const endButton = (page) => banner(page).getByRole("button", { name: "End Sync" });
// The page polls every few seconds
const SLOW = { timeout: 10_000 };

// The settings are folded away on a phone, so there is no General tab to wait for
async function openOnPhone(page, mock) {
  await mock.patch({ sync: { supported: true, active: true } });
  const loaded = ["/api/system-info", "/api/config", "/api/settings/processing"].map((path) =>
    page.waitForResponse((r) => new URL(r.url()).pathname === path)
  );
  await page.goto("/");
  await Promise.all(loaded);
}

async function openWithSync(page, mock, sync = {}) {
  await mock.patch({ sync: { supported: true, active: true, ...sync } });
  await openApp(page);
}

test.describe("sync mode @mock", () => {
  test("a frame without sync shows no banner", async ({ page, mock }) => {
    await openApp(page);
    await expect(uploadCard(page)).toBeVisible();
    // The page has asked the frame, and been told there is no sync, before
    // there is anything to say about a missing banner
    await expect
      .poll(async () => (await mock.requests({ method: "GET", path: "/api/sync" })).length, SLOW)
      .toBeGreaterThan(0);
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
    await page.getByRole("button", { name: "Save to album", exact: true }).click();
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

  test("several photos go to the album chosen first, and End Sync waits for them", async ({
    page,
    mock,
  }) => {
    await mock.patch({ albums: { Holiday: { enabled: false, images: [] } } });
    await openWithSync(page, mock);
    await expect(endButton(page)).toBeEnabled(SLOW);

    // Choose the album before the photos
    await selectOption(page, "Add photos to album", "Holiday (Storage)");

    // Hold the uploads at the frame, as a slow Wi-Fi link would
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    await page.route("**/api/upload*", async (route) => {
      await gate;
      await route.continue();
    });
    const defaultBefore = (await mock.state()).albums.Default.images.length;
    await uploadInput(page).setInputFiles([PHOTO, PHOTO_PNG]);

    // They wait to be reviewed, and nothing goes to the frame yet
    await expect(page.getByText("Ready to add (2)")).toBeVisible();
    expect((await mock.state()).albums.Holiday.images).toHaveLength(0);

    // Ending the sync asks what to do with them
    await endButton(page).click();
    await expect(page.getByText(/ready but not saved/)).toBeVisible();
    await page.getByRole("button", { name: "Save all and continue" }).click();

    // The frame is busy with them, and the end waits for the uploads
    await expect.poll(async () => (await mock.state()).sync.pageBusy).toBe(true);
    expect((await mock.state()).albums.Holiday.images).toHaveLength(0);

    release();
    await expect(page.getByText("All 2 saved")).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await mock.state()).sync.pageBusy, SLOW).toBe(false);

    const state = await mock.state();
    expect(state.albums.Holiday.images).toHaveLength(2);
    expect(state.albums.Default.images).toHaveLength(defaultBefore); // not the one that was on display
    // The album is in storage: the page says the frame will not show them
    await expect(page.getByText(/Holiday is in storage/)).toBeVisible();
    // The sync ended once the photos were on the frame: the banner says so,
    // and the End Sync it carried is gone
    await expect(banner(page).getByText("Ending sync")).toBeVisible(SLOW);
  });
});

// A phone: the page is made to be used with a thumb
test.describe("sync mode on a phone @mock", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("fits the screen and every control is big enough to tap", async ({ page, mock }) => {
    await openOnPhone(page, mock);
    await expect(banner(page).getByText("Adding photos")).toBeVisible(SLOW);

    const widths = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      screen: window.innerWidth,
    }));
    expect(widths.page).toBeLessThanOrEqual(widths.screen);

    const controls = await page.evaluate(() =>
      [...document.querySelectorAll("button, [role=checkbox], [role=switch], input[type=checkbox]")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            name: (el.getAttribute("aria-label") || el.textContent || el.tagName)
              .trim()
              .slice(0, 40),
            small: r.width < 44 || r.height < 44,
          };
        })
    );
    // Something was measured (End Sync, the settings button, ...), and none is small
    expect(controls.length).toBeGreaterThan(2);
    expect(controls.filter((c) => c.small)).toEqual([]);

    // The first page is the sync and the upload; the settings are a quiet link in the footer
    await expect(uploadCard(page)).toBeVisible();
    await expect(page.locator("footer").getByRole("link", { name: "Settings" })).toBeVisible();
  });

  test("asks to tap, not to click", async ({ page, mock }) => {
    await openOnPhone(page, mock);
    await expect(page.getByText("Tap to choose photos")).toBeVisible();
  });
});

test.describe("the photos page @mock", () => {
  test("the way to the settings is closed while a photo is open, so it is not lost", async ({
    page,
  }) => {
    await openApp(page);
    const footer = page.locator("footer");
    await expect(footer.getByRole("link", { name: "Settings" })).toBeVisible();

    await uploadInput(page).setInputFiles(PHOTO);
    await expect(page.getByText("Processed →")).toBeVisible();
    await expect(footer.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await expect(footer.locator(".settings-link[aria-disabled=true]")).toBeVisible();

    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(footer.getByRole("link", { name: "Settings" })).toBeVisible();
  });

  test("choosing an album in the box above the upload area shows that album's photos", async ({
    page,
    mock,
  }) => {
    await openApp(page);
    await selectOption(page, "Add photos to album", "Vacation (Storage)");
    await expect(page.locator("h3")).toHaveText("Vacation");
    const vacation = (await mock.state()).albums.Vacation.images.length;
    expect(vacation).toBeGreaterThan(0);
    await expect(page.locator(".image-card")).toHaveCount(vacation);
  });

  test("the frame going quiet at the end of a sync does not cover the page with a notice", async ({
    page,
    mock,
  }) => {
    await page.clock.install();
    await openWithSync(page, mock, { ending: true, refreshWait: 120 });
    await page.clock.fastForward(3000);
    await expect(banner(page).getByText("Ending sync")).toBeVisible();

    await mock.patch({ asleep: true });
    await page.clock.fastForward(31_000);
    // The banner is still readable, and no dialog is over it
    await expect(page.getByText("Device is asleep")).toHaveCount(0);
    await expect(banner(page)).toBeVisible();
  });
});
