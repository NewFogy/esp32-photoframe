<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useAppStore, useSettingsStore, useSyncStore } from "../stores";

const appStore = useAppStore();
const settingsStore = useSettingsStore();
const syncStore = useSyncStore();

// The panel guard's remaining wait, counted down from what the frame last
// reported; a fresh system-info value re-anchors it. The sync banner counts
// the same wait while a sync is ending, so the chip steps aside then.
const guardWait = ref(0);
let guardInterval = null;
watch(
  () => appStore.systemInfo.refresh_wait_sec,
  (sec) => {
    guardWait.value = Math.max(0, Number(sec) || 0);
  },
  { immediate: true }
);
onMounted(() => {
  guardInterval = setInterval(() => {
    if (guardWait.value > 0) guardWait.value -= 1;
  }, 1000);
});
onUnmounted(() => {
  clearInterval(guardInterval);
  guardInterval = null;
});

const guardCountdown = computed(() => {
  if (guardWait.value <= 0) return "";
  const minutes = Math.floor(guardWait.value / 60);
  return `${minutes}:${String(guardWait.value % 60).padStart(2, "0")}`;
});
const showGuardCountdown = computed(() => guardCountdown.value !== "" && !syncStore.ending);
const sleepDialog = ref(false);
const rotating = ref(false);

const deviceTitle = computed(
  () => settingsStore.deviceSettings.deviceName?.trim() || "ESP32 PhotoFrame"
);

watch(
  deviceTitle,
  (title) => {
    document.title = title;
  },
  { immediate: true }
);

async function handleSleep() {
  await appStore.enterSleep();
  sleepDialog.value = false;
}

const rotateNotice = ref(false);

async function handleRotate() {
  rotating.value = true;
  const changed = await appStore.rotateNow();
  rotating.value = false;
  // A refusal (the panel was refreshed a moment ago) is said, not swallowed
  rotateNotice.value = !changed;
}

function getBatteryColor(level) {
  if (level < 20) return "error";
  if (level < 50) return "warning";
  return "success";
}
</script>

<template>
  <v-app-bar color="primary" density="comfortable">
    <template #prepend>
      <v-img src="/icon.svg" alt="PhotoFrame" width="40" height="40" class="ml-2" />
    </template>

    <v-app-bar-title class="ml-4">{{ deviceTitle }}</v-app-bar-title>

    <template #append>
      <!-- Rotate Now Button -->
      <v-btn
        icon
        class="mr-2"
        :loading="rotating"
        title="Rotate to next image"
        @click="handleRotate"
      >
        <v-icon>mdi-rotate-right</v-icon>
      </v-btn>

      <!-- Sleep Button -->
      <v-btn icon class="mr-2" title="Enter Deep Sleep" @click="sleepDialog = true">
        <v-icon>mdi-sleep</v-icon>
      </v-btn>

      <!-- Battery Status -->
      <v-chip
        v-if="appStore.battery.connected"
        variant="flat"
        :color="getBatteryColor(appStore.battery.level)"
      >
        <v-icon :icon="appStore.battery.charging ? 'mdi-battery-charging' : 'mdi-battery'" start />
        {{ appStore.battery.level }}%
        <span v-if="appStore.battery.charging" class="ml-1">Charging</span>
      </v-chip>
      <v-chip v-else variant="flat" color="grey-darken-1" class="mr-2 text-white">
        <v-icon icon="mdi-power-plug-off" start />
        No Battery
      </v-chip>

      <!-- The panel guard: when the picture may change next -->
      <v-chip
        v-if="showGuardCountdown"
        variant="tonal"
        color="warning"
        class="mr-2 refresh-chip"
        title="The panel keeps its picture for at least 3 minutes after each change"
      >
        <v-icon icon="mdi-timer-sand" start />
        Screen changes in {{ guardCountdown }}
      </v-chip>
    </template>
  </v-app-bar>

  <v-snackbar v-model="rotateNotice" color="warning" timeout="6000" location="bottom">
    {{ appStore.rotateMessage }}
  </v-snackbar>

  <!-- Sleep Confirmation Dialog -->
  <v-dialog v-model="sleepDialog" max-width="400">
    <v-card>
      <v-card-title>Enter Deep Sleep?</v-card-title>
      <v-card-text>
        The device will enter deep sleep mode and stop responding until woken up.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="sleepDialog = false"> Cancel </v-btn>
        <v-btn color="primary" @click="handleSleep"> Sleep </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
