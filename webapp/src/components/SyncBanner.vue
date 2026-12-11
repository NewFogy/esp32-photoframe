<script setup>
import { computed } from "vue";
import { useSyncStore, useUploadsStore } from "../stores";

// The state is polled by the page around it (MainApp), once the first loads are done
const sync = useSyncStore();
const uploads = useUploadsStore();

// Photos of this batch that did not go: ending the sync leaves them behind
const failed = computed(() => uploads.items.filter((i) => i.state === "failed").length);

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
    :color="sync.done ? 'success' : 'primary'"
    variant="tonal"
    icon="mdi-sync"
    role="region"
    aria-label="Sync with the frame"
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
      <!-- Not a live region: it changes every second -->
      <div v-if="sync.unreachable">
        The frame has stopped answering. It is probably putting its picture back and going to sleep,
        which can take a few minutes. You can close this page.
      </div>
      <div v-else-if="sync.refreshIn > 0">
        The screen changes in {{ countdown }}. The frame keeps its screen still for at least 3
        minutes after showing its address. You can close this page.
      </div>
      <div v-else>Putting a picture back on the screen.</div>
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
      <div v-if="sync.unreachable" class="mt-1" role="status">
        Cannot reach the frame. It may have gone to sleep: press its wake button.
      </div>
      <div class="d-flex align-center flex-wrap mt-3" style="gap: 12px">
        <v-btn color="primary" :disabled="!sync.canEnd || sync.unreachable" @click="sync.endSync()"
          >End Sync</v-btn
        >
        <span v-if="sync.endError" class="text-error" role="alert">{{ sync.endError }}</span>
        <span v-else-if="sync.blockedReason" class="text-body-2" role="status">{{
          sync.blockedReason
        }}</span>
        <span v-else-if="failed" class="text-body-2 text-warning-darken-2" role="status">
          {{ failed === 1 ? "1 photo" : `${failed} photos` }} did not go through and will be left
          behind if you end the sync now.
        </span>
      </div>
    </template>
  </v-alert>
</template>
