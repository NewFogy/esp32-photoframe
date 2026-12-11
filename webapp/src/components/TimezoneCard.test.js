// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TimezoneCard from "./TimezoneCard.vue";
import { useSettingsStore } from "../stores";
import { fakeFetch, jsonResponse } from "../test/fakeFetch.js";
import { mountApp, flushPromises } from "../test/mount.js";
// The settings a frame reports (what the mock frame answers)
import frameConfig from "../test/frameConfig.json";

function browserIn(zone) {
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => ({
    resolvedOptions: () => ({ timeZone: zone }),
  }));
}

// The frame as it comes out of the box: UTC, settings loaded
async function mounted({ timezone = "UTC0", routes = {}, load = true } = {}) {
  const fetch = fakeFetch({
    "GET /api/config": { ...frameConfig, timezone },
    "PATCH /api/config": { status: "success" },
    ...routes,
  });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(TimezoneCard);
  const settings = useSettingsStore();
  if (load) await settings.loadDeviceSettings();
  await flushPromises();
  return { wrapper, settings, fetch };
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("time zone card", () => {
  it("asks a brand-new frame, naming where the phone is", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper } = await mounted();
    expect(wrapper.find(".timezone-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("Is the frame in Tokyo?");
    expect(wrapper.text()).toContain("One tap sets it to this phone's time zone");
  });

  it("names a city, not a region path with underscores", async () => {
    browserIn("America/Los_Angeles");
    const { wrapper } = await mounted();
    expect(wrapper.text()).toContain("Is the frame in Los Angeles?");
  });

  it("does not ask when the phone is on GMT, which is the frame's UTC clock", async () => {
    browserIn("Africa/Abidjan");
    const { wrapper } = await mounted();
    expect(wrapper.find(".timezone-card").exists()).toBe(false);
  });

  it("saves only the zone, not a draft left in the settings by the settings page", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper, settings, fetch } = await mounted();
    settings.deviceSettings.wifiPassword = "half-typed";
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "Yes, set it")
      .trigger("click");
    await flushPromises();
    expect(fetch.to("PATCH /api/config")[0].body).toEqual({ timezone: "JST-9" });
  });

  it("says nothing before the frame's settings have loaded", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper } = await mounted({ load: false });
    expect(wrapper.find(".timezone-card").exists()).toBe(false);
  });

  it("says nothing once the frame has a time zone", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper } = await mounted({ timezone: "JST-9" });
    expect(wrapper.find(".timezone-card").exists()).toBe(false);
  });

  it("says nothing when the phone is on UTC too, or in a zone the frame does not know", async () => {
    browserIn("Etc/UTC");
    expect((await mounted()).wrapper.find(".timezone-card").exists()).toBe(false);
    browserIn("Mars/Olympus_Mons");
    expect((await mounted()).wrapper.find(".timezone-card").exists()).toBe(false);
  });

  it("sets the phone's zone with one tap, and is gone afterwards", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper, fetch, settings } = await mounted();
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "Yes, set it")
      .trigger("click");
    await flushPromises();
    expect(fetch.to("PATCH /api/config")).toHaveLength(1);
    expect(fetch.to("PATCH /api/config")[0].body).toEqual({ timezone: "JST-9" });
    expect(settings.savedTimezone).toBe("JST-9");
    expect(wrapper.find(".timezone-card").exists()).toBe(false);
  });

  it("keeps asking, and says why, when the frame does not take it", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper, settings } = await mounted({
      routes: { "PATCH /api/config": jsonResponse({ status: "error", message: "Busy" }) },
    });
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "Yes, set it")
      .trigger("click");
    await flushPromises();
    expect(wrapper.find(".timezone-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("Busy");
    expect(settings.deviceSettings.timezone).toBe("UTC0"); // not left half-changed
  });

  it("is not asked again after No thanks", async () => {
    browserIn("Asia/Tokyo");
    const { wrapper, fetch } = await mounted();
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "No thanks")
      .trigger("click");
    expect(wrapper.find(".timezone-card").exists()).toBe(false);
    expect(fetch.to("PATCH /api/config")).toHaveLength(0);
    const again = await mounted();
    expect(again.wrapper.find(".timezone-card").exists()).toBe(false);
  });
});
