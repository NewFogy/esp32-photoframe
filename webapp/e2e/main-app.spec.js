import {
  expect,
  expectShown,
  openApp,
  openSettings,
  test,
  uploadCard,
} from "./support/fixtures.js";

test.describe("main app", () => {
  test("loads the frame's state into every card", async ({ page, frame }) => {
    const info = await frame.get("/api/system-info");
    await openApp(page);

    await expect(page.locator("footer")).toContainText(`${info.project_name} ${info.version}`);
    const hasStorage = info.sdcard_inserted || info.has_flash_storage;
    await expect(page.getByText("Albums & Gallery")).toBeVisible({ visible: hasStorage });
  });

  test("the photos page has no settings, only a small link to them in the footer", async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByRole("tab", { name: "General" })).toHaveCount(0);
    await expect(page.getByText("Firmware Update (OTA)")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save Settings" })).toHaveCount(0);

    await page.locator("footer").getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
    // The firmware card is a tab of its own now: not on screen until its tab
    // is opened
    await expect(page.getByText("Firmware Update (OTA)")).toHaveCount(0);
    await page.getByRole("tab", { name: "Firmware Update" }).click();
    await expect(page.getByText("Firmware Update (OTA)")).toBeVisible();
    // The card replaces its placeholder with the running version
    await expect(page.getByText("Loading...", { exact: true })).toHaveCount(0);
    await expect(uploadCard(page)).toHaveCount(0);

    await page.getByRole("link", { name: "Back to photos" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(uploadCard(page)).toBeVisible();
  });

  test("the settings page can be opened by its address and reloaded @mock", async ({ page }) => {
    await openSettings(page);
    await page.reload();
    await expect(page.getByRole("tab", { name: "General" })).toBeVisible();
  });

  test("names the tab and header after the device @mock", async ({ page, frame }) => {
    await frame.patchConfig({ device_name: "Living Room" });
    await openApp(page);

    await expect(page).toHaveTitle("Living Room");
    await expect(page.locator("header")).toContainText("Living Room");
  });

  test.describe("battery chip @mock", () => {
    const cases = [
      {
        name: "level while discharging",
        battery: { battery_connected: true, battery_level: 42, charging: false },
        text: /42%/,
        absent: "Charging",
      },
      {
        name: "level and charging",
        battery: { battery_connected: true, battery_level: 90, charging: true },
        text: /90%\s*Charging/,
      },
      {
        name: "no battery on USB power",
        battery: { battery_connected: false, battery_level: 0, charging: false },
        text: /No Battery/,
      },
    ];
    for (const { name, battery, text, absent } of cases) {
      test(`shows the ${name}`, async ({ page, mock }) => {
        await mock.patch({ battery });
        await openApp(page);
        const header = page.locator("header");
        await expect(header).toContainText(text);
        if (absent) await expect(header).not.toContainText(absent);
      });
    }
  });

  test("rotate button shows the next picture @mock", async ({ page, mock }) => {
    await openApp(page);
    await page.getByTitle("Rotate to next image").click();

    await expect
      .poll(async () => (await mock.state()).displayed)
      .toEqual({
        source: "album",
        filepath: "Default/sunset.epdgz",
      });
  });

  test("rotate says so when the panel was refreshed a moment ago @mock", async ({ page, mock }) => {
    await mock.patch({ panelCooling: 90 });
    await openApp(page);
    await page.getByTitle("Rotate to next image").click();
    await expectShown(page, "Try again in 90 seconds");
    expect((await mock.state()).displayed).toBeNull(); // nothing was drawn
  });

  test("sleep asks first and only sleeps when confirmed @mock", async ({ page, mock }) => {
    await openApp(page);

    await page.getByTitle("Enter Deep Sleep").click();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect((await mock.state()).sleeps).toBe(0);

    await page.getByTitle("Enter Deep Sleep").click();
    await page.getByRole("button", { name: "Sleep", exact: true }).click();
    await expect.poll(async () => (await mock.state()).sleeps).toBe(1);
  });

  test("tells the user which button wakes a sleeping frame @mock", async ({ page, mock }) => {
    await page.clock.install();
    await openApp(page);
    await expect(page.getByText("Device is asleep")).toHaveCount(0);

    await mock.patch({ asleep: true });
    // The next keep-alive ping (every 30 s) goes unanswered
    await page.clock.fastForward(31_000);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Device is asleep");
    await expect(dialog).toContainText("Press the Green Button");

    await mock.patch({ asleep: false });
    await dialog.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Device is asleep")).toHaveCount(0);
  });

  test("keeps the frame awake while the page is open @mock", async ({ page, mock }) => {
    await page.clock.install();
    await openApp(page);
    await expect.poll(async () => (await mock.state()).keepAlives).toBe(1);
    await page.clock.runFor(60_000);
    await expect.poll(async () => (await mock.state()).keepAlives).toBe(3);
  });
});

test.describe("board without storage @mock", () => {
  test.use({ profile: "photopainter-nosd" });

  test("asks for an SD card and offers display-only uploads", async ({ page, mock }) => {
    await openApp(page);

    await expect(page.getByText("SD Card Not Detected")).toBeVisible();
    await expect(page.getByText("Albums & Gallery")).toHaveCount(0);
    // Without storage the frame is never asked for albums
    expect(await mock.requests({ path: "/api/albums" })).toEqual([]);
  });
});

test.describe("board with flash storage @mock", () => {
  test.use({ profile: "ee02-flash" });

  test("shows the gallery and how full the storage is", async ({ page }) => {
    await openApp(page);

    await expect(page.getByText("Albums & Gallery")).toBeVisible();
    await expect(page.getByText("SD Card Not Detected")).toHaveCount(0);
    await expect(page.getByText("512.0 MB / 4096.0 MB")).toBeVisible();
    await expect(page.getByText("13%", { exact: true })).toBeVisible();
  });
});

test.describe("a new frame's time zone @mock", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("is asked for once, set with one tap from the phone, and not asked again", async ({
    page,
    frame,
  }) => {
    await openApp(page);
    const card = page.getByRole("region", { name: "Set the frame's time zone" });
    await expect(card).toContainText("Is the frame in Tokyo?");

    await card.getByRole("button", { name: "Yes, set it" }).click();
    await expect(card).toHaveCount(0);
    expect((await frame.config()).timezone).toBe("JST-9");

    await page.reload();
    await expect(uploadCard(page)).toBeVisible();
    // The settings have been read before "not asked" means anything
    await page.waitForLoadState("networkidle");
    await expect(card).toHaveCount(0);
  });

  test("No thanks leaves the frame alone and is remembered", async ({ page, frame }) => {
    await openApp(page);
    const card = page.getByRole("region", { name: "Set the frame's time zone" });
    await card.getByRole("button", { name: "No thanks" }).click();
    await expect(card).toHaveCount(0);
    expect((await frame.config()).timezone).toBe("UTC0");

    await page.reload();
    await expect(uploadCard(page)).toBeVisible();
    // The settings have been read before "not asked" means anything
    await page.waitForLoadState("networkidle");
    await expect(card).toHaveCount(0);
  });

  test("is not asked of a frame that already has a zone", async ({ page, frame }) => {
    await frame.patchConfig({ timezone: "CET-1CEST,M3.5.0,M10.5.0/3" });
    await openApp(page);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("region", { name: "Set the frame's time zone" })).toHaveCount(0);
  });
});
