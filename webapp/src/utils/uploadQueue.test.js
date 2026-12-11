import { describe, expect, it, vi } from "vitest";
import { PREPARE_LIMIT_MS, STATE, createUploadQueue, isWorking } from "./uploadQueue.js";

const file = (name, size = 1000) => ({ name, size });

// A step the test finishes by hand, to look at the queue in between
function gate() {
  let open;
  const promise = new Promise((resolve) => (open = resolve));
  return { promise, open };
}

describe("upload queue", () => {
  it("takes a photo through preparing and uploading to saved", async () => {
    const seen = [];
    const queue = createUploadQueue({
      prepare: async (f) => ({ blob: f.name }),
      upload: async (prepared) => seen.push(prepared.blob),
    });
    queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(seen).toEqual(["a.jpg"]);
    expect(queue.items.map((i) => i.state)).toEqual([STATE.SAVED]);
    expect(queue.busy).toBe(false);
  });

  it("reports each state on the way, in order", async () => {
    const states = [];
    const queue = createUploadQueue({
      prepare: async () => ({}),
      upload: async () => {},
      onChange: (items) => states.push(items[0].state),
    });
    queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(states).toEqual([STATE.WAITING, STATE.PREPARING, STATE.UPLOADING, STATE.SAVED]);
  });

  it("works one photo at a time, in the order added", async () => {
    const order = [];
    const g = gate();
    const queue = createUploadQueue({
      prepare: async (f) => {
        order.push(`prepare ${f.name}`);
        if (f.name === "a.jpg") await g.promise;
        return f;
      },
      upload: async (f) => order.push(`upload ${f.name}`),
    });
    queue.add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    await Promise.resolve();

    // While the first is still being prepared, the others wait
    expect(queue.items.map((i) => i.state)).toEqual([
      STATE.PREPARING,
      STATE.WAITING,
      STATE.WAITING,
    ]);
    expect(queue.busy).toBe(true);
    g.open();
    await queue.whenIdle();
    expect(order).toEqual([
      "prepare a.jpg",
      "upload a.jpg",
      "prepare b.jpg",
      "upload b.jpg",
      "prepare c.jpg",
      "upload c.jpg",
    ]);
  });

  it("keeps going after a photo fails, and says why", async () => {
    const queue = createUploadQueue({
      prepare: async (f) => {
        if (f.name === "bad.jpg") throw new Error("This file could not be read");
        return f;
      },
      upload: async () => {},
    });
    queue.add([file("a.jpg"), file("bad.jpg"), file("c.jpg")]);
    await queue.whenIdle();
    expect(queue.items.map((i) => i.state)).toEqual([STATE.SAVED, STATE.FAILED, STATE.SAVED]);
    expect(queue.items[1].error).toBe("This file could not be read");
    expect(queue.busy).toBe(false);
  });

  it("stops sending the rest when the frame stops answering, and they can be retried", async () => {
    const prepared = [];
    let awake = false;
    const queue = createUploadQueue({
      prepare: async (f) => {
        prepared.push(f.name);
        return f.name;
      },
      upload: async () => {
        if (!awake)
          throw Object.assign(new Error("Could not reach the frame."), { unreachable: true });
      },
    });
    queue.add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    await queue.whenIdle();
    // Only the first was prepared: the others were not dithered for nothing
    expect(prepared).toEqual(["a.jpg"]);
    expect(queue.items.map((i) => i.state)).toEqual([STATE.FAILED, STATE.FAILED, STATE.FAILED]);
    expect(queue.items[1].error).toMatch(/Not sent/);
    expect(queue.busy).toBe(false);

    awake = true;
    for (const item of queue.items) queue.retry(item.id);
    await queue.whenIdle();
    expect(queue.items.map((i) => i.state)).toEqual([STATE.SAVED, STATE.SAVED, STATE.SAVED]);
  });

  it("keeps going after an ordinary failure, unlike an unreachable frame", async () => {
    const queue = createUploadQueue({
      prepare: async () => ({}),
      upload: async (_p, item) => {
        if (item.file.name === "a.jpg") throw new Error("Storage full");
      },
    });
    queue.add([file("a.jpg"), file("b.jpg")]);
    await queue.whenIdle();
    expect(queue.items.map((i) => i.state)).toEqual([STATE.FAILED, STATE.SAVED]);
  });

  it("fails a photo that never finishes preparing, so it cannot hold the queue for ever", async () => {
    vi.useFakeTimers();
    try {
      const queue = createUploadQueue({
        prepare: (f) => (f.name === "stuck.jpg" ? new Promise(() => {}) : Promise.resolve({})),
        upload: async () => {},
      });
      queue.add([file("stuck.jpg"), file("next.jpg")]);
      await vi.advanceTimersByTimeAsync(PREPARE_LIMIT_MS + 10);
      await queue.whenIdle();
      expect(queue.items.map((i) => i.state)).toEqual([STATE.FAILED, STATE.SAVED]);
      expect(queue.items[0].error).toMatch(/too long to prepare/);
      expect(queue.busy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives a failure with no message a plain one", async () => {
    const queue = createUploadQueue({
      prepare: async () => {
        throw undefined;
      },
      upload: async () => {},
    });
    queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(queue.items[0].error).toBe("The photo could not be added");
  });

  it("takes a failed upload as a failure too, with the frame's words", async () => {
    const queue = createUploadQueue({
      prepare: async (f) => f,
      upload: async () => {
        throw new Error("The frame did not accept the photo: storage full");
      },
    });
    queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(queue.items[0]).toMatchObject({
      state: STATE.FAILED,
      error: "The frame did not accept the photo: storage full",
    });
  });

  it("retries a failed photo", async () => {
    let attempts = 0;
    const queue = createUploadQueue({
      prepare: async (f) => f,
      upload: async () => {
        if (++attempts === 1) throw new Error("no");
      },
    });
    const [id] = queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(queue.items[0].state).toBe(STATE.FAILED);

    expect(queue.retry(id)).toBe(true);
    expect(queue.items[0]).toMatchObject({ state: expect.stringMatching(/waiting|preparing/) });
    await queue.whenIdle();
    expect(queue.items[0]).toMatchObject({ state: STATE.SAVED, error: "" });
    expect(attempts).toBe(2);
  });

  it("only retries what failed", async () => {
    const queue = createUploadQueue({ prepare: async (f) => f, upload: async () => {} });
    const [id] = queue.add([file("a.jpg")]);
    await queue.whenIdle();
    expect(queue.retry(id)).toBe(false); // saved
    expect(queue.retry(999)).toBe(false); // unknown
  });

  it("can add more while it is working", async () => {
    const g = gate();
    const uploaded = [];
    const queue = createUploadQueue({
      prepare: async (f) => {
        if (f.name === "a.jpg") await g.promise;
        return f;
      },
      upload: async (f) => uploaded.push(f.name),
    });
    queue.add([file("a.jpg")]);
    await Promise.resolve();
    queue.add([file("b.jpg")]);
    g.open();
    await queue.whenIdle();
    expect(uploaded).toEqual(["a.jpg", "b.jpg"]);
  });

  it("starts again for photos added after it went idle", async () => {
    const uploaded = [];
    const queue = createUploadQueue({
      prepare: async (f) => f,
      upload: async (f) => uploaded.push(f.name),
    });
    queue.add([file("a.jpg")]);
    await queue.whenIdle();
    queue.add([file("b.jpg")]);
    await queue.whenIdle();
    expect(uploaded).toEqual(["a.jpg", "b.jpg"]);
  });

  it("keeps the context a photo was added with", async () => {
    const albums = [];
    const queue = createUploadQueue({
      prepare: async (f) => f,
      upload: async (_prepared, item) => albums.push(item.album),
    });
    queue.add([file("a.jpg")], { album: "Holiday" });
    queue.add([file("b.jpg")], { album: "Family" });
    await queue.whenIdle();
    expect(albums).toEqual(["Holiday", "Family"]);
  });

  it("drops a waiting or finished photo but not one in progress", async () => {
    const g = gate();
    const queue = createUploadQueue({
      prepare: async (f) => {
        if (f.name === "a.jpg") await g.promise;
        return f;
      },
      upload: async () => {},
    });
    const [a, b] = queue.add([file("a.jpg"), file("b.jpg")]);
    await Promise.resolve();
    expect(queue.remove(a)).toBe(false); // being prepared
    expect(queue.remove(b)).toBe(true); // waiting
    g.open();
    await queue.whenIdle();
    expect(queue.items.map((i) => i.name)).toEqual(["a.jpg"]);
    expect(queue.remove(a)).toBe(true); // saved: may go
    expect(queue.items).toEqual([]);
  });

  it("clears the finished photos and keeps the rest", async () => {
    const g = gate();
    const queue = createUploadQueue({
      prepare: async (f) => {
        if (f.name === "c.jpg") await g.promise;
        if (f.name === "b.jpg") throw new Error("no");
        return f;
      },
      upload: async () => {},
    });
    queue.add([file("a.jpg"), file("b.jpg"), file("c.jpg"), file("d.jpg")]);
    // a saved, b failed, c is being prepared, d waits
    await vi.waitFor(() => expect(queue.items[2].state).toBe(STATE.PREPARING));
    queue.clearFinished();
    expect(queue.items.map((i) => i.name)).toEqual(["c.jpg", "d.jpg"]);
    g.open();
    await queue.whenIdle();
  });

  it("is busy exactly while something is waiting or in progress", async () => {
    const queue = createUploadQueue({ prepare: async (f) => f, upload: async () => {} });
    expect(queue.busy).toBe(false);
    queue.add([file("a.jpg")]);
    expect(queue.busy).toBe(true);
    await queue.whenIdle();
    expect(queue.busy).toBe(false);
  });

  it("hands the UI copies it cannot change the queue through", async () => {
    let snapshot;
    const queue = createUploadQueue({
      prepare: async (f) => f,
      upload: async () => {},
      onChange: (items) => (snapshot = items),
    });
    queue.add([file("a.jpg")]);
    snapshot[0].state = "hacked";
    await queue.whenIdle();
    expect(queue.items[0].state).toBe(STATE.SAVED);
  });

  it("tells working states from finished ones", () => {
    expect(isWorking({ state: STATE.WAITING })).toBe(true);
    expect(isWorking({ state: STATE.PREPARING })).toBe(true);
    expect(isWorking({ state: STATE.UPLOADING })).toBe(true);
    expect(isWorking({ state: STATE.SAVED })).toBe(false);
    expect(isWorking({ state: STATE.FAILED })).toBe(false);
  });
});
