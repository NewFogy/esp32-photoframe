<script setup>
import { ref, onMounted, onUnmounted, computed, watch } from "vue";
import { useAppStore, useSettingsStore, useSyncStore, useUploadsStore } from "../stores";
import ImageProcessing from "./ImageProcessing.vue";
import UploadQueue from "./UploadQueue.vue";
import { IDENTITY, orientCanvas } from "../utils/orientation";
import ProcessingControls from "./ProcessingControls.vue";
import { wideEdit } from "../utils/uiPrefs";
import { uploadBaseName } from "../utils/uploadName";
import { UPLOAD_TIMEOUT_MS, isTimeout, timeoutSignal } from "../utils/photoPipeline";

const appStore = useAppStore();
const settingsStore = useSettingsStore();
const uploadsStore = useUploadsStore();

// A touch screen has nothing to click or to drag a file onto
const touchScreen =
  typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
const syncStore = useSyncStore();

function toggleWideEdit() {
  wideEdit.value = !wideEdit.value;
}

// In wide-edit mode the processing controls render next to the preview (as well
// as in Settings > Processing); both bind the same store, so these mirror the
// handlers there.
function onParamsUpdate(newParams) {
  Object.assign(settingsStore.params, newParams);
}

function onPresetChange(preset) {
  if (preset !== "custom") {
    settingsStore.applyPreset(preset);
  }
}

const fileInput = ref(null);
const uploading = ref(false);
const uploadProgress = ref(0);
const selectedFile = ref(null);
const showPreview = ref(false);
const processedResult = ref(null);
const sourceCanvas = ref(null);
const imageProcessingRef = ref(null);

// Display dimensions
// Display dimensions
// Display dimensions from store
const displayWidth = computed(() => appStore.systemInfo.width);
const displayHeight = computed(() => appStore.systemInfo.height);
const THUMBNAIL_MAX_DIM = 400;

const hasAiKey = computed(() => {
  const keys = settingsStore.deviceSettings.aiCredentials;
  return !!(keys?.openaiApiKey || keys?.googleApiKey);
});

// The albums a photo can go to, each with whether the frame shows it
const albumChoices = computed(() =>
  appStore.sortedAlbums.map((album) => ({
    title: `${album.name} (${album.enabled ? "On display" : "Storage"})`,
    value: album.name,
  }))
);

const canSaveToAlbum = computed(() => {
  return appStore.systemInfo.sdcard_inserted || appStore.systemInfo.has_flash_storage;
});

const formatStorageBytes = (bytes) => {
  if (!bytes) return "0 MB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
};
const storageUsedMBString = computed(() => formatStorageBytes(appStore.systemInfo.storage_used));
const storageTotalMBString = computed(() => formatStorageBytes(appStore.systemInfo.storage_total));
const storageUsedPercent = computed(() => {
  const total = appStore.systemInfo.storage_total || 1;
  const used = appStore.systemInfo.storage_used || 0;
  return Math.round((used / total) * 100);
});
const storageColor = computed(() => {
  const pct = storageUsedPercent.value;
  if (pct > 90) return "error";
  if (pct > 75) return "warning";
  return "success";
});

// Image processor library
let imageProcessor = null;

onMounted(async () => {
  imageProcessor = await import("@aitjcize/epaper-image-convert");
});

function triggerFileSelect() {
  fileInput.value?.click();
}

async function onFileSelected(event) {
  const files = Array.from(event.target.files ?? []);
  if (files.length === 0) return;

  // The frame is about to put its picture back and sleep: a photo added now
  // would go to a frame that is going away
  if (syncStore.ending || syncStore.done || syncStore.endInFlight) {
    showMessage(
      "The sync is ending. Press the frame's wake button to start another, then add photos.",
      "error"
    );
    if (fileInput.value) fileInput.value.value = "";
    return;
  }

  // One photo opens the editor; several are staged: each can be opened for
  // editing, and they all go to the frame together on "Save all photos", each
  // with its own progress (UploadQueue)
  if (files.length > 1) {
    if (!canSaveToAlbum.value) {
      showMessage(
        "Several photos can only be added to a frame with an SD card. Choose one photo to show it.",
        "error"
      );
    } else {
      await uploadsStore.stage(files);
    }
    if (fileInput.value) fileInput.value.value = "";
    return;
  }
  await processFile(files[0]);
}

