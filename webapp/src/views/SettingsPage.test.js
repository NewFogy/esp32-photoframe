// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage.vue";
import { fakeFetch } from "../test/fakeFetch.js";
import { mountApp } from "../test/mount.js";

const INFO = {
  sdcard_inserted: true,
  display_type: "spectra6",
  wakeup_key_name: "Green Button",
  project_name: "esp32-photoframe",
  version: "v2.21.0",
};

// The cards have their own tests; here only the page around them
const stubs = {
  AppHeader: true,
  SettingsPanel: true,
  OtaUpdate: true,
  // Stubbed so that their absence from this page can be seen
  ImageUpload: true,
  AlbumGallery: { template: "<div class='album-gallery' />" },
  // No router here
  RouterLink: { props: ["to"], template: '<a :href="to"><slot /></a>' },
};

function frame(extra = {}) {
  const fetch = fakeFetch({
    "GET /api/system-info": INFO,
    "GET /api/battery": { battery_connected: true, battery_level: 50 },
    "GET /api/settings/processing": {},
    "GET /api/config": {},
    "GET /api/settings/palette": {},
    "POST /api/keep_alive": { status: "ok" },
    ...extra,
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function mounted() {
  const wrapper = mountApp(SettingsPage, { global: { stubs }, attachTo: document.body });
  await vi.advanceTimersByTimeAsync(0);
  return wrapper;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SettingsPage", () => {
  it("has the settings and the firmware card, and a way back to the photos", async () => {
    frame();
    const wrapper = await mounted();
    expect(wrapper.find("settings-panel-stub").exists()).toBe(true);
    expect(wrapper.find("ota-update-stub").exists()).toBe(true);
    expect(wrapper.find(".back-to-photos").text()).toContain("Back to photos");
  });

  it("has no photo upload or gallery", async () => {
    frame();
    const wrapper = await mounted();
    expect(wrapper.find("image-upload-stub").exists()).toBe(false);
    expect(wrapper.find(".album-gallery").exists()).toBe(false);
  });

  it("loads what the settings need, and does not watch for a sync", async () => {
    const fetch = frame();
    await mounted();
    const paths = fetch.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toEqual(
      expect.arrayContaining([
        "GET /api/system-info",
        "GET /api/config",
        "GET /api/settings/processing",
        "GET /api/settings/palette",
      ])
    );
    expect(paths).not.toContain("GET /api/sync");
    expect(paths).not.toContain("GET /api/albums");
  });

  it("asks again for the settings that did not load, until they do", async () => {
    let configUp = false;
    const fetch = frame({
      "GET /api/config": () => (configUp ? {} : new TypeError("Failed to fetch")),
    });
    await mounted();
    const before = fetch.to("GET /api/config").length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch.to("GET /api/config").length).toBeGreaterThan(before);
    configUp = true;
    await vi.advanceTimersByTimeAsync(5000);
    const settled = fetch.to("GET /api/config").length;
    await vi.advanceTimersByTimeAsync(20000);
    expect(fetch.to("GET /api/config").length).toBe(settled);
  });

  it("starts no timers if it is left before its first loads are done, and stops them when left", async () => {
    const fetch = frame();
    const wrapper = mountApp(SettingsPage, { global: { stubs }, attachTo: document.body });
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetch.to("GET /api/battery").length).toBeLessThanOrEqual(1);

    const second = await mounted();
    second.unmount();
    const calls = fetch.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetch.calls.length).toBe(calls);
  });
});
