// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SyncBanner from "./SyncBanner.vue";
import { useSyncStore, useUploadsStore } from "../stores";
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

  describe("photos ready but not saved", () => {
    const END_ROUTES = {
      "POST /api/sync/end": { status: "ending", refresh_in: 120 },
      "POST /api/sync/busy": { status: "success" },
    };
    // The dialog is teleported to the page, out of the banner's own tree
    const dialogText = () => document.body.textContent ?? "";
    const dialogButton = (text) =>
      [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

    async function withStaged(sync = SYNC) {
      const ctx = await mounted(sync, END_ROUTES);
      useUploadsStore().staged = [
        { id: 1, file: new File(["jpeg"], "a.jpg"), name: "a.jpg", album: "Default", edits: null },
      ];
      return ctx;
    }

    it("asks what to do with them, instead of ending the sync", async () => {
      const { wrapper, fetch } = await withStaged();
      await endButton(wrapper).trigger("click");
      expect(dialogText()).toContain("ready but not saved");
      expect(fetch.to("POST /api/sync/end")).toHaveLength(0);
      expect(useUploadsStore().staged).toHaveLength(1);
    });

    it("saves them and ends the sync once they are on the frame", async () => {
      const { wrapper, fetch } = await withStaged();
      await endButton(wrapper).trigger("click");
      dialogButton("Save all and continue").click();
      await flushPromises();
      expect(useUploadsStore().staged).toHaveLength(0);
      expect(fetch.to("POST /api/sync/end")).toHaveLength(1);
    });

    it("cancels them all and ends the sync", async () => {
      const { wrapper, fetch } = await withStaged();
      await endButton(wrapper).trigger("click");
      dialogButton("Cancel all photos").click();
      await flushPromises();
      expect(useUploadsStore().staged).toHaveLength(0);
      expect(fetch.to("POST /api/sync/end")).toHaveLength(1);
    });

    it("keeps them when the question is left", async () => {
      const { wrapper, fetch } = await withStaged();
      await endButton(wrapper).trigger("click");
      dialogButton("Keep editing").click();
      await flushPromises();
      // Nothing was sent and nothing was lost: the photos wait as they were
      expect(fetch.to("POST /api/sync/end")).toHaveLength(0);
      expect(useUploadsStore().staged).toHaveLength(1);
    });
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

  it("is a region, not an alert that interrupts a screen reader", async () => {
    const { wrapper } = await mounted();
    const banner = wrapper.find(".sync-banner");
    expect(banner.attributes("role")).toBe("region");
    expect(banner.attributes("aria-label")).toBe("Sync with the frame");
  });

  it("warns that photos which failed are left behind, and still lets the sync end", async () => {
    const { wrapper } = await mounted();
    const uploads = useUploadsStore();
    uploads.items = [
      { id: 1, name: "a.jpg", state: "saved" },
      { id: 2, name: "b.jpg", state: "failed", error: "no" },
      { id: 3, name: "c.jpg", state: "failed", error: "no" },
    ];
    await flushPromises();
    expect(wrapper.text()).toContain("2 photos did not go through and will be left behind");
    expect(endButton(wrapper).attributes("disabled")).toBeUndefined();

    uploads.items = [{ id: 2, name: "b.jpg", state: "failed", error: "no" }];
    await flushPromises();
    expect(wrapper.text()).toContain("1 photo did not go through");
  });

  it("says the frame cannot be reached, and disables End Sync, when it stops answering", async () => {
    const { wrapper } = await mounted();
    vi.stubGlobal("fetch", fakeFetch({ "GET /api/sync": new TypeError("Failed to fetch") }));
    const sync = useSyncStore();
    await sync.refresh();
    await sync.refresh();
    await flushPromises();
    expect(wrapper.text()).toContain("Cannot reach the frame");
    expect(endButton(wrapper).attributes("disabled")).toBeDefined();
  });

  it("does not claim the sync is over, or a stale countdown, when the frame goes quiet while ending", async () => {
    const { wrapper } = await mounted({ ...SYNC, ending: true, can_end: false, refresh_in: 40 });
    vi.stubGlobal("fetch", fakeFetch({ "GET /api/sync": new TypeError("Failed to fetch") }));
    const sync = useSyncStore();
    await sync.refresh();
    await sync.refresh();
    await flushPromises();
    expect(wrapper.text()).toContain("The frame has stopped answering");
    expect(wrapper.text()).toContain("putting its picture back and going to sleep");
    expect(wrapper.text()).not.toContain("The screen changes in");
    expect(wrapper.text()).not.toContain("sync is over");
  });

  it("does not announce the countdown every second", async () => {
    const { wrapper } = await mounted({ ...SYNC, ending: true, can_end: false, refresh_in: 90 });
    expect(wrapper.find("[aria-live]").exists()).toBe(false);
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
