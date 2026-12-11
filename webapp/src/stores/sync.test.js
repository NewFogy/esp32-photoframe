// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useSyncStore } from "./sync.js";
import { fakeFetch, jsonResponse, textResponse } from "../test/fakeFetch.js";

const SYNC = {
  active: true,
  ending: false,
  done: false,
  address_shown: true,
  can_end: true,
  blocked: "ok",
  photos_added: 2,
  refresh_in: 0,
};

const used = [];

function storeWith(routes = {}) {
  setActivePinia(createPinia());
  const fetch = fakeFetch({ "GET /api/sync": SYNC, ...routes });
  vi.stubGlobal("fetch", fetch);
  const store = useSyncStore();
  used.push(store);
  return { store, fetch };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  // A store that is still busy keeps a timer and a pagehide listener
  for (const store of used.splice(0)) {
    store.setQueueBusy(false);
    store.setEditorBusy(false);
    store.stopPolling();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sync store: state", () => {
  it("reads the sync state", async () => {
    const { store } = storeWith();
    await store.refresh();
    expect(store.active).toBe(true);
    expect(store.canEnd).toBe(true);
    expect(store.photosAdded).toBe(2);
    expect(store.addressShown).toBe(true);
    expect(store.ending).toBe(false);
  });

  it("knows a frame without sync (older firmware answers 404)", async () => {
    const { store } = storeWith({ "GET /api/sync": textResponse("This URI does not exist", 404) });
    await store.refresh();
    expect(store.supported).toBe(false);
    expect(store.active).toBe(false);
  });

  it("keeps the last state when the frame cannot be reached, and says so", async () => {
    const { store } = storeWith();
    await store.refresh();
    vi.stubGlobal("fetch", fakeFetch({ "GET /api/sync": new TypeError("Failed to fetch") }));
    await store.refresh();
    await store.refresh();
    expect(store.unreachable).toBe(true);
    expect(store.active).toBe(true); // what was last known stays
  });

  it("does not let a slow old answer undo a newer one", async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    let calls = 0;
    const { store } = storeWith({
      "GET /api/sync": async () => {
        calls++;
        if (calls === 1) {
          await gate; // the first question is answered last
          return { ...SYNC, ending: false, can_end: true };
        }
        return { ...SYNC, ending: true, can_end: false };
      },
    });
    const slow = store.refresh();
    await store.refresh(); // the newer one: the frame is ending
    release();
    await slow;
    expect(store.ending).toBe(true);
    expect(store.canEnd).toBe(false);
  });

  it("does not count a failed poll that a newer answer already replaced", async () => {
    let release;
    const gate = new Promise((_resolve, reject) => (release = reject));
    let calls = 0;
    const { store } = storeWith({
      "GET /api/sync": async () => {
        calls++;
        if (calls === 1) await gate; // the first question dies late
        return SYNC;
      },
    });
    const slow = store.refresh();
    await store.refresh(); // answered
    release(new TypeError("Failed to fetch"));
    await slow;
    await store.refresh();
    expect(store.unreachable).toBe(false);
  });

  it("ignores a web page answered in place of the state", async () => {
    const { store } = storeWith({ "GET /api/sync": textResponse("<html></html>", 200) });
    await store.refresh();
    expect(store.active).toBe(false);
  });

  it("explains why ending is not available", async () => {
    const { store } = storeWith({
      "GET /api/sync": { ...SYNC, can_end: false, blocked: "uploading" },
    });
    await store.refresh();
    expect(store.canEnd).toBe(false);
    expect(store.blockedReason).toBe("A photo is still being saved.");

    vi.stubGlobal(
      "fetch",
      fakeFetch({ "GET /api/sync": { ...SYNC, can_end: false, blocked: "page_busy" } })
    );
    await store.refresh();
    expect(store.blockedReason).toBe("Another page is still adding photos.");
  });
});

