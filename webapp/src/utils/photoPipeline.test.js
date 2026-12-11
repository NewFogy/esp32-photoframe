// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeCanvas } from "../test/canvas.js";
import { fakeFetch, textResponse } from "../test/fakeFetch.js";
import {
  describeRefusal,
  preparePhoto,
  unreadableMessage,
  uploadPrepared,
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
