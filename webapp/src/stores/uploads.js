// The batch of photos going to the frame (several chosen or dropped at once),
// as the rest of the page sees it: the list to show, and the two things the
// batch has to tell the rest of the page -- that it is busy, so the frame does
// not end a sync under it, and when it is done, so the gallery is reloaded.

import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { useAppStore } from "./app.js";
import { useSettingsStore } from "./settings.js";
import { useSyncStore } from "./sync.js";
import { createUploadQueue, isWorking } from "../utils/uploadQueue.js";
import {
  UPLOAD_TIMEOUT_MS,
  decodePhoto,
  preparePhoto,
  releaseCanvas,
  uploadPrepared,
} from "../utils/photoPipeline.js";
import { buildUploadContext } from "../utils/uploadContext.js";

export const useUploadsStore = defineStore("uploads", () => {
  const items = ref([]);
  // Photos chosen but not sent yet: each waits with its file, a small preview
  // and its own edits until "Save all photos" hands them to the queue
  const staged = ref([]);
  let stagedNextId = 1;

  const app = useAppStore();
  const settings = useSettingsStore();
  const sync = useSyncStore();

  let wasBusy = false;

  // Closing the tab mid-batch loses the photos not yet sent
  function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = "";
  }

  function onChange(list) {
    items.value = list;
    const busy = list.some(isWorking);
    updateLeaveGuard();
    if (busy === wasBusy) return;
    wasBusy = busy;
    sync.setQueueBusy(busy);
    if (!busy) {
      // Photos were saved: show them, the storage they use, and the albums (a
      // photo for an album that was deleted meanwhile has made it again)
      app.loadSystemInfo();
      app.loadAlbums();
      app.loadImages(app.selectedAlbum);
    }
  }

  // Closing the tab loses what is only in it: photos being sent, and photos
  // staged and not sent yet
  let leaveGuardOn = false;
  function updateLeaveGuard() {
    const on = queue.busy || staged.value.length > 0;
    if (on === leaveGuardOn) return;
    leaveGuardOn = on;
    if (on) {
      window.addEventListener("beforeunload", warnBeforeLeaving);
    } else {
      window.removeEventListener("beforeunload", warnBeforeLeaving);
    }
  }

  const queue = createUploadQueue({
    prepare: async (file, item) =>
      preparePhoto(file, await buildUploadContext(app, settings), {
        transform: item.edits?.transform,
        zoom: item.edits?.zoom,
        panX: item.edits?.panX,
        panY: item.edits?.panY,
      }),
    // The original goes with the photo when the frame has an SD card to keep
    // it on: enough room for the whole picture, and the photo can be edited
    // from it later. Flash-only frames skip it rather than fill up.
    upload: (prepared, item) =>
      uploadPrepared(
        prepared,
        item.album,
        fetch,
        UPLOAD_TIMEOUT_MS,
        app.systemInfo.sdcard_inserted ? item.file : null
      ),
    onChange,
  });

  // Each photo keeps the album that was selected when it was added
  function enqueue(files) {
    return queue.add(files, { album: app.selectedAlbum });
  }

  // A small preview for the staged list. null when the picture cannot be
  // decoded: it will say so, with a reason, when it is saved
  async function makeThumbUrl(file) {
    try {
      const decoded = await decodePhoto(file, 320);
      const canvas = document.createElement("canvas");
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      canvas.getContext("2d").drawImage(decoded, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.7));
      releaseCanvas(decoded);
      releaseCanvas(canvas);
      return blob ? URL.createObjectURL(blob) : null;
    } catch {
      return null;
    }
  }

  // Several photos chosen at once: they wait here, each openable for editing,
  // until "Save all photos" sends them one by one
  async function stage(files) {
    for (const file of Array.from(files)) {
      const thumbUrl = await makeThumbUrl(file);
      staged.value.push({
        id: stagedNextId++,
        file,
        name: file.name,
        size: file.size,
        // The album it was chosen for, as a queued photo keeps its own
        album: app.selectedAlbum,
        thumbUrl,
        edits: null,
      });
    }
    updateLeaveGuard();
  }

  function unstage(id) {
    const item = staged.value.find((i) => i.id === id);
    if (item?.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    staged.value = staged.value.filter((i) => i.id !== id);
    updateLeaveGuard();
  }

  function clearStaged() {
    for (const item of staged.value) {
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    }
    staged.value = [];
    updateLeaveGuard();
  }

  function setStagedEdits(id, edits) {
    const item = staged.value.find((i) => i.id === id);
    if (item) item.edits = edits;
  }

  // Every staged photo goes to the queue with the edits it was given, one at
  // a time, each with its own progress
  function saveAllStaged() {
    const list = staged.value;
    if (list.length === 0) return;
    clearStaged();
    for (const item of list) {
      queue.add([item.file], { album: item.album, edits: item.edits });
    }
  }

  watch(staged, updateLeaveGuard);

  return {
    items,
    staged,
    enqueue,
    stage,
    unstage,
    clearStaged,
    setStagedEdits,
    saveAllStaged,
    retry: (id) => queue.retry(id),
    remove: (id) => queue.remove(id),
    clearFinished: () => queue.clearFinished(),
    whenIdle: () => queue.whenIdle(),
  };
});