describe("sync store: the page's busy report", () => {
  it("reports busy at once and repeats it while the queue works", async () => {
    const { store, fetch } = storeWith();
    store.setQueueBusy(true);
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body)).toEqual([{ busy: true }]);

    await vi.advanceTimersByTimeAsync(10000);
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(3);
    expect(fetch.to("POST /api/sync/busy").every((c) => c.body.busy === true)).toBe(true);
  });

  it("reports not busy once, and stops repeating, when the queue is done", async () => {
    const { store, fetch } = storeWith();
    store.setQueueBusy(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQueueBusy(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body)).toEqual([
      { busy: true },
      { busy: false },
    ]);
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(2);
  });

  it("sends a lost 'not busy' again, a few times, so the frame does not wait it out", async () => {
    let failures = 2;
    const { store, fetch } = storeWith({
      "POST /api/sync/busy": (request) => {
        if (request.body.busy === false && failures-- > 0) return new TypeError("Failed to fetch");
        return { status: "success" };
      },
    });
    store.setQueueBusy(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQueueBusy(false);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    const sent = fetch.to("POST /api/sync/busy").map((c) => c.body.busy);
    expect(sent).toEqual([true, false, false, false]);
    // Answered: no more
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(4);
  });

  it("sends a 'not busy' again when the frame answered with a server error", async () => {
    let failures = 1;
    const { store, fetch } = storeWith({
      "POST /api/sync/busy": (request) =>
        request.body.busy === false && failures-- > 0
          ? textResponse("busy", 503)
          : { status: "success" },
    });
    store.setQueueBusy(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQueueBusy(false);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body.busy)).toEqual([true, false, false]);
  });

  it("has a limit on its requests even without AbortSignal.timeout", async () => {
    vi.stubGlobal("AbortSignal", {});
    const { store, fetch } = storeWith();
    await store.refresh();
    expect(fetch.mock.calls[0][1].signal).toBeDefined();
  });

  it("does not send a retried 'not busy' over work that began meanwhile", async () => {
    const { store, fetch } = storeWith({
      "POST /api/sync/busy": (request) =>
        request.body.busy === false ? new TypeError("Failed to fetch") : { status: "success" },
    });
    store.setQueueBusy(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQueueBusy(false);
    await vi.advanceTimersByTimeAsync(0);
    store.setQueueBusy(true); // a new batch starts before the retry
    await vi.advanceTimersByTimeAsync(2000);
    const sent = fetch.to("POST /api/sync/busy").map((c) => c.body.busy);
    expect(sent.slice(-1)).toEqual([true]);
  });

  it("says nothing new when the busy state did not change", () => {
    const { store, fetch } = storeWith();
    store.setQueueBusy(false);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(0);
    store.setQueueBusy(true);
    store.setQueueBusy(true);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(1);
  });

  it("blocks ending while the queue is busy, whatever the frame says", async () => {
    const { store } = storeWith();
    await store.refresh();
    store.setQueueBusy(true);
    expect(store.canEnd).toBe(false);
    expect(store.blockedReason).toBe("Photos are still being prepared or sent.");
    store.setQueueBusy(false);
    expect(store.canEnd).toBe(true);
  });

  it("does not report to a frame without sync", async () => {
    const { store, fetch } = storeWith({ "GET /api/sync": textResponse("no", 404) });
    await store.refresh();
    fetch.reset();
    store.setQueueBusy(true);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(0);
  });
});

