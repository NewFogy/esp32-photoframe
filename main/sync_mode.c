#include "sync_mode.h"

#include <stdio.h>
#include <string.h>

#include "board_hal.h"
#include "config_manager.h"
#include "display_manager.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "power_manager.h"
#include "splash_screen.h"
#include "utils.h"
#include "wifi_manager.h"
#include "work_guard.h"

static const char *TAG = "sync_mode";

// How long the page keeps seeing "done" before the frame sleeps
#define SYNC_DONE_LINGER_MS 5000
// A rotation (a fetch and a decode) runs on this task, and then the sleep (an
// HTTPS notify): deeper than the 8 KB the button and timer tasks get
#define SYNC_END_TASK_STACK 12288
// Giving up on waiting for the panel: if it never frees up, the frame sleeps
// anyway rather than stay awake for ever
#define SYNC_RESTORE_MAX_WAIT_SEC 300

static sync_session_t session;
static bool session_done;
static bool session_sleeping;  // the end will be followed by sleep (not on USB power)
static portMUX_TYPE session_lock = portMUX_INITIALIZER_UNLOCKED;

// Draw the "Add photos" screen with the frame's address. False when it was not
// drawn: no address yet, or the panel was refreshed too recently (the screen
// comes with a 3 minute wait, and the panel needs 180 s between refreshes).
// Settles the session's "address on the panel" answer. Called with the display lock still held
// when the screen was drawn, so a sleep waiting for that lock sees the answer.
static void address_done(bool shown)
{
    portENTER_CRITICAL(&session_lock);
    sync_session_address_done(&session, shown);
    portEXIT_CRITICAL(&session_lock);
}

static bool show_address_screen(void)
{
    char ip[16] = {0};
    if (wifi_manager_get_ip(ip, sizeof(ip)) != ESP_OK || ip[0] == '\0' ||
        strcmp(ip, "0.0.0.0") == 0) {
        ESP_LOGW(TAG, "No address to show yet; leaving the panel alone");
        address_done(false);
        return false;
    }

    char url[32];
    snprintf(url, sizeof(url), "http://%s", ip);

    if (display_manager_lock() != ESP_OK) {
        ESP_LOGW(TAG, "The panel is busy; leaving it alone");
        address_done(false);
        return false;
    }
    // Asked with the lock held: nothing can refresh the panel between the
    // answer and the drawing
    int wait = display_manager_refresh_wait_sec_locked();
    if (wait > 0) {
        ESP_LOGW(TAG, "Not drawing the address: the panel was refreshed recently (%d s to go)",
                 wait);
        address_done(false);
        display_manager_unlock();
        return false;
    }
    // Recorded before the 25 s update, as every refresh is: a crash or a power
    // cut halfway must not bring another refresh straight away
    display_manager_note_refresh_locked();
    esp_err_t err = splash_screen_display_sync(url);
    if (err == ESP_OK) {
        display_manager_note_refresh_locked();
    }
    address_done(err == ESP_OK);
    display_manager_unlock();
    return err == ESP_OK;
}

void sync_mode_begin(bool wifi_up)
{
    bool wanted = wifi_up && config_manager_get_sync_show_address();

    // The session starts before the screen is drawn: the web server is already up, and a photo
    // or a "busy" report during the 25 s draw must count. It cannot be ended until the screen
    // is settled.
    portENTER_CRITICAL(&session_lock);
    sync_session_begin(&session, wanted);
    session_done = false;
    session_sleeping = false;
    portEXIT_CRITICAL(&session_lock);

    bool shown = wanted ? show_address_screen() : false;

    // The time to scan and open the page starts now, not at the wake
    power_manager_reset_sleep_timer();
    ESP_LOGI(TAG, "Sync started (address screen %s)", shown ? "shown" : "not shown");
}

bool sync_mode_active(void)
{
    portENTER_CRITICAL(&session_lock);
    bool active = session.active;
    portEXIT_CRITICAL(&session_lock);
    return active;
}

bool sync_mode_accepts_photos(void)
{
    portENTER_CRITICAL(&session_lock);
    bool accepts = sync_session_accepts_photos(&session);
    portEXIT_CRITICAL(&session_lock);
    return accepts;
}

void sync_mode_note_photo_added(void)
{
    portENTER_CRITICAL(&session_lock);
    sync_session_note_photo_added(&session);
    portEXIT_CRITICAL(&session_lock);
}

void sync_mode_set_page_busy(bool busy)
{
    portENTER_CRITICAL(&session_lock);
    sync_session_set_page_busy(&session, busy, esp_timer_get_time());
    portEXIT_CRITICAL(&session_lock);
}

static int in_flight_excluding(int own_requests)
{
    int count = work_guard_in_flight() - own_requests;
    return count < 0 ? 0 : count;
}

// Put the panel back once it may change: wait out the minimum gap since the
// address screen, then show the picture again, or from the albums when photos
// were added. The wait keeps the frame awake, which is why the caller counts as
// work in flight.
static void restore_panel(sync_after_t after)
{
    if (after == SYNC_AFTER_NOTHING) {
        return;
    }

    for (int waited = 0; waited < SYNC_RESTORE_MAX_WAIT_SEC; waited++) {
        int wait = display_manager_refresh_wait_sec();
        if (wait <= 0) {
            break;
        }
        ESP_LOGI(TAG, "The panel may change in %d s", wait);
        power_manager_reset_sleep_timer();
        vTaskDelay(pdMS_TO_TICKS(1000));
    }

    if (after == SYNC_AFTER_ROTATE) {
        esp_err_t rotated = trigger_image_rotation(ROTATION_TRIGGER_API);
        if (rotated != ESP_OK) {
            // Nothing new was drawn (a busy staging lock, a refusal, nothing on display)
            ESP_LOGW(TAG, "The rotation after the sync did not draw (%s)",
                     esp_err_to_name(rotated));
        }
    }
    // A rotation can end without having drawn anything (no album is on
    // display, the server answered 304, another rotation held the staging
    // files). The panel was refreshed just now if it has to wait again; if not,
    // the address screen is still up and the picture goes back instead
    if (display_manager_refresh_wait_sec() <= 0) {
        display_manager_redisplay_or_clear();
    }
}

