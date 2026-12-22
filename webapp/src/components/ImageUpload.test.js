// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import ImageUpload from "./ImageUpload.vue";
import { useAppStore, useSettingsStore, useSyncStore, useUploadsStore } from "../stores";
import { fakeFetch, jsonResponse, textResponse } from "../test/fakeFetch.js";
import { installFakeCanvas } from "../test/canvas.js";
import { mountApp } from "../test/mount.js";

// The dithering itself runs in the browser (e2e/upload.spec.js); here the
// library only reports what it was asked to do
vi.mock("@aitjcize/epaper-image-convert", async (importOriginal) => ({
  ...(await importOriginal()),
  processImage: vi.fn(() => ({
    canvas: document.createElement("canvas"),
    originalCanvas: document.createElement("canvas"),
  })),
  createEPDGZ: vi.fn(async () => new Uint8Array([0x1f, 0x8b, 1, 2])),
  generateThumbnail: vi.fn(() => document.createElement("canvas")),
}));
const lib = await import("@aitjcize/epaper-image-convert");

const PREVIEW_PALETTE = { name: "preview palette" };
// The preview card: what ImageUpload reads back from it for the upload
const ImageProcessingStub = defineComponent({
  emits: ["error", "processed"],
  setup(_, { expose, emit }) {
    expose({
      scaleMode: "fit",
      getPalette: () => PREVIEW_PALETTE,
      getUploadParams: () => ({
        transform: { rotation: 0, flipH: false },
        zoom: 1.5,
        panX: 10,
        panY: 20,
        backgroundColorName: "black",
      }),
      fail: () => emit("error", new Error("decode")),
    });
    return () => h("div", { class: "image-processing" });
  },
});

// Decodes instantly to a 640x480 picture
class FakeImage {
  set src(_url) {
    this.width = 640;
    this.height = 480;
    queueMicrotask(() => this.onload());
  }
}

const STORAGE = {
  width: 800,
  height: 480,
  sdcard_inserted: true,
  has_flash_storage: false,
  storage_total: 4096 * 1024 * 1024,
  storage_used: 512 * 1024 * 1024,
  display_type: "spectra6",
};

async function mounted(routes = {}, systemInfo = STORAGE) {
  const fetch = fakeFetch({
    "POST /api/upload": { status: "success" },
    "POST /api/display-image": { status: "success" },
    "GET /api/system-info": systemInfo,
    "GET /api/images": [],
    ...routes,
  });
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(ImageUpload, {
    global: { stubs: { ImageProcessing: ImageProcessingStub, ProcessingControls: true } },
    attachTo: document.body,
  });
  const app = useAppStore();
  app.systemInfo = { ...app.systemInfo, ...systemInfo };
  app.selectedAlbum = "Trips & Hikes";
  await vi.advanceTimersByTimeAsync(0);
  return { wrapper, fetch, app, settings: useSettingsStore() };
}

async function choosePhoto(wrapper, name = "IMG_1.jpg") {
  const input = wrapper.find('input[type="file"]');
  Object.defineProperty(input.element, "files", {
    value: [new File(["jpeg"], name, { type: "image/jpeg" })],
    configurable: true,
  });
  await input.trigger("change");
  await vi.advanceTimersByTimeAsync(0);
}

const button = (wrapper, text) => wrapper.findAll("button").find((b) => b.text() === text);
const snackbar = () => document.querySelector(".v-snackbar")?.textContent ?? "";