describe("sync store: what is busy", () => {
  it("is busy while either the queue or the editor is, and reports once for both", async () => {
    const { store, fetch } = storeWith();
    store.setQueueBusy(true);
    store.setEditorBusy(true);
    expect(store.queueBusy).toBe(true);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(1); // the editor added nothing new

    store.setQueueBusy(false);
    expect(store.queueBusy).toBe(true); // the editor still has a photo
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(1);

    store.setEditorBusy(false);
    expect(store.queueBusy).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body.busy)).toEqual([true, false]);
  });

  it("says what is holding End Sync back", async () => {
    const { store } = storeWith();
    await store.refresh();
    store.setEditorBusy(true);
    expect(store.blockedReason).toBe("A photo is still open for editing.");
    expect(store.canEnd).toBe(false);
    store.setQueueBusy(true);
    expect(store.blockedReason).toBe("Photos are still being prepared or sent.");
  });

  it("keeps reporting after polling stops: the heartbeat belongs to the work", async () => {
    const { store, fetch } = storeWith();
    store.startPolling();
    store.setQueueBusy(true);
    store.stopPolling();
    fetch.reset();
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(1);
    store.setQueueBusy(false);
  });

  it("sends the reports one at a time and the latest last", async () => {
    // The first report is slow to be answered; a busy -> idle -> busy flip meanwhile
    let release;
    const first = new Promise((resolve) => (release = resolve));
    let calls = 0;
    const { store, fetch } = storeWith({
      "POST /api/sync/busy": async () => {
        if (++calls === 1) await first;
        return { status: "success" };
      },
    });
    store.setQueueBusy(true);
    store.setQueueBusy(false);
    store.setQueueBusy(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("POST /api/sync/busy")).toHaveLength(1); // the rest wait their turn
    release();
    await vi.advanceTimersByTimeAsync(0);
    // Not busy was superseded: only the first and the latest go out
    expect(fetch.to("POST /api/sync/busy").map((c) => c.body.busy)).toEqual([true, true]);
    store.setQueueBusy(false);
  });

  it("tells the frame it is no longer busy when the tab goes away", async () => {
    const { store, fetch } = storeWith();
    store.setQueueBusy(true);
    fetch.reset();
    window.dispatchEvent(new Event("pagehide"));
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]).toMatchObject({ method: "POST", path: "/api/sync/busy" });
    expect(fetch.calls[0].body).toEqual({ busy: false });
    expect(fetch.mock.calls[0][1].keepalive).toBe(true);

    // Not once the work is done: nothing to take back
    store.setQueueBusy(false);
    fetch.reset();
    window.dispatchEvent(new Event("pagehide"));
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("sync store: an unreachable frame", () => {
  it("is taken as unreachable after two failed polls in a row, and clears on an answer", async () => {
    const { store } = storeWith({ "GET /api/sync": new TypeError("Failed to fetch") });
    await store.refresh();
    expect(store.unreachable).toBe(false); // one blip is not enough
    await store.refresh();
    expect(store.unreachable).toBe(true);

    vi.stubGlobal("fetch", fakeFetch({ "GET /api/sync": SYNC }));
    await store.refresh();
    expect(store.unreachable).toBe(false);
  });

  it("gives each request a time limit", async () => {
    const { store, fetch } = storeWith();
    await store.refresh();
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("forgets a requested end when the sync is over", async () => {
    const { store } = storeWith({
      "POST /api/sync/end": { status: "ending" },
      "GET /api/sync": SYNC,
    });
    await store.endSync();
    expect(store.ending).toBe(true);
    vi.stubGlobal("fetch", fakeFetch({ "GET /api/sync": { ...SYNC, active: false } }));
    await store.refresh();
    expect(store.ending).toBe(false);
  });
});

describe("sync store: ending", () => {
  it("ends the sync and shows it ending", async () => {
    const { store, fetch } = storeWith({
      "POST /api/sync/end": { status: "ending", refresh_in: 120 },
      "GET /api/sync": () => ({ ...SYNC, ending: true, can_end: false, refresh_in: 120 }),
    });
    expect(await store.endSync()).toBe(true);
    expect(fetch.to("POST /api/sync/end")).toHaveLength(1);
    expect(store.ending).toBe(true);
    expect(store.refreshIn).toBe(120);
    expect(store.canEnd).toBe(false);
  });

  it("shows it ending as soon as the frame accepts, before the next poll", async () => {
    const { store } = storeWith({
      "POST /api/sync/end": { status: "ending", refresh_in: 120 },
      "GET /api/sync": SYNC, // the frame's answer has not caught up
    });
    await store.endSync();
    expect(store.ending).toBe(true);
  });

  it("forgets a refusal once ending is possible again", async () => {
    let canEnd = false;
    const { store } = storeWith({
      "GET /api/sync": () => ({ ...SYNC, can_end: canEnd, blocked: canEnd ? "ok" : "uploading" }),
      "POST /api/sync/end": jsonResponse({ message: "A photo is still being saved." }, 409),
    });
    await store.refresh();
    await store.endSync();
    expect(store.endError).toBe("A photo is still being saved.");
    canEnd = true;
    await store.refresh();
    expect(store.endError).toBe("");
  });

  it("explains that the frame is still getting ready", async () => {
    const { store } = storeWith({
      "GET /api/sync": { ...SYNC, can_end: false, blocked: "starting" },
    });
    await store.refresh();
    expect(store.blockedReason).toBe("The frame is still getting ready. Wait a moment.");
  });

  it("sends one request for two quick taps on End Sync", async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const { store, fetch } = storeWith({
      "POST /api/sync/end": async () => {
        await gate;
        return { status: "ending", refresh_in: 120 };
      },
    });
    await store.refresh();
    const first = store.endSync();
    expect(store.endInFlight).toBe(true);
    expect(store.canEnd).toBe(false);
    expect(await store.endSync()).toBe(false); // the second tap
    release();
    expect(await first).toBe(true);
    expect(fetch.to("POST /api/sync/end")).toHaveLength(1);
    expect(store.endInFlight).toBe(false);
  });

  it("lets End Sync be tried again after a refusal", async () => {
    const { store, fetch } = storeWith({
      "POST /api/sync/end": jsonResponse({ message: "A photo is still being saved." }, 409),
    });
    await store.endSync();
    await store.endSync();
    expect(fetch.to("POST /api/sync/end")).toHaveLength(2);
  });

  it("passes on the frame's reason when ending is refused", async () => {
    const { store } = storeWith({
      "POST /api/sync/end": jsonResponse(
        { status: "error", reason: "uploading", message: "A photo is still being saved." },
        409
      ),
    });
    expect(await store.endSync()).toBe(false);
    expect(store.endError).toBe("A photo is still being saved.");
    expect(store.ending).toBe(false);
  });

  it("says when the frame cannot be reached", async () => {
    const { store } = storeWith({ "POST /api/sync/end": new TypeError("Failed to fetch") });
    expect(await store.endSync()).toBe(false);
    expect(store.endError).toMatch(/Could not reach the frame/);
  });

  it("forgets an old error on the next try", async () => {
    const { store } = storeWith({
      "POST /api/sync/end": jsonResponse({ message: "A photo is still being saved." }, 409),
    });
    await store.endSync();
    vi.stubGlobal("fetch", fakeFetch({ "POST /api/sync/end": { status: "ending" } }));
    await store.endSync();
    expect(store.endError).toBe("");
  });
});

describe("sync store: polling", () => {
  it("polls every few seconds, faster while ending, and stops", async () => {
    const { store, fetch } = storeWith();
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("GET /api/sync")).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch.to("GET /api/sync")).toHaveLength(2);

    store.stopPolling();
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch.to("GET /api/sync")).toHaveLength(2);
  });

  it("polls once a second while the sync is ending", async () => {
    const { store, fetch } = storeWith({ "GET /api/sync": { ...SYNC, ending: true } });
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    fetch.reset();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch.to("GET /api/sync").length).toBeGreaterThanOrEqual(3);
    store.stopPolling();
  });

  it("does not poll twice if started twice", async () => {
    const { store, fetch } = storeWith();
    store.startPolling();
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.to("GET /api/sync")).toHaveLength(1);
    store.stopPolling();
  });

  it("stops watching a frame that has no sync", async () => {
    const { store, fetch } = storeWith({ "GET /api/sync": textResponse("no", 404) });
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    fetch.reset();
    await vi.advanceTimersByTimeAsync(20000);
    expect(fetch.to("GET /api/sync")).toHaveLength(0);
  });

  it("does not run two poll chains after a quick stop and start", async () => {
    const { store, fetch } = storeWith();
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    store.stopPolling();
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    fetch.reset();
    await vi.advanceTimersByTimeAsync(9000);
    expect(fetch.to("GET /api/sync")).toHaveLength(3); // one chain, every 3 s
    store.stopPolling();
  });

  it("does not poll a hidden tab", async () => {
    const { store, fetch } = storeWith();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    store.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    fetch.reset();
    await vi.advanceTimersByTimeAsync(9000);
    expect(fetch.to("GET /api/sync")).toHaveLength(0);
    store.stopPolling();
  });
});
