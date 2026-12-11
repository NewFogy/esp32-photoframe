#pragma once

#include <stdbool.h>

#include "sync_session.h"

// Sync mode: waking the frame with the BOOT button to add photos from the web
// page. The rules are in sync_session.h; this holds the session and does what
// they decide: draw the address QR screen, end the session, and put the panel
// back before the frame sleeps.

// Start a session. Called once on a BOOT wake. With the "show the address"
// setting on, Wi-Fi up and the panel allowed to refresh, the QR screen goes
// up; otherwise the panel is left alone.
void sync_mode_begin(bool wifi_up);

bool sync_mode_active(void);

// A photo was stored during the session
void sync_mode_note_photo_added(void);

// False once the end has been accepted: a photo then would be saved and never shown
bool sync_mode_accepts_photos(void);

// The page reports whether it is busy preparing or sending photos
void sync_mode_set_page_busy(bool busy);

// Ask to end the session. own_requests is how many of the requests in flight
// are the caller's (the End Sync request itself counts as one). On
// SYNC_END_OK the end runs in the background: wait until the panel may change,
// show the picture again (or from the albums when photos were added), then
// sleep.
sync_end_result_t sync_mode_request_end(int own_requests);

// A short BOOT press during a session: end it when allowed, otherwise blink
// the activity LED to say not yet.
void sync_mode_button_pressed(void);

// Before the frame sleeps: a session still running is finished first, so the
// address screen is not left on the panel for days. Blocks until the panel is
// back; does nothing when no session needs it.
void sync_mode_finish_before_sleep(void);

typedef struct {
    bool active;
    bool ending;
    bool done;                  // the end finished
    bool sleeping;              // ... and the frame is about to sleep (not on USB power)
    bool address_shown;         // the address QR screen was drawn
    bool can_end;               // End Sync would be accepted now
    sync_end_result_t blocked;  // why not, when can_end is false
    int photos_added;
    int refresh_in_sec;  // while ending: seconds until the panel may change
} sync_mode_state_t;

void sync_mode_get_state(sync_mode_state_t *out, int own_requests);
