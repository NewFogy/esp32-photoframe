// The panel's refresh limits: at least 180 s between refreshes and at most
// 24 h without one, failing safe when the wall clock cannot be trusted and
// never waiting for ever.

#include <gtest/gtest.h>

extern "C" {
#include "panel_guard.h"
}

namespace
{

constexpr time_t kNow = 1'800'000'000;  // a trusted wall-clock time (2027)
// The vendor's rules, spelled out: the tests below are written in terms of the constants, so
// these pins are what stop a constant being changed without anyone noticing
static_assert(PANEL_GUARD_MIN_GAP_SEC == 180, "at most one refresh every 3 minutes");
static_assert(PANEL_GUARD_MAX_GAP_SEC == 24 * 60 * 60, "at least one refresh every 24 hours");
static_assert(PANEL_GUARD_MAX_GAP_SEC - PANEL_GUARD_WAKE_MARGIN_SEC == 23 * 60 * 60,
              "a sleeping frame wakes at 23 hours");

constexpr int kMin = PANEL_GUARD_MIN_GAP_SEC;
constexpr int kMax = PANEL_GUARD_MAX_GAP_SEC;
constexpr int kCap = PANEL_GUARD_MAX_GAP_SEC - PANEL_GUARD_WAKE_MARGIN_SEC;  // the longest sleep

// A frame that woke after a power cut: only the stored wall-clock time of the
// last refresh survives (no stamp)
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

TEST(PanelGuardWait, TheStampIsExactWhateverTheClockSays)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 100);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, kNow, 100));
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, kNow, 150));
    EXPECT_EQ(1, panel_guard_wait_sec(&g, kNow, 100 + kMin - 1));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 100 + kMin));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 100 + kMin + 500));

    // A clock that jumps (SNTP sets it) or never works changes nothing
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, kNow + 10'000'000, 150));
    EXPECT_EQ(kMin - 50, panel_guard_wait_sec(&g, 5, 150));
}

TEST(PanelGuardWait, AStampFromAnEarlierSleepStillCounts)
{
    // Deep sleep: the process restarted, the counter did not
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 10'000);
    panel_guard_t woke = g;  // what the RTC memory and NVS give back
    EXPECT_EQ(kMin - 60, panel_guard_wait_sec(&woke, kNow + 60, 10'060));
    EXPECT_EQ(0, panel_guard_wait_sec(&woke, kNow + 200, 10'200));
}

TEST(PanelGuardWait, AfterAPowerCutItCountsFromTheStoredWallClockTime)
{
    // No stamp: the counter started again from nothing
    panel_guard_t g = Persisted(kNow);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - 60);
    EXPECT_EQ(kMin - 60, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - kMin);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 2));
    g = Persisted(kNow - 5 * 3600);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 2));
}

TEST(PanelGuardWait, ARefreshOfUnknownTimeIsCountedFromPowerUp)
{
    // Power came back, no clock yet; a refresh did happen at some point
    panel_guard_t g = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, 100, 0));
    EXPECT_EQ(kMin - 30, panel_guard_wait_sec(&g, 130, 30));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, 400, kMin));

    // A real stored time but a clock that was lost: the same assumption
    g = Persisted(kNow - 3600);
    EXPECT_EQ(kMin - 10, panel_guard_wait_sec(&g, 50, 10));
}

TEST(PanelGuardWait, ClockSetBackWaitsFromPowerUpNotForTheJump)
{
    // The last refresh looks like it is a year ahead
    panel_guard_t g = Persisted(kNow + 365 * 24 * 3600);
    EXPECT_EQ(kMin - 10, panel_guard_wait_sec(&g, kNow, 10));
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, kMin + 1));
}

TEST(PanelGuardWait, ACounterThatWentBackIsNotTrusted)
{
    // The stamp says 5000 s; the counter now says 20 (the RTC domain was reset)
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow - 3600, 5000);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, kNow, 20));  // by the wall clock, an hour ago
}

