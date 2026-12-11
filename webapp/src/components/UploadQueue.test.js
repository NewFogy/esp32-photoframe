// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import UploadQueue from "./UploadQueue.vue";
import { useAppStore, useUploadsStore } from "../stores";
import { flushPromises, mountApp } from "../test/mount.js";

function mountedWith(items) {
  const wrapper = mountApp(UploadQueue);
  const uploads = useUploadsStore();
  uploads.items = items;
  uploads.retry = vi.fn();
  uploads.remove = vi.fn();
  uploads.clearFinished = vi.fn();
  return { wrapper, uploads };
}

const item = (id, name, state, error = "") => ({ id, name, state, error });

describe("UploadQueue", () => {
  it("shows nothing when there are no photos", async () => {
    const { wrapper } = mountedWith([]);
    await flushPromises();
    expect(wrapper.find(".upload-queue").exists()).toBe(false);
  });

  it("shows each photo with its state", async () => {
    const { wrapper } = mountedWith([
      item(1, "a.jpg", "saved"),
      item(2, "b.jpg", "uploading"),
      item(3, "c.jpg", "preparing"),
      item(4, "d.jpg", "waiting"),
    ]);
    await flushPromises();
    const rows = wrapper.findAll("[data-state]");
    expect(rows.map((r) => r.attributes("data-state"))).toEqual([
      "saved",
      "uploading",
      "preparing",
      "waiting",
    ]);
    expect(rows[0].text()).toContain("a.jpg");
    expect(rows[0].text()).toContain("Saved");
    expect(rows[1].text()).toContain("Uploading");
    expect(rows[2].text()).toContain("Preparing");
    expect(rows[3].text()).toContain("Waiting");
  });

  it("counts what is saved while it works", async () => {
    const { wrapper } = mountedWith([
      item(1, "a.jpg", "saved"),
      item(2, "b.jpg", "saved"),
      item(3, "c.jpg", "uploading"),
      item(4, "d.jpg", "waiting"),
    ]);
    await flushPromises();
    expect(wrapper.find("[role=status]").text()).toBe("2 of 4 saved");
    expect(wrapper.text()).not.toContain("Clear list");
  });

  it("says why a photo failed and offers to try it again", async () => {
    const { wrapper, uploads } = mountedWith([
      item(1, "a.jpg", "saved"),
      item(2, "bad.jpg", "failed", "This file could not be read as an image"),
    ]);
    await flushPromises();
    expect(wrapper.text()).toContain("Failed: This file could not be read as an image");
    expect(wrapper.find("[role=status]").text()).toBe("1 of 2 saved, 1 failed");

    const retry = wrapper.findAll("button").find((b) => b.text() === "Retry");
    await retry.trigger("click");
    expect(uploads.retry).toHaveBeenCalledWith(2);
  });

  it("shows which album each photo is going to", async () => {
    const { wrapper } = mountedWith([
      { ...item(1, "a.jpg", "waiting"), album: "Holiday" },
      { ...item(2, "b.jpg", "saved"), album: "Family" },
    ]);
    await flushPromises();
    const rows = wrapper.findAll("[data-state]");
    expect(rows[0].text()).toContain("to Holiday");
    expect(rows[1].text()).toContain("to Family");
  });

  it("warns when photos are going to an album that is in storage", async () => {
    const { wrapper } = mountedWith([
      { ...item(1, "a.jpg", "waiting"), album: "Holiday" },
      { ...item(2, "b.jpg", "uploading"), album: "Default" },
    ]);
    const app = useAppStore();
    app.albums = [
      { name: "Holiday", enabled: false },
      { name: "Default", enabled: true },
    ];
    await flushPromises();
    expect(wrapper.text()).toContain("Holiday is in storage");
    expect(wrapper.text()).not.toContain("Default is in storage");
  });

  it("keeps saying so after the photos are saved to an album in storage", async () => {
    const { wrapper } = mountedWith([{ ...item(1, "a.jpg", "saved"), album: "Holiday" }]);
    useAppStore().albums = [{ name: "Holiday", enabled: false }];
    await flushPromises();
    expect(wrapper.text()).toContain("Holiday is in storage");
  });

  it("says nothing about albums that are on display, or photos that failed", async () => {
    const { wrapper } = mountedWith([
      { ...item(1, "a.jpg", "saved"), album: "Default" },
      { ...item(2, "b.jpg", "failed", "no"), album: "Holiday" },
    ]);
    useAppStore().albums = [
      { name: "Default", enabled: true },
      { name: "Holiday", enabled: false },
    ];
    await flushPromises();
    expect(wrapper.text()).not.toContain("in storage");
  });

  it("asks to keep the page open while photos are going, and not after", async () => {
    const working = mountedWith([item(1, "a.jpg", "uploading")]);
    await flushPromises();
    expect(working.wrapper.text()).toContain("Keep this page open");
    const done = mountedWith([item(1, "a.jpg", "saved")]);
    await flushPromises();
    expect(done.wrapper.text()).not.toContain("Keep this page open");
  });

  it("names the photo on each Retry button", async () => {
    const { wrapper } = mountedWith([item(1, "bad.jpg", "failed", "no")]);
    await flushPromises();
    expect(wrapper.find('[aria-label="Retry bad.jpg"]').exists()).toBe(true);
  });

  it("lets a waiting or finished photo be removed, and not one in progress", async () => {
    const { wrapper, uploads } = mountedWith([
      item(1, "a.jpg", "preparing"),
      item(2, "b.jpg", "waiting"),
    ]);
    await flushPromises();
    expect(wrapper.find('[aria-label="Remove a.jpg from the list"]').exists()).toBe(false);
    await wrapper.find('[aria-label="Remove b.jpg from the list"]').trigger("click");
    expect(uploads.remove).toHaveBeenCalledWith(2);
  });

  it("offers to clear the list once everything is finished", async () => {
    const { wrapper, uploads } = mountedWith([item(1, "a.jpg", "saved")]);
    await flushPromises();
    expect(wrapper.find("[role=status]").text()).toBe("All 1 saved");
    const clear = wrapper.findAll("button").find((b) => b.text() === "Clear list");
    await clear.trigger("click");
    expect(uploads.clearFinished).toHaveBeenCalled();
  });
});
