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

// A stamp from a counter that was reset (a reset of the RTC domain) is ahead
// of the counter now and cannot be used
static bool stamp_valid(const panel_guard_t *g, int64_t mono_sec)
{
    return g->have_stamp && g->last_stamp_sec <= mono_sec;
}

static int remaining(int64_t ready_at, int64_t now)
{
    int64_t wait = ready_at - now;
    return wait > 0 ? (int) wait : 0;
}

void panel_guard_anchor(panel_guard_t *g, time_t now, int64_t mono_sec)
{
    // A refresh is known to have happened, but neither the clock nor a stamp
    // can say when: count from now, and from now on the stamp is exact
    if (!stamp_valid(g, mono_sec) && g->last_epoch > 0 && !epoch_known(g, now)) {
        g->have_stamp = true;
        g->last_stamp_sec = mono_sec;
    }
}

int panel_guard_wait_sec(const panel_guard_t *g, time_t now, int64_t mono_sec)
{
    // The stamp is exact, whatever the clock says
    if (stamp_valid(g, mono_sec)) {
        return remaining(g->last_stamp_sec + PANEL_GUARD_MIN_GAP_SEC, mono_sec);
    }
    if (g->last_epoch <= 0) {
        return 0;  // never refreshed
    }
    if (epoch_known(g, now)) {
        return remaining((int64_t) g->last_epoch + PANEL_GUARD_MIN_GAP_SEC, now);
    }
    // Refreshed, but when is unknown and nothing has anchored it yet: the
    // counter itself is the time since power-up
    return remaining(PANEL_GUARD_MIN_GAP_SEC, mono_sec);
}

void panel_guard_note_refresh(panel_guard_t *g, time_t now, int64_t mono_sec)
{
    g->have_stamp = true;
    g->last_stamp_sec = mono_sec;
    g->last_epoch = panel_guard_clock_trusted(now) ? now : PANEL_GUARD_EPOCH_UNKNOWN;
}

bool panel_guard_plan_sleep(const panel_guard_t *g, time_t now, int64_t mono_sec, int wanted_sec,
                            int *sleep_sec)
{
    int wait = panel_guard_wait_sec(g, now, mono_sec);
    int planned = wanted_sec < wait ? wait : wanted_sec;

    // The 24 h limit counts from the last refresh when its time is known,
    // otherwise from now (the sleep itself is the longest the panel can sit)
    int64_t limit = PANEL_GUARD_MAX_GAP_SEC - PANEL_GUARD_WAKE_MARGIN_SEC;
    if (stamp_valid(g, mono_sec)) {
        limit = g->last_stamp_sec + limit - mono_sec;
    } else if (epoch_known(g, now)) {
        limit = (int64_t) g->last_epoch + limit - (int64_t) now;
    }
    bool capped = planned > limit;
    if (capped) {
        planned = (int) limit;
    }

    // The minimum gap wins if the two limits ever disagree
    if (planned < wait) {
        planned = wait;
    }
    if (planned < PANEL_GUARD_MIN_SLEEP_SEC) {
        planned = PANEL_GUARD_MIN_SLEEP_SEC;
    }
    *sleep_sec = planned;
    return capped;
}

int panel_guard_sleep_sec(const panel_guard_t *g, time_t now, int64_t mono_sec, int wanted_sec)
{
    int planned;
    panel_guard_plan_sleep(g, now, mono_sec, wanted_sec, &planned);
    return planned;
}

bool panel_guard_overdue(const panel_guard_t *g, time_t now, int64_t mono_sec)
{
    if (stamp_valid(g, mono_sec)) {
        return mono_sec - g->last_stamp_sec >= PANEL_GUARD_MAX_GAP_SEC;
    }
    return epoch_known(g, now) && now - g->last_epoch >= PANEL_GUARD_MAX_GAP_SEC;
}
