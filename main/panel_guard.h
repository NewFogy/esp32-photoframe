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
// The guard remembers the last refresh two ways. The wall-clock time is kept
// across reboots and power loss (the caller persists it). The uptime is exact
// within one boot and does not depend on the clock being right. When the
// wall clock cannot be trusted (a frame with no battery-backed clock after a
// power cut, before the network has set the time) the last refresh is assumed
// to have been at boot: the safe side for the panel, and it cannot wait for
// longer than the minimum gap.

#define PANEL_GUARD_MIN_GAP_SEC 180
#define PANEL_GUARD_MAX_GAP_SEC (24 * 60 * 60)

// Wall-clock times before this are a clock that was never set (1970 after a
// power loss). 2025-01-01, the floor main.c already uses for the RTC.
#define PANEL_GUARD_MIN_VALID_EPOCH 1735689600

// Stored in last_epoch when the panel was refreshed while the clock could not
// be trusted: a refresh did happen, its wall-clock time is unknown.
#define PANEL_GUARD_EPOCH_UNKNOWN 1

typedef struct {
    time_t last_epoch;  // 0: never refreshed; PANEL_GUARD_EPOCH_UNKNOWN: refreshed, time unknown
    bool refreshed_this_boot;
    int64_t last_uptime_sec;  // uptime at the last refresh, valid when refreshed_this_boot
} panel_guard_t;

bool panel_guard_clock_trusted(time_t now);

// Seconds to wait before a refresh may start; 0 means it may start now.
int panel_guard_wait_sec(const panel_guard_t *g, time_t now, int64_t uptime_sec);

// Record a refresh that just happened.
void panel_guard_note_refresh(panel_guard_t *g, time_t now, int64_t uptime_sec);

// How long to sleep before the next refresh, given the sleep the schedule
// wants. Never shorter than the wait above, never so long that the panel
// goes past 24 h without a refresh. 0 means refresh right away (the panel is
// already overdue and may be refreshed now).
int panel_guard_sleep_sec(const panel_guard_t *g, time_t now, int64_t uptime_sec, int wanted_sec);

// The same plan, and whether the 24 h limit shortened it. When it did, the
// wake at the end of the sleep is not the schedule's: it only has to refresh
// the panel (show the current picture again), and the schedule's own slot is
// still ahead.
bool panel_guard_plan_sleep(const panel_guard_t *g, time_t now, int64_t uptime_sec, int wanted_sec,
                            int *sleep_sec);

// Whether the panel has gone 24 h or more without a refresh (it needs one
// even if the schedule has nothing new to show).
bool panel_guard_overdue(const panel_guard_t *g, time_t now);
