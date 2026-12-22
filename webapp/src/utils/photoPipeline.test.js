// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeCanvas } from "../test/canvas.js";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import {
  PhotoError,
  decodePhoto,
  describeRefusal,
  preparePhoto,
  unreadableMessage,
  uploadPrepared,
  frameAnswers,
} from "./photoPipeline.js";

beforeEach(() => {
  installFakeCanvas();
});

function fakeProcessor() {
  const resultCanvas = document.createElement("canvas");
  const originalCanvas = document.createElement("canvas");
  return {
    processImage: vi.fn(() => ({ canvas: resultCanvas, originalCanvas })),
    createEPDGZ: vi.fn(async () => new Uint8Array([0x1f, 0x8b, 1, 2])),
    generateThumbnail: vi.fn(() => {
      const thumb = document.createElement("canvas");
      thumb.toBlob = (cb) => cb(new Blob(["jpg"], { type: "image/jpeg" }));
      return thumb;
    }),
  };
}

const CTX = (imageProcessor) => ({
  imageProcessor,
  displayWidth: 800,
  displayHeight: 480,
  orientation: "landscape",
  palette: { name: "palette" },
  params: { exposure: 1 },
  grayscale: false,
});

describe("preparePhoto", () => {
  it("applies one photo's own edits: its turn, zoom and pan", async () => {
    const processor = fakeProcessor();
    const source = document.createElement("canvas");
    source.width = 640;
    source.height = 480;
    const decode = vi.fn(async () => source);
    await preparePhoto({ name: "IMG_1.jpg" }, CTX(processor), {
      decode,
      now: 1700000000000,
      transform: { rotation: 90, flipH: false },
      zoom: 1.5,
      panX: 10,
      panY: 20,
    });

    // The turn is applied before dithering: 90° swaps the picture's sides
    const [oriented] = processor.processImage.mock.calls[0];
    expect(oriented.width).toBe(480);
    expect(oriented.height).toBe(640);
    expect(processor.processImage.mock.calls[0][1]).toMatchObject({
      zoom: 1.5,
      panX: 10,
      panY: 20,
    });
  });

  it("names the output with deps.baseName so an edit replaces the photo", async () => {
    const processor = fakeProcessor();
    const decode = vi.fn(async () => document.createElement("canvas"));
    const prepared = await preparePhoto({ name: "IMG_1.jpg" }, CTX(processor), {
      decode,
      now: 1700000000000,
      baseName: "holiday",
    });
    expect(prepared.rawFilename).toBe("holiday.epdgz");
    expect(prepared.thumbFilename).toBe("holiday.jpg");
  });

  it("decodes at twice the panel, dithers at cover framing and packs the panel format", async () => {
    const processor = fakeProcessor();
    const decode = vi.fn(async () => document.createElement("canvas"));
    const prepared = await preparePhoto({ name: "IMG_1.jpg" }, CTX(processor), {
      decode,
      now: 1700000000000,
    });

    expect(decode).toHaveBeenCalledWith({ name: "IMG_1.jpg" }, 1600);
    expect(processor.processImage).toHaveBeenCalledWith(expect.anything(), {
      displayWidth: 800,
      displayHeight: 480,
      palette: { name: "palette" },
      params: { exposure: 1 },
      orientation: "landscape",
      scaleMode: "cover",
      backgroundColor: "white",
      usePerceivedOutput: false,
    });
    expect(processor.createEPDGZ).toHaveBeenCalledWith(expect.anything(), { grayscale: false });
    expect(processor.generateThumbnail).toHaveBeenCalledWith(expect.anything(), 400);
    expect(prepared.rawFilename).toMatch(/^[0-9a-z]{12}\.epdgz$/);
    expect(prepared.thumbFilename).toBe(prepared.rawFilename.replace(".epdgz", ".jpg"));
    expect(prepared.rawBlob.type).toBe("application/gzip");
    expect(prepared.thumbnailBlob.type).toBe("image/jpeg");
  });

  it("uses the framing the settings ask for: fit on black, not always cover on white", async () => {
    const processor = fakeProcessor();
    await preparePhoto(
      { name: "a.jpg" },
      { ...CTX(processor), scaleMode: "fit", backgroundColor: "black" },
      { decode: vi.fn(async () => document.createElement("canvas")), now: 1 }
    );
    expect(processor.processImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scaleMode: "fit", backgroundColor: "black" })
    );
  });

  it("passes the grayscale flag to a grayscale panel", async () => {
    const processor = fakeProcessor();
    await preparePhoto(
      { name: "a.jpg" },
      { ...CTX(processor), grayscale: true },
      {
        decode: async () => document.createElement("canvas"),
      }
    );
    expect(processor.createEPDGZ).toHaveBeenCalledWith(expect.anything(), { grayscale: true });
  });

  it("gives the same photo a different name at a different time", async () => {
    const processor = fakeProcessor();
    const decode = async () => document.createElement("canvas");
    const a = await preparePhoto({ name: "a.jpg" }, CTX(processor), { decode, now: 1000 });
    const b = await preparePhoto({ name: "a.jpg" }, CTX(processor), { decode, now: 2000 });
    expect(a.rawFilename).not.toBe(b.rawFilename);
  });

  it("says plainly when a photo cannot be read", async () => {
    const decode = async () => {
      throw new Event("error");
    };
    await expect(
      preparePhoto({ name: "notes.jpg" }, CTX(fakeProcessor()), { decode })
    ).rejects.toThrow("This file could not be read as an image");
    await expect(
      preparePhoto({ name: "IMG_0001.HEIC" }, CTX(fakeProcessor()), { decode })
    ).rejects.toThrow("This browser cannot read HEIC photos");
  });
});

