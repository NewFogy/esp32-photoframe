// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { VApp } from "vuetify/components";
import AppHeader from "./AppHeader.vue";
import { useAppStore, useSettingsStore, useSyncStore } from "../stores";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import { flushPromises, mountApp } from "../test/mount.js";

// v-app-bar needs a v-app around it
const InApp = defineComponent({ render: () => h(VApp, () => h(AppHeader)) });

function mounted(battery) {
  const fetch = fakeFetch({ "POST /api/rotate": { status: "success" } });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(InApp);
  if (battery) Object.assign(useAppStore().battery, battery);
  return { wrapper, fetch };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AppHeader", () => {
  it.each([
    [{ connected: true, level: 15 }, "15%", "bg-error"],
    [{ connected: true, level: 35 }, "35%", "bg-warning"],
    [{ connected: true, level: 80 }, "80%", "bg-success"],
    [{ connected: false, level: 0 }, "No Battery", "bg-grey-darken-1"],
  ])("battery %j reads %s in %s", async (battery, text, color) => {
    const { wrapper } = mounted(battery);
    await flushPromises();
    const chip = wrapper.find(".v-chip");
    expect(chip.text()).toContain(text);
    expect(chip.classes()).toContain(color);
  });

  it("says when the battery is charging", async () => {
    const { wrapper } = mounted({ connected: true, level: 60, charging: true });
    await flushPromises();
    expect(wrapper.find(".v-chip").text()).toMatch(/60%\s*Charging/);
  });

  describe("the refresh countdown", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function withWait(wait) {
      const { wrapper } = mounted();
      useAppStore().systemInfo.refresh_wait_sec = wait;
      return wrapper;
    }

    it("counts the panel's wait down once the frame reports it", async () => {
      const wrapper = withWait(125);
      await flushPromises();
      expect(wrapper.find(".refresh-chip").text()).toContain("2:05");
      await vi.advanceTimersByTimeAsync(5000);
      expect(wrapper.find(".refresh-chip").text()).toContain("2:00");
    });

    it("is not shown when the panel may change at once", async () => {
      const wrapper = withWait(0);
      await flushPromises();
      expect(wrapper.find(".refresh-chip").exists()).toBe(false);
    });

    it("steps aside while the sync banner counts the same wait", async () => {
      const wrapper = withWait(125);
      useSyncStore().state = { ending: true };
      await flushPromises();
      expect(wrapper.find(".refresh-chip").exists()).toBe(false);
    });
  });

  it.each([
    ["Living Room", "Living Room"],
    ["   ", "ESP32 PhotoFrame"],
  ])("device name %j titles the page %j", async (name, title) => {
    const { wrapper } = mounted();
    useSettingsStore().deviceSettings.deviceName = name;
    await flushPromises();
    expect(document.title).toBe(title);
    expect(wrapper.find(".v-app-bar-title").text()).toBe(title);
  });

  it("rotate asks the frame for the next picture", async () => {
    const { wrapper, fetch } = mounted();
    await wrapper.find('button[title="Rotate to next image"]').trigger("click");
    await flushPromises();
    expect(fetch.to("POST /api/rotate")).toHaveLength(1);
  });

  it("says why the picture did not change when the frame refuses (the panel was just refreshed)", async () => {
    const fetch = fakeFetch({
      "POST /api/rotate": textResponse(
        "The panel was refreshed a moment ago. Try again in 90 seconds.",
        429,
        "text/plain"
      ),
    });
    vi.stubGlobal("fetch", fetch);
    const wrapper = mountApp(InApp, { attachTo: document.body });
    await wrapper.find('button[title="Rotate to next image"]').trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("Try again in 90 seconds");
    wrapper.unmount();
  });

  it("says nothing when the picture changed", async () => {
    const { wrapper } = mounted();
    await wrapper.find('button[title="Rotate to next image"]').trigger("click");
    await flushPromises();
    expect(useAppStore().rotateMessage).toBe("");
  });
});
