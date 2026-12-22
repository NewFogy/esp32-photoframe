// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ImageProcessing from "./ImageProcessing.vue";
import { useAppStore, useSettingsStore } from "../stores";
import { installFakeCanvas } from "../test/canvas.js";
import { mountApp } from "../test/mount.js";

// The dithering runs in the browser (e2e/upload.spec.js); here the library
// hands back canvases of the size it was asked for
vi.mock("@aitjcize/epaper-image-convert", async (importOriginal) => {
  const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
  return {
    ...(await importOriginal()),
    processImage: vi.fn((_src, opts) => ({
      canvas: canvas(opts.displayWidth, opts.displayHeight),
      originalCanvas: canvas(opts.displayWidth, opts.displayHeight),
    })),
    makeGrayscale: vi.fn(({ levels }) => ({
      levels,
      perceived: { black: { r: 5, g: 5, b: 5 }, white: { r: 200, g: 200, b: 200 } },
    })),
  };
});
const lib = await import("@aitjcize/epaper-image-convert");

let decodes = true;
// The shape the next decode will have: most photos are landscape, and the
// frame-orientation tests below set it to portrait or near-square
let imgWidth = 640;
let imgHeight = 480;
class FakeImage {
  set src(_url) {
    this.width = imgWidth;
    this.height = imgHeight;
    queueMicrotask(() => (decodes ? this.onload() : this.onerror(new Error("bad image"))));
  }
}

const PARAMS = {
  exposure: 1,
  saturation: 1,
  toneMode: "contrast",
  contrast: 1,
  strength: 0.5,
  shadowBoost: 0,
  highlightCompress: 0,
  midpoint: 0.5,
  colorMethod: "rgb",
  ditherAlgorithm: "floyd-steinberg",
  compressDynamicRange: true,
};

async function mounted(props = {}, { displayType = "spectra6", orientation = "landscape" } = {}) {
  const wrapper = mountApp(ImageProcessing, {
    props: { params: PARAMS, imageFile: null, ...props },
  });
  const app = useAppStore();
  app.systemInfo = { ...app.systemInfo, width: 800, height: 480, display_type: displayType };
  useSettingsStore().appliedOrientation = orientation;
  await vi.advanceTimersByTimeAsync(0);
  return wrapper;
}

async function withPhoto(props, options) {
  const wrapper = await mounted(props, options);
  await wrapper.setProps({ imageFile: new File(["jpeg"], "a.jpg") });
  await vi.advanceTimersByTimeAsync(0);
  return wrapper;
}

const lastPreview = () =>
  lib.processImage.mock.calls.filter(([, o]) => o.usePerceivedOutput).at(-1)[1];
const exposed = (wrapper) => wrapper.vm;

