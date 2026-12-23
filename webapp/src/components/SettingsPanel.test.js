// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPanel from "./SettingsPanel.vue";
import { useAppStore, useSettingsStore } from "../stores";
import { fakeFetch, jsonResponse, textResponse } from "../test/fakeFetch.js";
import { flushPromises, mountApp } from "../test/mount.js";
import { wideEdit } from "../utils/uiPrefs";

// Re-dithering a photo is the frame's side of the trip: here the prepare and
// the upload only need to happen, and to be seen
vi.mock("../utils/photoPipeline.js", async (importOriginal) => ({
  ...(await importOriginal()),
  preparePhoto: vi.fn(),
  uploadPrepared: vi.fn(),
}));
const pipeline = await import("../utils/photoPipeline.js");

async function mounted(routes = {}) {
  const fetch = fakeFetch({
    "GET /api/time": { time: "2026-12-02 09:59:58", timestamp: 1796205598, timezone: "UTC0" },
    ...routes,
  });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(SettingsPanel);
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  else await flushPromises();
  return { wrapper, fetch, setup: wrapper.vm.$.setupState };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SettingsPanel device clock", () => {
  it("shows the frame's wall clock and ticks it forward", async () => {
    const { setup } = await mounted();
    expect(setup.deviceTime).toBe("2026-12-02 09:59:58");
    await vi.advanceTimersByTimeAsync(1000);
    expect(setup.deviceTime).toBe("2026-12-02 09:59:59");
  });

  it("asks the frame again when the hour rolls over (DST may have moved it)", async () => {
    const { fetch } = await mounted();
    expect(fetch.to("GET /api/time")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch.to("GET /api/time")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetch.to("GET /api/time")).toHaveLength(2);
  });

  it("falls back to the timestamp when the wall clock cannot be read", async () => {
    const { setup } = await mounted({
      "GET /api/time": { time: "garbage", timestamp: 1796205598 },
    });
    expect(setup.deviceTime).toBe(
      new Date(1796205598 * 1000).toISOString().slice(0, 19).replace("T", " ")
    );
  });

  it("an NTP sync shows the synced time, a failed one leaves the clock alone", async () => {
    const { setup } = await mounted({
      "POST /api/time/sync": { status: "success", time: "2030-01-01 00:00:00", timestamp: 1 },
    });
    await setup.syncTime();
    expect(setup.deviceTime).toBe("2030-01-01 00:00:00");

    const failed = await mounted({
      "POST /api/time/sync": { status: "error", message: "Failed to trigger NTP sync" },
    });
    await failed.setup.syncTime();
    expect(failed.setup.deviceTime).toBe("2026-12-02 09:59:58");
  });
});

