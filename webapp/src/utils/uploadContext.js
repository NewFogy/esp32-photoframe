// The processing context the add-photos queue and the photo-edit dialog dither
// with: the panel's size and orientation, the calibrated palette, and the
// style parameters. Read from the stores when a photo's turn comes, so a
// change of settings applies to the photos not yet prepared.

const PARAM_KEYS = [
  "exposure",
  "saturation",
  "toneMode",
  "contrast",
  "strength",
  "shadowBoost",
  "highlightCompress",
  "midpoint",
  "colorMethod",
  "ditherAlgorithm",
  "compressDynamicRange",
];

let imageProcessor = null;

export async function buildUploadContext(app, settings) {
  // Photos dithered with settings that did not load would come out wrong
  // (the default palette and orientation), with nothing to show it
  if (!settings.deviceSettingsLoaded || !settings.processingLoaded) {
    throw new Error("The frame's settings have not loaded yet. Reload the page and try again.");
  }
  imageProcessor ??= await import("@aitjcize/epaper-image-convert");
  const palette = app.isGrayscale
    ? imageProcessor.makeGrayscale({
        levels: app.grayLevels,
        blackY: settings.palette?.black_y ?? 0.009,
        whiteY: settings.palette?.white_y ?? 0.65,
        gamma: settings.palette?.gamma ?? 1.42,
      })
    : {
        ...imageProcessor.SPECTRA6,
        perceived:
          settings.palette && Object.keys(settings.palette).length > 0
            ? settings.palette
            : imageProcessor.SPECTRA6.perceived,
      };
  return {
    imageProcessor,
    displayWidth: app.systemInfo.width,
    displayHeight: app.systemInfo.height,
    orientation: settings.appliedOrientation,
    palette,
    params: Object.fromEntries(PARAM_KEYS.map((key) => [key, settings.params[key]])),
    // The framing the frame's settings ask for, as in the editor
    scaleMode: settings.params.scaleMode === "fit" ? "fit" : "cover",
    backgroundColor: settings.params.backgroundColor === "black" ? "black" : "white",
    grayscale: app.isGrayscale,
  };
}
