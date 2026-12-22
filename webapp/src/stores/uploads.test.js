// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useAppStore, useSettingsStore, useSyncStore } from "./index.js";
import { useUploadsStore } from "./uploads.js";
import { fakeFetch } from "../test/fakeFetch.js";

vi.mock("../utils/photoPipeline.js", async (importOriginal) => ({
  // The real constants and helpers the store imports (UPLOAD_TIMEOUT_MS and
  // the rest), with the two steps that do the work mocked below
  ...(await importOriginal()),
  preparePhoto: vi.fn(async (file) => ({ for: file.name })),
  uploadPrepared: vi.fn(async () => {}),
  // makeThumbUrl decodes a picture for the staged list's preview; these store
  // tests run no browser decoder, so it reports no picture and the list still
  // works (the real one would wait on an image jsdom never loads)
  decodePhoto: vi.fn(async () => {
    throw new Error("decoding is not part of these tests");
  }),
}));
vi.mock("@aitjcize/epaper-image-convert", async (importOriginal) => ({
  ...(await importOriginal()),
}));
const pipeline = await import("../utils/photoPipeline.js");

const file = (name) => ({ name, size: 1000 });

function setup(routes = {}) {
  setActivePinia(createPinia());
  const fetch = fakeFetch({
    "POST /api/sync/busy": { status: "success" },
    "GET /api/system-info": { width: 800, height: 480, sdcard_inserted: true },
    "GET /api/images": [],
    "GET /api/albums": [{ name: "Holiday", enabled: true }],
    ...routes,
  });
  vi.stubGlobal("fetch", fetch);
  const app = useAppStore();
  app.systemInfo.width = 800;
  app.systemInfo.height = 480;
  app.systemInfo.sdcard_inserted = true; // a frame with storage, or there is no gallery to reload
  const sync = useSyncStore();
  sync.supported = true;
  const settings = useSettingsStore();
  settings.deviceSettingsLoaded = true;
  settings.processingLoaded = true;
  return { uploads: useUploadsStore(), app, sync, settings, fetch };
}

