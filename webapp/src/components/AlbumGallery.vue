<script setup>
import { computed, ref } from "vue";
import { useAppStore, useSettingsStore } from "../stores";
import PhotoEditDialog from "./PhotoEditDialog.vue";

const appStore = useAppStore();
const settingsStore = useSettingsStore();

const newAlbumDialog = ref(false);
const newAlbumName = ref("");
const deleteAlbumDialog = ref(false);
const albumToDelete = ref(null);
const displayLoading = ref(false);
const displayDialog = ref(false);
const imageToDisplay = ref(null);
const deleteImageDialog = ref(false);
const imageToDelete = ref(null);
const editDialog = ref(false);
const imageToEdit = ref(null);

// The store says whether an action worked; the dialogs used to close as if it had, whatever the frame
// answered (a name with a slash, an album that exists, a card that is busy).
const galleryMessage = ref("");
const galleryMessageOpen = ref(false);
function tellFailure(text) {
  galleryMessage.value = text;
  galleryMessageOpen.value = true;
}

async function createAlbum() {
  if (newAlbumName.value.trim()) {
    if (!(await appStore.createAlbum(newAlbumName.value))) {
      // the dialog stays open: the name can be corrected
      tellFailure("Could not create the album - the name must be new and must not contain a slash");
      return;
    }
    newAlbumName.value = "";
    newAlbumDialog.value = false;
  }
}

function confirmDeleteAlbum(album) {
  albumToDelete.value = album;
  deleteAlbumDialog.value = true;
}

async function deleteAlbum() {
  if (albumToDelete.value) {
    if (!(await appStore.deleteAlbum(albumToDelete.value.name))) {
      tellFailure("Could not delete the album");
    }
    albumToDelete.value = null;
    deleteAlbumDialog.value = false;
  }
}

function confirmDisplayImage(image) {
  imageToDisplay.value = image;
  displayDialog.value = true;
}

async function displayImage() {
  if (imageToDisplay.value) {
    displayDialog.value = false;
    displayLoading.value = true;
    if (!(await appStore.displayImage(imageToDisplay.value.album, imageToDisplay.value.filename))) {
      tellFailure("Could not show the image on the display");
    }
    displayLoading.value = false;
    imageToDisplay.value = null;
  }
}

function confirmDeleteImage(image) {
  imageToDelete.value = image;
  deleteImageDialog.value = true;
}

async function deleteImage() {
  if (imageToDelete.value) {
    if (!(await appStore.deleteImage(imageToDelete.value.album, imageToDelete.value.filename))) {
      tellFailure("Could not delete the image");
    }
    imageToDelete.value = null;
    deleteImageDialog.value = false;
  }
}

// Edit a photo from the picture it was made from; the dialog re-uploads it
// under the same name, replacing the stored one
function startEdit(image) {
  imageToEdit.value = image;
  editDialog.value = true;
}

// The edit replaced the photo: show the updated one
function onEdited() {
  appStore.loadImages(appStore.selectedAlbum);
}

function getThumbnailUrl(image) {
  return `/api/image?filepath=${encodeURIComponent(image.album + "/" + image.thumbnail)}`;
}

// The shape and turn the frame's current settings put on a photo, so the
// gallery shows how each one would appear on the panel rather than how the
// camera happened to hold it. The orientation setting swaps the panel's sides
// when it differs from the panel's native one - the firmware turns the picture
// the same way (image_processor.c) - and the framing setting decides whether
// the picture fills the display or is letterboxed in it. The dithered picture
// is not decoded: the original is cropped and turned the way the frame would.
const previewAspect = computed(() => {
  const { width, height } = appStore.systemInfo;
  if (!width || !height) return 1;
  const nativeIsLandscape = width > height;
  const orientIsLandscape = settingsStore.appliedOrientation === "landscape";
  return nativeIsLandscape !== orientIsLandscape ? height / width : width / height;
});
const previewFill = computed(() => settingsStore.params.scaleMode !== "fit");
// The rotation setting of 180 turns the picture around inside the frame so the
// panel's mounting shows it upright; at 0 the panel shows it upside down, and
// the preview turns with it rather than hiding a wrong setting.
const previewFlipped = computed(() => settingsStore.deviceSettings.displayRotationDeg % 360 === 0);
</script>