// A staged photo opened for editing: the editor works on its file, and what
// comes back is kept as the photo's own edits until "Save all photos"
const editingStagedId = ref(null);
const editingStagedItem = computed(
  () => uploadsStore.staged.find((i) => i.id === editingStagedId.value) ?? null
);

async function editStaged(item) {
  editingStagedId.value = item.id;
  await processFile(item.file);
}

function closeStagedEdit() {
  editingStagedId.value = null;
  resetUpload();
}

function applyStagedEdits() {
  if (editingStagedId.value == null) return;
  const up = imageProcessingRef.value?.getUploadParams() ?? {};
  uploadsStore.setStagedEdits(editingStagedId.value, {
    transform: up.transform ?? { ...IDENTITY },
    zoom: up.zoom,
    panX: up.panX,
    panY: up.panY,
  });
  closeStagedEdit();
}

async function processFile(file) {
  selectedFile.value = file;

  showPreview.value = true;

  // Load image and create source canvas for upload processing
  const img = await loadImage(file);
  sourceCanvas.value = document.createElement("canvas");
  sourceCanvas.value.width = img.width;
  sourceCanvas.value.height = img.height;
  const ctx = sourceCanvas.value.getContext("2d");
  ctx.drawImage(img, 0, 0);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    // The picture is decoded once loaded: the file need not stay pinned by its address
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (error) => {
      URL.revokeObjectURL(url);
      reject(error);
    };
    img.src = url;
  });
}

