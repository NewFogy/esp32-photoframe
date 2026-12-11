import { describe, expect, it } from "vitest";
import { HOURS_CHOICES, cronFromSimple, simpleFromCron } from "./simpleSchedule";
import { isValidCron } from "./cron";

describe("the rules for each choice", () => {
  it("every few hours, day and night", () => {
    expect(cronFromSimple({ kind: "hours", every: 4 })).toEqual(["0 */4 *"]);
    expect(cronFromSimple({ kind: "hours", every: 1 })).toEqual(["0 * *"]);
  });

  it("every few hours with quiet hours across midnight is one window", () => {
    // no changes from 22:00 until 07:00: it may change from 07 to 21
    expect(
      cronFromSimple({ kind: "hours", every: 2, quiet: { on: true, from: 22, to: 7 } })
    ).toEqual(["0 7-21/2 *"]);
  });

  it("quiet hours inside the day make two windows, since a rule cannot wrap midnight", () => {
    // no changes from 13:00 until 15:00: it may change 15-23 and 0-12
    expect(
      cronFromSimple({ kind: "hours", every: 3, quiet: { on: true, from: 13, to: 15 } })
    ).toEqual(["0 15-23/3 *", "0 0-12/3 *"]);
  });

  it("quiet hours switched off, or from and to the same hour, change nothing", () => {
    expect(
      cronFromSimple({ kind: "hours", every: 6, quiet: { on: false, from: 22, to: 7 } })
    ).toEqual(["0 */6 *"]);
    expect(
      cronFromSimple({ kind: "hours", every: 6, quiet: { on: true, from: 9, to: 9 } })
    ).toEqual(["0 */6 *"]);
  });

  it("twice a day, once a day and once a week", () => {
    expect(cronFromSimple({ kind: "twice", times: ["20:00", "08:00"] })).toEqual(["0 8,20 *"]);
    expect(cronFromSimple({ kind: "daily", time: "07:30" })).toEqual(["30 7 *"]);
    expect(cronFromSimple({ kind: "weekly", day: 0, time: "09:00" })).toEqual(["0 9 0"]);
  });

  it("custom builds nothing: the advanced editor owns it", () => {
    expect(cronFromSimple({ kind: "custom" })).toBeNull();
  });

  it("every rule it builds is one the frame accepts", () => {
    const rules = [];
    for (const every of HOURS_CHOICES) {
      for (let from = 0; from < 24; from++) {
        for (let to = 0; to < 24; to += 5) {
          rules.push(...cronFromSimple({ kind: "hours", every, quiet: { on: true, from, to } }));
        }
      }
    }
    for (let d = 0; d < 7; d++)
      rules.push(...cronFromSimple({ kind: "weekly", day: d, time: "23:59" }));
    expect(rules.length).toBeGreaterThan(100);
    expect(rules.filter((r) => !isValidCron(r))).toEqual([]);
  });
});

describe("reading a schedule back as a choice", () => {
  it("the frame's factory schedule is every 12 hours", () => {
    expect(simpleFromCron(["0 */12 *"])).toMatchObject({
      kind: "hours",
      every: 12,
      quiet: { on: false },
    });
  });

  it("round-trips every few hours with and without quiet hours, across midnight or not", () => {
    for (const every of HOURS_CHOICES) {
      for (const quiet of [
        { on: false },
        { on: true, from: 22, to: 7 },
        { on: true, from: 1, to: 5 },
        { on: true, from: 13, to: 15 },
        { on: true, from: 0, to: 12 },
      ]) {
        const rules = cronFromSimple({ kind: "hours", every, quiet });
        const back = simpleFromCron(rules);
        expect(back.kind, JSON.stringify({ every, quiet, rules })).toBe("hours");
        expect(back.every).toBe(every);
        expect(back.quiet.on).toBe(!!quiet.on);
        if (quiet.on) expect(back.quiet).toMatchObject({ from: quiet.from, to: quiet.to });
        expect(cronFromSimple(back)).toEqual(rules);
      }
    }
  });

  it("round-trips twice a day, once a day and once a week", () => {
    expect(simpleFromCron(["0 8,20 *"])).toMatchObject({
      kind: "twice",
      times: ["08:00", "20:00"],
    });
    expect(simpleFromCron(["30 7 *"])).toMatchObject({ kind: "daily", time: "07:30" });
    expect(simpleFromCron(["0 9 6"])).toMatchObject({ kind: "weekly", day: 6, time: "09:00" });
    expect(simpleFromCron(["0 9 0"])).toMatchObject({ kind: "weekly", day: 0, time: "09:00" });
  });

  it.each([
    [[], "nothing at all"],
    [["*/30 8-22 1-5"], "minutes on weekdays"],
    [["0 */5 *"], "an interval that is not one of the choices"],
    [["0 */4 *", "0 8 *"], "two different schedules"],
    [["0 8,12,20 *"], "three times a day"],
    [["0 8 1-5"], "weekdays only"],
    [["0 8 1,3"], "two days of the week"],
    [["0 8 * extra"], "an expression it cannot read"],
    [["0 7-21/2 1-5"], "an interval on weekdays only"],
  ])("%j (%s) is custom", (rules) => {
    expect(simpleFromCron(rules).kind).toBe("custom");
  });
});