describe("preparePhoto: what it does not leave behind", () => {
  it("lets go of every canvas it made, whether it worked or not", async () => {
    const processor = fakeProcessor();
    const source = document.createElement("canvas");
    source.width = 1600;
    source.height = 900;
    await preparePhoto({ name: "a.jpg" }, CTX(processor), { decode: async () => source });
    expect(source.width).toBe(0);
    const result = processor.processImage.mock.results[0].value;
    expect(result.canvas.width).toBe(0);
    expect(result.originalCanvas.width).toBe(0);

    // A failure part-way too
    const failing = fakeProcessor();
    failing.createEPDGZ = vi.fn(async () => {
      throw new Error("pack failed");
    });
    const source2 = document.createElement("canvas");
    source2.width = 1600;
    await expect(
      preparePhoto({ name: "b.jpg" }, CTX(failing), { decode: async () => source2 })
    ).rejects.toThrow("pack failed");
    expect(source2.width).toBe(0);
  });

  it("says so when no preview could be made, rather than failing on an empty one", async () => {
    const processor = fakeProcessor();
    processor.generateThumbnail = vi.fn(() => {
      const thumb = document.createElement("canvas");
      thumb.toBlob = (cb) => cb(null);
      return thumb;
    });
    await expect(
      preparePhoto({ name: "a.jpg" }, CTX(processor), {
        decode: async () => document.createElement("canvas"),
      })
    ).rejects.toThrow("A preview of this photo could not be made");
  });

  it("keeps a message written for the person, and words the rest as unreadable", async () => {
    const own = async () => {
      throw new PhotoError("The browser has no memory left to read this photo.");
    };
    await expect(
      preparePhoto({ name: "a.jpg" }, CTX(fakeProcessor()), { decode: own })
    ).rejects.toThrow("no memory left");
  });
});

