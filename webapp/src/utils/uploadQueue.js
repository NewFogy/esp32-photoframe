// A queue of photos going to the frame, one at a time.
//
// Each photo goes through: waiting -> preparing (decoded and dithered in the
// browser) -> uploading -> saved, or failed with a reason. Kept free of Vue and
// of the network so it is unit-tested: the two steps that do real work,
// prepare(file) and upload(prepared, item), are handed in.

export const STATE = Object.freeze({
  WAITING: "waiting",
  PREPARING: "preparing",
  UPLOADING: "uploading",
  SAVED: "saved",
  FAILED: "failed",
});

const WORKING = new Set([STATE.WAITING, STATE.PREPARING, STATE.UPLOADING]);

export function isWorking(item) {
  return WORKING.has(item.state);
}

// prepare(file, item) -> whatever upload() needs; upload(prepared, item) saves it.
// Both may throw: the message becomes the photo's error. onChange(items) is
// called after every change with a fresh copy of the list, for the UI.
// A photo that cannot be decoded or packed in this long never will be (a phone out of memory
// can leave the browser's decode or toBlob waiting for ever): it fails, instead of holding
// the queue, End Sync and the heartbeat
export const PREPARE_LIMIT_MS = 90_000;

function withLimit(promise, ms) {
  let timer;
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("This photo took too long to prepare. Try a smaller photo.")),
      ms
    );
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export function createUploadQueue({ prepare, upload, onChange = () => {} }) {
  let items = [];
  let nextId = 1;
  let running = null; // the promise of the worker that is going now

  function notify() {
    onChange(items.map((item) => ({ ...item })));
  }

  function set(item, patch) {
    Object.assign(item, patch);
    notify();
  }

  async function work() {
    for (;;) {
      const item = items.find((i) => i.state === STATE.WAITING);
      if (!item) return;
      try {
        set(item, { state: STATE.PREPARING, error: "" });
        const prepared = await withLimit(prepare(item.file, item), PREPARE_LIMIT_MS);
        set(item, { state: STATE.UPLOADING });
        await upload(prepared, item);
        set(item, { state: STATE.SAVED });
      } catch (error) {
        item.state = STATE.FAILED;
        item.error = describe(error);
        // A frame that stopped answering will not answer the next photo either:
        // each would be dithered and then wait out the time limit. The rest are
        // left unsent, to be retried once it is awake.
        if (error && error.unreachable) {
          for (const other of items) {
            if (other.state === STATE.WAITING) {
              other.state = STATE.FAILED;
              other.error = "Not sent: the frame stopped answering. Press Retry once it is awake.";
            }
          }
        }
        notify();
      }
    }
  }

  function describe(error) {
    const message = error && error.message ? String(error.message) : "";
    return message || "The photo could not be added";
  }

  // The worker is started when there is something waiting and none is going
  function start() {
    if (!running) {
      running = work().finally(() => {
        running = null;
        // Something may have been added after the worker last looked
        if (items.some((i) => i.state === STATE.WAITING)) start();
      });
    }
    return running;
  }

  return {
    // Add files; each keeps the context it was added with (the album it is for)
    add(files, context = {}) {
      const added = Array.from(files).map((file) => ({
        id: nextId++,
        file,
        name: file.name,
        size: file.size,
        state: STATE.WAITING,
        error: "",
        ...context,
      }));
      items = items.concat(added);
      notify();
      start();
      return added.map((i) => i.id);
    },

    // A failed photo goes to the back of the line and is tried again
    retry(id) {
      const item = items.find((i) => i.id === id);
      if (!item || item.state !== STATE.FAILED) return false;
      set(item, { state: STATE.WAITING, error: "" });
      start();
      return true;
    },

    // Only a photo that is not being worked on can be dropped
    remove(id) {
      const item = items.find((i) => i.id === id);
      if (!item || item.state === STATE.PREPARING || item.state === STATE.UPLOADING) {
        return false;
      }
      items = items.filter((i) => i !== item);
      notify();
      return true;
    },

    clearFinished() {
      items = items.filter(isWorking);
      notify();
    },

    // Whether anything is waiting or in progress
    get busy() {
      return items.some(isWorking);
    },

    get items() {
      return items.map((item) => ({ ...item }));
    },

    // Resolves when the worker has nothing left to do
    async whenIdle() {
      while (running) {
        await running;
      }
    },
  };
}
