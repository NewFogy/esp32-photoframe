// The panel's refresh limits: at least 180 s between refreshes and at most
// 24 h without one, failing safe when the wall clock cannot be trusted.

#include <gtest/gtest.h>

extern "C" {
#include "panel_guard.h"
}

namespace
{

constexpr time_t kNow = 1'800'000'000;  // a trusted wall-clock time (2027)
constexpr int kMin = PANEL_GUARD_MIN_GAP_SEC;
constexpr int kMax = PANEL_GUARD_MAX_GAP_SEC;

// A frame that woke from deep sleep: last refresh known only by wall-clock time
panel_guard_t Persisted(time_t last_epoch)
{
    panel_guard_t g = {};
    g.last_epoch = last_epoch;
    return g;
}

TEST(PanelGuardClock, TrustsOnlyTimesThatCouldBeReal)
{
    EXPECT_FALSE(panel_guard_clock_trusted(0));
    EXPECT_FALSE(panel_guard_clock_trusted(86400));  // 1970, a clock never set
    EXPECT_FALSE(panel_guard_clock_trusted(PANEL_GUARD_MIN_VALID_EPOCH - 1));
    EXPECT_TRUE(panel_guard_clock_trusted(PANEL_GUARD_MIN_VALID_EPOCH));
    EXPECT_TRUE(panel_guard_clock_trusted(kNow));
}

TEST(PanelGuardWait, NeverRefreshedWaitsForNothing)
{
    panel_guard_t g = {};
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 5));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, 0, 5));
}

TEST(PanelGuardWait, WithinOneBootItCountsUptimeNotTheClock)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 100);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, kNow, 100));
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, kNow, 150));
    EXPECT_EQ(1, panel_guard_wait_sec(&g, kNow, 100 + kMin - 1));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 100 + kMin));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 100 + kMin + 500));

    // A clock that jumps (SNTP sets it mid-boot) changes nothing
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, kNow + 10'000'000, 150));
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, 5, 150));
}

TEST(PanelGuardWait, AcrossABootItCountsFromTheStoredWallClockTime)
{
    // Woke from deep sleep or restarted: uptime says nothing about the last refresh
    panel_guard_t g = Persisted(kNow);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - 60);
    EXPECT_EQ(kMin - 60, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - kMin);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - 5 * 3600);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 2));
}

TEST(PanelGuardWait, UntrustedClockAssumesTheRefreshWasAtBootAndNeverDeadlocks)
{
    // Power came back, no clock yet; a refresh did happen at some point
    panel_guard_t g = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, 100, 0));
    EXPECT_EQ(kMin - 30, panel_guard_wait_sec(&g, 130, 30));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, 400, kMin));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, 9000, 3000));

    // A real stored time but a clock that was lost: the same assumption
    g = Persisted(kNow - 3600);
    EXPECT_EQ(kMin - 10, panel_guard_wait_sec(&g, 50, 10));
}

TEST(PanelGuardWait, ClockSetBackWaitsFromBootNotForTheJump)
{
    // The last refresh looks like it is a year ahead: wait out 180 s of uptime, not a year
    panel_guard_t g = Persisted(kNow + 365 * 24 * 3600);
    EXPECT_EQ(kMin - 10, panel_guard_wait_sec(&g, kNow, 10));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, kMin + 1));
}

TEST(PanelGuardNote, RecordsTheWallClockOnlyWhenItCanBeTrusted)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 42);
    EXPECT_EQ(kNow, g.last_epoch);
    EXPECT_TRUE(g.refreshed_this_boot);
    EXPECT_EQ(42, g.last_uptime_sec);

    panel_guard_t h = {};
    panel_guard_note_refresh(&h, 1000, 7);  // a clock that was never set
    EXPECT_EQ(PANEL_GUARD_EPOCH_UNKNOWN, h.last_epoch);
    EXPECT_TRUE(h.refreshed_this_boot);
}

TEST(PanelGuardSleep, KeepsASleepThatIsAlreadyInRange)
{
    panel_guard_t g = Persisted(kNow - 60);
    EXPECT_EQ(3600, panel_guard_sleep_sec(&g, kNow, 2, 3600));
}

TEST(PanelGuardSleep, RaisesAShortSleepToTheMinimumGap)
{
    panel_guard_t g = Persisted(kNow - 10);
    EXPECT_EQ(kMin - 10, panel_guard_sleep_sec(&g, kNow, 2, 30));
}

