#ifndef SPLASH_SCREEN_H
#define SPLASH_SCREEN_H

#include "esp_err.h"

/**
 * Display the OOBE splash screen with WiFi QR code.
 *
 * Loads the pre-rendered splash EPDGZ (gradient background, icon, app QR),
 * generates a WiFi QR code for the device's unique hotspot SSID,
 * composites the QR code onto the splash buffer, and displays the result.
 */
esp_err_t splash_screen_display(void);

/**
 * Display the setup-complete screen after first successful WiFi connection.
 *
 * Shows the device hostname as a QR code (http://hostname.local) and
 * a prompt to use the companion app or web interface.
 */
esp_err_t splash_screen_display_setup_complete(const char *hostname);

/**
 * Show the "Add photos" screen with a QR code for the frame's web address, when
 * the BOOT button wakes it for a sync. The caller holds display_manager_lock()
 * and records the refresh with display_manager_note_refresh_locked(); it also
 * checks beforehand that the panel may be refreshed (a refresh comes with a
 * 3 minute wait).
 *
 * @param url Address to put in the QR code, such as "http://192.168.1.20"
 */
esp_err_t splash_screen_display_sync(const char *url);

/**
 * @brief Show that the Wi-Fi network keeps rejecting the saved password: the
 * frame keeps it and tries again, and holding the wake key opens Wi-Fi setup
 *
 * @return ESP_OK on success
 */
esp_err_t splash_screen_display_wifi_rejected(void);

#endif