beforeEach(() => {
  vi.useFakeTimers();
  installFakeCanvas();
  vi.stubGlobal("Image", FakeImage);
  URL.createObjectURL = vi.fn(() => "blob:photo");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.clearAllMocks();
  decodes = true;
  imgWidth = 640;
  imgHeight = 480;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ImageProcessing preview", () => {
  it.each([
    ["landscape", 800, 480],
    ["portrait", 480, 800],
  ])("lays a %s frame out at %ix%i", async (orientation, width, height) => {
    await withPhoto({}, { orientation });
    expect(lastPreview()).toMatchObject({ displayWidth: width, displayHeight: height });
  });

  it("dithers once for the preview and once undithered for the histogram", async () => {
    const wrapper = await withPhoto();
    const kinds = lib.processImage.mock.calls.map(([, o]) =>
      o.usePerceivedOutput ? "preview" : o.skipDithering ? "histogram" : "other"
    );
    expect(kinds).toEqual(["preview", "histogram"]);
    expect(wrapper.emitted("processed")).toHaveLength(1);
  });

  it("starts from the configured scale mode and background", async () => {
    const wrapper = await withPhoto({
      params: { ...PARAMS, scaleMode: "fit", backgroundColor: "black" },
    });
    expect(lastPreview()).toMatchObject({ scaleMode: "fit", backgroundColor: "black" });
    expect(exposed(wrapper).getUploadParams().backgroundColorName).toBe("black");
  });

  it("re-renders once after the parameters settle", async () => {
    const wrapper = await withPhoto();
    const before = lib.processImage.mock.calls.length;
    await wrapper.setProps({ params: { ...PARAMS, exposure: 1.1 } });
    await wrapper.setProps({ params: { ...PARAMS, exposure: 1.2 } });
    await vi.advanceTimersByTimeAsync(299);
    expect(lib.processImage.mock.calls.length).toBe(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(lib.processImage.mock.calls.length).toBe(before + 2);
    expect(lastPreview().params.exposure).toBe(1.2);
  });

  it("reports a file it cannot decode", async () => {
    decodes = false;
    const wrapper = await withPhoto();
    expect(wrapper.emitted("error")).toHaveLength(1);
    expect(lib.processImage).not.toHaveBeenCalled();
  });
});

describe("ImageProcessing frame orientation", () => {
  it("labels the frame the preview is laid out for", async () => {
    const portrait = await withPhoto({}, { orientation: "portrait" });
    expect(portrait.find(".frame-orientation-label").text()).toContain(
      "Frame: Portrait · 480 × 800"
    );
    const landscape = await withPhoto({}, { orientation: "landscape" });
    expect(landscape.find(".frame-orientation-label").text()).toContain(
      "Frame: Landscape · 800 × 480"
    );
  });

  it("says when a photo's shape fights the frame, and turns it on one tap", async () => {
    // A landscape photo on a portrait frame
    const wrapper = await withPhoto({}, { orientation: "portrait" });
    const hint = wrapper.find(".orientation-hint");
    expect(hint.exists()).toBe(true);
    expect(hint.text()).toContain("This photo is landscape, but your frame is in portrait");

    await hint.find("button").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find(".orientation-hint").exists()).toBe(false);
  });

  it("stays quiet when the shapes agree", async () => {
    const wrapper = await withPhoto({}, { orientation: "landscape" });
    expect(wrapper.find(".orientation-hint").exists()).toBe(false);
  });

  it("stays quiet for a near-square photo", async () => {
    imgWidth = 500;
    imgHeight = 480;
    const wrapper = await withPhoto({}, { orientation: "portrait" });
    expect(wrapper.find(".orientation-hint").exists()).toBe(false);
  });
});

describe("ImageProcessing staged edits", () => {
  it("opens with the turn and layout a staged photo was edited with", async () => {
    const wrapper = await withPhoto({
      initialTransform: { rotation: 90, flipH: false },
      initialLayout: { zoom: 1.5, panX: 10, panY: 20 },
    });
    // The turn is applied before dithering: 90° swaps the picture's sides
    const preview = lib.processImage.mock.calls.find(([, o]) => o.usePerceivedOutput);
    expect(preview[0].width).toBe(480);
    expect(preview[0].height).toBe(640);
    const params = exposed(wrapper).getUploadParams();
    expect(params.transform).toMatchObject({ rotation: 90 });
    expect(params.zoom).toBe(1.5);
    expect(params.panX).toBe(10);
    expect(params.panY).toBe(20);
  });

  it("still starts a photo without edits unrotated", async () => {
    const wrapper = await withPhoto();
    expect(exposed(wrapper).getUploadParams().transform).toMatchObject({ rotation: 0 });
  });
});

describe("ImageProcessing palette", () => {
  it("uses the calibrated colours of a colour panel", async () => {
    const palette = { black: { r: 1, g: 1, b: 1 } };
    const wrapper = await mounted({ palette });
    expect(exposed(wrapper).getPalette()).toEqual({ ...lib.SPECTRA6, perceived: palette });
  });

  it("falls back to the stock palette without a calibration", async () => {
    const wrapper = await mounted({ palette: {} });
    expect(exposed(wrapper).getPalette()).toBe(lib.SPECTRA6);
  });

  it.each([
    ["gc16", 16],
    ["gc4", 4],
  ])("builds a %s panel's %i gray levels from its measured luminance", async (type, levels) => {
    const wrapper = await mounted({}, { displayType: type });
    useSettingsStore().palette = { black_y: 0.02, white_y: 0.7, gamma: 1.3 };
    exposed(wrapper).getPalette();
    expect(lib.makeGrayscale).toHaveBeenLastCalledWith({
      levels,
      blackY: 0.02,
      whiteY: 0.7,
      gamma: 1.3,
    });
  });
});