async function uploadImage(mode = "upload") {
  if (!selectedFile.value || !sourceCanvas.value || !imageProcessor) return;

  uploading.value = true;
  uploadProgress.value = 0;
  // Set once the photo is ready and on its way: an error before that is the
  // photo's or the phone's, not the frame's
  let sending = false;

  try {
    // Get processing parameters
    const params = {
      exposure: settingsStore.params.exposure,
      saturation: settingsStore.params.saturation,
      toneMode: settingsStore.params.toneMode,
      contrast: settingsStore.params.contrast,
      strength: settingsStore.params.strength,
      shadowBoost: settingsStore.params.shadowBoost,
      highlightCompress: settingsStore.params.highlightCompress,
      midpoint: settingsStore.params.midpoint,
      colorMethod: settingsStore.params.colorMethod,
      ditherAlgorithm: settingsStore.params.ditherAlgorithm,
      compressDynamicRange: settingsStore.params.compressDynamicRange,
    };

    // Always use native panel dimensions for processing
    const targetWidth = displayWidth.value;
    const targetHeight = displayHeight.value;
    // Saved/applied orientation, matching the preview (updated on save).
    const orientation = settingsStore.appliedOrientation;
    // Dither against exactly the palette the preview shows (for colour
    // panels, SPECTRA6 with the device's calibrated perceived colours). This
    // used to be built separately here from the bare SPECTRA6 constant and
    // only picked up the calibration because the preview overwrote
    // SPECTRA6.perceived in place -- a side effect a preview change could
    // silently drop. The fallback builds the same pair from the store.
    const palette =
      imageProcessingRef.value?.getPalette() ??
      (appStore.isGrayscale
        ? imageProcessor.makeGrayscale({
            levels: appStore.grayLevels,
            blackY: settingsStore.palette?.black_y ?? 0.009,
            whiteY: settingsStore.palette?.white_y ?? 0.65,
            gamma: settingsStore.palette?.gamma ?? 1.42,
          })
        : {
            ...imageProcessor.SPECTRA6,
            perceived:
              settingsStore.palette && Object.keys(settingsStore.palette).length > 0
                ? settingsStore.palette
                : imageProcessor.SPECTRA6.perceived,
          });

    // Get scale mode and params from the preview component
    // Vue auto-unwraps refs from defineExpose, so no .value needed
    const scaleMode = imageProcessingRef.value?.scaleMode || "cover";
    const uploadParams = imageProcessingRef.value?.getUploadParams() || {};

    // Process image with theoretical palette for device at native dimensions,
    // from the picture rotated / mirrored as in the preview. The library
    // handles the panel orientation, scaling (cover/fit/custom), and clean
    // background replacement after dithering.
    const source = orientCanvas(sourceCanvas.value, uploadParams.transform ?? IDENTITY);
    const result = imageProcessor.processImage(source, {
      displayWidth: targetWidth,
      displayHeight: targetHeight,
      palette,
      params,
      orientation,
      scaleMode,
      backgroundColor: uploadParams.backgroundColorName || "white",
      zoom: uploadParams.zoom,
      panX: uploadParams.panX,
      panY: uploadParams.panY,
      usePerceivedOutput: false, // Use theoretical palette
    });

    // Convert dithered canvas to gzip-compressed 4-bit EPD format using the library
    const compressedBuffer = await imageProcessor.createEPDGZ(result.canvas, {
      grayscale: appStore.isGrayscale,
    });
    const rawBlob = new Blob([compressedBuffer], { type: "application/gzip" });

    const baseName = uploadBaseName(selectedFile.value.name, Date.now());
    const rawFilename = `${baseName}.epdgz`;

    // Generate thumbnail from the post-layout, pre-dither canvas returned by
    // processImage so the gallery preview matches what the device actually
    // displays (cover / fit / custom scaleMode, zoom, pan, and bg colour all
    // reflected). Using sourceCanvas directly would show the raw input.
    const thumbCanvas = imageProcessor.generateThumbnail(result.originalCanvas, THUMBNAIL_MAX_DIM);
    const thumbnailBlob = await new Promise((resolve) => {
      thumbCanvas.toBlob(resolve, "image/jpeg", 0.85);
    });
    const thumbFilename = `${baseName}.jpg`;

    // Create form data
    const formData = new FormData();
    formData.append("image", rawBlob, rawFilename);
    formData.append("thumbnail", thumbnailBlob, thumbFilename);

    // Determine upload URL based on mode and capability
    // If mode is 'display' or SD card not available, use display-image endpoint
    const isDirectDisplay = mode === "display" || !canSaveToAlbum.value;

    const uploadUrl = isDirectDisplay
      ? "/api/display-image"
      : `/api/upload?album=${encodeURIComponent(appStore.selectedAlbum)}`;

    sending = true;
    const response = await fetch(uploadUrl, {
      method: "POST",
      body: formData,
      // A frame that dropped off Wi-Fi mid-upload never answers: without a limit
      // the page would stay busy for ever and hold the sync open
      signal: timeoutSignal(UPLOAD_TIMEOUT_MS),
    });

    if (response.ok) {
      // Reload system info to update storage numbers whether in display or album mode
      await appStore.loadSystemInfo();

      if (!isDirectDisplay && canSaveToAlbum.value) {
        await appStore.loadImages(appStore.selectedAlbum);
      }

      if (!isDirectDisplay && canSaveToAlbum.value) {
        const album = appStore.albums.find((a) => a.name === appStore.selectedAlbum);
        if (album && !album.enabled) {
          // Saved, but the frame will not show it: say so, or the photo seems to vanish
          showMessage(
            `Saved to ${album.name}, which is in Storage. The frame shows it once you put the album on display.`,
            "info"
          );
        }
      }

      // Only reset if we are uploading or if we are in no-sdcard mode
      // If we are in display mode with sdcard, keep the UI open for adjustments
      if (!(canSaveToAlbum.value && mode === "display")) {
        resetUpload();
      }
    } else {
      // The photo stays in the editor so the upload can be retried; say why it
      // did not go (storage full, a bad request, ...) in the frame's words
      const detail = (await response.text().catch(() => "")).trim().slice(0, 200);
      showMessage(
        detail
          ? `The frame did not accept the photo: ${detail}`
          : `The frame did not accept the photo (HTTP ${response.status})`,
        "error"
      );
    }
  } catch (error) {
    console.error("Upload failed:", error);
    if (!sending) {
      showMessage(
        "This photo could not be prepared. Try a smaller photo, or close other tabs and try again.",
        "error"
      );
    } else if (isTimeout(error)) {
      showMessage(
        "The frame took too long to answer. Check that it is awake and try again.",
        "error"
      );
    } else {
      // A sleeping frame or a dropped Wi-Fi link ends up here
      showMessage("Could not reach the frame. Check that it is awake and try again.", "error");
    }
  } finally {
    uploading.value = false;
  }
}

