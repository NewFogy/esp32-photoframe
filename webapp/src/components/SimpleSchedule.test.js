// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import SimpleSchedule from "./SimpleSchedule.vue";
import { flushPromises, mountApp } from "../test/mount.js";

function mounted(rules, props = {}) {
  return mountApp(SimpleSchedule, { props: { modelValue: rules, ...props } });
}

const emitted = (wrapper) => wrapper.emitted("update:modelValue")?.map((e) => e[0]) ?? [];
const select = (wrapper, label) =>
  wrapper.findAllComponents({ name: "VSelect" }).find((s) => s.props("label") === label);

describe("SimpleSchedule", () => {
  it("says the frame's factory schedule in words", async () => {
    const wrapper = mounted(["0 */12 *"]);
    expect(wrapper.find(".schedule-summary").text()).toBe(
      "The picture changes every 12 hours, day and night."
    );
    expect(select(wrapper, "How often").props("modelValue")).toBe(12);
  });

  it("changing how often writes the rule", async () => {
    const wrapper = mounted(["0 */12 *"]);
    select(wrapper, "How often").vm.$emit("update:modelValue", 4);
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 */4 *"]]);
  });

  it("quiet hours switch on with 22:00 to 07:00, and write a window", async () => {
    const wrapper = mounted(["0 */2 *"]);
    expect(wrapper.text()).not.toContain("Quiet from");
    await wrapper.findComponent({ name: "VSwitch" }).vm.$emit("update:modelValue", true);
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 7-21/2 *"]]);
  });

  it("shows the quiet hours of a schedule that has a window, and moves them", async () => {
    const wrapper = mounted(["0 7-21/2 *"]);
    expect(select(wrapper, "Quiet from").props("modelValue")).toBe(22);
    expect(select(wrapper, "Quiet until").props("modelValue")).toBe(7);
    expect(wrapper.find(".schedule-summary").text()).toContain("not from 22:00 until 07:00");

    select(wrapper, "Quiet until").vm.$emit("update:modelValue", 8);
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 8-21/2 *"]]);
  });

  it("choosing once a day builds a daily rule, and its time can be changed", async () => {
    const wrapper = mounted(["0 */12 *"]);
    select(wrapper, "Change the picture").vm.$emit("update:modelValue", "daily");
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 8 *"]]);

    const day = mounted(["0 8 *"]);
    await day.find('input[type="time"]').setValue("19:30");
    await flushPromises();
    expect(emitted(day)).toEqual([["30 19 *"]]);
  });

  it("choosing once a week builds a weekly rule on Saturday", async () => {
    const wrapper = mounted(["0 */12 *"]);
    select(wrapper, "Change the picture").vm.$emit("update:modelValue", "weekly");
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 8 6"]]);
  });

  it("choosing twice a day offers two times", async () => {
    const wrapper = mounted(["0 */12 *"]);
    select(wrapper, "Change the picture").vm.$emit("update:modelValue", "twice");
    await flushPromises();
    expect(emitted(wrapper)).toEqual([["0 8,20 *"]]);
  });

  it("ignores a half-typed time", async () => {
    const wrapper = mounted(["0 8 *"]);
    await wrapper.find('input[type="time"]').setValue("");
    await wrapper.find('input[type="time"]').setValue("7");
    await flushPromises();
    expect(emitted(wrapper)).toEqual([]);
  });

  it("leaves a detailed schedule alone and says where it is", async () => {
    const wrapper = mounted(["*/30 8-22 1-5"]);
    expect(select(wrapper, "Change the picture").props("modelValue")).toBe("custom");
    expect(wrapper.find(".schedule-summary").text()).toContain("More schedule options");
    expect(wrapper.text()).not.toContain("How often");
    expect(emitted(wrapper)).toEqual([]);
    // Choosing "custom" in the box builds nothing
    select(wrapper, "Change the picture").vm.$emit("update:modelValue", "custom");
    await flushPromises();
    expect(emitted(wrapper)).toEqual([]);
  });

  it("never offers the same hour for both ends of the quiet hours", async () => {
    const wrapper = mounted(["0 7-21/2 *"]); // quiet 22:00 until 07:00
    const from = select(wrapper, "Quiet from")
      .props("items")
      .map((i) => i.value);
    const until = select(wrapper, "Quiet until")
      .props("items")
      .map((i) => i.value);
    expect(from).not.toContain(7);
    expect(until).not.toContain(22);
    expect(from).toHaveLength(23);
  });

  it("is disabled with auto-rotate off", async () => {
    const wrapper = mounted(["0 */12 *"], { disabled: true });
    expect(select(wrapper, "Change the picture").props("disabled")).toBe(true);
    expect(select(wrapper, "How often").props("disabled")).toBe(true);
  });

  it("reminds that the frame redraws about once a day whatever is picked", async () => {
    expect(mounted(["0 8 6"]).text()).toContain("redraws its picture about once a day");
    expect(mounted(["0 */12 *"]).text()).not.toContain("redraws its picture about once a day");
  });
});
