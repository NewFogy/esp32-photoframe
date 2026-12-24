import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import {
  fetchStoredOriginal,
  photoBaseName,
  reprocessAlbumPhotos,
  reprocessStoredPhoto,
} from "./reprocess.js";

// The dithering and the upload are the frame's side of the trip: here they
// only need to happen, and to be seen
vi.mock("./photoPipeline.js", async (importOriginal) => ({
  ...(await importOriginal()),
  preparePhoto: vi.fn(),
  uploadPrepared: vi.fn(),
}));
const pipeline = await import("./photoPipeline.js");

const CONTEXT = { orientation: "portrait", displayWidth: 480, displayHeight: 800 };
const ORIGINAL_OK = { "GET /api/image": () => textResponse("jpg-bytes", 200, "image/jpeg") };

beforeEach(() => {
  pipeline.preparePhoto.mockReset();
  pipeline.uploadPrepared.mockReset();
  pipeline.preparePhoto.mockImplementation(async () => ({
    rawBlob: new Blob(["epdgz-bytes"]),
    rawFilename: "photo.epdgz",
    thumbnailBlob: new Blob(["jpg-bytes"]),
    thumbFilename: "photo.jpg",
  }));
  pipeline.uploadPrepared.mockImplementation(async () => {});
});

describe("photoBaseName", () => {
  it.each([
    ["sunset.epdgz", "sunset"],
    ["beach.png", "beach"],
    ["raw", "raw"],
    ["a.b.epdgz", "a.b"],
  ])("%s is %s", (filename, base) => {
    expect(photoBaseName(filename)).toBe(base);
  });
});

describe("fetchStoredOriginal", () => {
  it("fetches the original kept beside the photo", async () => {
    const fetch = fakeFetch(ORIGINAL_OK);
    const file = await fetchStoredOriginal("Trips", "holiday", fetch);
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("holiday_orig.jpg");
    expect(fetch.calls[0].query.filepath).toBe("Trips/holiday_orig.jpg");
  });

  it("has none when the frame did not keep one", async () => {
    const fetch = fakeFetch({ "GET /api/image": textResponse("Image not found", 404) });
    expect(await fetchStoredOriginal("Trips", "holiday", fetch)).toBeNull();
  });
});

describe("reprocessStoredPhoto", () => {
  it("dithers the original again and sends it back under the photo's name", async () => {
    const fetch = fakeFetch(ORIGINAL_OK);
    const original = new File(["jpg-bytes"], "holiday_orig.jpg", { type: "image/jpeg" });
    const done = await reprocessStoredPhoto({
      album: "Trips",
      baseName: "holiday",
      context: CONTEXT,
      edits: { transform: { rotation: 90 } },
      original,
      fetchFn: fetch,
    });
    expect(done).toBe(true);

    const [file, context, deps] = pipeline.preparePhoto.mock.calls[0];
    expect(file.name).toBe("holiday_orig.jpg");
    expect(context).toBe(CONTEXT);
    expect(deps).toMatchObject({ baseName: "holiday", transform: { rotation: 90 } });

    // the original goes back with the photo, so it can be edited again
    const upload = pipeline.uploadPrepared.mock.calls[0];
    expect(upload[1]).toBe("Trips");
    expect(upload[4]).toBe(original);
  });

  it("skips a photo the frame has no original for", async () => {
    const fetch = fakeFetch({ "GET /api/image": textResponse("Image not found", 404) });
    const done = await reprocessStoredPhoto({
      album: "Trips",
      baseName: "holiday",
      context: CONTEXT,
      fetchFn: fetch,
    });
    expect(done).toBe(false);
    expect(pipeline.preparePhoto).not.toHaveBeenCalled();
    expect(pipeline.uploadPrepared).not.toHaveBeenCalled();
  });
});

describe("reprocessAlbumPhotos", () => {
  const PHOTOS = [{ filename: "sunset.epdgz" }, { filename: "beach.png" }, { filename: "raw" }];

  it("counts re-processed, skipped and failed, and goes past a failure", async () => {
    const fetch = fakeFetch({
      "GET /api/image": (req) =>
        req.query.filepath.endsWith("beach_orig.jpg")
          ? textResponse("Image not found", 404)
          : textResponse("jpg-bytes", 200, "image/jpeg"),
    });
    pipeline.uploadPrepared.mockImplementation(
      async (prepared, album, fetchFn, timeout, original) => {
        if (original?.name === "raw_orig.jpg") {
          throw new Error("The frame did not accept the photo: storage full");
        }
      }
    );

    const progress = [];
    const summary = await reprocessAlbumPhotos({
      album: "Trips",
      photos: PHOTOS,
      context: CONTEXT,
      fetchFn: fetch,
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(summary).toEqual({
      total: 3,
      reprocessed: 1,
      skipped: 1,
      failed: [{ name: "raw", message: "The frame did not accept the photo: storage full" }],
    });
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    // each photo with an original is re-processed under its own name, and its
    // own original goes back with it
    expect(pipeline.preparePhoto.mock.calls.map((c) => c[2].baseName)).toEqual(["sunset", "raw"]);
    expect(pipeline.uploadPrepared.mock.calls.map((c) => c[4].name)).toEqual([
      "sunset_orig.jpg",
      "raw_orig.jpg",
    ]);
  });
});