describe("decodePhoto", () => {
  class FakeImage {
    set src(_url) {
      this.width = 4000;
      this.height = 3000;
      queueMicrotask(() => this.onload());
    }
  }

  beforeEach(() => {
    vi.stubGlobal("Image", FakeImage);
    URL.createObjectURL = vi.fn(() => "blob:photo");
    URL.revokeObjectURL = vi.fn();
  });

  it("shrinks a big photo to fit the limit, keeping its shape", async () => {
    const canvas = await decodePhoto({ name: "a.jpg" }, 1600);
    expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
    expect(canvas.__ops.find((op) => op[0] === "drawImage").slice(2)).toEqual([0, 0, 1600, 1200]);
  });

  it("does not enlarge a small photo", async () => {
    const canvas = await decodePhoto({ name: "a.jpg" }, 8000);
    expect([canvas.width, canvas.height]).toEqual([4000, 3000]);
  });

  it("lets go of the file's address whether or not it could be read", async () => {
    await decodePhoto({ name: "a.jpg" }, 1600);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");

    URL.revokeObjectURL.mockClear();
    vi.stubGlobal(
      "Image",
      class {
        set src(_url) {
          queueMicrotask(() => this.onerror(new Event("error")));
        }
      }
    );
    await expect(decodePhoto({ name: "bad.jpg" }, 1600)).rejects.toBeTruthy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("blames the browser's memory, not the photo, when it gets no canvas", async () => {
    HTMLCanvasElement.prototype.getContext.mockImplementation(() => null);
    await expect(decodePhoto({ name: "a.jpg" }, 1600)).rejects.toBeInstanceOf(PhotoError);
    await expect(decodePhoto({ name: "a.jpg" }, 1600)).rejects.toThrow("no memory left");
  });
});

describe("unreadableMessage", () => {
  it.each([
    ["a.heic", /HEIC/],
    ["a.HEIF", /HEIC/],
    ["a.jpg", /could not be read/],
    ["heic.jpg", /could not be read/],
  ])("%s", (name, expected) => {
    expect(unreadableMessage({ name })).toMatch(expected);
  });
});

describe("uploadPrepared", () => {
  const prepared = () => ({
    rawBlob: new Blob(["raw"]),
    rawFilename: "abc.epdgz",
    thumbnailBlob: new Blob(["jpg"]),
    thumbFilename: "abc.jpg",
  });

  it("posts the photo and its thumbnail to the album", async () => {
    const fetch = fakeFetch({ "POST /api/upload": { status: "success" } });
    await uploadPrepared(prepared(), "Holiday 2026", fetch);
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0].path).toBe("/api/upload");
    expect(fetch.calls[0].query).toEqual({ album: "Holiday 2026" });
    const form = fetch.calls[0].body;
    expect(form.get("image").name).toBe("abc.epdgz");
    expect(form.get("thumbnail").name).toBe("abc.jpg");
  });

  it("sends the original picture with the photo when one is given", async () => {
    const fetch = fakeFetch({ "POST /api/upload": { status: "success" } });
    const original = new File(["jpg-bytes"], "IMG_1.jpg", { type: "image/jpeg" });
    await uploadPrepared(prepared(), "A", fetch, undefined, original);
    expect(fetch.calls[0].body.get("original").name).toBe("IMG_1.jpg");
  });

  it("sends no original part when none is given", async () => {
    const fetch = fakeFetch({ "POST /api/upload": { status: "success" } });
    await uploadPrepared(prepared(), "A", fetch);
    expect(fetch.calls[0].body.get("original")).toBe(null);
  });

  it("carries the frame's words when it refuses", async () => {
    const fetch = fakeFetch({ "POST /api/upload": textResponse("Upload too large", 400) });
    await expect(uploadPrepared(prepared(), "A", fetch)).rejects.toThrow(
      "The frame did not accept the photo: Upload too large"
    );
  });

  it("names the status when the frame gives no reason", async () => {
    const fetch = fakeFetch({ "POST /api/upload": textResponse("", 507) });
    await expect(uploadPrepared(prepared(), "A", fetch)).rejects.toThrow("HTTP 507");
  });

  it("gives up on a frame that never answers, with a limit on the request", async () => {
    const fetch = fakeFetch({ "POST /api/upload": { status: "success" } });
    await uploadPrepared(prepared(), "A", fetch);
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("says the frame took too long when the limit is reached", async () => {
    const hang = vi.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason));
        })
    );
    await expect(uploadPrepared(prepared(), "A", hang, 20)).rejects.toThrow(
      "The frame took too long to answer"
    );
  });

  it("still has a limit in a browser without AbortSignal.timeout (Safari before 16)", async () => {
    vi.stubGlobal("AbortSignal", {}); // no static timeout()
    try {
      const hang = vi.fn(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(init.signal.reason ?? init.signal));
          })
      );
      await expect(uploadPrepared(prepared(), "A", hang, 20)).rejects.toThrow(
        "The frame took too long to answer"
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("marks a frame that does not answer as unreachable, so the rest of the batch stops", async () => {
    const fetch = fakeFetch({
      "POST /api/upload": new TypeError("Failed to fetch"),
      "POST /api/keep_alive": new TypeError("Failed to fetch"),
    });
    const error = await uploadPrepared(prepared(), "A", fetch).catch((e) => e);
    expect(error.unreachable).toBe(true);
  });

  it("does not stop the batch when the frame hung up on this photo but still answers", async () => {
    const fetch = fakeFetch({
      "POST /api/upload": new TypeError("Failed to fetch"),
      "POST /api/keep_alive": { status: "ok" },
    });
    const error = await uploadPrepared(prepared(), "A", fetch).catch((e) => e);
    expect(error.message).toMatch(/closed the connection/);
    expect(error.unreachable).toBeUndefined();
  });

  it("does not mark a refusal as unreachable", async () => {
    const fetch = fakeFetch({ "POST /api/upload": textResponse("Upload too large", 400) });
    const error = await uploadPrepared(prepared(), "A", fetch).catch((e) => e);
    expect(error.message).toMatch(/did not accept/);
    expect(error.unreachable).toBeUndefined();
  });

  it("says the frame could not be reached on a network failure", async () => {
    const fetch = fakeFetch({ "POST /api/upload": new TypeError("Failed to fetch") });
    await expect(uploadPrepared(prepared(), "A", fetch)).rejects.toThrow(
      "Could not reach the frame"
    );
  });
});

describe("describeRefusal", () => {
  it("cuts a long reason", async () => {
    const message = await describeRefusal(textResponse("x".repeat(500), 500));
    expect(message.length).toBeLessThan(260);
  });
});

describe("frameAnswers", () => {
  it("is true when the frame answers a small question, false when it does not", async () => {
    expect(await frameAnswers(fakeFetch({ "POST /api/keep_alive": { status: "ok" } }))).toBe(true);
    expect(await frameAnswers(fakeFetch({ "POST /api/keep_alive": textResponse("x", 503) }))).toBe(
      false
    );
    expect(
      await frameAnswers(fakeFetch({ "POST /api/keep_alive": new TypeError("Failed to fetch") }))
    ).toBe(false);
  });
});