beforeEach(() => {
  vi.useFakeTimers();
  installFakeCanvas();
  vi.stubGlobal("Image", FakeImage);
  URL.createObjectURL = vi.fn(() => "blob:photo");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("storage gauge", () => {
  it.each([
    [512, "512.0 MB / 4096.0 MB", "13%", "bg-success"],
    [3200, "3200.0 MB / 4096.0 MB", "78%", "bg-warning"],
    [4000, "4000.0 MB / 4096.0 MB", "98%", "bg-error"],
  ])("%i MB used reads %s at %s", async (usedMb, text, percent, color) => {
    const { wrapper } = await mounted({}, { ...STORAGE, storage_used: usedMb * 1024 * 1024 });
    expect(wrapper.find(".v-card-title").text()).toContain(text);
    const chip = wrapper.find(".v-card-title .v-chip");
    expect(chip.text()).toBe(percent);
    expect(chip.classes()).toContain(color);
  });

  it("is absent without storage", async () => {
    const { wrapper } = await mounted({}, { ...STORAGE, sdcard_inserted: false, storage_total: 0 });
    expect(wrapper.find(".v-card-title .v-chip").exists()).toBe(false);
  });
});

describe("uploading", () => {
  it("opens the photo in the editor, with its style and adjustments beside it, not on the Settings page", async () => {
    const { wrapper } = await mounted();
    await choosePhoto(wrapper);
    expect(wrapper.find(".image-processing").exists()).toBe(true);
    const adjust = wrapper.find(".adjust-photo");
    expect(adjust.exists()).toBe(true);
    expect(adjust.text()).toContain("Photo style and adjustments");
    // Behind the title until it is wanted
    expect(wrapper.find(".adjust-photo .v-expansion-panel--active").exists()).toBe(false);
  });

  it("has no photo style box before a photo is chosen", async () => {
    const { wrapper } = await mounted();
    expect(wrapper.find(".adjust-photo").exists()).toBe(false);
  });

  it("processes at the panel's size with the preview's layout and stores it in the album", async () => {
    const { wrapper, fetch, settings } = await mounted();
    settings.appliedOrientation = "portrait";
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);

    expect(lib.processImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        displayWidth: 800,
        displayHeight: 480,
        orientation: "portrait",
        palette: PREVIEW_PALETTE,
        scaleMode: "fit",
        backgroundColor: "black",
        zoom: 1.5,
        panX: 10,
        panY: 20,
        usePerceivedOutput: false,
      })
    );
    expect(lib.createEPDGZ).toHaveBeenCalledWith(expect.anything(), { grayscale: false });

    const [upload] = fetch.to("POST /api/upload");
    expect(upload.query).toEqual({ album: "Trips & Hikes" });
    const image = upload.body.get("image");
    const thumbnail = upload.body.get("thumbnail");
    expect(image.name).toMatch(/^[0-9a-f]{8}[0-9a-z]{4}\.epdgz$/);
    expect(thumbnail.name).toBe(image.name.replace(".epdgz", ".jpg"));
    expect(thumbnail.type).toBe("image/jpeg");

    // refreshes the gallery and storage, and goes back to the drop zone
    expect(fetch.to("GET /api/images")[0].query).toEqual({ album: "Trips & Hikes" });
    expect(fetch.to("GET /api/system-info")).toHaveLength(1);
    expect(wrapper.find(".image-processing").exists()).toBe(false);
  });

  it("Display sends it to the panel and keeps the editor open", async () => {
    const { wrapper, fetch } = await mounted();
    await choosePhoto(wrapper);
    await button(wrapper, "Show on frame").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/display-image")).toHaveLength(1);
    expect(fetch.to("POST /api/upload")).toHaveLength(0);
    expect(wrapper.find(".image-processing").exists()).toBe(true);
  });

  it("without storage its only button displays directly and resets", async () => {
    const { wrapper, fetch } = await mounted({}, { ...STORAGE, sdcard_inserted: false });
    await choosePhoto(wrapper);
    expect(button(wrapper, "Save to album")).toBeUndefined();
    await button(wrapper, "Show on frame").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/display-image")).toHaveLength(1);
    expect(wrapper.find(".image-processing").exists()).toBe(false);
  });

  it("writes grayscale levels for a grayscale panel", async () => {
    const { wrapper } = await mounted({}, { ...STORAGE, display_type: "gc4" });
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(lib.createEPDGZ).toHaveBeenCalledWith(expect.anything(), { grayscale: true });
  });

  it("does not offer the upload box, and says why, when the frame's details did not load", async () => {
    const { wrapper, app } = await mounted();
    expect(wrapper.find(".upload-zone").exists()).toBe(true);

    app.systemInfoFailed = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find(".upload-zone").exists()).toBe(false);
    expect(wrapper.text()).toContain("Could not read the frame's details");

    const retry = button(wrapper, "Try now");
    await retry.trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(app.systemInfoFailed).toBe(false); // the mocked frame answered
    expect(wrapper.find(".upload-zone").exists()).toBe(true);
  });

  describe("on a touch screen", () => {
    // The test setup gives jsdom a matchMedia; put it back after each test
    const original = window.matchMedia;
    afterEach(() => {
      window.matchMedia = original;
    });

    it("asks to tap, not to click or drag", async () => {
      window.matchMedia = vi.fn(() => ({ matches: true }));
      const { wrapper } = await mounted();
      expect(window.matchMedia).toHaveBeenCalledWith("(pointer: coarse)");
      expect(wrapper.text()).toContain("Tap to choose photos");
      expect(wrapper.text()).not.toContain("drag");
    });

    it("keeps the click and drag wording for a mouse", async () => {
      window.matchMedia = vi.fn(() => ({ matches: false }));
      const { wrapper } = await mounted();
      expect(wrapper.text()).toContain("Click or drag image to upload");
    });

    it("copes with a browser that cannot say", async () => {
      window.matchMedia = undefined;
      const { wrapper } = await mounted();
      expect(wrapper.text()).toContain("Click or drag image to upload");
    });
  });

  describe("with the sync", () => {
    it("is busy for the sync while a photo is open for editing, and not otherwise", async () => {
      const { wrapper } = await mounted();
      const sync = useSyncStore();
      expect(sync.queueBusy).toBe(false);
      await choosePhoto(wrapper);
      expect(sync.queueBusy).toBe(true);
      expect(sync.blockedReason).toBe("A photo is still open for editing.");

      await button(wrapper, "Cancel").trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      expect(sync.queueBusy).toBe(false);
    });

    it("lets go when the card goes away", async () => {
      const { wrapper } = await mounted();
      const sync = useSyncStore();
      await choosePhoto(wrapper);
      expect(sync.queueBusy).toBe(true);
      wrapper.unmount();
      expect(sync.queueBusy).toBe(false);
    });

    it.each([
      ["ending", { ending: true }],
      ["done", { done: true }],
    ])("takes no photos once the sync is %s", async (_name, state) => {
      const { wrapper } = await mounted();
      const sync = useSyncStore();
      sync.state = { active: true, ending: false, done: false, ...state };
      const uploads = useUploadsStore();
      uploads.enqueue = vi.fn();
      await choosePhoto(wrapper);
      expect(wrapper.find(".image-processing").exists()).toBe(false);
      expect(snackbar()).toContain("The sync is ending");
      expect(uploads.enqueue).not.toHaveBeenCalled();
    });
  });

  describe("several photos at once", () => {
    async function chooseMany(wrapper, names) {
      const input = wrapper.find('input[type="file"]');
      Object.defineProperty(input.element, "files", {
        value: names.map((name) => new File(["jpeg"], name, { type: "image/jpeg" })),
        configurable: true,
      });
      await input.trigger("change");
      await vi.advanceTimersByTimeAsync(0);
    }

    it("lets several photos be chosen", async () => {
      const { wrapper } = await mounted();
      expect(wrapper.find('input[type="file"]').attributes("multiple")).toBeDefined();
      expect(wrapper.text()).toContain("Choose several photos to add them all at once");
    });

    it("stages several photos for review, without opening the editor or sending anything", async () => {
      const { wrapper, fetch } = await mounted();
      await chooseMany(wrapper, ["a.jpg", "b.jpg", "c.jpg"]);
      expect(wrapper.findAll(".staged-row")).toHaveLength(3);
      expect(wrapper.text()).toContain("Ready to add (3)");
      expect(wrapper.find(".image-processing").exists()).toBe(false);
      expect(fetch.to("POST /api/upload")).toHaveLength(0);
    });

    it("removes one staged photo, and can clear them all", async () => {
      const { wrapper } = await mounted();
      await chooseMany(wrapper, ["a.jpg", "b.jpg"]);
      await wrapper.findAll('button[aria-label="Remove photo"]')[0].trigger("click");
      expect(wrapper.findAll(".staged-row")).toHaveLength(1);
      expect(wrapper.text()).toContain("Ready to add (1)");
      await button(wrapper, "Clear all").trigger("click");
      expect(wrapper.find(".staged-card").exists()).toBe(false);
    });

    it("opens a staged photo for editing and keeps its edits for the batch", async () => {
      const { wrapper } = await mounted();
      const uploads = useUploadsStore();
      // Two photos: one opens the editor straight away, several are staged
      await chooseMany(wrapper, ["a.jpg", "b.jpg"]);
      await wrapper.findAll(".staged-row button")[0].trigger("click");
      await vi.advanceTimersByTimeAsync(0);

      expect(wrapper.find(".image-processing").exists()).toBe(true);
      // The editor offers its own edits, not the album buttons
      expect(button(wrapper, "Apply edits")).toBeTruthy();
      expect(button(wrapper, "Save to album")).toBeUndefined();

      await button(wrapper, "Apply edits").trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      expect(uploads.staged[0].edits).toBeTruthy();
      expect(wrapper.find(".image-processing").exists()).toBe(false);
      expect(wrapper.text()).toContain("· edited");
    });

    it("still opens the editor for one photo", async () => {
      const { wrapper } = await mounted();
      const uploads = useUploadsStore();
      uploads.enqueue = vi.fn();
      await chooseMany(wrapper, ["a.jpg"]);
      expect(uploads.enqueue).not.toHaveBeenCalled();
      expect(wrapper.find(".image-processing").exists()).toBe(true);
    });

    it("asks which album before the photos are chosen, and says what each does", async () => {
      const { wrapper, app } = await mounted();
      app.albums = [
        { name: "Default", enabled: true },
        { name: "Trips & Hikes", enabled: false },
      ];
      await vi.advanceTimersByTimeAsync(0);
      const choice = wrapper.find(".album-choice");
      expect(choice.exists()).toBe(true);
      expect(choice.text()).toContain("Add photos to album");
      expect(wrapper.text()).toContain("On display is shown on the frame");
      // The choice is the one the batch is sent to
      expect(choice.text()).toContain("Trips & Hikes (Storage)");
    });

    it("choosing an album in that box also shows that album's photos below", async () => {
      const { wrapper, app, fetch } = await mounted({ "GET /api/images": [] });
      app.albums = [
        { name: "Default", enabled: true },
        { name: "Holiday", enabled: true },
      ];
      await vi.advanceTimersByTimeAsync(0);
      const choice = wrapper.findComponent(".album-choice");
      choice.vm.$emit("update:modelValue", "Holiday");
      await vi.advanceTimersByTimeAsync(0);
      expect(app.selectedAlbum).toBe("Holiday");
      expect(fetch.to("GET /api/images").some((c) => c.query.album === "Holiday")).toBe(true);
    });

    it("sends the staged photos to the album chosen in that box, on Save all", async () => {
      const { wrapper, app } = await mounted();
      app.albums = [
        { name: "Default", enabled: true },
        { name: "Holiday", enabled: true },
      ];
      app.selectedAlbum = "Holiday";
      const uploads = useUploadsStore();
      await chooseMany(wrapper, ["a.jpg", "b.jpg"]);
      // Each photo keeps the album it was chosen for
      expect(uploads.staged.every((i) => i.album === "Holiday")).toBe(true);

      await button(wrapper, "Save all photos").trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      expect(uploads.staged).toHaveLength(0);
      expect(uploads.items).toHaveLength(2);
      expect(uploads.items.every((i) => i.album === "Holiday")).toBe(true);
    });

    it("has no album box on a frame without storage, or while a photo is being edited", async () => {
      const bare = await mounted({}, { ...STORAGE, sdcard_inserted: false });
      expect(bare.wrapper.find(".album-choice").exists()).toBe(false);
      bare.wrapper.unmount();

      const { wrapper } = await mounted();
      expect(wrapper.find(".album-choice").exists()).toBe(true);
      await choosePhoto(wrapper);
      expect(wrapper.find(".album-choice").exists()).toBe(false);
    });

    it("says several photos need an SD card on a frame without storage", async () => {
      const { wrapper } = await mounted({}, { ...STORAGE, sdcard_inserted: false });
      const uploads = useUploadsStore();
      uploads.enqueue = vi.fn();
      await chooseMany(wrapper, ["a.jpg", "b.jpg"]);
      expect(uploads.enqueue).not.toHaveBeenCalled();
      expect(snackbar()).toContain("Several photos can only be added to a frame with an SD card");
      expect(wrapper.text()).not.toContain("Choose several photos");
    });
  });

  it("says a photo uploaded to an album in Storage will not be shown yet", async () => {
    const { wrapper, app } = await mounted();
    app.albums = [{ name: "Trips & Hikes", enabled: false }];
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain("Saved to Trips & Hikes, which is in Storage");
  });

  it("says nothing of the kind for an album that is on display", async () => {
    const { wrapper, app } = await mounted();
    app.albums = [{ name: "Trips & Hikes", enabled: true }];
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).not.toContain("in Storage");
  });

  it("can be used from the keyboard: the choose-photos area is a button", async () => {
    const { wrapper } = await mounted();
    const zone = wrapper.find(".upload-zone");
    expect(zone.attributes("role")).toBe("button");
    expect(zone.attributes("tabindex")).toBe("0");
  });

  it("does not keep the photo's file pinned by an address after it is read", async () => {
    URL.revokeObjectURL = vi.fn();
    const { wrapper } = await mounted();
    await choosePhoto(wrapper);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it("keeps the photo when the frame refuses it", async () => {
    const { wrapper, fetch } = await mounted({
      "POST /api/upload": textResponse("Upload incomplete - expected image and thumbnail", 400),
    });
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find(".image-processing").exists()).toBe(true);
    expect(fetch.to("GET /api/images")).toHaveLength(0);
    // ...and the person is told why, in the frame's words
    expect(snackbar()).toContain("Upload incomplete - expected image and thumbnail");
  });

  it("says so, and keeps the photo, when the frame cannot be reached", async () => {
    const { wrapper } = await mounted({
      "POST /api/upload": new TypeError("Failed to fetch"),
    });
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find(".image-processing").exists()).toBe(true);
    expect(snackbar()).toContain("Could not reach the frame");
  });

  it("gives the upload a time limit, so a silent frame cannot hold the sync open", async () => {
    const { wrapper, fetch } = await mounted();
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/upload"),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("says the frame was too slow when the time limit runs out", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const { wrapper } = await mounted({ "POST /api/upload": timeout });
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain("took too long to answer");
  });

  it("does not blame the frame when the photo itself could not be prepared", async () => {
    lib.processImage.mockImplementationOnce(() => {
      throw new Error("out of memory");
    });
    const { wrapper, fetch } = await mounted();
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain("could not be prepared");
    expect(snackbar()).not.toContain("Could not reach the frame");
    expect(fetch.to("POST /api/upload")).toHaveLength(0);
  });

  it("names the HTTP status when the frame gives no reason", async () => {
    const { wrapper } = await mounted({
      "POST /api/upload": textResponse("", 507),
    });
    await choosePhoto(wrapper);
    await button(wrapper, "Save to album").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain("HTTP 507");
  });

  it.each([
    ["IMG_0001.HEIC", "This browser cannot read HEIC photos"],
    ["photo.heif", "This browser cannot read HEIC photos"],
    ["notes.jpg", "This file could not be read as an image"],
  ])("drops %s the preview cannot read and says why", async (name, message) => {
    const { wrapper } = await mounted();
    await choosePhoto(wrapper, name);
    wrapper.findComponent(ImageProcessingStub).vm.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain(message);
    expect(wrapper.find(".image-processing").exists()).toBe(false);
  });
});