<template>
  <v-card>
    <v-card-title class="d-flex align-center">
      <v-icon icon="mdi-image-multiple" class="mr-2" />
      Albums & Gallery
    </v-card-title>

    <v-card-text>
      <!-- Album List -->
      <!-- The note and the button share a row on a wide screen; on a phone the
           button goes under the note instead of squeezing it -->
      <div class="d-flex align-center flex-wrap mb-2" style="gap: 8px 16px">
        <span class="text-body-2 text-medium-emphasis" style="flex: 1 1 260px">
          Tick an album to put it on display: its photos rotate on the frame. The others stay in
          storage. Click an album's name to see its photos.
        </span>
        <v-btn color="primary" size="small" @click="newAlbumDialog = true">
          <v-icon icon="mdi-plus" start />
          New Album
        </v-btn>
      </div>

      <div class="d-flex align-center flex-wrap gap-2 mb-4">
        <div
          v-for="album in appStore.sortedAlbums"
          :key="album.name"
          class="album-chip d-flex align-center"
          :class="{ 'album-chip--selected': appStore.selectedAlbum === album.name }"
        >
          <v-checkbox-btn
            :model-value="album.enabled"
            color="primary"
            hide-details
            density="compact"
            :aria-label="`Put ${album.name} on display`"
            @click.stop
            @update:model-value="appStore.toggleAlbumEnabled(album.name, $event)"
          />
          <span class="album-name" @click="appStore.selectAlbum(album.name)">
            {{ album.name }}
          </span>
          <span
            class="album-status text-caption ml-1"
            :class="album.enabled ? 'text-success' : 'text-medium-emphasis'"
            >{{ album.enabled ? "On display" : "Storage" }}</span
          >
          <v-btn
            icon
            size="x-small"
            variant="text"
            :aria-label="`Delete album ${album.name}`"
            @click.stop="confirmDeleteAlbum(album)"
          >
            <v-icon size="small"> mdi-close </v-icon>
          </v-btn>
        </div>
      </div>

      <v-divider class="my-4" />

      <!-- Image Gallery -->
      <div class="d-flex align-center mb-4">
        <h3 class="text-h6">
          {{ appStore.selectedAlbum }}
        </h3>
        <v-spacer />
        <v-progress-circular v-if="displayLoading" indeterminate size="24" class="mr-2" />
        <span v-if="displayLoading" class="text-body-2 text-grey"> Updating display... </span>
      </div>

      <div v-if="appStore.loading.images" class="d-flex justify-center align-center py-12">
        <v-progress-circular indeterminate color="primary" />
      </div>

      <template v-else>
        <v-row v-if="appStore.currentAlbumImages.length > 0">
          <v-col
            v-for="image in appStore.currentAlbumImages"
            :key="image.filename"
            cols="6"
            sm="4"
            md="3"
            lg="2"
          >
            <v-card variant="outlined" class="image-card">
              <v-img
                v-if="image.thumbnail"
                :src="getThumbnailUrl(image)"
                :alt="image.filename"
                :aspect-ratio="previewAspect"
                :cover="previewFill"
                class="cursor-pointer bg-grey-lighten-3"
                :class="{ 'thumb-flipped': previewFlipped }"
                @click="confirmDisplayImage(image)"
              >
                <template #placeholder>
                  <div class="d-flex align-center justify-center fill-height">
                    <v-progress-circular indeterminate color="grey-lighten-4" />
                  </div>
                </template>
              </v-img>
              <div
                v-else
                class="d-flex flex-column align-center justify-center cursor-pointer bg-grey-lighten-3 pa-2"
                :style="{ aspectRatio: previewAspect }"
                @click="confirmDisplayImage(image)"
              >
                <v-icon icon="mdi-image-outline" size="32" color="grey" />
                <span class="text-caption text-grey text-truncate" style="max-width: 100%">{{
                  image.filename
                }}</span>
              </div>
              <div v-if="appStore.systemInfo.sdcard_inserted" class="edit-hotspot">
                <v-btn
                  icon="mdi-image-edit"
                  size="x-small"
                  color="primary"
                  class="edit-overlay"
                  title="Edit image"
                  aria-label="Edit image"
                  @click.stop="startEdit(image)"
                />
              </div>
              <div class="delete-hotspot">
                <v-btn
                  icon="mdi-delete"
                  size="x-small"
                  color="error"
                  class="delete-overlay"
                  title="Delete image"
                  aria-label="Delete image"
                  @click.stop="confirmDeleteImage(image)"
                />
              </div>
            </v-card>
          </v-col>
        </v-row>

        <v-alert v-else type="info" variant="tonal" class="mt-4">
          No images in this album. Upload images to get started.
        </v-alert>
      </template>
    </v-card-text>
  </v-card>

  <!-- New Album Dialog -->
  <v-dialog v-model="newAlbumDialog" max-width="400">
    <v-card>
      <v-card-title>Create New Album</v-card-title>
      <v-card-text>
        <v-text-field
          v-model="newAlbumName"
          label="Album Name"
          autofocus
          @keyup.enter="createAlbum"
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="newAlbumDialog = false"> Cancel </v-btn>
        <v-btn color="primary" :disabled="!newAlbumName.trim()" @click="createAlbum">
          Create
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <!-- Delete Album Dialog -->
  <v-dialog v-model="deleteAlbumDialog" max-width="400">
    <v-card>
      <v-card-title>Delete Album?</v-card-title>
      <v-card-text>
        Are you sure you want to delete "{{ albumToDelete?.name }}"? This will also delete all
        images in the album.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="deleteAlbumDialog = false"> Cancel </v-btn>
        <v-btn color="error" @click="deleteAlbum"> Delete </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <!-- Display Image Dialog -->
  <v-dialog v-model="displayDialog" max-width="400">
    <v-card>
      <v-card-title>
        <v-icon icon="mdi-monitor" class="mr-2" />
        Display Image?
      </v-card-title>
      <v-card-text>
        <div class="mb-3">Show this image on the e-paper display?</div>
        <div class="d-flex justify-center">
          <img
            v-if="imageToDisplay && imageToDisplay.thumbnail"
            :src="getThumbnailUrl(imageToDisplay)"
            alt=""
            class="confirm-thumb"
          />
        </div>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="displayDialog = false"> Cancel </v-btn>
        <v-btn color="primary" @click="displayImage"> Display </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <!-- Delete Image Dialog -->
  <v-dialog v-model="deleteImageDialog" max-width="400">
    <v-card>
      <v-card-title>
        <v-icon icon="mdi-delete" color="error" class="mr-2" />
        Delete Image?
      </v-card-title>
      <v-card-text>
        <div class="mb-3">Are you sure you want to delete this image?</div>
        <div class="d-flex justify-center">
          <img
            v-if="imageToDelete && imageToDelete.thumbnail"
            :src="getThumbnailUrl(imageToDelete)"
            alt=""
            class="confirm-thumb"
          />
        </div>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="deleteImageDialog = false"> Cancel </v-btn>
        <v-btn color="error" @click="deleteImage"> Delete </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <PhotoEditDialog v-model="editDialog" :image="imageToEdit" @saved="onEdited" />

  <v-snackbar v-model="galleryMessageOpen" color="error" :timeout="6000">
    {{ galleryMessage }}
  </v-snackbar>
