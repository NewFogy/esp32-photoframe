// Getting one photo to the frame without the editor: decode it, dither it for
// the panel in the browser, and send it to an album. The same steps the editor
// runs on Upload (ImageUpload.vue), at the default framing (cover, no zoom).

import { IDENTITY, orientCanvas } from "./orientation";
import { uploadBaseName } from "./uploadName";

export const THUMBNAIL_MAX_DIM = 400;

export function unreadableMessage(file) {
  return /\.hei[cf]$/i.test(file.name)
    ? "This browser cannot read HEIC photos; export it as JPEG, or use Safari"
    : "This file could not be read as an image";
}

// Decode a photo into a canvas whose long side is at most maxDim. A phone
// photo is 12 to 48 megapixels; the panel needs a fraction of that, and a
// full-size canvas for each photo in a batch can exhaust a phone's memory.
export async function decodePhoto(file, maxDim) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// What the frame said when it refused a photo, in one sentence
export async function describeRefusal(response) {
  const detail = (await response.text().catch(() => "")).trim().slice(0, 200);
  return detail
    ? `The frame did not accept the photo: ${detail}`
    : `The frame did not accept the photo (HTTP ${response.status})`;
}

// ctx: { imageProcessor, displayWidth, displayHeight, orientation, palette,
//        params, grayscale } as the editor builds them from its stores.
// deps.decode and deps.now are for tests.
export async function preparePhoto(file, ctx, deps = {}) {
  const decode = deps.decode ?? decodePhoto;
  const now = deps.now ?? Date.now();
  const { imageProcessor, displayWidth, displayHeight } = ctx;

  let source;
  try {
    // Twice the panel is plenty for the resize to look right
    source = await decode(file, 2 * Math.max(displayWidth, displayHeight));
  } catch {
    throw new Error(unreadableMessage(file));
  }

  const result = imageProcessor.processImage(orientCanvas(source, IDENTITY), {
    displayWidth,
    displayHeight,
    palette: ctx.palette,
    params: ctx.params,
    orientation: ctx.orientation,
    scaleMode: "cover",
    backgroundColor: "white",
    usePerceivedOutput: false,
  });

  const compressed = await imageProcessor.createEPDGZ(result.canvas, {
    grayscale: ctx.grayscale,
  });
  const thumbCanvas = imageProcessor.generateThumbnail(result.originalCanvas, THUMBNAIL_MAX_DIM);
  const thumbnailBlob = await new Promise((resolve) => {
    thumbCanvas.toBlob(resolve, "image/jpeg", 0.85);
  });

  const baseName = uploadBaseName(file.name, now);
  return {
    rawBlob: new Blob([compressed], { type: "application/gzip" }),
    rawFilename: `${baseName}.epdgz`,
    thumbnailBlob,
    thumbFilename: `${baseName}.jpg`,
  };
}

// Send a prepared photo to an album. Throws an Error with a sentence for the
// person: the frame's refusal, or that it could not be reached.
export async function uploadPrepared(prepared, album, fetchFn = fetch) {
  const form = new FormData();
  form.append("image", prepared.rawBlob, prepared.rawFilename);
  form.append("thumbnail", prepared.thumbnailBlob, prepared.thumbFilename);

  let response;
  try {
    response = await fetchFn(`/api/upload?album=${encodeURIComponent(album)}`, {
      method: "POST",
      body: form,
    });
  } catch {
    // A sleeping frame or a dropped Wi-Fi link
    throw new Error("Could not reach the frame. Check that it is awake and try again.");
  }
  if (!response.ok) {
    throw new Error(await describeRefusal(response));
  }
}
