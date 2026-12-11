#include "sync_session.h"

void sync_session_start(sync_session_t *s, bool address_shown)
{
    s->active = true;
    s->ending = false;
    s->address_shown = address_shown;
    s->address_pending = false;
    s->photos_added = 0;
    s->page_busy_until_us = 0;
}

void sync_session_begin(sync_session_t *s, bool address_pending)
{
    sync_session_start(s, false);
    s->address_pending = address_pending;
}

void sync_session_address_done(sync_session_t *s, bool shown)
{
    s->address_pending = false;
    s->address_shown = shown;
}

bool sync_session_accepts_photos(const sync_session_t *s)
{
    return !(s->active && s->ending);
}

void sync_session_note_photo_added(sync_session_t *s)
{
    if (s->active) {
        s->photos_added++;
    }
}

void sync_session_set_page_busy(sync_session_t *s, bool busy, int64_t now_us)
{
    s->page_busy_until_us = busy ? now_us + SYNC_PAGE_BUSY_TTL_US : 0;
}

bool sync_session_page_busy(const sync_session_t *s, int64_t now_us)
{
    return s->page_busy_until_us > now_us;
}

sync_end_result_t sync_session_can_end(const sync_session_t *s, int64_t now_us,
                                       int uploads_in_flight)
{
    if (!s->active) {
        return SYNC_END_NOT_ACTIVE;
    }
    if (s->ending) {
        return SYNC_END_ALREADY_ENDING;
    }
    if (s->address_pending) {
        return SYNC_END_STARTING;
    }
    if (uploads_in_flight > 0) {
        return SYNC_END_UPLOADING;
    }
    if (sync_session_page_busy(s, now_us)) {
        return SYNC_END_PAGE_BUSY;
    }
    return SYNC_END_OK;
}

sync_end_result_t sync_session_request_end(sync_session_t *s, int64_t now_us, int uploads_in_flight)
{
    sync_end_result_t result = sync_session_can_end(s, now_us, uploads_in_flight);
    if (result == SYNC_END_OK) {
        s->ending = true;
    }
    return result;
}

sync_after_t sync_session_after_action(const sync_session_t *s)
{
    if (s->photos_added > 0) {
        return SYNC_AFTER_ROTATE;
    }
    if (s->address_shown) {
        return SYNC_AFTER_REDISPLAY;
    }
    return SYNC_AFTER_NOTHING;
}

const char *sync_end_reason(sync_end_result_t result)
{
    switch (result) {
    case SYNC_END_OK:
        return "ok";
    case SYNC_END_NOT_ACTIVE:
        return "not_active";
    case SYNC_END_ALREADY_ENDING:
        return "ending";
    case SYNC_END_UPLOADING:
        return "uploading";
    case SYNC_END_PAGE_BUSY:
        return "page_busy";
    case SYNC_END_STARTING:
        return "starting";
    }
    return "unknown";
}

const char *sync_end_message(sync_end_result_t result)
{
    switch (result) {
    case SYNC_END_OK:
        return "Ending sync";
    case SYNC_END_NOT_ACTIVE:
        return "Sync is not running";
    case SYNC_END_ALREADY_ENDING:
        return "Sync is already ending";
    case SYNC_END_UPLOADING:
        return "A photo is still being saved. Wait for it to finish.";
    case SYNC_END_PAGE_BUSY:
        return "Photos are still being prepared or sent. Wait for them to finish.";
    case SYNC_END_STARTING:
        return "The frame is still getting ready. Wait a moment.";
    }
    return "Cannot end sync now";
}