</template>

<style scoped>
.album-chip {
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 20px;
  padding: 4px 4px 4px 4px;
  background: white;
  cursor: pointer;
  margin-right: 8px;
  margin-bottom: 8px;
}
.album-chip--selected {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-primary) / 0.08);
}
.album-name {
  cursor: pointer;
  user-select: none;
  padding: 0 4px;
}
.image-card {
  transition:
    transform 0.2s,
    box-shadow 0.2s;
}
.image-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}
/* The rotation setting of 0 shows the picture upside down on the panel; the
   preview turns with it (the class lands on VImg's root, the image below). */
.thumb-flipped :deep(.v-img__img) {
  transform: rotate(180deg);
}
.cursor-pointer {
  cursor: pointer;
}
.delete-hotspot {
  position: absolute;
  top: 0;
  right: 0;
  width: 48px;
  height: 48px;
  z-index: 1;
}
.edit-hotspot {
  position: absolute;
  top: 0;
  left: 0;
  width: 48px;
  height: 48px;
  z-index: 1;
}
.delete-overlay {
  position: absolute;
  top: 4px;
  right: 4px;
  opacity: 0;
  transition: opacity 0.2s;
}
/* Reveal the button as soon as the thumbnail itself is hovered or focused,
   not only its top-right corner (which nobody found). */
.image-card:hover .delete-overlay,
.image-card:focus-within .delete-overlay,
.delete-overlay:focus-visible {
  opacity: 1;
}
.edit-overlay {
  position: absolute;
  top: 4px;
  left: 4px;
  opacity: 0;
  transition: opacity 0.2s;
}
.image-card:hover .edit-overlay,
.image-card:focus-within .edit-overlay,
.edit-overlay:focus-visible {
  opacity: 1;
}
/* Touch screens have no hover: keep the button visible, with a finger-sized target. */
@media (hover: none) {
  .image-card .delete-overlay,
  .image-card .edit-overlay {
    opacity: 0.92;
    width: 44px;
    height: 44px;
  }
}
.confirm-thumb {
  max-width: 100%;
  max-height: 60vh;
  display: block;
}
</style>
