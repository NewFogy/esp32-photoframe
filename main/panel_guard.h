#pragma once

#include <stdbool.h>
#include <stdint.h>
#include <time.h>

// The panel's refresh limits, kept free of ESP-IDF headers so they are
// host-tested. The Spectra 6 panel takes about 25 s per refresh, and the
// vendor says to leave at least 180 s between refreshes and never to go more
// than 24 h without one. Everything that decides when the panel may change
// asks this module, so no feature (rotate key, web API, schedule, QR screen)
// can break either rule by itself.
//
// The guard remembers the last refresh two ways:
//
//  - A wall-clock time, kept across reboots and power loss (the caller
//    persists it). It is only as good as the clock.
//  - A monotonic stamp, in seconds of a counter that keeps running through
//    deep sleep and does not depend on the clock (the RTC counter on the
//    ESP32). The caller keeps it in RTC memory, which a wake from deep sleep
//    keeps and every other reset (a crash, a brownout, a power cut) wipes. A
//    stamp that is ahead of the counter, because the counter was reset too, is
//    ignored.
//
// When the wall clock cannot be trusted (a frame with no battery-backed clock
// after a power cut, and no Wi-Fi to set it) and nothing else is known, the
// guard assumes the panel was refreshed the first time it is asked: it waits
// 180 s from then, once, and the stamp takes over. It never waits for ever.

#define PANEL_GUARD_MIN_GAP_SEC 180
#define PANEL_GUARD_MAX_GAP_SEC (24 * 60 * 60)

// Sleeps are planned to end this long before the 24 h limit: the wake timer
// drifts, booting and the refresh itself take time, and the limit is the
// vendor's, not ours to cut close
#define PANEL_GUARD_WAKE_MARGIN_SEC (60 * 60)
// A timer wake-up never planned shorter than this: a timer set to "now" may
// already be in the past when the chip goes to sleep, and the frame would then
// sleep until a button is pressed
#define PANEL_GUARD_MIN_SLEEP_SEC 5

// Wall-clock times before this are a clock that was never set (1970 after a
// power loss). 2025-01-01, the floor main.c already uses for the RTC.
#define PANEL_GUARD_MIN_VALID_EPOCH 1735689600

// Stored in last_epoch when the panel was refreshed while the clock could not
// be trusted: a refresh did happen, its wall-clock time is unknown.
#define PANEL_GUARD_EPOCH_UNKNOWN 1

typedef struct {
    time_t last_epoch;  // 0: never refreshed; PANEL_GUARD_EPOCH_UNKNOWN: refreshed, time unknown
    bool have_stamp;    // last_stamp_sec is valid
    int64_t last_stamp_sec;
} panel_guard_t;

bool panel_guard_clock_trusted(time_t now);

// Assume the panel was refreshed just now when a refresh is known to have
// happened but there is no way to tell when (see above). Call before asking.
void panel_guard_anchor(panel_guard_t *g, time_t now, int64_t mono_sec);

// Seconds to wait before a refresh may start; 0 means it may start now.
int panel_guard_wait_sec(const panel_guard_t *g, time_t now, int64_t mono_sec);

// Record a refresh that just happened (or is about to begin).
void panel_guard_note_refresh(panel_guard_t *g, time_t now, int64_t mono_sec);

// How long to sleep before the next refresh, given the sleep the schedule
// wants. Never shorter than the wait above, never so long that the panel
// would go past 24 h (less the margin) without a refresh. 0 means refresh
// right away.
int panel_guard_sleep_sec(const panel_guard_t *g, time_t now, int64_t mono_sec, int wanted_sec);

// The same plan, and whether the 24 h limit shortened it. When it did, the
// wake at the end of the sleep is not the schedule's: it only has to refresh
// the panel (show the current picture again), and the schedule's own slot is
// still ahead.
bool panel_guard_plan_sleep(const panel_guard_t *g, time_t now, int64_t mono_sec, int wanted_sec,
                            int *sleep_sec);

// Whether the panel has gone 24 h or more without a refresh (it needs one
// even if the schedule has nothing new to show).
bool panel_guard_overdue(const panel_guard_t *g, time_t now, int64_t mono_sec);
