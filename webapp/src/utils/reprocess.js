// Re-dithering a photo that is already on the frame, from the original the
// frame keeps beside it: the edit dialog saves one photo this way, and a
// layout change re-processes a whole album with it. The photo goes back under
// its own name, so it replaces the stored one instead of adding a copy.

import { preparePhoto, uploadPrepared, UPLOAD_TIMEOUT_MS } from "./photoPipeline";

// The stored name without its extension: "photo.epdgz" -> "photo", so the
// re-processed photo keeps the name (photo.epdgz / photo.jpg / photo_orig.jpg)
export function photoBaseName(filename) {
  return filename.replace(/\.[^.]*$/, "");
}

// The picture a stored photo was made from, as a File; null when the frame
// has none (photos added before originals were kept)
export async function fetchStoredOriginal(album, baseName, fetchFn = fetch) {
  const name = `${baseName}_orig.jpg`;
  const response = await fetchFn(
    `/api/image?filepath=${encodeURIComponent(`${album}/${name}`)}`
  );
  if (!response.ok) return null;
  const blob = await response.blob();
  return new File([blob], name, { type: "image/jpeg" });
}

// Re-process one stored photo from its original: dither it with `context`
// (the frame's settings as they are now, plus any edits) and send it back to
// `album` under its own name, with the original so it can be edited again.
// False when the photo has no stored original to work from; throws when the
// frame refused the photo or could not be reached.
export async function reprocessStoredPhoto({
  album,
  baseName,
  context,
  edits = {},
  original = null,
  fetchFn = fetch,
}) {
  const originalFile = original ?? (await fetchStoredOriginal(album, baseName, fetchFn));
  if (!originalFile) return false;
  const prepared = await preparePhoto(originalFile, context, { ...edits, baseName });
  // The original goes back with it: the frame removes the old one when it
  // saves, so leaving it out would lose the ability to edit again
  await uploadPrepared(prepared, album, fetchFn, UPLOAD_TIMEOUT_MS, originalFile);
  return true;
}

// Re-process every photo of an album from its stored original, one after
// another — what a layout change leaves stale. A photo without an original is
// skipped; one that fails does not stop the rest, and the failures are named
// in the summary. `onProgress` is called before each photo with how many are
// done and how many there are.
export async function reprocessAlbumPhotos({
  album,
  photos,
  context,
  fetchFn = fetch,
  onProgress,
}) {
  let reprocessed = 0;
  let skipped = 0;
  const failed = [];
  let done = 0;
  for (const photo of photos) {
    done += 1;
    onProgress?.(done, photos.length);
    const baseName = photoBaseName(photo.filename);
    try {
      if (await reprocessStoredPhoto({ album, baseName, context, fetchFn })) {
        reprocessed += 1;
      } else {
        skipped += 1;
      }
    } catch (error) {
      failed.push({
        name: photo.filename,
        message: error?.message || "Could not re-process the photo.",
      });
    }
  }
  return { total: photos.length, reprocessed, skipped, failed };
}