// The case that must not freeze the frame: no clock, no Wi-Fi to set it, and
// every wake is a few seconds long
TEST(PanelGuardAnchor, AnUntrustedClockWaitsOnceAndThenLetsTheFrameRefresh)
{
    panel_guard_t g = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);  // what a power cut leaves
    int64_t mono = 3;                                        // first wake after power-up

    panel_guard_anchor(&g, 946684800, mono);  // 2000-01-01: the clock was never set
    EXPECT_TRUE(g.have_stamp);
    EXPECT_EQ(kMin, panel_guard_wait_sec(&g, 946684800, mono));

    // It sleeps (at least) that long. The counter ran on; the stamp was kept
    mono += kMin + 5;
    panel_guard_anchor(&g, 946684800 + kMin + 5, mono);
    EXPECT_EQ(0, panel_guard_wait_sec(&g, 946684800 + kMin + 5, mono));
}

TEST(PanelGuardAnchor, DoesNothingWhenTheTimeOfTheLastRefreshIsKnown)
{
    panel_guard_t never = {};
    panel_guard_anchor(&never, 100, 5);
    EXPECT_FALSE(never.have_stamp);

    panel_guard_t dated = Persisted(kNow - 3600);
    panel_guard_anchor(&dated, kNow, 5);
    EXPECT_FALSE(dated.have_stamp);

    panel_guard_t stamped = {};
    panel_guard_note_refresh(&stamped, kNow, 50);
    panel_guard_anchor(&stamped, 100, 60);  // the clock is lost, the stamp is not
    EXPECT_EQ(50, stamped.last_stamp_sec);
}

TEST(PanelGuardAnchor, AnchorsAClockThatIsLostWhileTheStoredTimeIsReal)
{
    panel_guard_t g = Persisted(kNow - 3600);
    panel_guard_anchor(&g, 100, 7);  // the clock reads 1970
    EXPECT_TRUE(g.have_stamp);
    EXPECT_EQ(7, g.last_stamp_sec);
}

TEST(PanelGuardNote, RecordsTheWallClockOnlyWhenItCanBeTrusted)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 42);
    EXPECT_EQ(kNow, g.last_epoch);
    EXPECT_TRUE(g.have_stamp);
    EXPECT_EQ(42, g.last_stamp_sec);

    panel_guard_t h = {};
    panel_guard_note_refresh(&h, 1000, 7);  // a clock that was never set
    EXPECT_EQ(PANEL_GUARD_EPOCH_UNKNOWN, h.last_epoch);
    EXPECT_TRUE(h.have_stamp);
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

TEST(PanelGuardSleep, CapsALongSleepAtTheMarginBeforeThe24HourLimit)
{
    panel_guard_t g = Persisted(kNow - 3600);
    EXPECT_EQ(kCap - 3600, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
}

TEST(PanelGuardSleep, TheLongestSleepFromAFreshRefreshIsTheCap)
{
    panel_guard_t g = Persisted(kNow);
    EXPECT_EQ(kCap, panel_guard_sleep_sec(&g, kNow, 2, kCap));
    EXPECT_EQ(kCap, panel_guard_sleep_sec(&g, kNow, 2, kMax));
    EXPECT_LT(kCap, kMax);
}

TEST(PanelGuardSleep, AnOverduePanelRefreshesRightAway)
{
    panel_guard_t g = Persisted(kNow - kMax - 600);
    EXPECT_EQ(PANEL_GUARD_MIN_SLEEP_SEC, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
}

TEST(PanelGuardSleep, WithinTheMarginItIsAlsoDue)
{
    // 23.5 h since the last refresh: the cap was 23 h, so it is due now
    panel_guard_t g = Persisted(kNow - kCap - 1800);
    EXPECT_EQ(PANEL_GUARD_MIN_SLEEP_SEC, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
}

TEST(PanelGuardSleep, UntrustedClockCapsFromNowAndRaisesToTheMinimum)
{
    panel_guard_t g = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_EQ(kCap, panel_guard_sleep_sec(&g, 500, 10'000, 3 * kMax));
    EXPECT_EQ(kMin - 10, panel_guard_sleep_sec(&g, 500, 10, 20));
}

TEST(PanelGuardSleep, NeverRefreshedCapsFromNow)
{
    panel_guard_t g = {};
    EXPECT_EQ(kCap, panel_guard_sleep_sec(&g, kNow, 2, 3 * kMax));
    EXPECT_EQ(7200, panel_guard_sleep_sec(&g, kNow, 2, 7200));
}

TEST(PanelGuardSleep, TheStampCountsWhenTheClockIsLost)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 1000);
    // Two hours on by the counter; the clock reads 1970
    EXPECT_EQ(kCap - 7200, panel_guard_sleep_sec(&g, 100, 1000 + 7200, 3 * kMax));
}

TEST(PanelGuardSleep, ANegativeWantedSleepIsTreatedAsNone)
{
    panel_guard_t g = {};
    EXPECT_EQ(PANEL_GUARD_MIN_SLEEP_SEC, panel_guard_sleep_sec(&g, kNow, 2, -5));
    g = Persisted(kNow - 10);
    EXPECT_EQ(kMin - 10, panel_guard_sleep_sec(&g, kNow, 2, -5));
}

// The wake after a sleep the cap cut short only has to refresh the panel
TEST(PanelGuardPlan, SaysWhetherTheCapShortenedTheSleep)
{
    int sleep_sec = -1;
    panel_guard_t g = Persisted(kNow - 3600);

    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, 3 * kMax, &sleep_sec));
    EXPECT_EQ(kCap - 3600, sleep_sec);

    EXPECT_FALSE(panel_guard_plan_sleep(&g, kNow, 2, 7200, &sleep_sec));
    EXPECT_EQ(7200, sleep_sec);

    // Exactly the time that is left is the schedule's own wake, not a cut
    EXPECT_FALSE(panel_guard_plan_sleep(&g, kNow, 2, kCap - 3600, &sleep_sec));
    EXPECT_EQ(kCap - 3600, sleep_sec);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, kCap - 3600 + 1, &sleep_sec));
    EXPECT_EQ(kCap - 3600, sleep_sec);
}