beforeEach(() => {
  pipeline.preparePhoto.mockClear();
  pipeline.uploadPrepared.mockClear();
  pipeline.uploadPrepared.mockImplementation(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uploads store", () => {
  it("dithers with the framing the frame's settings ask for", async () => {
    const { uploads, settings } = setup();
    settings.params.scaleMode = "fit";
    settings.params.backgroundColor = "black";
    uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.preparePhoto.mock.calls[0][1]).toMatchObject({
      scaleMode: "fit",
      backgroundColor: "black",
    });
  });

  it("falls back to cover on white for a framing a batch cannot do (custom)", async () => {
    const { uploads, settings } = setup();
    settings.params.scaleMode = "custom";
    delete settings.params.backgroundColor;
    uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.preparePhoto.mock.calls[0][1]).toMatchObject({
      scaleMode: "cover",
      backgroundColor: "white",
    });
  });

  it("prepares and uploads each photo, in order", async () => {
    const { uploads } = setup();
    uploads.enqueue([file("a.jpg"), file("b.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.uploadPrepared.mock.calls.map((c) => c[0].for)).toEqual(["a.jpg", "b.jpg"]);
    expect(uploads.items.map((i) => i.state)).toEqual(["saved", "saved"]);
  });

  it("does not dither with settings that did not load, and says why", async () => {
    const { uploads, settings } = setup();
    settings.processingLoaded = false;
    const [id] = uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.preparePhoto).not.toHaveBeenCalled();
    expect(uploads.items[0].state).toBe("failed");
    expect(uploads.items[0].error).toMatch(/settings have not loaded/);

    // Once they have, the photo can be tried again
    settings.processingLoaded = true;
    uploads.retry(id);
    await uploads.whenIdle();
    expect(uploads.items[0].state).toBe("saved");
  });

  it("sends each photo to the album that was selected when it was added", async () => {
    const { uploads, app } = setup();
    app.selectedAlbum = "Holiday";
    uploads.enqueue([file("a.jpg")]);
    app.selectedAlbum = "Family"; // the page moves on before its turn
    uploads.enqueue([file("b.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.uploadPrepared.mock.calls.map((c) => c[1])).toEqual(["Holiday", "Family"]);
  });

  it("builds the dither from the page's settings when the photo's turn comes", async () => {
    const { uploads } = setup();
    const settings = useSettingsStore();
    settings.params.exposure = 1.7;
    uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    const ctx = pipeline.preparePhoto.mock.calls[0][1];
    expect(ctx.displayWidth).toBe(800);
    expect(ctx.displayHeight).toBe(480);
    expect(ctx.params.exposure).toBe(1.7);
    expect(ctx.grayscale).toBe(false);
    expect(ctx.palette).toBeTruthy();
  });

  it("tells the frame it is busy while it works and not busy when it is done", async () => {
    const { uploads, fetch } = setup();
    uploads.enqueue([file("a.jpg"), file("b.jpg")]);
    await uploads.whenIdle();
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body.busy)).toEqual([true, false]);
  });

  it("blocks ending the sync while it works", async () => {
    let finish;
    pipeline.uploadPrepared.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { uploads, sync } = setup();
    uploads.enqueue([file("a.jpg")]);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(sync.queueBusy).toBe(true);
    finish();
    await uploads.whenIdle();
    expect(sync.queueBusy).toBe(false);
  });

  it("reloads the gallery and the storage once, when the batch is done", async () => {
    const { uploads, app, fetch } = setup();
    app.selectedAlbum = "Holiday";
    uploads.enqueue([file("a.jpg"), file("b.jpg")]);
    await uploads.whenIdle();
    await vi.waitFor(() => expect(fetch.to("GET /api/images")).toHaveLength(1));
    expect(fetch.to("GET /api/albums")).toHaveLength(1);
    expect(fetch.to("GET /api/images")[0].query).toEqual({ album: "Holiday" });
    expect(fetch.to("GET /api/system-info")).toHaveLength(1);
  });

  it("asks before the tab is closed during a batch, and not after", async () => {
    let finish;
    pipeline.uploadPrepared.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { uploads } = setup();
    uploads.enqueue([file("a.jpg")]);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));

    const during = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(during);
    expect(during.defaultPrevented).toBe(true);

    finish();
    await uploads.whenIdle();
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it("keeps a failed photo, with the reason, and lets it be tried again", async () => {
    pipeline.uploadPrepared.mockRejectedValueOnce(new Error("The frame did not accept it"));
    const { uploads } = setup();
    const [id] = uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    expect(uploads.items[0]).toMatchObject({
      state: "failed",
      error: "The frame did not accept it",
    });

    uploads.retry(id);
    await uploads.whenIdle();
    expect(uploads.items[0].state).toBe("saved");
  });

  it("clears the finished photos from the list", async () => {
    const { uploads } = setup();
    uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    uploads.clearFinished();
    expect(uploads.items).toEqual([]);
  });

  it("sends the original with the photo when the frame has an SD card", async () => {
    const { uploads } = setup();
    const f = file("a.jpg");
    uploads.enqueue([f]);
    await uploads.whenIdle();
    // uploadPrepared(prepared, album, fetch, timeoutMs, originalFile)
    expect(pipeline.uploadPrepared.mock.calls[0][4]).toBe(f);
  });

  it("sends no original when the frame has no SD card", async () => {
    const { uploads, app } = setup();
    app.systemInfo.sdcard_inserted = false;
    uploads.enqueue([file("a.jpg")]);
    await uploads.whenIdle();
    expect(pipeline.uploadPrepared.mock.calls[0][4]).toBe(null);
  });
});

describe("uploads store staging", () => {
  it("stages photos with the album they were chosen for, and sends nothing yet", async () => {
    const { uploads, app } = setup();
    app.selectedAlbum = "Holiday";
    await uploads.stage([file("a.jpg"), file("b.jpg")]);
    expect(uploads.staged.map((i) => i.name)).toEqual(["a.jpg", "b.jpg"]);
    expect(uploads.staged.every((i) => i.album === "Holiday" && i.edits === null)).toBe(true);
    expect(uploads.items).toHaveLength(0);
  });

  it("saves them all with each photo's own edits, and empties the list", async () => {
    const { uploads } = setup();
    await uploads.stage([file("a.jpg"), file("b.jpg")]);
    const turn = { rotation: 90, flipH: false };
    uploads.setStagedEdits(uploads.staged[0].id, { transform: turn, zoom: 2 });
    uploads.saveAllStaged();
    await uploads.whenIdle();

    expect(uploads.staged).toHaveLength(0);
    const calls = pipeline.preparePhoto.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][2]).toMatchObject({ transform: turn, zoom: 2 });
    expect(calls[1][2].transform).toBeUndefined();
  });

  it("drops one staged photo, and all of them, without sending", async () => {
    const { uploads } = setup();
    await uploads.stage([file("a.jpg"), file("b.jpg")]);
    uploads.unstage(uploads.staged[0].id);
    expect(uploads.staged.map((i) => i.name)).toEqual(["b.jpg"]);
    uploads.clearStaged();
    expect(uploads.staged).toHaveLength(0);
    expect(uploads.items).toHaveLength(0);
  });
});
