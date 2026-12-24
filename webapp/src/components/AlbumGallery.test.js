// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import AlbumGallery from "./AlbumGallery.vue";
import { useAppStore, useSettingsStore } from "../stores";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import { flushPromises, mountApp } from "../test/mount.js";

const IMAGES = [
  { filename: "a b.png", album: "Trips & Hikes", thumbnail: "a b.jpg" },
  { filename: "raw.epdgz", album: "Trips & Hikes" },
];

// Stands in for the edit dialog: shows which photo it was opened with
const PhotoEditDialogStub = defineComponent({
  props: { modelValue: { type: Boolean, default: false }, image: { type: Object, default: null } },
  setup: (props) => () =>
    props.modelValue ? h("div", { class: "edit-dialog-stub" }, props.image?.filename ?? "") : null,
});

function mounted(routes = {}, stubs = {}) {
  const fetch = fakeFetch(routes);
  vi.stubGlobal("fetch", fetch);
  const wrapper = mountApp(AlbumGallery, { global: { stubs }, attachTo: document.body });
  const store = useAppStore();
  store.systemInfo = { ...store.systemInfo, sdcard_inserted: true };
  store.albums = [
    { name: "Trips & Hikes", enabled: false },
    { name: "Default", enabled: true },
  ];
  store.selectedAlbum = "Trips & Hikes";
  store.images = IMAGES;
  return { wrapper, store, fetch };
}

const buttonNamed = (name) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === name);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AlbumGallery", () => {
  it("offers an edit button per photo when the frame has an SD card", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    expect(wrapper.findAll('button[aria-label="Edit image"]')).toHaveLength(IMAGES.length);
  });

  it("offers no edit button when the frame has no SD card", async () => {
    const { wrapper, store } = mounted();
    store.systemInfo = { ...store.systemInfo, sdcard_inserted: false };
    await flushPromises();
    expect(wrapper.findAll('button[aria-label="Edit image"]')).toHaveLength(0);
  });

  it("opens the edit dialog for the photo that was clicked", async () => {
    const { wrapper } = mounted({}, { PhotoEditDialog: PhotoEditDialogStub });
    await flushPromises();
    await wrapper.findAll('button[aria-label="Edit image"]')[1].trigger("click");
    await flushPromises();
    expect(wrapper.find(".edit-dialog-stub").text()).toBe("raw.epdgz");
  });

  it("lists Default first and offers delete for every album", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    const chips = wrapper.findAll(".album-chip");
    expect(chips.map((c) => c.find(".album-name").text())).toEqual(["Default", "Trips & Hikes"]);
    expect(chips[0].findAll("button")).toHaveLength(1);
    expect(chips[1].findAll("button")).toHaveLength(1);
  });

  it("deletes the Default album like any other, with its pictures", async () => {
    const { wrapper, fetch } = mounted({
      "DELETE /api/albums": { status: "success" },
      "GET /api/albums": [],
      "GET /api/system-info": { sdcard_inserted: true },
      "GET /api/images": [],
    });
    await flushPromises();
    await wrapper.findAll(".album-chip")[0].find("button").trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain('delete "Default"');
    expect(document.body.textContent).toContain("delete all images");
    buttonNamed("Delete").click();
    await flushPromises();
    expect(fetch.to("DELETE /api/albums")[0].query).toEqual({ name: "Default" });
  });

  it("says which albums are on display and which are in storage", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    const chips = wrapper.findAll(".album-chip");
    expect(chips.map((c) => c.find(".album-status").text())).toEqual(["On display", "Storage"]);
    expect(wrapper.text()).toContain("Tick an album to put it on display");
  });

  it("names each tick box for what it does", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    const boxes = wrapper.findAll(".album-chip input[type=checkbox]");
    expect(boxes.map((b) => b.attributes("aria-label"))).toEqual([
      "Put Default on display",
      "Put Trips & Hikes on display",
    ]);
  });

  it("loads thumbnails by album/name, URL-encoded", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    expect(wrapper.findComponent({ name: "VImg" }).props("src")).toBe(
      "/api/image?filepath=Trips%20%26%20Hikes%2Fa%20b.jpg"
    );
  });

  it("names a picture that has no thumbnail", async () => {
    const { wrapper } = mounted();
    await flushPromises();
    expect(wrapper.text()).toContain("raw.epdgz");
  });

  it("says when an album is empty", async () => {
    const { wrapper, store } = mounted();
    store.images = [];
    await flushPromises();
    expect(wrapper.text()).toContain("No images in this album.");
  });

  it("clicking an album name selects it and loads its pictures", async () => {
    const { wrapper, store, fetch } = mounted({ "GET /api/images": [] });
    await flushPromises();
    await wrapper.findAll(".album-name")[0].trigger("click");
    await flushPromises();
    expect(store.selectedAlbum).toBe("Default");
    expect(fetch.to("GET /api/images")[0].query).toEqual({ album: "Default" });
  });

  it("keeps the new-album dialog open with a hint when the frame refuses", async () => {
    mounted({ "POST /api/albums": textResponse("Invalid album name", 400) });
    await flushPromises();
    buttonNamed("New Album").click();
    await flushPromises();
    const input = document.querySelector(".v-dialog input");
    input.value = "a/b";
    input.dispatchEvent(new Event("input"));
    await flushPromises();
    buttonNamed("Create").click();
    await flushPromises();
    expect(document.body.textContent).toContain("must not contain a slash");
    expect(document.querySelector(".v-dialog input").value).toBe("a/b");
  });

  it("reports a picture the panel could not show", async () => {
    const { wrapper } = mounted({ "POST /api/display": textResponse("busy", 503) });
    await flushPromises();
    await wrapper.find(".image-card .cursor-pointer").trigger("click");
    await flushPromises();
    buttonNamed("Display").click();
    await flushPromises();
    expect(document.body.textContent).toContain("Could not show the image on the display");
  });
});