TEST(PanelGuardSleep, CapsALongSleepSoThePanelRefreshesWithin24Hours)
{
    panel_guard_t g = Persisted(kNow - 3600);
    EXPECT_EQ(kMax - 3600, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
}

TEST(PanelGuardSleep, AnExactly24HourSleepFromAFreshRefreshIsAllowed)
{
    panel_guard_t g = Persisted(kNow);
    EXPECT_EQ(kMax, panel_guard_sleep_sec(&g, kNow, 2, kMax));
}

TEST(PanelGuardSleep, AnOverduePanelRefreshesRightAway)
{
    panel_guard_t g = Persisted(kNow - kMax - 600);
    EXPECT_EQ(0, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
}

TEST(PanelGuardSleep, UntrustedClockCapsAtOneDayAndRaisesToTheMinimum)
{
    panel_guard_t g = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_EQ(kMax, panel_guard_sleep_sec(&g, 500, 10, 3 * kMax));
    EXPECT_EQ(kMin - 10, panel_guard_sleep_sec(&g, 500, 10, 20));
}

TEST(PanelGuardSleep, NeverRefreshedCapsAtOneDay)
{
    panel_guard_t g = {};
    EXPECT_EQ(kMax, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
    EXPECT_EQ(7200, panel_guard_sleep_sec(&g, kNow, 2, 7200));
}

TEST(PanelGuardSleep, ARefreshThisBootCountsFromItsWallClockTime)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow - 3600, 100);
    EXPECT_EQ(kMax - 3600, panel_guard_sleep_sec(&g, kNow, 100 + 3600, 3 * kMax));
}

TEST(PanelGuardSleep, ANegativeWantedSleepIsTreatedAsNone)
{
    panel_guard_t g = {};
    EXPECT_EQ(0, panel_guard_sleep_sec(&g, kNow, 2, -5));
    g = Persisted(kNow - 10);
    EXPECT_EQ(kMin - 10, panel_guard_sleep_sec(&g, kNow, 2, -5));
}

// The wake after a sleep the 24 h limit cut short only has to refresh the panel
TEST(PanelGuardPlan, SaysWhetherThe24HourLimitShortenedTheSleep)
{
    int sleep_sec = -1;
    panel_guard_t g = Persisted(kNow - 3600);

    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, 3 * kMax, &sleep_sec));
    EXPECT_EQ(kMax - 3600, sleep_sec);

    EXPECT_FALSE(panel_guard_plan_sleep(&g, kNow, 2, 7200, &sleep_sec));
    EXPECT_EQ(7200, sleep_sec);

    // Exactly the time that is left is the schedule's own wake, not a cut
    EXPECT_FALSE(panel_guard_plan_sleep(&g, kNow, 2, kMax - 3600, &sleep_sec));
    EXPECT_EQ(kMax - 3600, sleep_sec);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, kMax - 3600 + 1, &sleep_sec));
    EXPECT_EQ(kMax - 3600, sleep_sec);
}

TEST(PanelGuardPlan, AnOverduePanelWakesAtOnceForARefreshOnlyWake)
{
    int sleep_sec = -1;
    panel_guard_t g = Persisted(kNow - kMax - 600);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, 3 * kMax, &sleep_sec));
    EXPECT_EQ(0, sleep_sec);
}

TEST(PanelGuardPlan, TheMinimumGapStillWinsOverTheCap)
{
    int sleep_sec = -1;
    // Overdue, but refreshed this boot just now: 180 s, and it is a refresh-only wake
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow - kMax - 5, 100);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 150, 3 * kMax, &sleep_sec));
    EXPECT_EQ(kMin - 50, sleep_sec);
}

TEST(PanelGuardPlan, NeverRefreshedOrUndatedCapsAtOneDayFromNow)
{
    int sleep_sec = -1;
    panel_guard_t never = {};
    EXPECT_TRUE(panel_guard_plan_sleep(&never, kNow, 2, 7 * kMax, &sleep_sec));
    EXPECT_EQ(kMax, sleep_sec);
    EXPECT_FALSE(panel_guard_plan_sleep(&never, kNow, 2, 3600, &sleep_sec));
    EXPECT_EQ(3600, sleep_sec);

    panel_guard_t undated = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_TRUE(panel_guard_plan_sleep(&undated, 500, 10, 7 * kMax, &sleep_sec));
    EXPECT_EQ(kMax, sleep_sec);
}

