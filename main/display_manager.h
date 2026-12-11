#ifndef DISPLAY_MANAGER_H
#define DISPLAY_MANAGER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

esp_err_t display_manager_init(void);
esp_err_t display_manager_show_image(const char *filename);

esp_err_t display_manager_show_calibration(void);
esp_err_t display_manager_clear(void);
bool display_manager_is_busy(void);
// Hold the panel for a draw that doesn't go through display_manager (the
// splash screens), so it can't overlap a rotation. Lock fails with
// ESP_ERR_TIMEOUT if the panel stays busy.
esp_err_t display_manager_lock(void);
void display_manager_unlock(void);
void display_manager_rotate_from_storage(void);

// The panel may be refreshed at most every 180 s (panel_guard.h). Seconds
// until it may be refreshed again; 0 means now. display_manager refuses a
// refresh sooner than that with ESP_ERR_INVALID_STATE, so ask first where a
// refusal would lose work (an upload, a download) or must be explained.
// Blocks until the panel may be refreshed again (never more than 3 minutes).
// The display lock must be held. For screens drawn once at start-up, which
// cannot be skipped: a setup that ends within 3 minutes of the last refresh
// waits instead of drawing at once.
void display_manager_wait_for_refresh_window_locked(void);

int display_manager_refresh_wait_sec(void);
// How long to sleep before the next refresh given the sleep the schedule
// wants: at least the 180 s minimum gap, at most so that the panel is
// refreshed within 24 h of the last refresh (an hour short of it, for the
// wake timer's drift). refresh_only is set when that cap shortened the sleep:
// the wake that follows has nothing scheduled and only has to show the
// current picture again. The caller holds display_manager_lock(): a refresh
// that began after the plan was made would leave the plan wrong.
int display_manager_plan_sleep_sec_locked(int wanted_sec, bool *refresh_only);
// display_manager_refresh_wait_sec() for a caller that holds the lock
int display_manager_refresh_wait_sec_locked(void);
// Whether the panel has gone 24 h without a refresh
bool display_manager_refresh_overdue(void);
// Show the picture that is on the panel again, to refresh it. Used when the
// schedule has nothing new to show but the 24 h limit is up, and to put a
// picture back over the sync's address screen. Draws the finished frame kept
// for the picture, or the display-ready file it came from; ESP_ERR_NOT_FOUND
// when there is none (a cleared panel). An attempt that finds nothing or
// fails is counted as a refresh so that it is not repeated every few minutes;
// a refusal (too soon) is not.
esp_err_t display_manager_redisplay_current(void);

// The same, but when there is nothing to draw again (or it cannot be drawn) the
// panel is cleared to white instead of keeping the screen that is up. The
// refresh counts either way. For a screen that must not stay: the address
// screen of a sync.
esp_err_t display_manager_redisplay_or_clear(void);

// The same as display_manager_redisplay_current(), but a failure is not counted as a refresh:
// the caller decides what else to try (ESP_ERR_NOT_FOUND: nothing is kept to draw again).
esp_err_t display_manager_try_redisplay(void);
// Record a panel refresh made outside display_manager (the splash screens).
// The _locked variant is for a caller that holds display_manager_lock().
void display_manager_note_refresh(void);
void display_manager_note_refresh_locked(void);

const char *display_manager_get_current_image(void);
void display_manager_initialize_paint(void);

/**
 * @brief Display an RGB buffer directly on the e-paper display
 *
 * This function takes an already-processed RGB buffer (with colors matching
 * the 6-color palette) and displays it directly. This is more efficient for
 * SD-card-less systems where no file I/O is needed.
 *
 * @param rgb_buffer RGB888 buffer (3 bytes per pixel, already dithered to palette)
 * @param width Image width
 * @param height Image height
 * @return esp_err_t ESP_OK on success
 */
esp_err_t display_manager_show_rgb_buffer(const uint8_t *rgb_buffer, int width, int height);

/**
 * @brief Row-streaming variant of display_manager_show_rgb_buffer
 *
 * begin acquires the display and clears the buffer; push paints one RGB row
 * (rows must arrive top to bottom); end refreshes the panel (when show is
 * true) and releases the display. After a successful begin, end MUST be
 * called on every path. Used by the image processor to display panel-size
 * images without materializing a full RGB frame.
 *
 * end publishes what the display shows (see display_publish_t) and may
 * snapshot the finished frame; pass NULL for an anonymous buffer display.
 */
typedef struct {
    // Logical name recorded as the current image so /api/current_image can
    // resolve it; the named file need not exist yet. NULL clears the record.
    const char *display_name;
    // When set, gzip the finished 4bpp frame to this path as .epdgz before
    // releasing the display (album snapshot)
    const char *save_path;
    // Recorded instead of display_name -- atomically, under the display
    // mutex -- when the snapshot fails, so the link never points at a
    // missing album entry
    const char *fallback_name;
} display_publish_t;

esp_err_t display_manager_begin_rgb_stream(void);
esp_err_t display_manager_push_rgb_row(int y, const uint8_t *rgb_row, int width);
// Column variant for rotated streaming: paints pixels (x, 0..height-1). Used
// when rows are produced in processing-space order on a rotated orientation.
esp_err_t display_manager_push_rgb_column(int x, const uint8_t *rgb_col, int height);
// Returns ESP_ERR_NOT_FINISHED when the display succeeded but the snapshot
// failed (the fallback_name, when given, has been published in its place).
esp_err_t display_manager_end_rgb_stream(bool show, const display_publish_t *pub);

#endif