function resetUpload() {
  selectedFile.value = null;
  showPreview.value = false;
  sourceCanvas.value = null;
  if (fileInput.value) {
    fileInput.value.value = "";
  }
}

// AI Generation Logic
const showAiDialog = ref(false);
const aiPrompt = ref("");
// Gemini models that take imageConfig.imageSize (1K/2K/4K)
const GEMINI_IMAGE_SIZE_MODELS = new Set([
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-image",
  "gemini-3-pro-image",
]);
const aiModel = ref("gpt-image-2.6-flare");
const generatingAi = ref(false);

const aiModelOptions = computed(() => {
  if (aiProvider.value === 0) {
    return [
      { title: "GPT Image 2.6 Flare (fast)", value: "gpt-image-2.6-flare" },
      { title: "GPT Image 2.6 Sunburst (detail)", value: "gpt-image-2.6-sunburst" },
      { title: "GPT Image 2.5 Flare", value: "gpt-image-2.5-flare" },
    ];
  } else {
    return [
      { title: "Nano Banana 2.1", value: "gemini-nano-banana-2.1" },
      { title: "Gemini 3.1 Flash Lite Image (budget)", value: "gemini-3.1-flash-lite-image" },
      { title: "Gemini 3 Pro Image", value: "gemini-3-pro-image" },
    ];
  }
});

const aiProvider = ref(0);
const aiProviderOptions = computed(() => {
  const options = [];
  if (settingsStore.deviceSettings.aiCredentials.openaiApiKey) {
    options.push({ title: "OpenAI", value: 0 });
  }
  if (settingsStore.deviceSettings.aiCredentials.googleApiKey) {
    options.push({ title: "Google Gemini", value: 1 });
  }
  return options;
});

// Reset model to first option when provider changes
watch(aiProvider, (newProvider) => {
  aiModel.value = newProvider === 0 ? "gpt-image-2.6-flare" : "gemini-nano-banana-2.1";
});

const showFormatConfirm = ref(false);
const formatting = ref(false);

async function formatStorage() {
  formatting.value = true;
  try {
    const response = await fetch("/api/format-storage", { method: "POST" });
    if (response.ok) {
      showMessage("Storage formatted successfully", "success");
      await appStore.loadSystemInfo();
      await appStore.loadImages(appStore.selectedAlbum);
    } else {
      showMessage("Failed to format storage", "error");
    }
  } catch (error) {
    showMessage(`Format failed: ${error.message}`, "error");
  } finally {
    formatting.value = false;
    showFormatConfirm.value = false;
  }
}

const snackbar = ref(false);
const snackbarText = ref("");
const snackbarColor = ref("info");

// The chosen file could not be read as an image: say so and drop it, instead
// of a blank preview with buttons that do nothing. A HEIC photo is the usual
// case: only Safari decodes them, and nothing here converts.
function onImageUnreadable() {
  const name = selectedFile.value?.name ?? "";
  showMessage(
    /\.hei[cf]$/i.test(name)
      ? "This browser cannot read HEIC photos; export it as JPEG, or use Safari"
      : "This file could not be read as an image",
    "error"
  );
  resetUpload();
}

function showMessage(text, color = "info") {
  snackbarText.value = text;
  snackbarColor.value = color;
  snackbar.value = true;
}

function openAiDialog() {
  const openaiKey = settingsStore.deviceSettings.aiCredentials.openaiApiKey;
  const googleKey = settingsStore.deviceSettings.aiCredentials.googleApiKey;

  if (!openaiKey && !googleKey) {
    showMessage("Please configure an API Key in Settings > AI Generation first.", "error");
    return;
  }

  aiPrompt.value = "";
  // Default to OpenAI if key exists, otherwise Google
  aiProvider.value = openaiKey ? 0 : 1;
  aiModel.value = aiProvider.value === 0 ? "gpt-image-2.6-flare" : "gemini-nano-banana-2.1";
  showAiDialog.value = true;
}