describe("SettingsPanel save gate", () => {
  it.each([
    [{ rotateCron: ["61 * *"] }, "Fix the rotation schedule first"],
    [{ rotateCron: [] }, "Fix the rotation schedule first"],
    [{ rotateCron: Array(8).fill("0 * *") }, "Fix the rotation schedule first"],
    [{ timezone: "" }, "Fix the time zone rule first"],
    [{ rotateCron: ["0 */12 *"] }, ""],
  ])("%j blocks saving with %j", async (patch, blocker) => {
    const { setup } = await mounted();
    useSettingsStore().deviceSettingsLoaded = true;
    useSettingsStore().processingLoaded = true;
    Object.assign(useSettingsStore().deviceSettings, patch);
    await vi.advanceTimersByTimeAsync(0);
    expect(setup.saveBlocker).toMatch(blocker ? new RegExp(`^${blocker}`) : /^$/);
  });

  // With nothing read from the frame, every field would look changed and be
  // sent, blanking the Wi-Fi network, the access token and the API keys
  it("blocks saving when the frame's settings failed to load", async () => {
    const { setup } = await mounted({ "GET /api/config": textResponse("busy", 503) });
    const store = useSettingsStore();
    await store.loadDeviceSettings();
    expect(store.deviceSettingsLoaded).toBe(false);
    expect(setup.saveBlocker).toMatch(/^The frame's settings have not loaded/);
  });

  it("blocks saving when the frame answers with a web page instead of settings", async () => {
    const { setup } = await mounted({ "GET /api/config": textResponse("<html></html>", 200) });
    const store = useSettingsStore();
    await store.loadDeviceSettings();
    expect(store.deviceSettingsLoaded).toBe(false);
    expect(setup.saveBlocker).toMatch(/^The frame's settings have not loaded/);
  });

  it("stops blocking once the settings have loaded", async () => {
    const { setup } = await mounted({
      "GET /api/config": { device_name: "Hall Way", timezone: "UTC0", rotate_cron: ["0 */12 *"] },
      "GET /api/settings/processing": { exposure: 1 },
    });
    const store = useSettingsStore();
    await store.loadDeviceSettings();
    // The processing settings are still missing: saving would send them all
    expect(setup.saveBlocker).toMatch(/^The frame's settings have not loaded/);
    await store.loadSettings();
    expect(store.deviceSettingsLoaded).toBe(true);
    expect(store.processingLoaded).toBe(true);
    expect(setup.saveBlocker).toBe("");
  });
});

describe("SettingsPanel trust certificate", () => {
  it.each([
    [{ status: "success", ca_cert_set: true }, true, "Certificate pinned."],
    [{ status: "success", ca_cert_set: false }, true, "Verified by a public CA; no pin needed."],
    [
      jsonResponse({ status: "error", message: "Image URL is not an HTTPS URL" }, 400),
      false,
      "Image URL is not an HTTPS URL",
    ],
  ])("reports %j", async (answer, ok, text) => {
    const { setup } = await mounted({ "POST /api/trust-certificate": answer });
    const store = useSettingsStore();
    store.deviceSettings.lastFetchError = "Server certificate not trusted";
    await setup.trustCertificate();
    expect(setup.trustCertResult).toEqual({ ok, text });
    if (ok) {
      expect(store.deviceSettings.caCertSet).toBe(answer.ca_cert_set);
      expect(store.deviceSettings.lastFetchError).toBe("");
    } else {
      expect(store.deviceSettings.lastFetchError).toBe("Server certificate not trusted");
    }
  });
});

describe("SettingsPanel save", () => {
  it.each([
    [{ success: true, message: "Settings saved successfully" }, true, false],
    [{ success: true, message: "No changes to save" }, true, false],
    [{ success: false, message: "Invalid static IP address" }, false, true],
  ])("shows the store's verdict %j", async (result, success, error) => {
    const { setup } = await mounted();
    const store = useSettingsStore();
    vi.spyOn(store, "saveSettings").mockResolvedValue(true);
    vi.spyOn(store, "saveDeviceSettings").mockResolvedValue(result);
    await setup.saveSettings();
    expect([setup.saveSuccess, setup.saveError, setup.saveMessage]).toEqual([
      success,
      error,
      result.message,
    ]);
    // the verdict fades
    await vi.advanceTimersByTimeAsync(5000);
    expect(setup.saveSuccess || setup.saveError).toBe(false);
  });

  it("a refused processing save is a failure even when the config saved", async () => {
    const { setup } = await mounted();
    const store = useSettingsStore();
    vi.spyOn(store, "saveSettings").mockResolvedValue(false);
    vi.spyOn(store, "saveDeviceSettings").mockResolvedValue({ success: true, message: "ok" });
    await setup.saveSettings();
    expect(setup.saveError).toBe(true);
  });

  it.each([
    [{ success: true, message: "Factory reset successful" }, "saveSuccess"],
    [{ success: false, message: "Failed to perform factory reset" }, "saveError"],
  ])("factory reset reports %j", async (result, flag) => {
    const { setup } = await mounted();
    vi.spyOn(useSettingsStore(), "factoryReset").mockResolvedValue(result);
    setup.showFactoryResetDialog = true;
    await setup.performFactoryReset();
    expect(setup[flag]).toBe(true);
    expect(setup.saveMessage).toBe(result.message);
    expect(setup.showFactoryResetDialog).toBe(false);
  });
});

describe("SettingsPanel layout change", () => {
  // The album's photos were dithered for the layout the frame has. A save
  // that changes it leaves them stale: the page asks first, and can re-dither
  // the album from the originals the frame keeps beside each photo.
  const PHOTOS = [{ filename: "sunset.epdgz" }, { filename: "beach.png" }];

  async function mountedWithLayout() {
    const ctx = await mounted({
      "PATCH /api/config": { status: "success" },
      "GET /api/system-info": { sdcard_inserted: true },
      "GET /api/images": [],
      "GET /api/image": (req) =>
        req.query.filepath.endsWith("beach_orig.jpg")
          ? textResponse("Image not found", 404)
          : textResponse("jpg-bytes", 200, "image/jpeg"),
    });
    const settings = useSettingsStore();
    settings.deviceSettingsLoaded = true;
    settings.processingLoaded = true;
    settings.appliedOrientation = "landscape";
    settings.deviceSettings.displayOrientation = "portrait";
    const app = useAppStore();
    app.systemInfo = { ...app.systemInfo, sdcard_inserted: true };
    app.selectedAlbum = "Trip";
    app.images = PHOTOS;
    await vi.advanceTimersByTimeAsync(0);
    return { ...ctx, settings, app };
  }

  // The store's save, applying the orientation the way the real one does
  function stubSave(settings) {
    vi.spyOn(settings, "saveSettings").mockResolvedValue(true);
    vi.spyOn(settings, "saveDeviceSettings").mockImplementation(async () => {
      settings.appliedOrientation = settings.deviceSettings.displayOrientation;
      return { success: true, message: "Settings saved successfully" };
    });
  }

  beforeEach(() => {
    pipeline.preparePhoto.mockReset();
    pipeline.uploadPrepared.mockReset();
    pipeline.preparePhoto.mockImplementation(async () => ({
      rawBlob: new Blob(["epdgz"]),
      rawFilename: "photo.epdgz",
      thumbnailBlob: new Blob(["jpg"]),
      thumbFilename: "photo.jpg",
    }));
    pipeline.uploadPrepared.mockImplementation(async () => {});
  });

  it("asks before saving a layout change the album's photos would outlive", async () => {
    const { setup } = await mountedWithLayout();
    const settings = useSettingsStore();
    stubSave(settings);
    await setup.saveSettings();
    expect(setup.showReorientDialog).toBe(true);
    expect(settings.saveDeviceSettings).not.toHaveBeenCalled();
  });

  it("saves straight through when only the rotation changed", async () => {
    const { setup, settings } = await mountedWithLayout();
    settings.deviceSettings.displayOrientation = "landscape"; // what the frame has
    settings.deviceSettings.displayRotationDeg = 0; // the frame has 180
    stubSave(settings);
    await setup.saveSettings();
    expect(setup.showReorientDialog).toBe(false);
    expect(settings.saveDeviceSettings).toHaveBeenCalledTimes(1);
  });

  it("saves straight through when the album has no photos", async () => {
    const { setup, app } = await mountedWithLayout();
    app.images = [];
    const settings = useSettingsStore();
    stubSave(settings);
    await setup.saveSettings();
    expect(setup.showReorientDialog).toBe(false);
    expect(settings.saveDeviceSettings).toHaveBeenCalledTimes(1);
  });

  it("changing the layout only saves the settings and leaves the photos", async () => {
    const { setup, fetch } = await mountedWithLayout();
    const settings = useSettingsStore();
    stubSave(settings);
    await setup.saveSettings();
    await setup.confirmLayoutChange(false);
    expect(settings.saveDeviceSettings).toHaveBeenCalledTimes(1);
    expect(settings.appliedOrientation).toBe("portrait");
    expect(fetch.to("GET /api/image")).toHaveLength(0);
    expect(setup.saveSuccess).toBe(true);
  });

  it("cancelling a layout change saves nothing", async () => {
    const { setup } = await mountedWithLayout();
    const settings = useSettingsStore();
    stubSave(settings);
    await setup.saveSettings();
    setup.showReorientDialog = false; // Cancel
    expect(settings.saveDeviceSettings).not.toHaveBeenCalled();
  });

  it("re-photos re-dithers the album from the originals the frame keeps", async () => {
    const { setup, fetch } = await mountedWithLayout();
    stubSave(useSettingsStore());
    await setup.saveSettings();
    await setup.confirmLayoutChange(true);

    // every photo's original is fetched, and the photo goes back under its name
    expect(fetch.to("GET /api/image").map((c) => c.query.filepath)).toEqual([
      "Trip/sunset_orig.jpg",
      "Trip/beach_orig.jpg",
    ]);
    // beach has no stored original: it is skipped, sunset is re-processed
    expect(pipeline.preparePhoto).toHaveBeenCalledTimes(1);
    expect(pipeline.preparePhoto.mock.calls[0][2].baseName).toBe("sunset");
    expect(pipeline.uploadPrepared).toHaveBeenCalledTimes(1);
    expect(pipeline.uploadPrepared.mock.calls[0][1]).toBe("Trip");
    expect(pipeline.uploadPrepared.mock.calls[0][4].name).toBe("sunset_orig.jpg");
    // the summary counts both, and the gallery shows the photos again
    expect(setup.reorientState.summary).toMatchObject({ total: 2, reprocessed: 1, skipped: 1 });
    expect(fetch.to("GET /api/images")[0].query).toEqual({ album: "Trip" });
  });

  it("shows the photo it is on while the album is re-processed", async () => {
    vi.useRealTimers();
    // the first photo's original is held up, so the page can be seen mid-batch
    let release;
    let calls = 0;
    const { setup } = await mounted({
      "PATCH /api/config": { status: "success" },
      "GET /api/image": () => {
        calls += 1;
        if (calls === 1) {
          return new Promise((resolve) => {
            release = () => resolve(textResponse("jpg-bytes", 200, "image/jpeg"));
          });
        }
        return Promise.resolve(textResponse("jpg-bytes", 200, "image/jpeg"));
      },
      "GET /api/images": [],
    });
    const settings = useSettingsStore();
    settings.deviceSettingsLoaded = true;
    settings.processingLoaded = true;
    settings.appliedOrientation = "landscape";
    settings.deviceSettings.displayOrientation = "portrait";
    const app = useAppStore();
    app.selectedAlbum = "Trip";
    app.images = PHOTOS;
    stubSave(settings);
    await flushPromises();

    await setup.saveSettings();
    const saving = setup.confirmLayoutChange(true);
    await vi.waitFor(() => {
      expect(setup.reorientState).toMatchObject({ done: 1, total: 2 });
      expect(release).toBeTypeOf("function");
    });
    release();
    await saving;
    expect(setup.reorientState.summary).toMatchObject({ reprocessed: 2, skipped: 0 });
  });
});

describe("SettingsPanel maintenance", () => {
  let downloads;
  beforeEach(() => {
    downloads = [];
    URL.createObjectURL = vi.fn((blob) => {
      downloads.push(blob);
      return "blob:download";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloads.at(-1).filename = this.download;
    });
  });

  it("exports config, processing, palette and the panel, without the WiFi password", async () => {
    const { setup } = await mounted({
      "GET /api/config": { device_name: "Hall Way", wifi_password: "x", auto_rotate: true },
      "GET /api/settings/processing": { exposure: 1 },
      "GET /api/settings/palette": { black_y: 0.01 },
      "GET /api/system-info": {
        board_name: "b",
        display_type: "gc16",
        width: 1,
        height: 2,
        version: "v",
        storage_used: 5,
      },
    });
    useSettingsStore().deviceSettings.deviceName = "Hall Way";
    await setup.exportConfig();
    const [blob] = downloads;
    expect(blob.filename).toBe("hall-way-config.json");
    expect(JSON.parse(await blob.text())).toEqual({
      config: { device_name: "Hall Way", auto_rotate: true },
      processing: { exposure: 1 },
      palette: { black_y: 0.01 },
      system_info: { board_name: "b", display_type: "gc16", width: 1, height: 2, version: "v" },
    });
  });

  it.each([
    [{ "GET /api/debug/log": new Response("log line\n") }, null],
    [{}, "No debug logs available"],
    [{ "GET /api/debug/log": new TypeError("Failed to fetch") }, "Failed to download debug logs"],
  ])("downloads the debug log or says why not", async (routes, error) => {
    const { setup } = await mounted(routes);
    await setup.downloadDebugLog();
    if (error) {
      expect(setup.saveMessage).toBe(error);
      expect(downloads).toHaveLength(0);
    } else {
      expect(downloads[0].filename).toBe("photoframe-debug.log");
      expect(await downloads[0].text()).toBe("log line\n");
    }
  });

  it.each([
    [{ status: "success" }, "Debug logs cleared"],
    [textResponse("", 500), "Failed to clear debug logs"],
  ])("clearing the log reports %j", async (answer, message) => {
    const { setup } = await mounted({ "DELETE /api/debug/log": answer });
    await setup.clearDebugLog();
    expect(setup.saveMessage).toBe(message);
  });
});

describe("SettingsPanel import", () => {
  // FileReader runs on jsdom's own clock
  beforeEach(() => vi.useRealTimers());

  async function choose(setup, content) {
    const target = { files: [new File([content], "backup.json")], value: "backup.json" };
    setup.onImportFileSelected({ target });
    expect(target.value).toBe("");
    await vi.waitFor(() => expect(setup.showImportDialog || setup.saveError).toBe(true));
  }

  it.each([
    ["{oops", "Invalid JSON file"],
    ['{"hello": 1}', "This file is not a config export (it has no settings in it)"],
  ])("refuses %s", async (content, message) => {
    const { setup } = await mounted();
    await choose(setup, content);
    expect(setup.showImportDialog).toBe(false);
    expect(setup.saveMessage).toBe(message);
  });

  it("sends each section and reloads the settings", async () => {
    const { setup, fetch } = await mounted({
      "POST /api/settings/processing": { success: true },
      "POST /api/settings/palette": { success: true },
      "PATCH /api/config": { status: "success" },
      "GET /api/config": { device_name: "Imported" },
      "GET /api/settings/processing": {},
      "GET /api/settings/palette": {},
    });
    await choose(
      setup,
      JSON.stringify({ config: { device_name: "Imported" }, processing: {}, palette: {} })
    );
    expect(setup.importFileName).toBe("backup.json");
    await setup.performImport();
    expect(
      fetch.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`)
    ).toEqual(["POST /api/settings/processing", "POST /api/settings/palette", "PATCH /api/config"]);
    expect(setup.saveMessage).toBe("Config imported successfully!");
    expect(useSettingsStore().deviceSettings.deviceName).toBe("Imported");
  });

  it.each([
    [true, false, "Exports never include the device password"],
    [false, true, "The device password was left in place"],
  ])("file auth %s vs frame auth %s explains the password", async (fileAuth, frameAuth, text) => {
    const { setup } = await mounted({
      "PATCH /api/config": { status: "success" },
      "GET /api/config": { http_auth_enabled: frameAuth },
    });
    await choose(setup, JSON.stringify({ config: { http_auth_enabled: fileAuth } }));
    await setup.performImport();
    expect(setup.saveMessage).toContain(text);
  });

  it("names more than six settings the frame did not take in short", async () => {
    const config = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`k${i}`, i]));
    const reported = Object.fromEntries(Object.keys(config).map((k) => [k, "other"]));
    const { setup } = await mounted({
      "PATCH /api/config": { status: "success" },
      "GET /api/config": reported,
    });
    await choose(setup, JSON.stringify({ config }));
    await setup.performImport();
    expect(setup.saveMessage).toContain("k0, k1, k2, k3, k4, k5 and 2 more.");
  });
});

describe("SettingsPanel Processing tab", () => {
  it("shows its controls even when wide edit was once turned on (there is no preview here)", async () => {
    wideEdit.value = true;
    try {
      const { wrapper, setup } = await mounted();
      setup.activeTab = "processing";
      useSettingsStore().activeSettingsTab = "processing";
      await vi.advanceTimersByTimeAsync(0);
      expect(wrapper.find(".processing-controls").exists()).toBe(true);
      expect(wrapper.text()).not.toContain("wide-edit mode");
    } finally {
      wideEdit.value = false;
    }
  });
});

describe("SettingsPanel firmware tab", () => {
  // The card lives in the panel now (it used to sit below it on the page), so
  // the page around it cannot see it: here it is pinned where it lives
  it("shows the firmware card only when its tab is opened", async () => {
    const fetch = fakeFetch({
      "GET /api/time": { time: "2026-12-02 09:59:58", timestamp: 1796205598, timezone: "UTC0" },
    });
    vi.stubGlobal("fetch", fetch);
    const wrapper = mountApp(SettingsPanel, { global: { stubs: { OtaUpdate: true } } });
    await vi.advanceTimersByTimeAsync(0);

    expect(wrapper.find("ota-update-stub").exists()).toBe(false);
    useSettingsStore().activeSettingsTab = "firmware";
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find("ota-update-stub").exists()).toBe(true);
  });
});

describe("SettingsPanel schedule", () => {
  async function withSchedule(rules) {
    const ctx = await mounted();
    const store = useSettingsStore();
    store.deviceSettings.rotateCron = rules;
    store.deviceSettingsLoaded = true;
    useSettingsStore().activeSettingsTab = "autoRotate";
    await vi.advanceTimersByTimeAsync(0);
    return ctx;
  }

  it("names its master switch after the feature the tab offers", async () => {
    const { wrapper } = await withSchedule(["0 8 * * *"]);
    const named = wrapper.findAll(".v-switch").some((s) => s.text().includes("Auto Rotate"));
    expect(named).toBe(true);
    expect(wrapper.text()).not.toContain("Change the picture on a schedule");
  });

  it("offers the plain choices first, with the detailed editor folded away", async () => {
    const { wrapper } = await withSchedule(["0 */12 *"]);
    expect(wrapper.find(".simple-schedule").exists()).toBe(true);
    expect(wrapper.find(".schedule-options").text()).toContain("More schedule options");
    expect(wrapper.find(".schedule-options .v-expansion-panel--active").exists()).toBe(false);
  });

  it("opens the detailed editor by itself for a schedule the choices cannot say", async () => {
    const { wrapper } = await withSchedule(["*/30 8-22 1-5"]);
    expect(wrapper.find(".schedule-options .v-expansion-panel--active").exists()).toBe(true);
    expect(wrapper.find(".simple-schedule").text()).toContain("more detailed");
  });
});
