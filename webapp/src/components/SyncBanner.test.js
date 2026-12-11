// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SyncBanner from "./SyncBanner.vue";
import { useSyncStore } from "../stores";
import { fakeFetch, jsonResponse, textResponse } from "../test/fakeFetch.js";
import { flushPromises, mountApp } from "../test/mount.js";

const SYNC = {
  active: true,
  ending: false,
  done: false,
  address_shown: true,
  can_end: true,
  blocked: "ok",
  photos_added: 0,
  refresh_in: 0,
};

async function mounted(sync = SYNC, routes = {}) {
  const fetch = fakeFetch({ "GET /api/sync": sync, ...routes });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(SyncBanner);
  // The page around the banner (MainApp) polls the state
  useSyncStore().startPolling();
  await vi.advanceTimersByTimeAsync(0);
  await flushPromises();
  return { wrapper, fetch };
}

const endButton = (wrapper) => wrapper.findAll("button").find((b) => b.text() === "End Sync");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  useSyncStore().stopPolling();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SyncBanner", () => {
  it("shows nothing when no sync is running", async () => {
    const { wrapper } = await mounted({ ...SYNC, active: false });
    expect(wrapper.find(".sync-banner").exists()).toBe(false);
  });

  it("shows nothing on a frame without sync", async () => {
    const { wrapper } = await mounted(undefined, {
      "GET /api/sync": textResponse("This URI does not exist", 404),
    });
    expect(wrapper.find(".sync-banner").exists()).toBe(false);
  });

  it("invites photos and offers End Sync", async () => {
    const { wrapper } = await mounted();
    expect(wrapper.text()).toContain("Add your photos below, then tap End Sync.");
    expect(wrapper.text()).toContain("at least 3 minutes");
    expect(endButton(wrapper).attributes("disabled")).toBeUndefined();
  });

  it("leaves out the screen note when no address was drawn", async () => {
    const { wrapper } = await mounted({ ...SYNC, address_shown: false });
    expect(wrapper.text()).not.toContain("shows the frame's address");
  });

  it("counts the photos added", async () => {
    expect((await mounted({ ...SYNC, photos_added: 1 })).wrapper.text()).toContain("1 photo added");
    expect((await mounted({ ...SYNC, photos_added: 4 })).wrapper.text()).toContain(
      "4 photos added"
    );
  });

  it("holds End Sync back, and says why, while a photo is being saved", async () => {
    const { wrapper } = await mounted({ ...SYNC, can_end: false, blocked: "uploading" });
    expect(endButton(wrapper).attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("A photo is still being saved.");
  });

  it("holds End Sync back while this page is still preparing photos", async () => {
    const { wrapper } = await mounted();
    useSyncStore().setQueueBusy(true);
    await flushPromises();
    expect(endButton(wrapper).attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("Photos are still being prepared or sent.");
  });

  it("ends the sync when End Sync is tapped", async () => {
    const { wrapper, fetch } = await mounted(SYNC, {
      "POST /api/sync/end": { status: "ending", refresh_in: 120 },
    });
    await endButton(wrapper).trigger("click");
    await flushPromises();
    expect(fetch.to("POST /api/sync/end")).toHaveLength(1);
  });

  it("shows the frame's reason when ending is refused", async () => {
    const { wrapper } = await mounted(SYNC, {
      "POST /api/sync/end": jsonResponse(
        { status: "error", message: "A photo is still being saved." },
        409
      ),
    });
    await endButton(wrapper).trigger("click");
    await flushPromises();
    // (the banner itself is role=alert too: look at the message)
    expect(wrapper.find(".text-error").text()).toBe("A photo is still being saved.");
  });

  it("counts down to the screen change while ending, and offers no button", async () => {
    const { wrapper } = await mounted({
      ...SYNC,
      ending: true,
      can_end: false,
      refresh_in: 161,
    });
    expect(wrapper.text()).toContain("Ending sync");
    expect(wrapper.text()).toContain("The screen changes in 2:41");
    expect(endButton(wrapper)).toBeUndefined();
  });

  it("pads the seconds of the countdown", async () => {
    const { wrapper } = await mounted({ ...SYNC, ending: true, can_end: false, refresh_in: 65 });
    expect(wrapper.text()).toContain("1:05");
  });

  it("says the screen is being put back when there is nothing left to wait for", async () => {
    const { wrapper } = await mounted({ ...SYNC, ending: true, can_end: false, refresh_in: 0 });
    expect(wrapper.text()).toContain("Putting a picture back on the screen.");
  });

  it("says when it is over and the frame stays awake on USB power", async () => {
    const { wrapper } = await mounted({ ...SYNC, ending: true, done: true, sleeping: false });
    expect(wrapper.text()).toContain("Done");
    expect(wrapper.text()).toContain("The frame stays awake.");
    expect(wrapper.text()).not.toContain("going to sleep");
  });

  it("says when it is over and the frame sleeps", async () => {
    const { wrapper } = await mounted({
      ...SYNC,
      ending: true,
      done: true,
      sleeping: true,
    });
    expect(wrapper.text()).toContain("Done");
    expect(wrapper.text()).toContain("going to sleep");
  });
});
