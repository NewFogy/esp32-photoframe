<script setup>
// Edit a photo that is already on the frame: open the picture it was made
// from, adjust it, and save the changes back over it. The original is kept
// beside each photo (on frames with an SD card), so an edit re-dithers from
// the picture itself, not the dithered one — and it re-uploads under the same
// name, so it replaces the photo instead of adding a second copy.
import { ref, computed, watch } from "vue";
import { useAppStore, useSettingsStore } from "../stores";
import ImageProcessing from "./ImageProcessing.vue";
import { buildUploadContext } from "../utils/uploadContext.js";
import { preparePhoto, uploadPrepared, UPLOAD_TIMEOUT_MS } from "../utils/photoPipeline.js";

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // The photo to edit: { album, filename } as the gallery lists it
  image: { type: Object, default: null },
});
const emit = defineEmits(["update:modelValue", "saved"]);

const appStore = useAppStore();
const settingsStore = useSettingsStore();

const open = computed({
  get: () => props.modelValue,
  set: (value) => emit("update:modelValue", value),
});

const originalFile = ref(null);
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const imageProcessingRef = ref(null);

// The stored name without its extension: "photo.epdgz" -> "photo", so the edit
// re-uploads as photo.epdgz / photo.jpg / photo_orig.jpg and replaces the photo
const base = computed(() => (props.image?.filename ?? "").replace(/\.[^.]*$/, ""));

async function fetchOriginal() {
  const { album } = props.image;
  const name = `${base.value}_orig.jpg`;
  const response = await fetch(`/api/image?filepath=${encodeURIComponent(`${album}/${name}`)}`);
  if (!response.ok) return null;
  const blob = await response.blob();
  return new File([blob], name, { type: "image/jpeg" });
}

// Opening (or the photo changing) loads the original to edit from; closing
// clears it, so the next open starts fresh
watch(
  () => [props.modelValue, props.image],
  async ([isOpen]) => {
    originalFile.value = null;
    error.value = "";
    if (!isOpen || !props.image) return;
    loading.value = true;
    try {
      originalFile.value = await fetchOriginal();
      if (!originalFile.value) {
        error.value = "This photo has no stored original to edit from.";
      }
    } catch {
      error.value = "Could not load the photo from the frame.";
    } finally {
      loading.value = false;
    }
  },
  { immediate: true }
);

async function save() {
  if (!originalFile.value || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const edits = imageProcessingRef.value?.getUploadParams() ?? {};
    const context = await buildUploadContext(appStore, settingsStore);
    const prepared = await preparePhoto(originalFile.value, context, {
      transform: edits.transform,
      zoom: edits.zoom,
      panX: edits.panX,
      panY: edits.panY,
      baseName: base.value,
    });
    // The original goes back with it: the frame removes the old one when it
    // saves, so leaving it out would lose the ability to edit again
    await uploadPrepared(prepared, props.image.album, fetch, UPLOAD_TIMEOUT_MS, originalFile.value);
    emit("saved");
    open.value = false;
  } catch (saveError) {
    error.value = saveError?.message || "Could not save the changes.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <v-dialog v-model="open" max-width="920">
    <v-card>
      <v-card-title>
        <v-icon icon="mdi-image-edit" class="mr-2" />
        Edit photo
      </v-card-title>
      <v-card-text>
        <v-progress-linear v-if="loading" indeterminate color="primary" class="mb-2" />
        <v-alert v-else-if="error" type="error" variant="tonal" class="mb-2">
          {{ error }}
        </v-alert>
        <ImageProcessing
          v-if="originalFile && !error"
          ref="imageProcessingRef"
          :image-file="originalFile"
          :params="settingsStore.params"
          :palette="settingsStore.palette"
        />
      </v-card-text>
      <v-card-actions>
        <v-btn variant="text" @click="open = false">Cancel</v-btn>
        <v-spacer />
        <v-btn
          color="primary"
          size="large"
          class="px-6"
          :loading="saving"
          :disabled="!originalFile || !!error"
          @click="save"
        >
          <v-icon icon="mdi-check" start />
          Save changes
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
