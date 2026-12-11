<script setup>
// "When does the picture change?" in a few plain choices. It reads and writes the same list of
// rules as the advanced editor (RotationSchedule), so the two always agree.
import { computed } from "vue";
import { DAY_LABELS, nextRuns } from "../utils/cron";
import {
  HOURS_CHOICES,
  KINDS,
  cronFromSimple,
  hourLabel,
  simpleFromCron,
} from "../utils/simpleSchedule";

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
});
const emit = defineEmits(["update:modelValue"]);

const simple = computed(() => simpleFromCron(props.modelValue));

const hoursItems = HOURS_CHOICES.map((h) => ({
  value: h,
  title: h === 1 ? "every hour" : `every ${h} hours`,
}));
const hourItems = Array.from({ length: 24 }, (_, h) => ({ value: h, title: hourLabel(h) }));
// The two ends of the quiet hours are never the same hour (that is no window at all)
const hoursExcept = (hour) => hourItems.filter((item) => item.value !== hour);
// Monday first, as a week starts for most people (cron: 0 is Sunday)
const dayItems = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: d, title: DAY_LABELS[d] }));

function change(patch) {
  const next = {
    ...simple.value,
    ...patch,
    quiet: { ...simple.value.quiet, ...(patch.quiet ?? {}) },
  };
  const rules = cronFromSimple(next);
  if (rules) emit("update:modelValue", rules);
}

function chooseKind(kind) {
  if (kind === "custom") return; // nothing to build: the advanced editor owns it
  // Starting from the frame's own values when it already uses that kind, else sensible ones
  change({ kind });
}

function setTime(index, value) {
  if (!/^\d{2}:\d{2}$/.test(value ?? "")) return; // a half-typed time is not a time
  const times = [...simple.value.times];
  times[index] = value;
  change({ times });
}
function setTimeOnly(value) {
  if (!/^\d{2}:\d{2}$/.test(value ?? "")) return;
  change({ time: value });
}

const summary = computed(() => {
  const s = simple.value;
  const q = s.quiet;
  if (s.kind === "hours") {
    const every = s.every === 1 ? "every hour" : `every ${s.every} hours`;
    return q.on && q.from !== q.to
      ? `The picture changes ${every}, but not from ${hourLabel(q.from)} until ${hourLabel(q.to)}.`
      : `The picture changes ${every}, day and night.`;
  }
  if (s.kind === "twice") return `The picture changes at ${s.times.join(" and ")} every day.`;
  if (s.kind === "daily") return `The picture changes at ${s.time} every day.`;
  if (s.kind === "weekly") {
    return `The picture changes on ${DAY_LABELS[s.day]} at ${s.time}, once a week.`;
  }
  return "This schedule is more detailed than these choices. It is set under More schedule options.";
});

// The next two changes, in the time zone of this browser (the frame follows its own)
const upcoming = computed(() =>
  nextRuns(props.modelValue, new Date(), 2).map((d) =>
    d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })
  )
);
</script>

<template>
  <div class="simple-schedule">
    <v-select
      :model-value="simple.kind"
      :items="KINDS"
      item-title="title"
      item-value="value"
      label="Change the picture"
      variant="outlined"
      :disabled="disabled"
      @update:model-value="chooseKind"
    />

    <template v-if="simple.kind === 'hours'">
      <v-select
        :model-value="simple.every"
        :items="hoursItems"
        item-title="title"
        item-value="value"
        label="How often"
        variant="outlined"
        :disabled="disabled"
        @update:model-value="change({ every: $event })"
      />
      <v-switch
        :model-value="simple.quiet.on"
        label="Quiet hours: no changes at night"
        color="primary"
        hide-details
        :disabled="disabled"
        @update:model-value="
          change({ quiet: { on: !!$event, from: simple.quiet.from, to: simple.quiet.to } })
        "
      />
      <div v-if="simple.quiet.on" class="d-flex flex-wrap mt-3" style="gap: 12px">
        <v-select
          :model-value="simple.quiet.from"
          :items="hoursExcept(simple.quiet.to)"
          item-title="title"
          item-value="value"
          label="Quiet from"
          variant="outlined"
          density="comfortable"
          style="max-width: 180px"
          :disabled="disabled"
          @update:model-value="change({ quiet: { from: $event } })"
        />
        <v-select
          :model-value="simple.quiet.to"
          :items="hoursExcept(simple.quiet.from)"
          item-title="title"
          item-value="value"
          label="Quiet until"
          variant="outlined"
          density="comfortable"
          style="max-width: 180px"
          :disabled="disabled"
          @update:model-value="change({ quiet: { to: $event } })"
        />
      </div>
    </template>

    <div v-else-if="simple.kind === 'twice'" class="d-flex flex-wrap" style="gap: 12px">
      <v-text-field
        :model-value="simple.times[0]"
        type="time"
        label="First time"
        variant="outlined"
        style="max-width: 180px"
        :disabled="disabled"
        @update:model-value="setTime(0, $event)"
      />
      <v-text-field
        :model-value="simple.times[1]"
        type="time"
        label="Second time"
        variant="outlined"
        style="max-width: 180px"
        :disabled="disabled"
        @update:model-value="setTime(1, $event)"
      />
    </div>

    <div
      v-else-if="simple.kind === 'daily' || simple.kind === 'weekly'"
      class="d-flex flex-wrap"
      style="gap: 12px"
    >
      <v-select
        v-if="simple.kind === 'weekly'"
        :model-value="simple.day"
        :items="dayItems"
        item-title="title"
        item-value="value"
        label="Day"
        variant="outlined"
        style="max-width: 180px"
        :disabled="disabled"
        @update:model-value="change({ day: $event })"
      />
      <v-text-field
        :model-value="simple.time"
        type="time"
        label="Time"
        variant="outlined"
        style="max-width: 180px"
        :disabled="disabled"
        @update:model-value="setTimeOnly"
      />
    </div>

    <div class="text-body-2 mt-2 schedule-summary">{{ summary }}</div>
    <div
      v-if="upcoming.length && simple.kind !== 'custom'"
      class="text-caption text-medium-emphasis"
    >
      Next: {{ upcoming.join(", ") }}. Times follow the frame's time zone.
    </div>
    <div
      v-if="simple.kind === 'daily' || simple.kind === 'weekly' || simple.kind === 'twice'"
      class="text-caption text-medium-emphasis"
    >
      The frame also redraws its picture about once a day, whatever you pick: the screen needs it.
    </div>
  </div>
</template>
