// The batch of photos going to the frame (several chosen or dropped at once),
// as the rest of the page sees it: the list to show, and the two things the
// batch has to tell the rest of the page -- that it is busy, so the frame does
// not end a sync under it, and when it is done, so the gallery is reloaded.

import { defineStore } from "pinia";
import { ref } from "vue";
import { useAppStore } from "./app.js";
import { useSettingsStore } from "./settings.js";
import { useSyncStore } from "./sync.js";
import { createUploadQueue, isWorking } from "../utils/uploadQueue.js";
import { preparePhoto, uploadPrepared } from "../utils/photoPipeline.js";

// The same dither settings the editor sends
const PARAM_KEYS = [
  "exposure",
  "saturation",
  "toneMode",
  "contrast",
  "strength",
  "shadowBoost",
  "highlightCompress",
  "midpoint",
  "colorMethod",
  "ditherAlgorithm",
  "compressDynamicRange",
];

export const useUploadsStore = defineStore("uploads", () => {
  const items = ref([]);

  const app = useAppStore();
  const settings = useSettingsStore();
  const sync = useSyncStore();

  let imageProcessor = null;
  let wasBusy = false;

  // What the dither needs from the page's settings, read when a photo's turn
  // comes, so a change of settings applies to the photos not yet prepared
  async function context() {
    // Photos dithered with settings that did not load would come out wrong
    // (the default palette and orientation), with nothing to show it
    if (!settings.deviceSettingsLoaded || !settings.processingLoaded) {
      throw new Error("The frame's settings have not loaded yet. Reload the page and try again.");
    }
    imageProcessor ??= await import("@aitjcize/epaper-image-convert");
    const palette = app.isGrayscale
      ? imageProcessor.makeGrayscale({
          levels: app.grayLevels,
          blackY: settings.palette?.black_y ?? 0.009,
          whiteY: settings.palette?.white_y ?? 0.65,
          gamma: settings.palette?.gamma ?? 1.42,
        })
      : {
          ...imageProcessor.SPECTRA6,
          perceived:
            settings.palette && Object.keys(settings.palette).length > 0
              ? settings.palette
              : imageProcessor.SPECTRA6.perceived,
        };
    return {
      imageProcessor,
      displayWidth: app.systemInfo.width,
      displayHeight: app.systemInfo.height,
      orientation: settings.appliedOrientation,
      palette,
      params: Object.fromEntries(PARAM_KEYS.map((key) => [key, settings.params[key]])),
      // The framing the frame's settings ask for, as in the editor
      scaleMode: settings.params.scaleMode === "fit" ? "fit" : "cover",
      backgroundColor: settings.params.backgroundColor === "black" ? "black" : "white",
      grayscale: app.isGrayscale,
    };
  }

  // Closing the tab mid-batch loses the photos not yet sent
  function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = "";
  }

  function onChange(list) {
    items.value = list;
    const busy = list.some(isWorking);
    if (busy === wasBusy) return;
    wasBusy = busy;
    sync.setQueueBusy(busy);
    if (busy) {
      window.addEventListener("beforeunload", warnBeforeLeaving);
    } else {
      window.removeEventListener("beforeunload", warnBeforeLeaving);
      // Photos were saved: show them, the storage they use, and the albums (a
      // photo for an album that was deleted meanwhile has made it again)
      app.loadSystemInfo();
      app.loadAlbums();
      app.loadImages(app.selectedAlbum);
    }
  }

  const queue = createUploadQueue({
    prepare: async (file) => preparePhoto(file, await context()),
    upload: (prepared, item) => uploadPrepared(prepared, item.album),
    onChange,
  });

  // Each photo keeps the album that was selected when it was added
  function enqueue(files) {
    return queue.add(files, { album: app.selectedAlbum });
  }

  return {
    items,
    enqueue,
    retry: (id) => queue.retry(id),
    remove: (id) => queue.remove(id),
    clearFinished: () => queue.clearFinished(),
    whenIdle: () => queue.whenIdle(),
  };
});
