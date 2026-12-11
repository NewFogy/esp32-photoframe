// The sync session on the frame (started by pressing its BOOT button): whether
// one is running, whether it may be ended, and the page's side of it -- the
// "I am busy" report that stops the frame ending the sync under a batch of
// photos. See docs/API.md, Sync.

import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { timeoutSignal } from "../utils/timeout";

const POLL_MS = 3000;
const POLL_ENDING_MS = 1000; // a countdown to show
// The frame counts a report for 30 s; repeat well inside that
const HEARTBEAT_MS = 10000;
// A request to the frame that has not answered by now is not going to
const REQUEST_TIMEOUT_MS = 5000;
// After this many failed polls in a row the frame is taken to be unreachable
const UNREACHABLE_AFTER = 2;
// A lost "I am idle again" is sent again this many times, this far apart
const FALSE_RETRIES = 3;
const FALSE_RETRY_MS = 2000;

// A request that has not answered by now is not going to (and, on a browser without
// AbortSignal.timeout, still gets a limit: a hung "busy" report would hold back every later one)
function withTimeout(init = {}, ms = REQUEST_TIMEOUT_MS) {
  return { ...init, signal: timeoutSignal(ms) };
}

export const useSyncStore = defineStore("sync", () => {
  const state = ref(null); // the last GET /api/sync, null until read
  const supported = ref(true); // false on a frame without sync (older firmware)
  const failedPolls = ref(0);
  // Things on this page that are busy; the sync is not ended under any of them
  const busySources = ref({ queue: false, editor: false });
  const endError = ref("");
  const endInFlight = ref(false); // End Sync sent, no answer yet
  const endRequested = ref(false); // End Sync accepted, until the frame says so too

  let polling = false;
  let generation = 0; // a poll chain from an earlier start must not go on
  let pollTimer = null;
  let heartbeatTimer = null;
  let sendPending = null; // the latest busy report not yet sent
  let sending = false;
  let falseRetries = 0;

  const unreachable = computed(() => failedPolls.value >= UNREACHABLE_AFTER);
  const busy = computed(() => busySources.value.queue || busySources.value.editor);
  const queueBusy = busy; // the name the page has always used for it

  const active = computed(() => !!state.value?.active);
  const ending = computed(() => !!state.value?.ending || endRequested.value);
  const done = computed(() => !!state.value?.done);
  const sleeping = computed(() => !!state.value?.sleeping);
  const refreshIn = computed(() => state.value?.refresh_in ?? 0);
  const photosAdded = computed(() => state.value?.photos_added ?? 0);
  const addressShown = computed(() => !!state.value?.address_shown);

  // Why End Sync is not available right now, in words; "" when it is
  const blockedReason = computed(() => {
    if (busySources.value.queue) return "Photos are still being prepared or sent.";
    if (busySources.value.editor) return "A photo is still open for editing.";
    switch (state.value?.blocked) {
      case "uploading":
        return "A photo is still being saved.";
      case "page_busy":
        return "Another page is still adding photos.";
      case "starting":
        return "The frame is still getting ready. Wait a moment.";
      default:
        return "";
    }
  });
  const canEnd = computed(
    () => !!state.value?.can_end && !busy.value && !ending.value && !endInFlight.value
  );

  let refreshSeq = 0; // answers come back in any order: only the latest question counts

  async function refresh() {
    const mine = ++refreshSeq;
    try {
      const response = await fetch("/api/sync", withTimeout());
      if (mine !== refreshSeq) return; // a newer question was asked meanwhile
      if (response.status === 404) {
        supported.value = false;
        state.value = null;
        return;
      }
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
        return;
      }
      const next = await response.json();
      if (mine !== refreshSeq) return;
      state.value = next;
      // A refusal from earlier no longer applies once ending is possible again
      if (next.can_end && !endInFlight.value) endError.value = "";
      supported.value = true;
      failedPolls.value = 0;
      if (state.value.ending || !state.value.active) endRequested.value = false;
    } catch {
      // An answer that was already superseded says nothing about the frame now
      if (mine === refreshSeq) failedPolls.value++;
    }
  }

  // Busy reports go one at a time, the latest state last: two in flight could
  // reach the frame in either order and leave it believing the older one
  async function flushBusy() {
    if (sending) return;
    sending = true;
    try {
      while (sendPending !== null) {
        const value = sendPending;
        sendPending = null;
        try {
          const reply = await fetch(
            "/api/sync/busy",
            withTimeout({
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ busy: value }),
            })
          );
          // The frame was too busy to take it (a refusal like 404 or 400 will not change on a retry)
          if (reply.status >= 500) throw new Error(`HTTP ${reply.status}`);
          falseRetries = 0;
        } catch {
          // A "busy" report is repeated by the heartbeat. A "not busy" is not:
          // lost, the frame would go on waiting for a page that is idle until its
          // 30 s lapse, so it is tried again a few times
          if (value === false && sendPending === null && falseRetries < FALSE_RETRIES) {
            falseRetries++;
            setTimeout(() => {
              if (!busy.value && sendPending === null) sendBusy(false);
            }, FALSE_RETRY_MS);
          }
        }
      }
    } finally {
      sending = false;
    }
  }

  function sendBusy(value) {
    if (!supported.value) return;
    sendPending = value;
    flushBusy();
  }

  // The tab is going away: say so, or the frame waits out the report's 30 s
  function onPageHide() {
    try {
      fetch("/api/sync/busy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ busy: false }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // nothing more can be done
    }
  }

  function setBusy(source, value) {
    if (busySources.value[source] === value) return;
    const wasBusy = busy.value;
    busySources.value = { ...busySources.value, [source]: value };
    if (busy.value === wasBusy) return; // another source keeps it busy (or idle)

    // The heartbeat lives as long as something is busy, not as long as polling
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    sendBusy(busy.value);
    if (busy.value) {
      heartbeatTimer = setInterval(() => sendBusy(true), HEARTBEAT_MS);
      window.addEventListener("pagehide", onPageHide);
    } else {
      window.removeEventListener("pagehide", onPageHide);
    }
  }

  // The upload queue (several photos at once) and the photo editor tell the
  // store when they start and stop having work
  const setQueueBusy = (value) => setBusy("queue", value);
  const setEditorBusy = (value) => setBusy("editor", value);

  // Returns whether the frame took the request. A second tap while the first
  // is on its way does nothing.
  async function endSync() {
    if (endInFlight.value) return false;
    endInFlight.value = true;
    try {
      return await sendEnd();
    } finally {
      endInFlight.value = false;
    }
  }

  async function sendEnd() {
    endError.value = "";
    try {
      const response = await fetch("/api/sync/end", withTimeout({ method: "POST" }));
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

  function schedule(chain) {
    pollTimer = setTimeout(
      async () => {
        if (!polling || chain !== generation) return;
        // A hidden tab does not poll (and so does not keep the frame awake)
        if (document.visibilityState !== "hidden") {
          await refresh();
        }
        // A frame without sync has nothing to watch
        if (polling && chain === generation && supported.value) schedule(chain);
      },
      ending.value ? POLL_ENDING_MS : POLL_MS
    );
  }

  // The first read comes before the first timer is set, so a sync that is
  // already ending is polled at the faster rate from the start
  async function startPolling() {
    if (polling) return;
    polling = true;
    const chain = ++generation;
    await refresh();
    if (polling && chain === generation && supported.value) schedule(chain);
  }

  function stopPolling() {
    polling = false;
    generation++;
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  return {
    state,
    supported,
    unreachable,
    queueBusy,
    endError,
    endInFlight,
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
    setEditorBusy,
    endSync,
    startPolling,
    stopPolling,
  };
});
