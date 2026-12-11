#include "panel_guard.h"

bool panel_guard_clock_trusted(time_t now)
{
    return now >= PANEL_GUARD_MIN_VALID_EPOCH;
}

// Whether last_epoch is a real wall-clock time we can compare with `now`
static bool epoch_known(const panel_guard_t *g, time_t now)
{
    return panel_guard_clock_trusted(now) && g->last_epoch >= PANEL_GUARD_MIN_VALID_EPOCH &&
           g->last_epoch <= now;
}

static int remaining(int64_t ready_at, int64_t now)
{
    int64_t wait = ready_at - now;
    return wait > 0 ? (int) wait : 0;
}

int panel_guard_wait_sec(const panel_guard_t *g, time_t now, int64_t uptime_sec)
{
    int wait = 0;

    // Exact within this boot, whatever the clock says
    if (g->refreshed_this_boot) {
        wait = remaining(g->last_uptime_sec + PANEL_GUARD_MIN_GAP_SEC, uptime_sec);
    }

    // Across boots: the persisted wall-clock time
    if (g->last_epoch > 0 && !g->refreshed_this_boot) {
        int across;
        if (epoch_known(g, now)) {
            across = remaining((int64_t) g->last_epoch + PANEL_GUARD_MIN_GAP_SEC, now);
        } else {
            // A refresh happened but its time, or the time now, is unknown
            // (a clock set back counts too): assume it was at boot
            across = remaining(PANEL_GUARD_MIN_GAP_SEC, uptime_sec);
        }
        if (across > wait) {
            wait = across;
        }
    }
    return wait;
}

void panel_guard_note_refresh(panel_guard_t *g, time_t now, int64_t uptime_sec)
{
    g->refreshed_this_boot = true;
    g->last_uptime_sec = uptime_sec;
    g->last_epoch = panel_guard_clock_trusted(now) ? now : PANEL_GUARD_EPOCH_UNKNOWN;
}

bool panel_guard_plan_sleep(const panel_guard_t *g, time_t now, int64_t uptime_sec, int wanted_sec,
                            int *sleep_sec)
{
    int wait = panel_guard_wait_sec(g, now, uptime_sec);
    int planned = wanted_sec < wait ? wait : wanted_sec;

    // The 24 h limit counts from the last refresh when its time is known,
    // otherwise from now (the sleep itself is the longest the panel can sit)
    int64_t limit = PANEL_GUARD_MAX_GAP_SEC;
    if (epoch_known(g, now)) {
        limit = (int64_t) g->last_epoch + PANEL_GUARD_MAX_GAP_SEC - (int64_t) now;
    }
    bool capped = planned > limit;
    if (capped) {
        planned = (int) limit;
    }

    // The minimum gap wins if the two limits ever disagree
    if (planned < wait) {
        planned = wait;
    }
    *sleep_sec = planned < 0 ? 0 : planned;
    return capped;
}

int panel_guard_sleep_sec(const panel_guard_t *g, time_t now, int64_t uptime_sec, int wanted_sec)
{
    int planned;
    panel_guard_plan_sleep(g, now, uptime_sec, wanted_sec, &planned);
    return planned;
}

bool panel_guard_overdue(const panel_guard_t *g, time_t now)
{
    return epoch_known(g, now) && now - g->last_epoch >= PANEL_GUARD_MAX_GAP_SEC;
}
