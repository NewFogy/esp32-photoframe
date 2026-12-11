#pragma once

#include <stdbool.h>
#include <stdint.h>

// The rules of a "sync session": the stretch after the BOOT button wakes the
// frame, in which photos are added from the web page. Kept free of ESP-IDF
// headers so they are host-tested; sync_mode.c holds the session and does the
// things these rules decide.
//
// A session starts on a BOOT wake. The frame may draw a QR code with its web
// address on the panel (address_shown), which then has to be replaced with a
// picture when the session ends. The session ends only when nothing is being
// uploaded and the page is not busy preparing photos: ending it makes the
// frame refresh the panel and go to sleep, which would cut both off.

// How long a "page is busy" report counts for. The page repeats it while it
// works; a page that was closed or crashed stops blocking the end after this.
#define SYNC_PAGE_BUSY_TTL_US (30 * 1000000LL)

typedef struct {
    bool active;
    bool ending;
    bool address_shown;          // the QR screen is on the panel
    bool address_pending;        // the QR screen is being drawn (about 25 s)
    int photos_added;            // stored during this session
    int64_t page_busy_until_us;  // 0: the page has not reported busy
} sync_session_t;

typedef enum {
    SYNC_END_OK = 0,
    SYNC_END_NOT_ACTIVE,
    SYNC_END_ALREADY_ENDING,
    SYNC_END_UPLOADING,  // a request is writing a photo right now
    SYNC_END_PAGE_BUSY,  // the page is preparing or sending photos
    SYNC_END_STARTING,   // the QR screen is still being drawn
} sync_end_result_t;

typedef enum {
    SYNC_AFTER_NOTHING = 0,  // nothing changed and the panel was not touched
    SYNC_AFTER_REDISPLAY,    // the QR screen is up: show the picture again
    SYNC_AFTER_ROTATE,       // photos were added: show from the albums
} sync_after_t;

void sync_session_start(sync_session_t *s, bool address_shown);

// The session begins at once, before the QR screen is drawn (a photo or a "busy" report that
// arrives during the 25 s draw is counted), and cannot be ended until it is done drawing.
void sync_session_begin(sync_session_t *s, bool address_pending);
void sync_session_address_done(sync_session_t *s, bool shown);

// Photos are refused once the end has been accepted: the end task decides what to draw
// from the photos there are, and a late one would be saved and never shown
bool sync_session_accepts_photos(const sync_session_t *s);
void sync_session_note_photo_added(sync_session_t *s);

// The page's report of whether it is busy (preparing or sending photos)
void sync_session_set_page_busy(sync_session_t *s, bool busy, int64_t now_us);
bool sync_session_page_busy(const sync_session_t *s, int64_t now_us);

// Ask to end the session. uploads_in_flight is the count of requests writing
// to storage now (work_guard). On SYNC_END_OK the session is now ending.
sync_end_result_t sync_session_request_end(sync_session_t *s, int64_t now_us,
                                           int uploads_in_flight);

// What the panel needs once the session has ended
sync_after_t sync_session_after_action(const sync_session_t *s);

// Whether an End request would be accepted right now, for the page to show
sync_end_result_t sync_session_can_end(const sync_session_t *s, int64_t now_us,
                                       int uploads_in_flight);

// A sentence for the person who pressed End Sync while it was refused
const char *sync_end_message(sync_end_result_t result);

// A short stable name for the page to act on ("uploading", "page_busy", ...)
const char *sync_end_reason(sync_end_result_t result);