describe("format storage", () => {
  it.each([
    [{ status: "success" }, "Storage formatted successfully"],
    [textResponse("Format requires a persistent storage", 400), "Failed to format storage"],
    [new TypeError("Failed to fetch"), "Format failed: Failed to fetch"],
  ])("reports %j", async (answer, message) => {
    const { wrapper } = await mounted({ "POST /api/format-storage": answer });
    await wrapper.find('button[title="Format storage"]').trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    [...document.querySelectorAll(".v-dialog button")]
      .find((b) => b.textContent.trim() === "Format")
      .click();
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain(message);
  });
});

describe("AI generation", () => {
  const PNG = "iVBORw0KGgo=";

  async function generate(routes, keys, systemInfo = STORAGE) {
    const ctx = await mounted(routes, systemInfo);
    Object.assign(ctx.settings.deviceSettings.aiCredentials, keys);
    await vi.advanceTimersByTimeAsync(0);
    await button(ctx.wrapper, "Generate with AI").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    const setup = ctx.wrapper.vm.$.setupState;
    setup.aiPrompt = "a fox";
    await setup.generateAiImage();
    await vi.advanceTimersByTimeAsync(0);
    return { ...ctx, setup };
  }

  it("does not offer AI generation to someone with no key, and says where to get it if asked", async () => {
    const { wrapper } = await mounted();
    expect(button(wrapper, "Generate with AI")).toBeUndefined();
    expect(wrapper.text()).not.toContain("Generate with AI");
    wrapper.vm.$.setupState.openAiDialog();
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar()).toContain("Please configure an API Key in Settings > AI Generation");
  });

  it("offers it as soon as a key is set", async () => {
    const { wrapper, settings } = await mounted();
    settings.deviceSettings.aiCredentials.openaiApiKey = "sk";
    await vi.advanceTimersByTimeAsync(0);
    expect(button(wrapper, "Generate with AI")).toBeDefined();
  });

  it("offers only the providers that have a key, OpenAI first", async () => {
    const { wrapper, settings } = await mounted();
    settings.deviceSettings.aiCredentials.googleApiKey = "g";
    await vi.advanceTimersByTimeAsync(0);
    await button(wrapper, "Generate with AI").trigger("click");
    const setup = wrapper.vm.$.setupState;
    expect(setup.aiProviderOptions).toEqual([{ title: "Google Gemini", value: 1 }]);
    expect(setup.aiModel).toBe("gemini-nano-banana-2.1");

    settings.deviceSettings.aiCredentials.openaiApiKey = "sk";
    expect(setup.aiProviderOptions.map((o) => o.title)).toEqual(["OpenAI", "Google Gemini"]);
  });

  it("follows an OpenAI answer that links to the picture", async () => {
    const { fetch, wrapper } = await generate(
      {
        "POST /v1/images/generations": { data: [{ url: "https://cdn.example/x.png" }] },
        "GET /x.png": new Response("png"),
      },
      { openaiApiKey: "sk" }
    );
    expect(fetch.to("GET /x.png")).toHaveLength(1);
    expect(snackbar()).toContain("AI image generated successfully!");
    expect(wrapper.find(".image-processing").exists()).toBe(true);
  });

  it.each([
    [{ data: [{}] }, "Invalid response from AI API: missing image data"],
    [jsonResponse({ error: "quota" }, 429), 'API Error: 429 - {"error":"quota"}'],
  ])("explains an OpenAI answer it cannot use", async (answer, message) => {
    await generate({ "POST /v1/images/generations": answer }, { openaiApiKey: "sk" });
    expect(snackbar()).toContain(`Generation failed: ${message}`);
  });

  it.each([
    [800, "1K"],
    [1600, "2K"],
    [3000, "4K"],
  ])("asks Gemini for a size that fits a %i px panel", async (width, size) => {
    const { fetch } = await generate(
      {
        "POST /v1beta/models/gemini-nano-banana-2.1:generateContent": {
          candidates: [{ content: { parts: [{ inlineData: { data: PNG } }] } }],
        },
      },
      { googleApiKey: "g" },
      { ...STORAGE, width }
    );
    const [request] = fetch.calls.filter((c) => c.path.includes("generateContent"));
    expect(request.body.generationConfig.imageConfig).toEqual({
      aspectRatio: "4:3",
      imageSize: size,
    });
  });

  it("a Gemini answer without a picture is an error", async () => {
    await generate(
      {
        "POST /v1beta/models/gemini-nano-banana-2.1:generateContent": {
          candidates: [{ content: { parts: [{ text: "I can't draw that" }] } }],
        },
      },
      { googleApiKey: "g" }
    );
    expect(snackbar()).toContain("missing inlineData");
  });
});
