// Getting one photo to the frame without the editor: decode it, dither it for
// the panel in the browser, and send it to an album. The same steps the editor
// runs on Upload (ImageUpload.vue), at the default framing (cover, no zoom).

import { IDENTITY, orientCanvas } from "./orientation";
import { uploadBaseName } from "./uploadName";
import { isTimeout, timeoutSignal } from "./timeout";

export const THUMBNAIL_MAX_DIM = 400;
// The frame stops an upload after 120 s; a little longer than that, then give up
export const UPLOAD_TIMEOUT_MS = 130000;
export { isTimeout, timeoutSignal };

// An error whose message is already written for the person
export class PhotoError extends Error {}

// A canvas keeps its pixels until the browser collects it, and a phone has a
// small budget for them: zero it once it is not needed
export function releaseCanvas(canvas) {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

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
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      // The browser would not give a canvas: it is out of memory, not the photo's fault
      releaseCanvas(canvas);
      throw new PhotoError(
        "The browser has no memory left to read this photo. Close other tabs and try again."
      );
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    // The decoded bitmap goes with the image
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
//        params, grayscale, scaleMode, backgroundColor } as the editor builds
//        them from its stores. scaleMode is "cover" or "fit" (the editor's
//        "custom" needs a hand-placed picture, which a batch has no one to do).
// deps.decode and deps.now are for tests. deps.transform, deps.zoom, deps.panX
// and deps.panY are one photo's own edits (a staged photo opened for editing);
// without them the photo is prepared as decoded. deps.baseName names the
// output (an edit re-using a stored photo's name replaces it instead of adding
// a second copy); without it the name is derived from the file.
export async function preparePhoto(file, ctx, deps = {}) {
  const decode = deps.decode ?? decodePhoto;
  const now = deps.now ?? Date.now();
  const { transform, zoom, panX, panY } = deps;
  const { imageProcessor, displayWidth, displayHeight } = ctx;

  let source;
  try {
    // Twice the panel is plenty for the resize to look right
    source = await decode(file, 2 * Math.max(displayWidth, displayHeight));
  } catch (error) {
    throw error instanceof PhotoError ? error : new Error(unreadableMessage(file));
  }

  let result;
  let thumbCanvas;
  try {
    result = imageProcessor.processImage(orientCanvas(source, transform ?? IDENTITY), {
      displayWidth,
      displayHeight,
      palette: ctx.palette,
      params: ctx.params,
      orientation: ctx.orientation,
      scaleMode: ctx.scaleMode ?? "cover",
      backgroundColor: ctx.backgroundColor ?? "white",
      zoom,
      panX,
      panY,
      usePerceivedOutput: false,
    });

    const compressed = await imageProcessor.createEPDGZ(result.canvas, {
      grayscale: ctx.grayscale,
    });
    thumbCanvas = imageProcessor.generateThumbnail(result.originalCanvas, THUMBNAIL_MAX_DIM);
    const thumbnailBlob = await new Promise((resolve) => {
      thumbCanvas.toBlob(resolve, "image/jpeg", 0.85);
    });
    if (!thumbnailBlob) {
      throw new PhotoError("A preview of this photo could not be made. Try it again.");
    }

    const baseName = deps.baseName ?? uploadBaseName(file.name, now);
    return {
      rawBlob: new Blob([compressed], { type: "application/gzip" }),
      rawFilename: `${baseName}.epdgz`,
      thumbnailBlob,
      thumbFilename: `${baseName}.jpg`,
    };
  } finally {
    // Every photo in a batch makes several canvases; do not let them pile up
    releaseCanvas(source);
    releaseCanvas(result?.canvas);
    releaseCanvas(result?.originalCanvas);
    releaseCanvas(thumbCanvas);
  }
}

// Whether the frame answers a small question right now
export async function frameAnswers(fetchFn = fetch, timeoutMs = 4000) {
  try {
    const response = await fetchFn("/api/keep_alive", {
      method: "POST",
      signal: timeoutSignal(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Send a prepared photo to an album. Throws an Error with a sentence for the
// person: the frame's refusal, or that it could not be reached.
export async function uploadPrepared(
  prepared,
  album,
  fetchFn = fetch,
  timeoutMs = UPLOAD_TIMEOUT_MS,
  originalFile = null
) {
  const form = new FormData();
  form.append("image", prepared.rawBlob, prepared.rawFilename);
  form.append("thumbnail", prepared.thumbnailBlob, prepared.thumbFilename);
  // The picture this one was made from, so the frame can keep it and the photo
  // can be edited from the original later. Only sent when the caller has one.
  if (originalFile) {
    form.append("original", originalFile, originalFile.name || "original.jpg");
  }

  let response;
  try {
    response = await fetchFn(`/api/upload?album=${encodeURIComponent(album)}`, {
      method: "POST",
      body: form,
      // A frame that dropped off Wi-Fi mid-upload never answers; without a
      // limit the photo would stay "uploading" for ever and hold the sync open
      signal: timeoutSignal(timeoutMs),
    });
  } catch (error) {
    // A connection that died mid-upload is either a frame that is gone (every photo after
    // this one would fail the same way) or a frame that refused this photo and hung up (the
    // next photo may be fine). Asked, with a short question: `unreachable` stops the batch.
    const alive = await frameAnswers(fetchFn);
    if (alive) {
      throw new Error(
        "The frame closed the connection without taking the photo. Try it again, or a smaller photo."
      );
    }
    if (isTimeout(error)) {
      throw Object.assign(
        new Error("The frame took too long to answer. Check that it is awake and try again."),
        { unreachable: true }
      );
    }
    // A sleeping frame or a dropped Wi-Fi link
    throw Object.assign(
      new Error("Could not reach the frame. Check that it is awake and try again."),
      { unreachable: true }
    );
  }
  if (!response.ok) {
    throw new Error(await describeRefusal(response));
  }
}