TEST(PanelGuardPlan, AnOverduePanelWakesAtOnceForARefreshOnlyWake)
{
    int sleep_sec = -1;
    panel_guard_t g = Persisted(kNow - kMax - 600);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 2, 3 * kMax, &sleep_sec));
    EXPECT_EQ(PANEL_GUARD_MIN_SLEEP_SEC, sleep_sec);
}

TEST(PanelGuardPlan, TheStampOutranksAnOldStoredTime)
{
    int sleep_sec = -1;
    // The stored time is more than a day old, but the panel was refreshed at
    // stamp 100 and it is 150 now: the stamp is exact, the cap counts from it
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow - kMax - 5, 100);
    EXPECT_TRUE(panel_guard_plan_sleep(&g, kNow, 150, 3 * kMax, &sleep_sec));
    EXPECT_EQ(kCap - 50, sleep_sec);

    // And the minimum gap still wins over a short wish
    EXPECT_FALSE(panel_guard_plan_sleep(&g, kNow, 150, 10, &sleep_sec));
    EXPECT_EQ(kMin - 50, sleep_sec);
}

TEST(PanelGuardPlan, NeverRefreshedOrUndatedCapsFromNow)
{
    int sleep_sec = -1;
    panel_guard_t never = {};
    EXPECT_TRUE(panel_guard_plan_sleep(&never, kNow, 2, 7 * kMax, &sleep_sec));
    EXPECT_EQ(kCap, sleep_sec);
    EXPECT_FALSE(panel_guard_plan_sleep(&never, kNow, 2, 3600, &sleep_sec));
    EXPECT_EQ(3600, sleep_sec);
}

TEST(PanelGuardOverdue, IsTrueFrom24HoursOn)
{
    panel_guard_t g = Persisted(kNow - kMax);
    EXPECT_TRUE(panel_guard_overdue(&g, kNow, 2));
    g = Persisted(kNow - kMax + 1);
    EXPECT_FALSE(panel_guard_overdue(&g, kNow, 2));
    g = Persisted(kNow - 5 * kMax);
    EXPECT_TRUE(panel_guard_overdue(&g, kNow, 2));
}

TEST(PanelGuardOverdue, TheStampSaysSoWhenTheClockIsLost)
{
    panel_guard_t g = {};
    panel_guard_note_refresh(&g, kNow, 1000);
    EXPECT_FALSE(panel_guard_overdue(&g, 100, 1000 + kMax - 1));
    EXPECT_TRUE(panel_guard_overdue(&g, 100, 1000 + kMax));
}

