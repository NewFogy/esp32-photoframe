<script setup>
import { onMounted, onUnmounted, watch } from "vue";
import { useAppStore, useSettingsStore, useSyncStore } from "../stores";
import FrameShell from "../components/FrameShell.vue";
import AlbumGallery from "../components/AlbumGallery.vue";
import SyncBanner from "../components/SyncBanner.vue";
import ImageUpload from "../components/ImageUpload.vue";
import TimezoneCard from "../components/TimezoneCard.vue";

const appStore = useAppStore();
const settingsStore = useSettingsStore();
const syncStore = useSyncStore();

// The settings and the firmware card are on their own page (SettingsPage): this
// one is for adding photos and nothing else

// Set when the page is left: what is still being awaited must not start timers
let unmounted = false;
let batteryInterval = null;

onMounted(async () => {
  // Load system info first to check for SD card
  await appStore.loadSystemInfo();
  if (unmounted) return;

  // Is a sync (started with the wake button) running on the frame?
  syncStore.startPolling();

  await Promise.all([
    appStore.loadBatteryStatus(),
    appStore.loadAlbums(),
    settingsStore.loadSettings(),
    settingsStore.loadDeviceSettings(),
    settingsStore.loadPalette(),
  ]);
  if (unmounted) return;
  // The albums loaded and the page points at one (the first the frame shows,
  // unless an album was picked): show its photos
  appStore.loadImages(appStore.selectedAlbum);

  // Refresh battery every 30s
  batteryInterval = setInterval(() => appStore.loadBatteryStatus(), 30000);

  // If anything the page needs did not load (the frame was busy, or its Wi-Fi
  // blinked), keep trying: without the details the page cannot tell where
  // photos can go, and without the settings it would save or dither with
  // defaults
  loadRetry = setInterval(async () => {
    const retries = [];
    if (appStore.systemInfoFailed) retries.push(appStore.loadSystemInfo());
    if (!settingsStore.deviceSettingsLoaded) retries.push(settingsStore.loadDeviceSettings());
    if (!settingsStore.processingLoaded) retries.push(settingsStore.loadSettings());
    await Promise.all(retries);
  }, LOAD_RETRY_MS);
});

const LOAD_RETRY_MS = 5000;
let loadRetry = null;

// However the details come to load again (the retry above, "Try now", the end
// of a batch), the albums and photos asked for in the meantime were answered
// without knowing where the photos are kept: ask again
watch(
  () => appStore.systemInfoFailed,
  (failed, wasFailed) => {
    if (wasFailed && !failed) {
      appStore.loadAlbums();
      appStore.loadImages(appStore.selectedAlbum);
    }
  }
);

onUnmounted(() => {
  unmounted = true;
  clearInterval(loadRetry);
  clearInterval(batteryInterval);
  syncStore.stopPolling();
});
</script>

<template>
  <!-- Back from another app: what was missed in the sync, now (a phone freezes the page) -->
  <FrameShell @visible="syncStore.refresh()">
    <SyncBanner />

    <!-- A brand-new frame keeps UTC time until someone says where it is -->
    <TimezoneCard />

    <v-alert
      v-if="
        appStore.systemInfo.has_sdcard &&
        !appStore.systemInfo.sdcard_inserted &&
        !appStore.systemInfo.has_flash_storage
      "
      type="info"
      variant="tonal"
      class="mb-6"
      title="SD Card Not Detected"
      text="This device supports an SD card. To upload images and create multiple albums, please insert one and restart the device."
    ></v-alert>

    <ImageUpload />

    <AlbumGallery
      v-if="appStore.systemInfo.sdcard_inserted || appStore.systemInfo.has_flash_storage"
      class="mt-6"
    />

    <template #footer-links>
      <!-- Not a way out of a photo that is open or being sent: that work would be lost -->
      <span
        v-if="syncStore.queueBusy"
        class="text-body-2 text-disabled settings-link"
        aria-disabled="true"
        title="Finish adding photos first"
      >
        Settings
      </span>
      <router-link v-else to="/settings" class="text-body-2 text-medium-emphasis settings-link">
        Settings
      </router-link>
    </template>
  </FrameShell>
</template>