// On USB power, or with deep sleep off, the frame stays up as it always has
static bool will_sleep_after_sync(void)
{
    return !board_hal_is_usb_connected() && config_manager_get_deep_sleep_enabled();
}

static void end_task(void *arg)
{
    // (work_guard_begin() was called when the end was accepted: sleep and
    // auto-sleep wait for this task, with no gap between the two)
    sync_after_t after = (sync_after_t) (intptr_t) arg;
    restore_panel(after);

    bool sleeping = will_sleep_after_sync();
    portENTER_CRITICAL(&session_lock);
    session_done = true;
    session_sleeping = sleeping;
    portEXIT_CRITICAL(&session_lock);
    ESP_LOGI(TAG, "Sync ended");

    // The page polls once more and shows that it is over
    vTaskDelay(pdMS_TO_TICKS(SYNC_DONE_LINGER_MS));
    work_guard_end();

    portENTER_CRITICAL(&session_lock);
    session.active = false;
    if (!sleeping) {
        session_done = false;  // nothing more to say: the frame stays up
    }
    portEXIT_CRITICAL(&session_lock);

    if (sleeping) {
        power_manager_enter_sleep();
    }
    vTaskDelete(NULL);
}

sync_end_result_t sync_mode_request_end(int own_requests)
{
    // Counted as work in flight before the session says "ending": a sleep that sees "ending"
    // must also see the work, with no gap between the two
    work_guard_begin();
    portENTER_CRITICAL(&session_lock);
    sync_end_result_t result = sync_session_request_end(&session, esp_timer_get_time(),
                                                        in_flight_excluding(own_requests + 1));
    sync_after_t after = sync_session_after_action(&session);
    portEXIT_CRITICAL(&session_lock);

    if (result != SYNC_END_OK) {
        work_guard_end();
        return result;
    }
    if (xTaskCreate(end_task, "sync_end", SYNC_END_TASK_STACK, (void *) (intptr_t) after, 5,
                    NULL) != pdPASS) {
        ESP_LOGE(TAG, "Could not start the end task");
        work_guard_end();
        portENTER_CRITICAL(&session_lock);
        session.ending = false;
        portEXIT_CRITICAL(&session_lock);
        return SYNC_END_NOT_ACTIVE;
    }
    return SYNC_END_OK;
}

void sync_mode_button_pressed(void)
{
    if (!sync_mode_active()) {
        return;
    }
    sync_end_result_t result = sync_mode_request_end(0);
    if (result == SYNC_END_UPLOADING) {
        // A request that only asked for the state counts as work for a moment
        vTaskDelay(pdMS_TO_TICKS(400));
        result = sync_mode_request_end(0);
    }
    if (result == SYNC_END_OK || result == SYNC_END_ALREADY_ENDING) {
        return;
    }
    // Not yet: the screen cannot say so (it would be a refresh), so the LED does
    ESP_LOGI(TAG, "Not ending sync from the button: %s", sync_end_message(result));
    for (int i = 0; i < 3; i++) {
        board_hal_led_set(BOARD_HAL_LED_ACTIVITY, true);
        vTaskDelay(pdMS_TO_TICKS(150));
        board_hal_led_set(BOARD_HAL_LED_ACTIVITY, false);
        vTaskDelay(pdMS_TO_TICKS(150));
    }
}

void sync_mode_finish_before_sleep(void)
{
    portENTER_CRITICAL(&session_lock);
    bool running = session.active && !session.ending;
    sync_after_t after = sync_session_after_action(&session);
    if (running) {
        session.ending = true;
    }
    portEXIT_CRITICAL(&session_lock);

    if (!running) {
        return;
    }
    ESP_LOGI(TAG, "Sleeping with a sync still running: putting the panel back first");
    // Work in flight while the panel is put back: a second sleep request, from
    // another task, waits for this one instead of cutting it off
    work_guard_begin();
    restore_panel(after);
    work_guard_end();

    portENTER_CRITICAL(&session_lock);
    session_done = true;
    session_sleeping = true;  // this runs because the frame is about to sleep
    session.active = false;
    portEXIT_CRITICAL(&session_lock);
}

void sync_mode_get_state(sync_mode_state_t *out, int own_requests)
{
    portENTER_CRITICAL(&session_lock);
    sync_session_t copy = session;
    bool done = session_done;
    bool sleeping = session_sleeping;
    portEXIT_CRITICAL(&session_lock);

    out->active = copy.active;
    out->ending = copy.ending;
    out->done = done;
    out->sleeping = done && sleeping;
    out->address_shown = copy.address_shown;
    out->photos_added = copy.photos_added;
    out->blocked =
        sync_session_can_end(&copy, esp_timer_get_time(), in_flight_excluding(own_requests));
    out->can_end = out->blocked == SYNC_END_OK;
    // While ending, how long until the panel changes
    out->refresh_in_sec = (copy.ending && !done) ? display_manager_refresh_wait_sec() : 0;
}