TEST(PanelGuardOverdue, IsFalseWhenTheLastRefreshCannotBeDated)
{
    panel_guard_t never = {};
    EXPECT_FALSE(panel_guard_overdue(&never, kNow, 2));
    panel_guard_t unknown = Persisted(PANEL_GUARD_EPOCH_UNKNOWN);
    EXPECT_FALSE(panel_guard_overdue(&unknown, kNow, 2));
    panel_guard_t g = Persisted(kNow - 5 * kMax);
    EXPECT_FALSE(panel_guard_overdue(&g, 1000, 2));             // clock not trusted
    EXPECT_FALSE(panel_guard_overdue(&g, kNow - 9 * kMax, 2));  // clock set back
}

// A frame over a month, the way power_manager plans its sleeps: it wakes from
// deep sleep (the process restarts; the stored wall-clock time and the RTC
// stamp survive), refreshes, and plans the next sleep. Whatever the schedule,
// every gap between refreshes stays within the vendor's limits and the frame
// never wakes more often than it has to.
struct Simulation {
    int refreshes = 0;
    int too_early = 0;  // wakes the panel would have had to refuse
    int gap_too_small = 0;
    int gap_too_large = 0;
    int refresh_only = 0;
};

// next_slot(now): the wall-clock time of the schedule's next slot, or a time
// far ahead when there is no schedule. clock_ok false: the wall clock reads
// 1970 and never gets set (no Wi-Fi on timer wakes).
template <typename NextSlot>
Simulation Simulate(NextSlot next_slot, int days = 30, bool clock_ok = true,
                    bool power_cut_first = false)
{
    Simulation sim;
    time_t now = kNow;
    panel_guard_t g = power_cut_first ? Persisted(PANEL_GUARD_EPOCH_UNKNOWN) : panel_guard_t{};
    const int64_t mono0 = 1000;
    time_t prev_refresh = 0;
    const time_t end = kNow + static_cast<time_t>(days) * 86400;
    while (now < end) {
        const time_t clock = clock_ok ? now : 946684800 + (now - kNow);
        const int64_t mono = mono0 + (now - kNow);
        panel_guard_anchor(&g, clock, mono);

        int wanted = static_cast<int>(next_slot(now) - now);
        int sleep_sec = 0;
        bool refresh_only = panel_guard_plan_sleep(&g, clock, mono, wanted, &sleep_sec);
        if (sleep_sec < 1) {
            sleep_sec = 1;  // a wake takes at least a moment
        }
        now += sleep_sec + 30;  // the sleep, and the wake's own work

        const time_t clock2 = clock_ok ? now : 946684800 + (now - kNow);
        const int64_t mono2 = mono0 + (now - kNow);
        panel_guard_anchor(&g, clock2, mono2);
        const bool refused = panel_guard_wait_sec(&g, clock2, mono2) > 0;
        if (refresh_only) {
            sim.refresh_only++;
        }
        if (refused) {
            // The wake finds the panel too recent (only a power cut's first wake can)
            sim.too_early++;
            continue;
        }

        panel_guard_note_refresh(&g, clock2, mono2);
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
    EXPECT_NEAR(30, sim.refreshes, 3);           // about one a day, not a loop
}

TEST(PanelGuardSimulation, NoScheduleAtAllStillRefreshesOnceADay)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 100 * 86400); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_NEAR(30, sim.refreshes, 3);
}

TEST(PanelGuardSimulation, ASlotBeyondADayGetsADailyKeepAliveBetween)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 36 * 3600); });
    EXPECT_EQ(0, sim.too_early);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_NEAR(30, sim.refreshes, 6);
}

// The frame after a power cut that never gets its clock set: it must go on
// refreshing, once a day, not wait for ever
TEST(PanelGuardSimulation, ALostClockDoesNotFreezeTheFrame)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 7 * 86400); }, 30,
                              /*clock_ok=*/false);
    EXPECT_EQ(0, sim.gap_too_small);
    EXPECT_EQ(0, sim.gap_too_large);
    EXPECT_NEAR(30, sim.refreshes, 3);
}

TEST(PanelGuardSimulation, APowerCutWithNoClockWaitsOnceAndThenRefreshes)
{
    Simulation sim = Simulate([](time_t now) { return EveryNSeconds(now, 3600); }, 5,
                              /*clock_ok=*/false, /*power_cut_first=*/true);
    EXPECT_LE(sim.too_early, 1);  // the first wake only
    EXPECT_EQ(0, sim.gap_too_small);
    EXPECT_GT(sim.refreshes, 5 * 24 - 5);  // and then hourly, as scheduled
}

}  // namespace