describe("gallery previews follow the frame's display settings", () => {
  it("crops each preview to the display's shape, filled by default", async () => {
    const { wrapper, store } = mounted();
    const settings = useSettingsStore();
    settings.appliedOrientation = "landscape";
    settings.params.scaleMode = "cover";
    store.systemInfo = { ...store.systemInfo, width: 800, height: 480 };
    await flushPromises();
    // VImg keeps its shape with VResponsive's sizer, as a percent of the
    // width: the same float arithmetic the component's ratio goes through
    const sizer = wrapper.find(".v-img .v-responsive__sizer");
    expect(sizer.element.style.paddingBottom).toBe(`${(1 / (800 / 480)) * 100}%`);
    // jsdom never reports the thumbnail as intersected, so VImg does not
    // render the <img> here; the fill setting is checked on the component
    expect(wrapper.findComponent({ name: "VImg" }).props("cover")).toBe(true);
  });

  it("swaps the preview's shape when the orientation differs from the panel's native one", async () => {
    const { wrapper, store } = mounted();
    const settings = useSettingsStore();
    settings.appliedOrientation = "portrait";
    store.systemInfo = { ...store.systemInfo, width: 800, height: 480 };
    await flushPromises();
    // A portrait display on the landscape panel: 480 wide over 800 tall
    const sizer = wrapper.find(".v-img .v-responsive__sizer");
    expect(sizer.element.style.paddingBottom).toBe(`${(1 / (480 / 800)) * 100}%`);
  });

  it("letterboxes the preview when the framing setting says fit", async () => {
    const { wrapper } = mounted();
    const settings = useSettingsStore();
    settings.params.scaleMode = "fit";
    await flushPromises();
    expect(wrapper.findComponent({ name: "VImg" }).props("cover")).toBe(false);
  });

  it("turns the preview with the rotation setting: upside down at 0, upright at 180", async () => {
    const { wrapper } = mounted();
    const settings = useSettingsStore();
    settings.deviceSettings.displayRotationDeg = 0;
    await flushPromises();
    expect(wrapper.find(".v-img").classes()).toContain("thumb-flipped");
    settings.deviceSettings.displayRotationDeg = 180;
    await flushPromises();
    expect(wrapper.find(".v-img").classes()).not.toContain("thumb-flipped");
  });
});