describe("ImageProcessing rotate, mirror and custom layout", () => {
  const button = (wrapper, title) => wrapper.find(`button[title="${title}"]`);

  it("rotate and mirror change only the transform the upload gets", async () => {
    const wrapper = await withPhoto();
    await button(wrapper, "Rotate right").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(exposed(wrapper).getUploadParams().transform).toEqual({ rotation: 90, flipH: false });
    await button(wrapper, "Mirror").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(exposed(wrapper).getUploadParams().transform).toEqual({ rotation: 90, flipH: true });
    // a turn of a mirrored picture turns it the way it looks on screen
    await button(wrapper, "Rotate right").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(exposed(wrapper).getUploadParams().transform).toEqual({ rotation: 0, flipH: true });
  });

  it("custom mode starts where fit would put the picture", async () => {
    const wrapper = await withPhoto();
    exposed(wrapper).scaleMode = "custom";
    await vi.advanceTimersByTimeAsync(0);
    // 640x480 fitted into 800x480: scale 1, 80 px bars left and right
    expect(exposed(wrapper).getUploadParams()).toMatchObject({ zoom: 1, panX: 80, panY: 0 });
  });

  it("a new photo starts unrotated", async () => {
    const wrapper = await withPhoto();
    await button(wrapper, "Rotate right").trigger("click");
    await wrapper.setProps({ imageFile: new File(["jpeg"], "b.jpg") });
    await vi.advanceTimersByTimeAsync(0);
    expect(exposed(wrapper).getUploadParams().transform).toEqual({ rotation: 0, flipH: false });
  });
});