async function generateAiImage() {
  generatingAi.value = true;
  try {
    const provider = aiProvider.value;
    const apiKey =
      provider === 0
        ? settingsStore.deviceSettings.aiCredentials.openaiApiKey
        : settingsStore.deviceSettings.aiCredentials.googleApiKey;

    const isPortrait = settingsStore.deviceSettings.displayOrientation === "portrait";
    let src = null;

    if (provider === 0) {
      // OpenAI
      const body = {
        model: aiModel.value,
        prompt: aiPrompt.value,
        n: 1,
        size: isPortrait ? "1024x1536" : "1536x1024",
        // Medium: the picture is dithered down to the panel's few colours,
        // where high mostly adds cost
        quality: "medium",
      };

      const response = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();

      if (data.data?.[0]?.b64_json) {
        // All models return b64_json when requested (DALL-E) or by default (GPT Image)
        src = `data:image/png;base64,${data.data[0].b64_json}`;
      } else if (data.data?.[0]?.url) {
        // Fallback: handle URL response if returned
        const urlRes = await fetch(data.data[0].url);
        if (!urlRes.ok) throw new Error("Failed to download image from OpenAI URL");
        const blob = await urlRes.blob();
        src = URL.createObjectURL(blob);
      } else {
        throw new Error("Invalid response from AI API: missing image data");
      }
    } else {
      // Google Gemini
      // Build imageConfig - imageSize only supported by Gemini 3 Pro
      const imageConfig = {
        aspectRatio: isPortrait ? "3:4" : "4:3",
      };

      if (GEMINI_IMAGE_SIZE_MODELS.has(aiModel.value)) {
        // Select imageSize based on display resolution
        // 1K (~1024px), 2K (~2048px), 4K (~4096px)
        const maxDim = Math.max(displayWidth.value, displayHeight.value);
        if (maxDim > 2048) {
          imageConfig.imageSize = "4K";
        } else if (maxDim > 1024) {
          imageConfig.imageSize = "2K";
        } else {
          imageConfig.imageSize = "1K";
        }
      }

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${aiModel.value}:generateContent`,
        {
          method: "POST",
          // In a header, not the URL, where it would end up in logs and errors
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: aiPrompt.value }] }],
            generationConfig: {
              responseModalities: ["Image"],
              imageConfig: imageConfig,
            },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();
      // The image is not necessarily the first part: text or thought parts
      // can come before it
      const parts = data.candidates?.[0]?.content?.parts || [];
      const b64 = parts.find((p) => p?.inlineData?.data)?.inlineData?.data;
      if (!b64) {
        throw new Error("Invalid response from Google API: missing inlineData");
      }
      src = `data:image/jpeg;base64,${b64}`;
    }

    const res = await fetch(src);
    const blob = await res.blob();
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = new File([blob], `ai-generated-${timestamp}.jpg`, { type: "image/jpeg" });

    showAiDialog.value = false;
    await processFile(file);
    showMessage("AI image generated successfully!", "success");
  } catch (error) {
    showMessage(`Generation failed: ${error.message}`, "error");
  } finally {
    generatingAi.value = false;
  }
}

// The sync must not end under a photo that is open for editing, being sent or
// being generated: ending it puts the frame to sleep
watch(
  [showPreview, uploading, generatingAi],
  ([preview, sending, generating]) => syncStore.setEditorBusy(preview || sending || generating),
  { immediate: true }
);
onUnmounted(() => syncStore.setEditorBusy(false));
</script>

<template>
  <v-card class="mt-4" :class="{ 'wide-edit-card': wideEdit && showPreview }">
    <!-- Wraps: on a phone the storage readout goes under the title instead of
         running off the card (and taking the format button with it) -->
    <v-card-title class="d-flex align-center flex-wrap upload-title" style="white-space: normal">
      <v-icon icon="mdi-upload" class="mr-2" />
      Upload Image
      <v-spacer />
      <v-btn
        v-if="showPreview"
        :icon="wideEdit ? 'mdi-arrow-collapse-horizontal' : 'mdi-arrow-split-vertical'"
        size="small"
        variant="text"
        :color="wideEdit ? 'primary' : undefined"
        :title="wideEdit ? 'Exit wide edit' : 'Wide edit — controls beside the preview'"
        class="mr-1"
        @click="toggleWideEdit"
      />
      <div
        v-if="canSaveToAlbum && appStore.systemInfo.storage_total > 0"
        class="d-flex align-center storage-readout"
      >
        <v-icon
          :icon="appStore.systemInfo.sdcard_inserted ? 'mdi-sd' : 'mdi-database'"
          size="small"
          class="mr-1"
        />
        <span class="text-body-2 text-medium-emphasis mr-2 text-no-wrap">
          {{ storageUsedMBString }} / {{ storageTotalMBString }}
        </span>
        <v-chip size="x-small" :color="storageColor" variant="flat">
          {{ storageUsedPercent }}%
        </v-chip>
        <v-btn
          icon="mdi-delete-sweep"
          size="x-small"
          variant="text"
          class="ml-1"
          title="Format storage"
          @click="showFormatConfirm = true"
        />
      </div>
    </v-card-title>

    <v-card-text>
      <!-- Hidden file input -->
      <input
        ref="fileInput"
        type="file"
        accept="image/*"
        multiple
        style="display: none"
        @change="onFileSelected"
      />

      <!-- Where the photos go: asked before they are chosen, since several are
           sent at once with no editor to ask in. Not an alert's v-if chain. -->
      <v-select
        v-if="canSaveToAlbum && !showPreview && !appStore.systemInfoFailed"
        :model-value="appStore.selectedAlbum"
        :items="albumChoices"
        item-title="title"
        item-value="value"
        label="Add photos to album"
        hint="An album that is On display is shown on the frame; one in Storage is only kept"
        persistent-hint
        variant="outlined"
        density="comfortable"
        class="mb-4 album-choice"
        @update:model-value="appStore.selectAlbum"
      />

      <!-- The frame's details did not load: where photos can go is not known -->
      <v-alert v-if="appStore.systemInfoFailed && !showPreview" type="warning" variant="tonal">
        Could not read the frame's details, so photos cannot be added yet. Trying again.
        <template #append>
          <v-btn size="small" variant="text" @click="appStore.loadSystemInfo()">Try now</v-btn>
        </template>
      </v-alert>

      <!-- Upload Area -->
      <v-sheet
        v-else-if="!showPreview"
        class="upload-zone d-flex flex-column align-center justify-center pa-8"
        rounded
        border
        role="button"
        tabindex="0"
        :aria-label="touchScreen ? 'Choose photos' : 'Choose photos to upload'"
        @click="triggerFileSelect"
        @keydown.enter.prevent="triggerFileSelect"
        @keydown.space.prevent="triggerFileSelect"
        @dragover.prevent
        @drop.prevent="onFileSelected({ target: { files: $event.dataTransfer.files } })"
      >
        <v-icon icon="mdi-cloud-upload" size="64" color="grey" />
        <p class="text-h6 mt-4">
          {{ touchScreen ? "Tap to choose photos" : "Click or drag image to upload" }}
        </p>
        <p class="text-body-2 text-medium-emphasis">
          Supports: JPG, PNG, WebP, GIF, BMP; HEIC only in Safari
        </p>
        <p v-if="canSaveToAlbum" class="text-body-2 text-medium-emphasis">
          Choose several photos to add them all at once
        </p>
        <!-- Needs an API key from the Settings page: not offered to someone who has none -->
        <template v-if="hasAiKey">
          <div class="my-3 d-flex align-center" style="width: 100%">
            <v-divider />
            <span class="mx-2 text-medium-emphasis text-caption">OR</span>
            <v-divider />
          </div>
          <v-btn color="primary" variant="tonal" @click.stop="openAiDialog">
            <v-icon icon="mdi-magic-staff" start />
            Generate with AI
          </v-btn>
        </template>
      </v-sheet>

      <!-- Preview Area with Processing. In wide-edit mode the processing
           controls render beside the preview instead of in the Settings tab. -->
      <div v-else :class="{ 'edit-split': wideEdit }">
        <div class="edit-preview">
          <ImageProcessing
            :key="editingStagedId ?? 'single'"
            ref="imageProcessingRef"
            :image-file="selectedFile"
            :params="settingsStore.params"
            :palette="settingsStore.palette"
            :initial-transform="editingStagedItem?.edits?.transform ?? null"
            :initial-layout="editingStagedItem?.edits ?? null"
            :tone-curve-teleport="wideEdit ? '#tone-curve-slot' : null"
            @processed="processedResult = $event"
            @error="onImageUnreadable"
          />
        </div>
        <div v-if="wideEdit" class="edit-controls">
          <!-- ImageProcessing teleports the Tone Curve card in here -->
          <div id="tone-curve-slot" class="mb-4"></div>
          <ProcessingControls
            :params="settingsStore.params"
            :preset="settingsStore.preset"
            @update:params="onParamsUpdate"
            @update:preset="settingsStore.preset = $event"
            @preset-change="onPresetChange"
          />
        </div>

        <!-- The style presets and the sliders live here, with the photo they
             change: the Settings page is not where a photo is adjusted -->
        <v-expansion-panels v-else variant="accordion" class="mt-4 adjust-photo">
          <v-expansion-panel>
            <v-expansion-panel-title>Photo style and adjustments</v-expansion-panel-title>
            <v-expansion-panel-text>
              <ProcessingControls
                :params="settingsStore.params"
                :preset="settingsStore.preset"
                @update:params="onParamsUpdate"
                @update:preset="settingsStore.preset = $event"
                @preset-change="onPresetChange"
              />
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </div>

      <!-- Photos chosen but not sent: open one for editing, or send them all -->
      <v-card
        v-if="!showPreview && uploadsStore.staged.length"
        variant="outlined"
        class="mt-4 staged-card"
      >
        <v-card-title class="d-flex align-center flex-wrap ga-2">
          <v-icon icon="mdi-image-multiple" class="mr-2" />
          Ready to add ({{ uploadsStore.staged.length }})
          <v-spacer />
          <v-btn
            color="primary"
            size="large"
            class="px-6"
            data-test="save-all-photos"
            @click="uploadsStore.saveAllStaged()"
          >
            <v-icon icon="mdi-upload" start />
            Save all photos
          </v-btn>
          <v-btn variant="text" @click="uploadsStore.clearStaged()">Clear all</v-btn>
        </v-card-title>
        <v-card-text class="pt-0">
          <div
            v-for="item in uploadsStore.staged"
            :key="item.id"
            class="d-flex align-center ga-3 mb-2 staged-row"
          >
            <img v-if="item.thumbUrl" :src="item.thumbUrl" :alt="item.name" class="staged-thumb" />
            <v-icon v-else icon="mdi-image" size="40" />
            <div class="flex-grow-1" style="min-width: 0">
              <div class="text-body-2 text-truncated">{{ item.name }}</div>
              <div class="text-caption text-medium-emphasis">
                {{ formatStorageBytes(item.size) }}
                <template v-if="item.edits"> · edited</template>
              </div>
            </div>
            <v-btn size="small" variant="outlined" @click="editStaged(item)">Edit</v-btn>
            <v-btn
              size="small"
              variant="text"
              icon="mdi-close"
              aria-label="Remove photo"
              @click="uploadsStore.unstage(item.id)"
            />
          </div>
        </v-card-text>
      </v-card>

      <!-- Several photos added at once, each with its progress -->
      <UploadQueue class="mt-4" />
    </v-card-text>

    <v-card-actions v-if="showPreview" class="px-4 pb-4 flex-wrap" style="gap: 8px">
      <template v-if="editingStagedId != null">
        <v-btn variant="text" @click="closeStagedEdit"> Cancel </v-btn>
        <v-spacer />
        <v-btn color="primary" size="large" class="px-6" @click="applyStagedEdits">
          <v-icon icon="mdi-check" start />
          Apply edits
        </v-btn>
      </template>
      <template v-else>
        <v-btn variant="text" @click="resetUpload"> Cancel </v-btn>
        <v-spacer />
        <v-select
          v-if="canSaveToAlbum"
          :model-value="appStore.selectedAlbum"
          :items="albumChoices"
          item-title="title"
          item-value="value"
          label="Album"
          variant="outlined"
          density="comfortable"
          hide-details
          style="max-width: 260px; min-width: 160px"
          class="mr-2"
          @update:model-value="appStore.selectAlbum"
        />
        <v-btn
          v-if="canSaveToAlbum"
          color="secondary"
          size="large"
          class="mr-2 px-6"
          :loading="uploading"
          @click="uploadImage('display')"
        >
          <v-icon icon="mdi-monitor" start />
          Show on frame
        </v-btn>
        <v-btn
          color="primary"
          size="large"
          class="px-6"
          :loading="uploading"
          @click="uploadImage('upload')"
        >
          <v-icon :icon="canSaveToAlbum ? 'mdi-upload' : 'mdi-monitor'" start />
          {{ canSaveToAlbum ? "Save to album" : "Show on frame" }}
        </v-btn>
      </template>
    </v-card-actions>

    <!-- Upload Progress -->
    <v-progress-linear v-if="uploading" :model-value="uploadProgress" color="primary" height="4" />

    <!-- AI Input Dialog -->
    <v-dialog v-model="showAiDialog" max-width="500">
      <v-card>
        <v-card-title>Generate Image</v-card-title>
        <v-card-text>
          <v-select
            v-model="aiProvider"
            :items="aiProviderOptions"
            item-title="title"
            item-value="value"
            label="Provider"
            variant="outlined"
            class="mb-4"
          />
          <v-select
            v-model="aiModel"
            :items="aiModelOptions"
            item-title="title"
            item-value="value"
            label="Model"
            variant="outlined"
            class="mb-4"
          />
          <v-textarea
            v-model="aiPrompt"
            label="Prompt"
            variant="outlined"
            rows="3"
            auto-grow
            hint="Describe the image you want to generate"
            persistent-hint
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="showAiDialog = false">Cancel</v-btn>
          <v-btn color="primary" :loading="generatingAi" @click="generateAiImage"> Generate </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <!-- Format Storage Confirmation Dialog -->
    <v-dialog v-model="showFormatConfirm" max-width="400">
      <v-card>
        <v-card-title>Format Storage</v-card-title>
        <v-card-text>
          This will erase all images
          {{ appStore.systemInfo.sdcard_inserted ? "on the SD card" : "on internal storage" }}. This
          action cannot be undone.
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="showFormatConfirm = false">Cancel</v-btn>
          <v-btn color="error" :loading="formatting" @click="formatStorage">Format</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <!-- Snackbar for notifications -->
    <v-snackbar v-model="snackbar" :color="snackbarColor" :timeout="4000">
      {{ snackbarText }}
      <template #actions>
        <v-btn variant="text" @click="snackbar = false"> Close </v-btn>
      </template>
    </v-snackbar>
  </v-card>
</template>

<style scoped>
.staged-thumb {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: 4px;
  flex-shrink: 0;
}
.upload-zone {
  cursor: pointer;
  min-height: 200px;
  transition: background-color 0.2s;
}
.upload-zone:hover {
  background-color: rgba(0, 0, 0, 0.04);
}

/* Wide-edit mode: break the card out of the page column to ~80vw (centered),
   and lay out the preview and processing controls side by side. */
.wide-edit-card {
  width: min(80vw, 1560px);
  position: relative;
  left: 50%;
  transform: translateX(-50%);
}
.edit-split {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  justify-content: center;
}
/* Preview: just enough for the image (the tone curve now lives with the
   controls). Controls: capped so the 3-across rows stay compact instead of
   sprawling across the whole card. */
.edit-preview {
  flex: 0 1 760px;
  min-width: 0;
}
.edit-controls {
  flex: 1 1 0;
  min-width: 0;
  max-width: 900px;
}
/* Not enough room for two columns — stack them (card is still wide). */
@media (max-width: 960px) {
  .edit-split {
    flex-direction: column;
  }
  .edit-preview,
  .edit-controls {
    flex: 1 1 auto;
    width: 100%;
    max-width: none;
  }
}
</style>
