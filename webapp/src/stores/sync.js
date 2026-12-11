// The sync session on the frame (started by pressing its BOOT button): whether
// one is running, whether it may be ended, and the page's side of it -- the
// "I am busy" report that stops the frame ending the sync under a batch of
// photos. See docs/API.md, Sync.

import { defineStore } from "pinia";
import { computed, ref } from "vue";

const POLL_MS = 3000;
const POLL_ENDING_MS = 1000; // a countdown to show
// The frame counts a report for 30 s; repeat well inside that
const HEARTBEAT_MS = 10000;

export const useSyncStore = defineStore("sync", () => {
  const state = ref(null); // the last GET /api/sync, null until read
  const supported = ref(true); // false on a frame without sync (older firmware)
  const unreachable = ref(false);
  const queueBusy = ref(false); // photos are being prepared or sent
  const endError = ref("");
  const endRequested = ref(false); // End Sync accepted, until the frame says so too

  let polling = false;
  let pollTimer = null;
  let heartbeatTimer = null;

  const active = computed(() => !!state.value?.active);
  const ending = computed(() => !!state.value?.ending || endRequested.value);
  const done = computed(() => !!state.value?.done);
  const sleeping = computed(() => !!state.value?.sleeping);
  const refreshIn = computed(() => state.value?.refresh_in ?? 0);
  const photosAdded = computed(() => state.value?.photos_added ?? 0);
  const addressShown = computed(() => !!state.value?.address_shown);

  // Why End Sync is not available right now, in words; "" when it is
  const blockedReason = computed(() => {
    if (queueBusy.value) return "Photos are still being prepared or sent.";
    switch (state.value?.blocked) {
      case "uploading":
        return "A photo is still being saved.";
      case "page_busy":
        return "Another page is still adding photos.";
      default:
        return "";
    }
  });
  const canEnd = computed(() => !!state.value?.can_end && !queueBusy.value && !ending.value);

  async function refresh() {
    try {
      const response = await fetch("/api/sync");
      if (response.status === 404) {
        supported.value = false;
        state.value = null;
        return;
      }
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
        return;
      }
      state.value = await response.json();
      supported.value = true;
      unreachable.value = false;
      if (state.value.ending) endRequested.value = false;
    } catch {
      unreachable.value = true;
    }
  }

  async function sendBusy(busy) {
    if (!supported.value) return;
    try {
      await fetch("/api/sync/busy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ busy }),
      });
    } catch {
      // The next report tries again; the frame lets a lapsed one go on its own
    }
  }

  // The queue tells the store when it starts and stops having work
  function setQueueBusy(busy) {
    if (queueBusy.value === busy) return;
    queueBusy.value = busy;
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    sendBusy(busy);
    if (busy) {
      heartbeatTimer = setInterval(() => sendBusy(true), HEARTBEAT_MS);
    }
  }

  // Returns whether the frame took the request
  async function endSync() {
    endError.value = "";
    try {
      const response = await fetch("/api/sync/end", { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (response.ok) {
        endRequested.value = true;
        await refresh();
        return true;
      }
      endError.value = body.message || "Could not end the sync.";
    } catch {
      endError.value = "Could not reach the frame. Check that it is awake and try again.";
    }
    await refresh();
    return false;
  }

  function schedule() {
    pollTimer = setTimeout(
      async () => {
        // A hidden tab does not poll (and so does not keep the frame awake)
        if (document.visibilityState !== "hidden") {
          await refresh();
        }
        if (polling) schedule();
      },
      ending.value ? POLL_ENDING_MS : POLL_MS
    );
  }

  // The first read comes before the first timer is set, so a sync that is
  // already ending is polled at the faster rate from the start
  async function startPolling() {
    if (polling) return;
    polling = true;
    await refresh();
    if (polling) schedule();
  }

  function stopPolling() {
    polling = false;
    clearTimeout(pollTimer);
    pollTimer = null;
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  return {
    state,
    supported,
    unreachable,
    queueBusy,
    endError,
    active,
    ending,
    done,
    sleeping,
    refreshIn,
    photosAdded,
    addressShown,
    blockedReason,
    canEnd,
    refresh,
    setQueueBusy,
    endSync,
    startPolling,
    stopPolling,
  };
});
