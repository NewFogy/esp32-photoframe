// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FrameShell from "./FrameShell.vue";
import { useSyncStore } from "../stores";
import { fakeFetch } from "../test/fakeFetch.js";
import { mountApp } from "../test/mount.js";

const stubs = { AppHeader: true };

function frame() {
  let awake = true;
  const fetch = fakeFetch({
    "POST /api/keep_alive": () => (awake ? { status: "ok" } : new TypeError("Failed to fetch")),
  });
  vi.stubGlobal("fetch", fetch);
  return { sleep: () => (awake = false), wake: () => (awake = true), fetch };
}

async function mounted() {
  const wrapper = mountApp(FrameShell, {
    global: { stubs },
    slots: { default: "<p class='page'>the page</p>", "footer-links": "<a class='link'>x</a>" },
    attachTo: document.body,
  });
  await vi.advanceTimersByTimeAsync(0);
  return wrapper;
}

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

describe("FrameShell", () => {
  it("holds the page, and the page's footer links beside the version", async () => {
    frame();
    const wrapper = await mounted();
    expect(wrapper.find(".page").exists()).toBe(true);
    expect(wrapper.find("footer .link").exists()).toBe(true);
  });

  it("says the frame is asleep when it stops answering", async () => {
    const f = frame();
    await mounted();
    expect(asleepDialog()).toBe(false);
    f.sleep();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(asleepDialog()).toBe(true);
  });

  it("does not cover the end of a sync with that notice: the frame sleeping is expected then", async () => {
    const f = frame();
    const wrapper = await mounted();
    const sync = useSyncStore();
    sync.state = { active: true, ending: true, done: false, refresh_in: 100 };
    f.sleep();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(asleepDialog()).toBe(false);

    // Over, and the frame still silent: now it is an ordinary sleeping frame
    sync.state = { active: false, ending: false, done: false };
    await vi.advanceTimersByTimeAsync(6_000);
    expect(asleepDialog()).toBe(true);
    wrapper.unmount();
  });

  it("stops pinging when it is left", async () => {
    const f = frame();
    const wrapper = await mounted();
    wrapper.unmount();
    const calls = f.fetch.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.fetch.calls.length).toBe(calls);
  });
});
