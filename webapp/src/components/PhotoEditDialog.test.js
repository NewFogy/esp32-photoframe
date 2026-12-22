// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import PhotoEditDialog from "./PhotoEditDialog.vue";
import { useAppStore, useSettingsStore } from "../stores";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import { flushPromises, mountApp } from "../test/mount.js";

vi.mock("../utils/photoPipeline.js", async (importOriginal) => ({
  ...(await importOriginal()),
  preparePhoto: vi.fn(async () => ({
    rawBlob: new Blob(["raw"]),
    rawFilename: "holiday.epdgz",
    thumbnailBlob: new Blob(["jpg"]),
    thumbFilename: "holiday.jpg",
  })),
  uploadPrepared: vi.fn(async () => {}),
}));
vi.mock("@aitjcize/epaper-image-convert", async (importOriginal) => ({
  ...(await importOriginal()),
}));
const pipeline = await import("../utils/photoPipeline.js");

// The editor stub: the dialog reads its edits from getUploadParams, nothing else
const ImageProcessingStub = defineComponent({
  setup(_props, { expose }) {
    expose({
      getUploadParams: () => ({
        transform: { rotation: 90, flipH: false },
        zoom: 1,
        panX: 0,
        panY: 0,
      }),
    });
    return () => h("div", { class: "image-processing-stub" });
  },
});

const IMAGE = { filename: "holiday.epdgz", album: "Trips" };
// A string body, not a Blob: the dialog reads it with response.blob(), and a
// jsdom Blob body is not streamable by the Response the test env provides
const ORIGINAL_OK = {
  "GET /api/image": () => textResponse("jpg-bytes", 200, "image/jpeg"),
};

function mounted(image = IMAGE, routes = {}) {
  const fetch = fakeFetch({ ...ORIGINAL_OK, ...routes });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(PhotoEditDialog, {
    props: { modelValue: true, image },
    global: { stubs: { ImageProcessing: ImageProcessingStub } },
    attachTo: document.body,
  });
  const app = useAppStore();
  app.systemInfo = { ...app.systemInfo, width: 800, height: 480, sdcard_inserted: true };
  const settings = useSettingsStore();
  settings.deviceSettingsLoaded = true;
  settings.processingLoaded = true;
  return { wrapper, fetch };
}

const dialogButton = (text) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

describe("PhotoEditDialog", () => {
  beforeEach(() => {
    pipeline.preparePhoto.mockClear();
    pipeline.uploadPrepared.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the photo's stored original when it opens", async () => {
    const { fetch } = mounted();
    await flushPromises();
    const imageCalls = fetch.to("GET /api/image");
    expect(imageCalls).toHaveLength(1);
    expect(imageCalls[0].query.filepath).toBe("Trips/holiday_orig.jpg");
    expect(document.querySelector(".image-processing-stub")).toBeTruthy();
  });

  it("says so when the photo has no stored original to edit from", async () => {
    mounted(IMAGE, { "GET /api/image": textResponse("not found", 404) });
    await flushPromises();
    expect(document.body.textContent).toContain("no stored original");
    expect(document.querySelector(".image-processing-stub")).toBeFalsy();
  });

  it("saves the edit over the photo, under its name, with the original", async () => {
    mounted();
    await flushPromises();
    dialogButton("Save changes").click();
    await flushPromises();

    // Reprocessed from the original, named to replace the photo
    expect(pipeline.preparePhoto).toHaveBeenCalledTimes(1);
    const deps = pipeline.preparePhoto.mock.calls[0][2];
    expect(deps.baseName).toBe("holiday");
    expect(deps.transform).toMatchObject({ rotation: 90 });

    // Uploaded to the album, with the original sent back with it
    expect(pipeline.uploadPrepared).toHaveBeenCalledTimes(1);
    const uploadArgs = pipeline.uploadPrepared.mock.calls[0];
    expect(uploadArgs[1]).toBe("Trips");
    expect(uploadArgs[4]).toBeTruthy();
  });
});
