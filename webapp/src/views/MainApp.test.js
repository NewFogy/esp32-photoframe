// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MainApp from "./MainApp.vue";
import { getPreset } from "@aitjcize/epaper-image-convert";
import { useSettingsStore } from "../stores";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import { mountApp } from "../test/mount.js";

const INFO = {
  sdcard_inserted: true,
  has_sdcard: true,
  has_flash_storage: false,
  display_type: "spectra6",
  wakeup_key_name: "Green Button",
  project_name: "esp32-photoframe",
  version: "v2.21.0",
};

// The cards have their own tests; here only the page around them
const stubs = {
  AppHeader: true,
  AlbumGallery: { template: "<div class='album-gallery' />" },
  ImageUpload: true,
  SettingsPanel: true,
  OtaUpdate: true,
};

function frame(info = INFO, extra = {}) {
  let awake = true;
  const fetch = fakeFetch({
    "GET /api/system-info": info,
    "GET /api/battery": { battery_connected: true, battery_level: 50 },
    "GET /api/albums": [{ name: "Default", enabled: true }],
    "GET /api/images": [],
    "GET /api/settings/processing": {},
    "GET /api/config": {},
    "GET /api/settings/palette": {},
    "POST /api/keep_alive": () => (awake ? { status: "ok" } : new TypeError("Failed to fetch")),
    ...extra,
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, sleep: () => (awake = false), wake: () => (awake = true) };
}

async function mounted() {
  const wrapper = mountApp(MainApp, { global: { stubs }, attachTo: document.body });
  await vi.advanceTimersByTimeAsync(0);
  return wrapper;
}

// An open overlay (a closed one can linger in jsdom, which never ends transitions)
const asleepDialog = () =>
  [...document.querySelectorAll(".v-overlay--active")].some((o) =>
    o.textContent.includes("Device is asleep")
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("MainApp", () => {
  it("loads system info first, then the rest, then the Default album", async () => {
    const { fetch } = frame();
    await mounted();
    const paths = fetch.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths[0]).toBe("GET /api/system-info");
    expect(paths).toEqual(
      expect.arrayContaining(["GET /api/albums", "GET /api/config", "GET /api/settings/palette"])
    );
    expect(fetch.to("GET /api/images")[0].query).toEqual({ album: "Default" });
  });

  it("watches for a sync started on the frame, after the first loads, and stops on leaving", async () => {
    const { fetch } = frame(INFO, {
      "GET /api/sync": {
        active: true,
        ending: false,
        done: false,
        address_shown: false,
        can_end: true,
        blocked: "ok",
        photos_added: 0,
        refresh_in: 0,
      },
    });
    const wrapper = await mounted();
    const paths = fetch.calls.map((c) => c.path);
    expect(paths.indexOf("/api/sync")).toBeGreaterThan(paths.indexOf("/api/system-info"));
    expect(wrapper.find(".sync-banner").exists()).toBe(true);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch.to("GET /api/sync").length).toBeGreaterThanOrEqual(2);

    wrapper.unmount();
    fetch.reset();
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetch.to("GET /api/sync")).toHaveLength(0);
  });

  it("keeps asking for the frame's details until they load, then loads the albums", async () => {
    let busy = true;
    const { fetch } = frame(INFO, {
      "GET /api/system-info": () => (busy ? textResponse("busy", 503) : INFO),
    });
    const wrapper = await mounted();
    expect(fetch.to("GET /api/system-info")).toHaveLength(1);
    expect(wrapper.find(".album-gallery").exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch.to("GET /api/system-info")).toHaveLength(2); // still busy

    busy = false;
    fetch.reset();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch.to("GET /api/system-info")).toHaveLength(1);
    expect(fetch.to("GET /api/albums").length).toBeGreaterThanOrEqual(1);
    expect(wrapper.find(".album-gallery").exists()).toBe(true);

    // Loaded: it stops asking
    fetch.reset();
    await vi.advanceTimersByTimeAsync(20000);
    expect(fetch.to("GET /api/system-info")).toHaveLength(0);
  });

  it("shows the footer from the frame's info", async () => {
    frame();
    const wrapper = await mounted();
    expect(wrapper.find("footer").text()).toBe("esp32-photoframe v2.21.0");
  });

  it("asks for an SD card when the slot is empty and hides the gallery", async () => {
    frame({ ...INFO, sdcard_inserted: false });
    const wrapper = await mounted();
    expect(wrapper.text()).toContain("SD Card Not Detected");
    expect(wrapper.find(".album-gallery").exists()).toBe(false);
  });

  // The frame reports its own defaults (the grayscale preset on a grayscale
  // panel); the UI shows what the frame has and changes nothing itself
  it.each([
    ["the grayscale preset", "grayscale"],
    ["balanced", "balanced"],
  ])("a grayscale frame reporting %s shows it", async (_label, preset) => {
    // eslint-disable-next-line no-unused-vars
    const { name, title, description, ...params } = getPreset(preset);
    frame({ ...INFO, display_type: "gc16" }, { "GET /api/settings/processing": params });
    await mounted();
    expect(useSettingsStore().preset).toBe(preset);
  });

  it("pings every 30 s and refreshes the battery", async () => {
    const { fetch } = frame();
    await mounted();
    expect(fetch.to("POST /api/keep_alive")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch.to("POST /api/keep_alive")).toHaveLength(2);
    expect(fetch.to("GET /api/battery")).toHaveLength(2);
  });

  it("names the wake button when the frame stops answering, and clears once it is back", async () => {
    const f = frame();
    await mounted();
    expect(asleepDialog()).toBe(false);

    f.sleep();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asleepDialog()).toBe(true);
    expect(document.body.textContent).toContain("Press the Green Button");

    // while asleep it retries every 5 s
    const before = f.fetch.to("POST /api/keep_alive").length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.fetch.to("POST /api/keep_alive").length).toBe(before + 2);

    f.wake();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asleepDialog()).toBe(false);
  });

  it("stops pinging while the tab is hidden and pings again on return", async () => {
    const { fetch } = frame();
    await mounted();
    const visibility = vi.spyOn(document, "visibilityState", "get");

    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch.to("POST /api/keep_alive")).toHaveLength(1);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/keep_alive")).toHaveLength(2);
  });

  it("looks at the sync state at once when the tab comes back", async () => {
    const { fetch } = frame(INFO, { "GET /api/sync": { active: false } });
    await mounted();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    fetch.reset();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("GET /api/sync")).toHaveLength(1);
  });

  it("asks again for the settings that did not load, until they do", async () => {
    let ready = false;
    const { fetch } = frame(INFO, {
      "GET /api/config": () => (ready ? { device_name: "Hall" } : textResponse("busy", 503)),
      "GET /api/settings/processing": () => (ready ? { exposure: 1 } : textResponse("busy", 503)),
    });
    await mounted();
    const settings = useSettingsStore();
    expect(settings.deviceSettingsLoaded).toBe(false);
    expect(settings.processingLoaded).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch.to("GET /api/config")).toHaveLength(2);
    expect(settings.deviceSettingsLoaded).toBe(false);

    ready = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(settings.deviceSettingsLoaded).toBe(true);
    expect(settings.processingLoaded).toBe(true);

    fetch.reset();
    await vi.advanceTimersByTimeAsync(20000);
    expect(fetch.to("GET /api/config")).toHaveLength(0); // loaded: it stops asking
  });

  it("starts no timers if it is left before its first loads are done", async () => {
    let answer;
    const { fetch } = frame(INFO, {
      "GET /api/system-info": () => new Promise((resolve) => (answer = resolve)),
    });
    const wrapper = mountApp(MainApp, { global: { stubs }, attachTo: document.body });
    await vi.advanceTimersByTimeAsync(0);
    wrapper.unmount(); // the frame has not answered yet
    answer(new Response(JSON.stringify(INFO), { headers: { "content-type": "application/json" } }));
    await vi.advanceTimersByTimeAsync(0);

    fetch.reset();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch.to("GET /api/sync")).toHaveLength(0);
    expect(fetch.to("GET /api/battery")).toHaveLength(0);
    expect(fetch.to("GET /api/config")).toHaveLength(0);
  });

  it("stops refreshing the battery when it is left", async () => {
    const { fetch } = frame();
    const wrapper = await mounted();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch.to("GET /api/battery").length).toBeGreaterThanOrEqual(2);
    wrapper.unmount();
    fetch.reset();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(fetch.to("GET /api/battery")).toHaveLength(0);
  });

  describe("layout", () => {
    // Vuetify reads the screen width once and then follows resize events
    async function setWidth(width) {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
      await vi.advanceTimersByTimeAsync(500);
    }

    afterEach(async () => {
      await setWidth(1024);
    });

    const order = (wrapper, ...selectors) =>
      selectors
        .map((sel) => wrapper.html().indexOf(sel))
        .every((pos, i, all) => pos >= 0 && (i === 0 || pos > all[i - 1]));

    it("puts adding photos first, then the albums, then the settings", async () => {
      frame();
      const wrapper = await mounted();
      expect(order(wrapper, "image-upload-stub", "album-gallery", "settings-panel-stub")).toBe(
        true
      );
    });

    it("shows the settings and the firmware card on a wide screen, with no button to hide them", async () => {
      frame();
      await setWidth(1280);
      const wrapper = await mounted();
      expect(wrapper.find("settings-panel-stub").exists()).toBe(true);
      expect(wrapper.find("ota-update-stub").exists()).toBe(true);
      expect(wrapper.find(".settings-toggle").exists()).toBe(false);
    });

    it("keeps the settings behind a button on a phone, and opens and closes them", async () => {
      frame();
      await setWidth(390);
      const wrapper = await mounted();
      expect(wrapper.find("settings-panel-stub").exists()).toBe(false);
      expect(wrapper.find("ota-update-stub").exists()).toBe(false);

      const toggle = wrapper.find(".settings-toggle");
      expect(toggle.text()).toBe("Settings and firmware");
      expect(toggle.attributes("aria-expanded")).toBe("false");
      await toggle.trigger("click");
      expect(wrapper.find("settings-panel-stub").exists()).toBe(true);
      expect(wrapper.find("ota-update-stub").exists()).toBe(true);
      expect(wrapper.find(".settings-toggle").text()).toBe("Hide settings");
      expect(wrapper.find(".settings-toggle").attributes("aria-expanded")).toBe("true");

      await wrapper.find(".settings-toggle").trigger("click");
      expect(wrapper.find("settings-panel-stub").exists()).toBe(false);
    });

    it("keeps adding photos and the albums in view on a phone", async () => {
      frame();
      await setWidth(390);
      const wrapper = await mounted();
      expect(wrapper.find("image-upload-stub").exists()).toBe(true);
      expect(wrapper.find(".album-gallery").exists()).toBe(true);
    });
  });
});
