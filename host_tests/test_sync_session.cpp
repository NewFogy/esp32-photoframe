// The rules of a sync session (sync_session.c): when it may end, what the
// panel needs afterwards, and how the page's "busy" reports are timed out.

#include <gtest/gtest.h>

#include <cstring>

extern "C" {
#include "sync_session.h"
}

namespace
{

constexpr int64_t kNow = 1'000'000'000;

sync_session_t Started(bool address_shown = false)
{
    sync_session_t s = {};
    sync_session_start(&s, address_shown);
    return s;
}

TEST(SyncSession, StartsActiveAndNotEnding)
{
    sync_session_t s = Started(true);
    EXPECT_TRUE(s.active);
    EXPECT_FALSE(s.ending);
    EXPECT_TRUE(s.address_shown);
    EXPECT_EQ(0, s.photos_added);
}

TEST(SyncSession, StartingAgainForgetsTheLastSession)
{
    sync_session_t s = Started(true);
    sync_session_note_photo_added(&s);
    sync_session_set_page_busy(&s, true, kNow);
    s.ending = true;
    sync_session_start(&s, false);
    EXPECT_FALSE(s.ending);
    EXPECT_FALSE(s.address_shown);
    EXPECT_EQ(0, s.photos_added);
    EXPECT_FALSE(sync_session_page_busy(&s, kNow));
}

TEST(SyncSession, CanEndWhenNothingIsBusy)
{
    sync_session_t s = Started();
    EXPECT_EQ(SYNC_END_OK, sync_session_can_end(&s, kNow, 0));
    EXPECT_FALSE(s.ending);  // asking whether does not end it
    EXPECT_EQ(SYNC_END_OK, sync_session_request_end(&s, kNow, 0));
    EXPECT_TRUE(s.ending);
}

TEST(SyncSession, EndIsRefusedWhileAnUploadIsBeingWritten)
{
    sync_session_t s = Started();
    EXPECT_EQ(SYNC_END_UPLOADING, sync_session_request_end(&s, kNow, 1));
    EXPECT_EQ(SYNC_END_UPLOADING, sync_session_request_end(&s, kNow, 3));
    EXPECT_FALSE(s.ending);
    EXPECT_EQ(SYNC_END_OK, sync_session_request_end(&s, kNow, 0));
}

TEST(SyncSession, EndIsRefusedWhileThePageIsBusy)
{
    sync_session_t s = Started();
    sync_session_set_page_busy(&s, true, kNow);
    EXPECT_TRUE(sync_session_page_busy(&s, kNow));
    EXPECT_EQ(SYNC_END_PAGE_BUSY, sync_session_request_end(&s, kNow, 0));
    EXPECT_FALSE(s.ending);

    sync_session_set_page_busy(&s, false, kNow);
    EXPECT_EQ(SYNC_END_OK, sync_session_request_end(&s, kNow, 0));
}

TEST(SyncSession, AClosedPageStopsBlockingWhenItsReportRunsOut)
{
    sync_session_t s = Started();
    sync_session_set_page_busy(&s, true, kNow);
    EXPECT_TRUE(sync_session_page_busy(&s, kNow + SYNC_PAGE_BUSY_TTL_US - 1));
    EXPECT_FALSE(sync_session_page_busy(&s, kNow + SYNC_PAGE_BUSY_TTL_US));
    EXPECT_EQ(SYNC_END_OK, sync_session_request_end(&s, kNow + SYNC_PAGE_BUSY_TTL_US + 1, 0));
}

TEST(SyncSession, ARepeatedReportKeepsTheBlockGoing)
{
    sync_session_t s = Started();
    sync_session_set_page_busy(&s, true, kNow);
    sync_session_set_page_busy(&s, true, kNow + 20'000'000);
    EXPECT_TRUE(sync_session_page_busy(&s, kNow + SYNC_PAGE_BUSY_TTL_US + 10));
}

TEST(SyncSession, UploadsOutrankThePageReport)
{
    sync_session_t s = Started();
    sync_session_set_page_busy(&s, true, kNow);
    EXPECT_EQ(SYNC_END_UPLOADING, sync_session_request_end(&s, kNow, 2));
}

TEST(SyncSession, EndNeedsARunningSessionAndHappensOnce)
{
    sync_session_t idle = {};
    EXPECT_EQ(SYNC_END_NOT_ACTIVE, sync_session_request_end(&idle, kNow, 0));

    sync_session_t s = Started();
    ASSERT_EQ(SYNC_END_OK, sync_session_request_end(&s, kNow, 0));
    EXPECT_EQ(SYNC_END_ALREADY_ENDING, sync_session_request_end(&s, kNow, 0));
}

TEST(SyncSession, PhotosAreOnlyCountedInARunningSession)
{
    sync_session_t idle = {};
    sync_session_note_photo_added(&idle);
    EXPECT_EQ(0, idle.photos_added);

    sync_session_t s = Started();
    sync_session_note_photo_added(&s);
    sync_session_note_photo_added(&s);
    EXPECT_EQ(2, s.photos_added);
}

TEST(SyncSession, WhatThePanelNeedsAfterwards)
{
    sync_session_t quiet = Started(false);
    EXPECT_EQ(SYNC_AFTER_NOTHING, sync_session_after_action(&quiet));

    sync_session_t shown = Started(true);
    EXPECT_EQ(SYNC_AFTER_REDISPLAY, sync_session_after_action(&shown));

    // New photos win: show from the albums, which also replaces the QR screen
    sync_session_note_photo_added(&shown);
    EXPECT_EQ(SYNC_AFTER_ROTATE, sync_session_after_action(&shown));

    sync_session_t added = Started(false);
    sync_session_note_photo_added(&added);
    EXPECT_EQ(SYNC_AFTER_ROTATE, sync_session_after_action(&added));
}

TEST(SyncSession, EveryRefusalHasAMessage)
{
    for (int r = SYNC_END_OK; r <= SYNC_END_PAGE_BUSY; r++) {
        const char *message = sync_end_message(static_cast<sync_end_result_t>(r));
        ASSERT_NE(nullptr, message);
        EXPECT_GT(strlen(message), 5u) << r;
    }
    EXPECT_NE(std::string(sync_end_message(SYNC_END_UPLOADING)),
              std::string(sync_end_message(SYNC_END_PAGE_BUSY)));
}

// The page acts on these names, so they must stay what the web page expects
TEST(SyncSession, ReasonsAreStableNamesForThePage)
{
    EXPECT_STREQ("ok", sync_end_reason(SYNC_END_OK));
    EXPECT_STREQ("not_active", sync_end_reason(SYNC_END_NOT_ACTIVE));
    EXPECT_STREQ("ending", sync_end_reason(SYNC_END_ALREADY_ENDING));
    EXPECT_STREQ("uploading", sync_end_reason(SYNC_END_UPLOADING));
    EXPECT_STREQ("page_busy", sync_end_reason(SYNC_END_PAGE_BUSY));
}

}  // namespace
