<script setup>
// The frame around every page of the app: the top bar, the "device is asleep"
// notice with the keep-alive that detects it, and the footer.
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useAppStore, useSyncStore } from "../stores";
import AppHeader from "./AppHeader.vue";

defineProps({ maxWidth: { type: String, default: "1200px" } });
// The tab came back to the front
const emit = defineEmits(["visible"]);

const appStore = useAppStore();
const syncStore = useSyncStore();

// Keep the device awake while the webapp is open and focused.
// Pause polling when the tab is hidden, and ping immediately on re-focus.
// If a ping fails the device has gone to deep sleep (unreachable), so we
// surface a hint telling the user which physical button wakes their board.
const KEEP_ALIVE_INTERVAL = 30000;
const WAKE_RETRY_INTERVAL = 5000;
let keepAliveInterval = null;
let wakeRetryInterval = null;

const deviceAsleep = ref(false);
// The frame going quiet at the end of a sync is expected (it sleeps), and the banner says so:
// a notice that cannot be closed would cover it
const showAsleepNotice = computed({
  get: () => deviceAsleep.value && !(syncStore.ending || syncStore.done),
  set: (value) => (deviceAsleep.value = value),
});
const wakeupKeyName = computed(() => appStore.systemInfo.wakeup_key_name || "wake button");

async function pingKeepAlive() {
  const alive = await appStore.keepAlive();
  deviceAsleep.value = !alive;
  if (alive) {
    stopWakeRetry();
  } else {
    startWakeRetry();
  }
  return alive;
}

// While the device is unreachable, poll faster so the hint clears promptly
// once the user presses the wakeup button.
function startWakeRetry() {
  if (wakeRetryInterval) return;
  wakeRetryInterval = setInterval(pingKeepAlive, WAKE_RETRY_INTERVAL);
}

function stopWakeRetry() {
  if (wakeRetryInterval) {
    clearInterval(wakeRetryInterval);
    wakeRetryInterval = null;
  }
}

function startKeepAlive() {
  if (keepAliveInterval) return;
  pingKeepAlive();
  keepAliveInterval = setInterval(pingKeepAlive, KEEP_ALIVE_INTERVAL);
}

function stopKeepAlive() {
  if (keepAliveInterval) {
    clearInterval(keepAliveInterval);
    keepAliveInterval = null;
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === "visible") {
    startKeepAlive();
    // Back from another app: the page may want what was missed (a phone freezes it)
    emit("visible");
  } else {
    // Don't poll while hidden/unfocused.
    stopKeepAlive();
    stopWakeRetry();
  }
}

onMounted(() => {
  document.addEventListener("visibilitychange", handleVisibilityChange);
  if (document.visibilityState === "visible") {
    startKeepAlive();
  }
});

onUnmounted(() => {
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  stopKeepAlive();
  stopWakeRetry();
});
</script>

<template>
  <v-app>
    <AppHeader />

    <v-main class="bg-grey-lighten-4">
      <v-container class="py-6" :style="{ maxWidth }">
        <slot />
      </v-container>
    </v-main>

    <!-- Device-asleep hint: shown when the device stops responding to keep-alive -->
    <v-dialog v-model="showAsleepNotice" max-width="440" persistent>
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon icon="mdi-power-sleep" class="mr-2" />
          Device is asleep
        </v-card-title>
        <v-card-text>
          Your photo frame has gone to sleep to save power and is no longer responding. Press the
          <strong>{{ wakeupKeyName }}</strong>
          on the device to wake it, then tap Try again.
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn color="primary" variant="text" @click="pingKeepAlive"> Try again </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-footer
      app
      class="text-center d-flex justify-center align-center flex-wrap"
      style="gap: 4px 16px"
    >
      <span class="text-body-2 text-medium-emphasis">
        {{ appStore.systemInfo.project_name }} {{ appStore.systemInfo.version }}
      </span>
      <!-- A quiet way to the page nobody needs after the first setup -->
      <slot name="footer-links" />
    </v-footer>
  </v-app>
</template>
