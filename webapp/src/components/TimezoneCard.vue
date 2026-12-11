<script setup>
// A brand-new frame keeps UTC time, and its picture schedule runs on that clock.
// Asked once, with one tap to say where it is, taken from the phone; gone for
// good after "Yes" (the zone is then set) or "No thanks".
import { computed, ref } from "vue";
import { useSettingsStore } from "../stores";
import { browserTimeZone, ruleForZone } from "../utils/timezone";

const settings = useSettingsStore();

const DISMISSED_KEY = "photoframe.timezoneCardDismissed";

function wasDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

const dismissed = ref(wasDismissed());
const saving = ref(false);
const error = ref("");

const zone = browserTimeZone();
const rule = ruleForZone(zone);
// "America/Los_Angeles" is a city to a person: "Los Angeles"
const place = zone.split("/").pop().replaceAll("_", " ");

// Only when the frame's settings loaded (or the default UTC would be taken for
// a saved one), the frame is still on its factory zone, and the phone is
// somewhere else that the frame knows how to follow
const shown = computed(
  () =>
    !dismissed.value &&
    settings.deviceSettingsLoaded &&
    settings.savedTimezone === "UTC0" &&
    rule !== null &&
    // UTC and GMT are the same clock: nothing to change
    rule !== "UTC0" &&
    rule !== "GMT0"
);

function dismiss() {
  dismissed.value = true;
  try {
    localStorage.setItem(DISMISSED_KEY, "true");
  } catch {
    // private mode: it is asked again next time
  }
}

async function setZone() {
  saving.value = true;
  error.value = "";
  // From the frame as it is now: a draft left on the screen by the settings page (a Wi-Fi
  // password half typed) must not be saved along with the time zone
  await settings.loadDeviceSettings();
  settings.deviceSettings.timezone = rule;
  const result = await settings.saveDeviceSettings();
  saving.value = false;
  if (result.success) {
    dismiss();
  } else {
    settings.deviceSettings.timezone = settings.savedTimezone;
    error.value = result.message || "The frame did not take it. Try again.";
  }
}
</script>

<template>
  <v-alert
    v-if="shown"
    class="timezone-card mb-6"
    color="primary"
    variant="tonal"
    icon="mdi-clock-outline"
    role="region"
    aria-label="Set the frame's time zone"
  >
    <div class="text-subtitle-1">Is the frame in {{ place }}?</div>
    <div>
      The frame changes its picture on a schedule, by its own clock. It does not know where it is
      yet. One tap sets it to this phone's time zone.
    </div>
    <div v-if="error" class="text-error mt-1" role="alert">{{ error }}</div>
    <div class="d-flex flex-wrap mt-3" style="gap: 12px">
      <v-btn color="primary" :loading="saving" @click="setZone">Yes, set it</v-btn>
      <v-btn variant="text" :disabled="saving" @click="dismiss">No thanks</v-btn>
    </div>
  </v-alert>
</template>
