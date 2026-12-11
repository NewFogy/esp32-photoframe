// The staging lock and the in-flight count (work_guard.c): who may use the
// .current.* files, and when auto-sleep has to wait.

#include <gtest/gtest.h>

#include <atomic>
#include <thread>
#include <vector>

extern "C" {
#include "work_guard.h"
}

namespace
{

class WorkGuardTest : public ::testing::Test
{
   protected:
    void SetUp() override
    {
        // The state is process-wide: leave every test with nothing held
        work_guard_unlock_staging();
        while (work_guard_busy()) {
            work_guard_end();
        }
    }
    void TearDown() override
    {
        SetUp();
    }
};

TEST_F(WorkGuardTest, StartsIdle)
{
    EXPECT_FALSE(work_guard_busy());
    EXPECT_EQ(0, work_guard_in_flight());
}

TEST_F(WorkGuardTest, CountsOperationsInFlight)
{
    work_guard_begin();
    work_guard_begin();
    EXPECT_TRUE(work_guard_busy());
    EXPECT_EQ(2, work_guard_in_flight());
    work_guard_end();
    EXPECT_TRUE(work_guard_busy());
    work_guard_end();
    EXPECT_FALSE(work_guard_busy());
}

TEST_F(WorkGuardTest, AnUnbalancedEndNeverGoesBelowZero)
{
    work_guard_end();
    work_guard_end();
    EXPECT_EQ(0, work_guard_in_flight());
    work_guard_begin();
    EXPECT_TRUE(work_guard_busy());  // a stray end earlier must not have cancelled this
}

TEST_F(WorkGuardTest, TheStagingLockIsExclusiveAndNeverWaits)
{
    EXPECT_TRUE(work_guard_try_lock_staging());
    EXPECT_FALSE(work_guard_try_lock_staging());
    work_guard_unlock_staging();
    EXPECT_TRUE(work_guard_try_lock_staging());
}

TEST_F(WorkGuardTest, HoldingTheStagingLockCountsAsWorkInFlight)
{
    ASSERT_TRUE(work_guard_try_lock_staging());
    EXPECT_TRUE(work_guard_busy());
    work_guard_unlock_staging();
    EXPECT_FALSE(work_guard_busy());
}

TEST_F(WorkGuardTest, AFailedLockDoesNotCountAsWork)
{
    ASSERT_TRUE(work_guard_try_lock_staging());
    EXPECT_FALSE(work_guard_try_lock_staging());
    EXPECT_EQ(1, work_guard_in_flight());
}

TEST_F(WorkGuardTest, ASecondUnlockDoesNotCancelOtherWork)
{
    ASSERT_TRUE(work_guard_try_lock_staging());
    work_guard_unlock_staging();
    work_guard_begin();  // an unrelated operation
    work_guard_unlock_staging();
    EXPECT_EQ(1, work_guard_in_flight());
}

// Many threads racing for the lock: never two inside at once
TEST_F(WorkGuardTest, NeverLetsTwoThreadsIn)
{
    std::atomic<int> inside{0};
    std::atomic<int> overlaps{0};
    std::atomic<int> entered{0};
    std::vector<std::thread> threads;
    for (int t = 0; t < 8; t++) {
        threads.emplace_back([&] {
            for (int i = 0; i < 20000; i++) {
                if (work_guard_try_lock_staging()) {
                    if (inside.fetch_add(1) != 0) {
                        overlaps++;
                    }
                    entered++;
                    inside.fetch_sub(1);
                    work_guard_unlock_staging();
                }
            }
        });
    }
    for (auto &th : threads) {
        th.join();
    }
    EXPECT_EQ(0, overlaps.load());
    EXPECT_GT(entered.load(), 0);
    EXPECT_EQ(0, work_guard_in_flight());
}

// Counting from several threads loses nothing
TEST_F(WorkGuardTest, TheCountSurvivesConcurrentUse)
{
    std::vector<std::thread> threads;
    for (int t = 0; t < 8; t++) {
        threads.emplace_back([] {
            for (int i = 0; i < 20000; i++) {
                work_guard_begin();
                work_guard_end();
            }
        });
    }
    for (auto &th : threads) {
        th.join();
    }
    EXPECT_EQ(0, work_guard_in_flight());
}

}  // namespace
