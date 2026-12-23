<script setup>
// The frame's settings and its firmware, on a page of their own: after the first
// setup nobody needs them, so they are not in the way of adding photos.
import { onMounted, onUnmounted } from "vue";
import { useAppStore, useSettingsStore } from "../stores";
import FrameShell from "../components/FrameShell.vue";
import SettingsPanel from "../components/SettingsPanel.vue";

const appStore = useAppStore();
const settingsStore = useSettingsStore();

const LOAD_RETRY_MS = 5000;
let loadRetry = null;
let batteryInterval = null;
// Set when the page is left: what is still being awaited must not start timers
let unmounted = false;

onMounted(async () => {
  await appStore.loadSystemInfo();
  if (unmounted) return;

  await Promise.all([
    appStore.loadBatteryStatus(),
    appStore.loadAlbums(),
    settingsStore.loadSettings(),
    settingsStore.loadDeviceSettings(),
    settingsStore.loadPalette(),
  ]);
  if (unmounted) return;
  // Changing the layout warns about the selected album's photos, so the page
  // needs to know which album that is and what is in it
  appStore.loadImages(appStore.selectedAlbum);

  batteryInterval = setInterval(() => appStore.loadBatteryStatus(), 30000);

  // Without its settings the page would save defaults over the frame's: keep
  // asking for what did not load
  loadRetry = setInterval(async () => {
    const retries = [];
    if (appStore.systemInfoFailed) retries.push(appStore.loadSystemInfo());
    if (!settingsStore.deviceSettingsLoaded) retries.push(settingsStore.loadDeviceSettings());
    if (!settingsStore.processingLoaded) retries.push(settingsStore.loadSettings());
    await Promise.all(retries);
  }, LOAD_RETRY_MS);
});

onUnmounted(() => {
  unmounted = true;
  clearInterval(loadRetry);
  clearInterval(batteryInterval);
});
</script>

<template>
  <FrameShell>
    <div class="d-flex align-center mb-4">
      <v-btn variant="text" prepend-icon="mdi-arrow-left" to="/" class="back-to-photos">
        Back to photos
      </v-btn>
    </div>

    <v-alert type="info" variant="tonal" density="compact" class="mb-6">
      These are the frame's own settings. They are set once; adding photos is on the first page.
    </v-alert>

    <SettingsPanel />
  </FrameShell>
</template>
