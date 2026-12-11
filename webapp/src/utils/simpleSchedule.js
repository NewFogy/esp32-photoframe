// A few plain choices for "when does the picture change", and back: the frame's schedule is
// a list of cron rules (utils/cron.js), and this reads one into a choice a person can
// understand, or builds the rules for a choice. Anything these choices cannot say is
// "custom" and is left to the advanced editor.

import { cardsFromCron, compileCards, newCard } from "./cron";

// Hours between changes offered as "every few hours"
export const HOURS_CHOICES = [1, 2, 3, 4, 6, 8, 12];

export const KINDS = [
  { value: "hours", title: "Every few hours" },
  { value: "twice", title: "Twice a day" },
  { value: "daily", title: "Once a day" },
  { value: "weekly", title: "Once a week" },
  { value: "custom", title: "Custom (see more options)" },
];

export const DEFAULTS = Object.freeze({
  kind: "hours",
  every: 12,
  quiet: { on: false, from: 22, to: 7 }, // no changes from 22:00 until 07:00
  times: ["08:00", "20:00"],
  time: "08:00",
  day: 6, // Saturday (cron: 0 is Sunday)
});

const two = (n) => String(n).padStart(2, "0");

function baseCard() {
  return newCard();
}

// The hours the frame may change the picture in, from the quiet hours (no changes from
// `from` until `to`). The frame's rules cannot wrap past midnight, so a window that does is
// two ranges: [a..23] and [0..b].
function activeWindows(quiet) {
  const start = quiet.to; // the first hour it may change
  const end = (quiet.from + 23) % 24; // the last hour it may change (one before the quiet starts)
  return start <= end
    ? [[start, end]]
    : [
        [start, 23],
        [0, end],
      ];
}

// The rules for a choice. `simple` is { kind, every, quiet, times, time, day }.
export function cronFromSimple(simple) {
  const s = { ...DEFAULTS, ...simple, quiet: { ...DEFAULTS.quiet, ...simple.quiet } };
  const cards = [];

  if (s.kind === "hours") {
    const windows = s.quiet.on && s.quiet.from !== s.quiet.to ? activeWindows(s.quiet) : [[0, 23]];
    for (const [fromHour, toHour] of windows) {
      cards.push({
        ...baseCard(),
        mode: "interval",
        unit: "hours",
        every: s.every,
        fromHour,
        toHour,
      });
    }
  } else if (s.kind === "twice") {
    cards.push({ ...baseCard(), mode: "times", times: [...s.times].sort() });
  } else if (s.kind === "daily") {
    cards.push({ ...baseCard(), mode: "times", times: [s.time] });
  } else if (s.kind === "weekly") {
    cards.push({ ...baseCard(), mode: "times", times: [s.time], days: [s.day] });
  } else {
    return null;
  }
  return compileCards(cards);
}

// The choice that describes a list of rules, or { kind: "custom" } when none does.
export function simpleFromCron(rules) {
  const custom = { ...DEFAULTS, kind: "custom" };
  if (!Array.isArray(rules) || rules.length === 0) return custom;
  const cards = cardsFromCron(rules);
  if (cards.some((c) => c.raw !== null)) return custom;

  // Every few hours, with or without quiet hours (one window, or two across midnight)
  if (cards.every((c) => c.mode === "interval" && c.unit === "hours" && c.days === "everyday")) {
    const every = cards[0].every;
    if (!HOURS_CHOICES.includes(every) || cards.some((c) => c.every !== every)) return custom;
    const windows = cards.map((c) => [c.fromHour, c.toHour]).sort((a, b) => a[0] - b[0]);
    if (windows.length === 1) {
      const [[a, b]] = windows;
      if (a === 0 && b === 23) return { ...DEFAULTS, kind: "hours", every };
      return {
        ...DEFAULTS,
        kind: "hours",
        every,
        quiet: { on: true, from: (b + 1) % 24, to: a },
      };
    }
    if (windows.length === 2) {
      const [[a1, b1], [a2, b2]] = windows;
      // [0..b] and [a..23]: quiet from b+1 until a
      if (a1 === 0 && b2 === 23 && b1 + 1 < a2) {
        return { ...DEFAULTS, kind: "hours", every, quiet: { on: true, from: b1 + 1, to: a2 } };
      }
    }
    return custom;
  }

  // Specific times: one rule or more cards that all name hours at every minute :00 ... keep to one card
  if (cards.length === 1 && cards[0].mode === "times") {
    const [card] = cards;
    const times = [...card.times].sort();
    if (card.days === "everyday") {
      if (times.length === 1) return { ...DEFAULTS, kind: "daily", time: times[0] };
      if (times.length === 2) return { ...DEFAULTS, kind: "twice", times };
    }
    if (Array.isArray(card.days) && card.days.length === 1 && times.length === 1) {
      return { ...DEFAULTS, kind: "weekly", time: times[0], day: card.days[0] };
    }
  }
  return custom;
}

export function hourLabel(h) {
  return `${two(h)}:00`;
}