describe("ImageProcessing: a mouse, a finger or two", () => {
  // jsdom lays nothing out: give the preview a size, and send the pointer
  // events the way a browser does (a MouseEvent carrying a pointerId)
  function surface(wrapper) {
    const el = wrapper.find(".comparison-container").element;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 240 });
    const send = (type, id, x, y) => {
      const event = new MouseEvent(type, {
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "pointerId", { value: id });
      el.dispatchEvent(event);
    };
    return {
      down: (id, x, y) => send("pointerdown", id, x, y),
      move: (id, x, y) => send("pointermove", id, x, y),
      up: (id, x = 0, y = 0) => send("pointerup", id, x, y),
      cancel: (id) => send("pointercancel", id, 0, 0),
    };
  }
  const slider = (wrapper) => wrapper.vm.$.setupState.sliderPosition;

  async function customMode() {
    const wrapper = await withPhoto();
    exposed(wrapper).scaleMode = "custom";
    await vi.advanceTimersByTimeAsync(0);
    return wrapper;
  }

  it("moves the comparison slider with a finger, and stops when it is lifted", async () => {
    const wrapper = await withPhoto();
    const pointer = surface(wrapper);
    pointer.down(1, 100, 50);
    expect(slider(wrapper)).toBe(25);
    pointer.move(1, 300, 60);
    expect(slider(wrapper)).toBe(75);
    pointer.up(1, 300, 60);
    pointer.move(1, 40, 60); // lifted: no longer follows
    expect(slider(wrapper)).toBe(75);
  });

  it("keeps the slider inside the preview", async () => {
    const wrapper = await withPhoto();
    const pointer = surface(wrapper);
    pointer.down(1, 100, 50);
    pointer.move(1, -50, 50);
    expect(slider(wrapper)).toBe(0);
    pointer.move(1, 900, 50);
    expect(slider(wrapper)).toBe(100);
    pointer.cancel(1); // a gesture the browser took over
    pointer.move(1, 200, 50);
    expect(slider(wrapper)).toBe(100);
  });

  it("pans the picture by dragging, in custom framing", async () => {
    const wrapper = await customMode();
    const pointer = surface(wrapper);
    pointer.down(1, 100, 100);
    pointer.move(1, 130, 110);
    expect(exposed(wrapper).getUploadParams()).toMatchObject({ panX: 110, panY: 10, zoom: 1 });
    pointer.up(1, 130, 110);
    pointer.move(1, 400, 400); // lifted
    expect(exposed(wrapper).getUploadParams()).toMatchObject({ panX: 110, panY: 10 });
  });

  it("zooms with the wheel, around the cursor", async () => {
    const wrapper = await customMode();
    const el = wrapper.find(".comparison-container").element;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 240 });
    const wheel = new WheelEvent("wheel", {
      deltaY: -1,
      clientX: 200,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    const { zoom, panX } = exposed(wrapper).getUploadParams();
    expect(zoom).toBeCloseTo(1.05, 5);
    // the point under the cursor stays put: 200 - (200 - 80) * 1.05
    expect(panX).toBeCloseTo(200 - 120 * 1.05, 5);
  });

  it("zooms with two fingers moving apart, and out when they come together", async () => {
    const wrapper = await customMode();
    const pointer = surface(wrapper);
    pointer.down(1, 150, 100);
    pointer.down(2, 250, 100); // two fingers 100 px apart
    pointer.move(1, 100, 100);
    pointer.move(2, 300, 100); // 200 px apart: twice as big
    expect(exposed(wrapper).getUploadParams().zoom).toBeCloseTo(2, 5);

    pointer.move(1, 150, 100);
    pointer.move(2, 250, 100); // back to 100 apart
    expect(exposed(wrapper).getUploadParams().zoom).toBeCloseTo(1, 5);
  });

  it("does not zoom past what the picture can take", async () => {
    const wrapper = await customMode();
    const pointer = surface(wrapper);
    pointer.down(1, 199, 100);
    pointer.down(2, 201, 100);
    pointer.move(1, 0, 100);
    pointer.move(2, 400, 100); // 2 px to 400 px: a factor of 200
    expect(exposed(wrapper).getUploadParams().zoom).toBeCloseTo(6.25, 5);
  });

  it("goes on panning with the finger that stays down after a pinch", async () => {
    const wrapper = await customMode();
    const pointer = surface(wrapper);
    pointer.down(1, 150, 100);
    pointer.down(2, 250, 100);
    pointer.up(2, 250, 100); // one finger lifted
    const before = exposed(wrapper).getUploadParams();
    pointer.move(1, 180, 120);
    const after = exposed(wrapper).getUploadParams();
    expect(after.panX - before.panX).toBe(30);
    expect(after.panY - before.panY).toBe(20);
    expect(after.zoom).toBe(before.zoom);
  });

  it("goes back to a pinch, not a pan, when one of three fingers lifts", async () => {
    const wrapper = await customMode();
    const pointer = surface(wrapper);
    pointer.down(1, 100, 100);
    pointer.down(2, 200, 100);
    pointer.down(3, 300, 100);
    pointer.up(3, 300, 100); // two fingers are left, 100 px apart
    const before = exposed(wrapper).getUploadParams();
    pointer.move(2, 300, 100); // 200 px apart: twice as big
    const after = exposed(wrapper).getUploadParams();
    expect(after.zoom).toBeCloseTo(before.zoom * 2, 5);
  });

  it("ignores a second finger on the comparison slider", async () => {
    const wrapper = await withPhoto();
    const pointer = surface(wrapper);
    pointer.down(1, 100, 50);
    pointer.down(2, 300, 50);
    expect(slider(wrapper)).toBe(25); // the second touch did not move it
  });

  it("tells a touch screen how to pinch", async () => {
    const wrapper = await customMode();
    expect(wrapper.text()).toContain("Drag to pan, scroll or pinch to zoom");
  });
});
