<script setup>
import { computed } from "vue";
import { useSyncStore } from "../stores";

// The state is polled by the page around it (MainApp), once the first loads are done
const sync = useSyncStore();

// 161 -> "2:41"
const countdown = computed(() => {
  const seconds = Math.max(0, sync.refreshIn);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
});

const photos = computed(() =>
  sync.photosAdded === 1 ? "1 photo added" : `${sync.photosAdded} photos added`
);
</script>

<template>
  <v-alert
    v-if="sync.active || sync.done"
    class="sync-banner mb-6"
    :type="sync.done ? 'success' : 'info'"
    variant="tonal"
    icon="mdi-sync"
  >
    <template v-if="sync.done">
      <div class="text-subtitle-1">Done</div>
      <div v-if="sync.sleeping">
        The frame is going to sleep. Press its wake button to add more photos.
      </div>
      <div v-else>The frame stays awake.</div>
    </template>

    <template v-else-if="sync.ending">
      <div class="text-subtitle-1">Ending sync</div>
      <div v-if="sync.refreshIn > 0" role="status" aria-live="polite">
        The screen changes in {{ countdown }}. The frame keeps its screen still for at least 3
        minutes after showing its address. You can close this page.
      </div>
      <div v-else role="status" aria-live="polite">Putting a picture back on the screen.</div>
    </template>

    <template v-else>
      <div class="text-subtitle-1">Adding photos</div>
      <div>
        Add your photos below, then tap End Sync.
        <span v-if="sync.photosAdded > 0">{{ photos }}.</span>
      </div>
      <div v-if="sync.addressShown" class="text-body-2 mt-1">
        The screen shows the frame's address. It changes back at least 3 minutes after it appeared,
        once you end the sync.
      </div>
      <div class="d-flex align-center flex-wrap mt-3" style="gap: 12px">
        <v-btn color="primary" :disabled="!sync.canEnd" @click="sync.endSync()">End Sync</v-btn>
        <span v-if="sync.endError" class="text-error" role="alert">{{ sync.endError }}</span>
        <span v-else-if="sync.blockedReason" class="text-body-2" role="status">{{
          sync.blockedReason
        }}</span>
      </div>
    </template>
  </v-alert>
</template>
