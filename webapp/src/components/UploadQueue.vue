<script setup>
import { computed } from "vue";
import { useAppStore, useUploadsStore } from "../stores";

const uploads = useUploadsStore();
const app = useAppStore();

const LABELS = {
  waiting: "Waiting",
  preparing: "Preparing",
  uploading: "Uploading",
  saved: "Saved",
  failed: "Failed",
};

const total = computed(() => uploads.items.length);
const saved = computed(() => uploads.items.filter((i) => i.state === "saved").length);
const failed = computed(() => uploads.items.filter((i) => i.state === "failed").length);
const working = computed(() =>
  uploads.items.some((i) => ["waiting", "preparing", "uploading"].includes(i.state))
);
const percent = computed(() => (total.value ? Math.round((saved.value / total.value) * 100) : 0));
const finished = computed(() => total.value > 0 && !working.value);

// Albums the photos in the list are going to that are kept in storage: their
// photos are saved, but the frame does not show them until the album is on
// display. Said after they are saved too, when it matters most; a photo that
// failed is not going anywhere
const storageAlbums = computed(() => {
  const names = new Set(
    uploads.items.filter((i) => i.state !== "failed" && i.album).map((i) => i.album)
  );
  return [...names].filter((name) => app.albums.some((a) => a.name === name && !a.enabled));
});

const summary = computed(() => {
  if (working.value) return `${saved.value} of ${total.value} saved`;
  if (failed.value) return `${saved.value} of ${total.value} saved, ${failed.value} failed`;
  return `All ${total.value} saved`;
});
</script>

<template>
  <v-card v-if="uploads.items.length" class="upload-queue" variant="outlined">
    <v-card-title class="d-flex align-center text-subtitle-1">
      Adding photos
      <v-spacer />
      <span class="text-body-2 text-medium-emphasis" role="status" aria-live="polite">{{
        summary
      }}</span>
    </v-card-title>
    <v-progress-linear
      :model-value="percent"
      :color="failed && finished ? 'warning' : 'primary'"
      height="4"
      aria-label="Photos saved"
    />
    <!-- A phone that locks its screen or switches app stops this page's timers
         (and with them its "busy" report to the frame) -->
    <div v-if="working" class="text-body-2 text-medium-emphasis px-4 pt-3">
      Keep this page open until they are all saved.
    </div>
    <v-alert
      v-if="storageAlbums.length"
      type="warning"
      variant="tonal"
      density="compact"
      class="mx-4 mt-3"
    >
      {{ storageAlbums.join(", ") }} {{ storageAlbums.length === 1 ? "is" : "are" }} in storage: the
      frame does not show these photos until you put the album on display.
    </v-alert>
    <v-list density="compact" lines="two">
      <v-list-item v-for="item in uploads.items" :key="item.id" :data-state="item.state">
        <template #prepend>
          <v-progress-circular
            v-if="item.state === 'preparing' || item.state === 'uploading'"
            indeterminate
            size="22"
            width="3"
            color="primary"
            class="mr-3"
          />
          <v-icon
            v-else-if="item.state === 'saved'"
            icon="mdi-check-circle"
            color="success"
            class="mr-3"
          />
          <v-icon
            v-else-if="item.state === 'failed'"
            icon="mdi-alert-circle"
            color="error"
            class="mr-3"
          />
          <v-icon v-else icon="mdi-image-outline" color="grey" class="mr-3" />
        </template>
        <v-list-item-title>{{ item.name }}</v-list-item-title>
        <!-- Not v-list-item-subtitle: its 60% opacity makes the failure text too faint to read -->
        <div
          class="text-body-2 queue-status"
          :class="item.state === 'failed' ? 'text-error' : 'text-medium-emphasis'"
        >
          {{ LABELS[item.state] }}<span v-if="item.error">: {{ item.error }}</span>
          <span v-if="item.album" class="ml-2 text-medium-emphasis">to {{ item.album }}</span>
        </div>
        <template #append>
          <v-btn
            v-if="item.state === 'failed'"
            size="small"
            variant="tonal"
            prepend-icon="mdi-refresh"
            :aria-label="`Retry ${item.name}`"
            @click="uploads.retry(item.id)"
          >
            Retry
          </v-btn>
          <v-btn
            v-if="item.state === 'waiting' || item.state === 'failed' || item.state === 'saved'"
            icon="mdi-close"
            size="small"
            variant="text"
            :aria-label="`Remove ${item.name} from the list`"
            @click="uploads.remove(item.id)"
          />
        </template>
      </v-list-item>
    </v-list>
    <v-card-actions v-if="finished">
      <v-spacer />
      <v-btn variant="text" @click="uploads.clearFinished()">Clear list</v-btn>
    </v-card-actions>
  </v-card>
</template>