TEST(PanelGuardOverdue, IsTrueFrom24HoursOn)
{
    panel_guard_t g = Persisted(kNow - kMax);
    EXPECT_TRUE(panel_guard_overdue(&g, kNow));
    g = Persisted(kNow - kMax + 1);
    EXPECT_FALSE(panel_guard_overdue(&g, kNow));
    g = Persisted(kNow - 5 * kMax);
    EXPECT_TRUE(panel_guard_overdue(&g, kNow));
}

TEST(PanelGuardOverdue, IsFalseWhenTheLastRefreshCannotBeDated)
{
    panel_guard_t never = {};
    EXPECT_FALSE(panel_guard_overdue(&never, kNow));
    panel_guard_t unknown = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_FALSE(panel_guard_overdue(&unknown, kNow));
    panel_guard_t g = Persisted(kNow - 5 * kMax);
    EXPECT_FALSE(panel_guard_overdue(&g, 1000));             // clock not trusted
    EXPECT_FALSE(panel_guard_overdue(&g, kNow - 9 * kMax));  // clock set back
}

// A frame over a month, the way power_manager plans its sleeps: it wakes from
// deep sleep (uptime starts over, only the stored wall-clock time of the last
// refresh survives), refreshes, and plans the next sleep. Whatever the
// schedule, every gap between refreshes stays within the vendor's limits and
// the frame never wakes more often than it has to.
struct Simulation {
    int refreshes = 0;
    int too_early = 0;  // wakes the panel would have had to refuse
    int gap_too_small = 0;
    int gap_too_large = 0;
    int refresh_only = 0;
};

// next_slot(now): the wall-clock time of the schedule's next slot, or a time
// far ahead when there is no schedule
template <typename NextSlot>
Simulation Simulate(NextSlot next_slot, int days = 30)
{
    Simulation sim;
    time_t now = kNow;
    time_t last_epoch = 0;
    time_t prev_refresh = 0;
    const time_t end = kNow + static_cast<time_t>(days) * 86400;
    while (now < end) {
        panel_guard_t g = Persisted(last_epoch);  // a wake from deep sleep
        int wanted = static_cast<int>(next_slot(now) - now);
        int sleep_sec = 0;
        bool refresh_only = panel_guard_plan_sleep(&g, now, 5, wanted, &sleep_sec);
        if (sleep_sec < 1) {
            sleep_sec = 1;  // a wake takes at least a moment
        }
        now += sleep_sec + 30;  // the sleep, and the wake's own work

        g = Persisted(last_epoch);
        if (panel_guard_wait_sec(&g, now, 5) > 0) {
            sim.too_early++;
        }
        if (refresh_only) {
            sim.refresh_only++;
        }

        // A refresh that cannot show anything is still recorded as an attempt
        // (display_manager_redisplay_current), so this models both
        panel_guard_note_refresh(&g, now, 5);
        last_epoch = g.last_epoch;
        sim.refreshes++;
        if (prev_refresh != 0) {
            time_t gap = now - prev_refresh;
            if (gap < kMin) {
                sim.gap_too_small++;
            }
            if (gap > kMax + 120) {
                sim.gap_too_large++;
            }
        }
        prev_refresh = now;
    }
    return sim;
}

time_t EveryNSeconds(time_t now, int n)
{
    return now + n;
}

TEST(PanelGuardSimulation, AnHourlyScheduleRefreshesHourly)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 3600); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_small);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_EQ(0, sim.refresh_only);
    EXPECT_NEAR(30 * 24, sim.refreshes, 30 * 24 / 10);
}

TEST(PanelGuardSimulation, ASchedulePastTheMinimumGapIsRaisedToIt)
{
    // Every minute asked for: the frame refreshes every three minutes, no more
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 60); }, 2);
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_small);
    EXPECT_LE(sim.refreshes, 2 * 86400 / kMin + 2);
}

TEST(PanelGuardSimulation, AWeeklyScheduleIsKeptAliveEveryDay)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 7 * 86400); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_small);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_EQ(sim.refreshes, sim.refresh_only);  // every one is a refresh-only wake
    EXPECT_NEAR(30, sim.refreshes, 2);           // one a day, not a loop
}

TEST(PanelGuardSimulation, NoScheduleAtAllStillRefreshesOncePerDay)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 100 * 86400); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_NEAR(30, sim.refreshes, 2);
}

// A sleep the cap shortened wakes at the 24 h mark; the schedule's own slot
// (here every 36 h) still gets its wake, and refreshes happen on both
TEST(PanelGuardSimulation, ASlotBeyondADayGetsADailyKeepAliveBetween)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 36 * 3600); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_NEAR(30, sim.refreshes, 4);
}

}  // namespace
