#include "splash_screen.h"

#include <stdio.h>
#include <string.h>
#include <zlib.h>

#include "board_hal.h"
#include "config_manager.h"
#include "display_manager.h"
#include "display_type.h"
#include "epaper.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "panel_rotation.h"
#include "qrcode.h"
#include "splash_data/splash_meta.h"
#include "utils.h"
#include "wifi_qr.h"
#include "work_guard.h"

static const char *TAG = "splash_screen";

// Embedded EPDGZ screens (generated at build time for the target board): the
// panel's native composition, and the portrait one the firmware composes in
// and turns onto the panel when the Display Orientation setting asks for it
extern const uint8_t splash_epdgz_start[] asm("_binary_splash_epdgz_start");
extern const uint8_t splash_epdgz_end[] asm("_binary_splash_epdgz_end");
extern const uint8_t splash_epdgz_portrait_start[] asm("_binary_splash_portrait_epdgz_start");
extern const uint8_t splash_epdgz_portrait_end[] asm("_binary_splash_portrait_epdgz_end");
extern const uint8_t setup_complete_epdgz_start[] asm("_binary_setup_complete_epdgz_start");
extern const uint8_t setup_complete_epdgz_end[] asm("_binary_setup_complete_epdgz_end");
extern const uint8_t setup_complete_epdgz_portrait_start[]
    asm("_binary_setup_complete_portrait_epdgz_start");
extern const uint8_t setup_complete_epdgz_portrait_end[]
    asm("_binary_setup_complete_portrait_epdgz_end");
extern const uint8_t sync_ready_epdgz_start[] asm("_binary_sync_ready_epdgz_start");
extern const uint8_t sync_ready_epdgz_end[] asm("_binary_sync_ready_epdgz_end");
extern const uint8_t sync_ready_epdgz_portrait_start[] asm("_binary_sync_ready_portrait_epdgz_start");
extern const uint8_t sync_ready_epdgz_portrait_end[] asm("_binary_sync_ready_portrait_epdgz_end");
extern const uint8_t wifi_rejected_epdgz_start[] asm("_binary_wifi_rejected_epdgz_start");
extern const uint8_t wifi_rejected_epdgz_end[] asm("_binary_wifi_rejected_epdgz_end");
extern const uint8_t wifi_rejected_epdgz_portrait_start[]
    asm("_binary_wifi_rejected_portrait_epdgz_start");
extern const uint8_t wifi_rejected_epdgz_portrait_end[]
    asm("_binary_wifi_rejected_portrait_epdgz_end");

// E-paper palette indices
#define EPD_BLACK 0
#define EPD_WHITE 1

// On grayscale (gc*) panels "white" is gray level 15, not the Spectra index 1;
// drawing the QR with index 1 puts its quiet zone at near-black.
static inline uint8_t splash_white_nibble(void)
{
    return display_type_is_gray(BOARD_HAL_DISPLAY_TYPE) ? 0x0F : EPD_WHITE;
}

/**
 * Set a pixel in the 4-bit-per-pixel e-paper buffer.
 * Two pixels per byte: high nibble = even pixel, low nibble = odd pixel.
 * The bounds are the buffer's own dimensions: a screen composed in portrait
 * space is taller than the panel is wide.
 */
static void set_pixel(uint8_t *buffer, int width, int height, int x, int y, uint8_t color)
{
    if (x < 0 || x >= width || y < 0 || y >= height)
        return;

    int byte_idx = (y * width + x) / 2;
    if (x % 2 == 0) {
        buffer[byte_idx] = (buffer[byte_idx] & 0x0F) | (color << 4);
    } else {
        buffer[byte_idx] = (buffer[byte_idx] & 0xF0) | (color & 0x0F);
    }
}

// Context passed to the QR code display callback: the buffer being composed
// (the panel's, or the portrait space a portrait composition turns onto it)
typedef struct {
    uint8_t *buffer;
    int buf_width;
    int buf_height;
    int pos_x;
    int pos_y;
    int target_size;
} qr_draw_ctx_t;

static qr_draw_ctx_t s_qr_draw_ctx;

/**
 * Check if a pixel is inside a rounded rectangle.
 * (x, y) relative to rect origin, (w, h) rect dimensions, r corner radius.
 */
static bool in_rounded_rect(int x, int y, int w, int h, int r)
{
    if (x < r && y < r) {
        int dx = r - x, dy = r - y;
        return dx * dx + dy * dy <= r * r;
    }
    if (x >= w - r && y < r) {
        int dx = x - (w - r - 1), dy = r - y;
        return dx * dx + dy * dy <= r * r;
    }
    if (x < r && y >= h - r) {
        int dx = r - x, dy = y - (h - r - 1);
        return dx * dx + dy * dy <= r * r;
    }
    if (x >= w - r && y >= h - r) {
        int dx = x - (w - r - 1), dy = y - (h - r - 1);
        return dx * dx + dy * dy <= r * r;
    }
    return true;
}

/**
 * QR code display callback — draws the QR code onto the e-paper buffer.
 */
static void qr_draw_callback(esp_qrcode_handle_t qrcode)
{
    qr_draw_ctx_t *ctx = &s_qr_draw_ctx;
    int qr_size = esp_qrcode_get_size(qrcode);

    // Fill the exact SVG placeholder area white (target_size + 4px border, rounded)
    // This matches the SVG's <rect rx="4" width="target_size+8" height="target_size+8"/>
    int pad = 4;
    int rect_w = ctx->target_size + pad * 2;
    int rect_h = ctx->target_size + pad * 2;
    for (int y = 0; y < rect_h; y++) {
        for (int x = 0; x < rect_w; x++) {
            if (in_rounded_rect(x, y, rect_w, rect_h, pad)) {
                set_pixel(ctx->buffer, ctx->buf_width, ctx->buf_height, ctx->pos_x - pad + x,
                         ctx->pos_y - pad + y, splash_white_nibble());
            }
        }
    }

    // Use fractional module size so the QR content fills target_size exactly
    float module_f = (float) ctx->target_size / qr_size;

    for (int qy = 0; qy < qr_size; qy++) {
        int py0 = ctx->pos_y + (int) (qy * module_f);
        int py1 = ctx->pos_y + (int) ((qy + 1) * module_f);
        for (int qx = 0; qx < qr_size; qx++) {
            if (!esp_qrcode_get_module(qrcode, qx, qy))
                continue;

            int px0 = ctx->pos_x + (int) (qx * module_f);
            int px1 = ctx->pos_x + (int) ((qx + 1) * module_f);
            for (int dy = py0; dy < py1; dy++) {
                for (int dx = px0; dx < px1; dx++) {
                    set_pixel(ctx->buffer, ctx->buf_width, ctx->buf_height, dx, dy, EPD_BLACK);
                }
            }
        }
    }
}

/**
 * Decompress gzipped data from memory buffer.
 * Returns ESP_OK on success.
 */
static esp_err_t decompress_gzip(const uint8_t *compressed, size_t compressed_size, uint8_t *output,
                                 size_t output_size)
{
    z_stream strm = {0};
    strm.avail_in = compressed_size;
    strm.next_in = (Bytef *) compressed;
    strm.avail_out = output_size;
    strm.next_out = output;

    // 16 + MAX_WBITS enables gzip decoding
    if (inflateInit2(&strm, 16 + MAX_WBITS) != Z_OK) {
        ESP_LOGE(TAG, "inflateInit2 failed");
        return ESP_FAIL;
    }

    int ret = inflate(&strm, Z_FINISH);
    inflateEnd(&strm);

    if (ret != Z_STREAM_END && ret != Z_OK) {
        ESP_LOGE(TAG, "Decompression failed: %d", ret);
        return ESP_FAIL;
    }

    ESP_LOGI(TAG, "Decompressed %d -> %d bytes", (int) compressed_size,
             (int) (output_size - strm.avail_out));

    // The screens are made for the board's default panel. One made in inks
    // shown on a grayscale panel the owner picked (a 7.5" on the XIAO EE04)
    // would put its white at near-black; a grayscale panel showing fewer
    // levels rounds them itself.
    if (!display_type_is_gray(SPLASH_DISPLAY_TYPE) &&
        display_type_is_gray(BOARD_HAL_DISPLAY_TYPE)) {
        display_type_inks_to_grays(output, output_size);
    }
    return ESP_OK;
}

// The board's rotation setting (180 on the PhotoPainter, where the panel faces
// the other way) is applied to photos as they are painted, but these screens
// go to the panel raw, so the whole buffer is turned around here when the
// setting asks for it. The buffer is always at the panel's dimensions by now:
// a portrait composition has already been turned onto a glass-sized one.
static void splash_apply_panel_rotation(uint8_t *epd_buffer)
{
    int rotation = config_manager_get_display_rotation_deg() % 360;
    if (rotation < 0) {
        rotation += 360;
    }
    if (rotation != 180) {
        return;
    }
    if (BOARD_HAL_DISPLAY_WIDTH % 2 != 0 || BOARD_HAL_DISPLAY_HEIGHT % 2 != 0) {
        ESP_LOGW(TAG, "The panel is %dx%d; the 180-degree rotation is skipped",
                 BOARD_HAL_DISPLAY_WIDTH, BOARD_HAL_DISPLAY_HEIGHT);
        return;
    }
    panel_rotation_rotate180(epd_buffer, BOARD_HAL_DISPLAY_WIDTH, BOARD_HAL_DISPLAY_HEIGHT);
}

// Whether the start-up screens are composed in portrait space this frame: the
// portrait Display Orientation setting on a landscape panel. The screens then
// follow the photos — composed upright in the panel's dimensions swapped, and
// turned onto the glass with the same 90-degree clockwise turn
// (image_processor.c) — so a vertically mounted frame shows them upright. A
// portrait panel is already upright when mounted sideways and keeps its
// native composition whatever the setting says.
static bool splash_uses_portrait_composition(void)
{
    if (config_manager_get_display_orientation() != DISPLAY_ORIENTATION_PORTRAIT) {
        return false;
    }
    if (BOARD_HAL_DISPLAY_WIDTH <= BOARD_HAL_DISPLAY_HEIGHT) {
        return false;
    }
    if (BOARD_HAL_DISPLAY_WIDTH % 2 != 0 || BOARD_HAL_DISPLAY_HEIGHT % 2 != 0) {
        ESP_LOGW(TAG, "The panel is %dx%d; the portrait composition is skipped",
                 BOARD_HAL_DISPLAY_WIDTH, BOARD_HAL_DISPLAY_HEIGHT);
        return false;
    }
    return true;
}

// The dimensions a start-up screen is composed in: the panel's, or the panel's
// turned sideways when the portrait composition applies.
static void splash_composition_dimensions(bool portrait, int *width, int *height)
{
    if (portrait) {
        *width = BOARD_HAL_DISPLAY_HEIGHT;
        *height = BOARD_HAL_DISPLAY_WIDTH;
    } else {
        *width = BOARD_HAL_DISPLAY_WIDTH;
        *height = BOARD_HAL_DISPLAY_HEIGHT;
    }
}

// Allocates a composition buffer of the given dimensions, cleared to white
// (panel-aware: grayscale white is level 15). NULL on allocation failure.
static uint8_t *splash_alloc_buffer(int width, int height)
{
    int buf_size = ((width + 1) / 2) * height;
    uint8_t *buffer = heap_caps_malloc(buf_size, MALLOC_CAP_SPIRAM);
    if (!buffer) {
        ESP_LOGE(TAG, "Failed to allocate display buffer");
        return NULL;
    }
    memset(buffer, splash_white_nibble() * 0x11, buf_size);
    return buffer;
}

// The embedded art for the composition in use: the portrait variant when the
// portrait composition applies, the landscape one otherwise.
static const uint8_t *splash_art(bool portrait, const uint8_t *landscape_start,
                                 const uint8_t *landscape_end, const uint8_t *portrait_start,
                                 const uint8_t *portrait_end, size_t *size_out)
{
    if (portrait) {
        *size_out = portrait_end - portrait_start;
        return portrait_start;
    }
    *size_out = landscape_end - landscape_start;
    return landscape_start;
}

// Brings the composed screen to the buffer that goes to the panel and returns
// it; the composed buffer is consumed either way, and the caller frees what
// comes back. The portrait composition is turned 90 degrees clockwise onto a
// glass-sized buffer — the same turn photos take, so the screen stands up on a
// vertically mounted frame exactly like a portrait photo; the 180-degree
// setting is then applied to the returned buffer by the presenters. The
// landscape composition is already at the panel's dimensions and passes
// through unchanged. NULL on allocation failure (the composed buffer is freed
// then too).
static uint8_t *splash_to_panel(bool portrait, uint8_t *composed, int comp_width, int comp_height)
{
    if (!portrait) {
        return composed;
    }

    int glass_width = BOARD_HAL_DISPLAY_WIDTH;
    int glass_height = BOARD_HAL_DISPLAY_HEIGHT;
    int glass_size = ((glass_width + 1) / 2) * glass_height;
    uint8_t *glass = heap_caps_malloc(glass_size, MALLOC_CAP_SPIRAM);
    if (!glass) {
        ESP_LOGE(TAG, "Failed to allocate the panel buffer");
        heap_caps_free(composed);
        return NULL;
    }

    panel_rotation_rotate90cw(composed, comp_width, comp_height, glass);
    heap_caps_free(composed);
    return glass;
}

// Puts a start-up screen on the panel. It waits, under the display lock, until
// the panel may be refreshed (a frame that was powered off and on again, or a
// setup that finished quickly, must keep the 3 minute gap too), records the
// refresh when it starts (a power cut halfway must not allow another at once),
// and counts as work in flight, so sleep does not cut the power during the
// wait or the update. A brand-new frame has no refresh on record and draws at once.
// Not drawn, and said so, when the panel stays in someone else's hands.
static esp_err_t splash_present(uint8_t *epd_buffer)
{
    work_guard_begin();
    esp_err_t err = display_manager_lock();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "The panel is busy; this screen is not drawn");
        work_guard_end();
        return err;
    }
    display_manager_wait_for_refresh_window_locked();
    display_manager_note_refresh_locked();
    splash_apply_panel_rotation(epd_buffer);
    epaper_display(epd_buffer);
    display_manager_note_refresh_locked();
    display_manager_unlock();
    work_guard_end();
    return ESP_OK;
}

esp_err_t splash_screen_display(void)
{
    bool portrait = splash_uses_portrait_composition();
    int width, height;
    splash_composition_dimensions(portrait, &width, &height);

    ESP_LOGI(TAG, "Loading splash screen (%dx%d)", width, height);

    // Allocate buffer for the e-paper image, cleared to white
    uint8_t *epd_buffer = splash_alloc_buffer(width, height);
    if (!epd_buffer) {
        return ESP_ERR_NO_MEM;
    }

    // Decompress the embedded EPDGZ into the buffer
    size_t epdgz_size;
    const uint8_t *epdgz = splash_art(portrait, splash_epdgz_start, splash_epdgz_end,
                                      splash_epdgz_portrait_start, splash_epdgz_portrait_end,
                                      &epdgz_size);
    ESP_LOGI(TAG, "Decompressing EPDGZ (%d bytes)", (int) epdgz_size);

    esp_err_t ret = decompress_gzip(epdgz, epdgz_size, epd_buffer, ((width + 1) / 2) * height);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to decompress splash EPDGZ");
        heap_caps_free(epd_buffer);
        return ret;
    }

    // WiFi QR code for the device's unique hotspot, password included: a
    // phone camera joins with it filled in
    const char *ap_ssid = get_setup_ap_ssid();
    const char *ap_password = get_setup_ap_password();
    char wifi_qr_data[128];
    wifi_qr_payload(wifi_qr_data, sizeof(wifi_qr_data), ap_ssid, ap_password);

    int qr_x = portrait ? SPLASH_WIFI_QR_X_PORTRAIT : SPLASH_WIFI_QR_X;
    int qr_y = portrait ? SPLASH_WIFI_QR_Y_PORTRAIT : SPLASH_WIFI_QR_Y;
    int qr_size = portrait ? SPLASH_WIFI_QR_SIZE_PORTRAIT : SPLASH_WIFI_QR_SIZE;
    ESP_LOGI(TAG, "Generating WiFi QR code for: %s", ap_ssid);
    ESP_LOGI(TAG, "Drawing QR at (%d,%d) target %dpx", qr_x, qr_y, qr_size);

    // Set up draw context for the callback
    s_qr_draw_ctx = (qr_draw_ctx_t){
        .buffer = epd_buffer,
        .buf_width = width,
        .buf_height = height,
        .pos_x = qr_x,
        .pos_y = qr_y,
        .target_size = qr_size,
    };

    // Low error correction keeps the payload, password and all, at version 3:
    // the module size the open-network QR had at medium
    esp_qrcode_config_t qr_cfg = {
        .display_func = qr_draw_callback,
        .max_qrcode_version = 10,
        .qrcode_ecc_level = ESP_QRCODE_ECC_LOW,
    };

    ret = esp_qrcode_generate(&qr_cfg, wifi_qr_data);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to generate WiFi QR code");
        heap_caps_free(epd_buffer);
        return ret;
    }

    // Display on e-paper
    uint8_t *panel = splash_to_panel(portrait, epd_buffer, width, height);
    if (!panel) {
        return ESP_ERR_NO_MEM;
    }
    ESP_LOGI(TAG, "Displaying splash screen");
    ret = splash_present(panel);

    heap_caps_free(panel);
    if (ret == ESP_OK) {
        ESP_LOGI(TAG, "Splash screen displayed successfully");
    }
    return ret;
}

esp_err_t splash_screen_display_setup_complete(const char *hostname)
{
    bool portrait = splash_uses_portrait_composition();
    int width, height;
    splash_composition_dimensions(portrait, &width, &height);

    ESP_LOGI(TAG, "Showing setup complete screen (%dx%d)", width, height);

    uint8_t *epd_buffer = splash_alloc_buffer(width, height);
    if (!epd_buffer) {
        return ESP_ERR_NO_MEM;
    }

    // Decompress the setup-complete EPDGZ
    size_t epdgz_size;
    const uint8_t *epdgz =
        splash_art(portrait, setup_complete_epdgz_start, setup_complete_epdgz_end,
                   setup_complete_epdgz_portrait_start, setup_complete_epdgz_portrait_end,
                   &epdgz_size);
    ESP_LOGI(TAG, "Decompressing setup_complete EPDGZ (%d bytes)", (int) epdgz_size);

    esp_err_t ret = decompress_gzip(epdgz, epdgz_size, epd_buffer, ((width + 1) / 2) * height);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to decompress setup_complete EPDGZ");
        heap_caps_free(epd_buffer);
        return ret;
    }

    // Generate QR code for the device's web interface URL
    char url[128];
    snprintf(url, sizeof(url), "http://%s.local", hostname);

    ESP_LOGI(TAG, "Generating web UI QR code for: %s", url);

    s_qr_draw_ctx = (qr_draw_ctx_t){
        .buffer = epd_buffer,
        .buf_width = width,
        .buf_height = height,
        .pos_x = portrait ? SETUP_COMPLETE_QR_X_PORTRAIT : SETUP_COMPLETE_QR_X,
        .pos_y = portrait ? SETUP_COMPLETE_QR_Y_PORTRAIT : SETUP_COMPLETE_QR_Y,
        .target_size = portrait ? SETUP_COMPLETE_QR_SIZE_PORTRAIT : SETUP_COMPLETE_QR_SIZE,
    };

    esp_qrcode_config_t qr_cfg = {
        .display_func = qr_draw_callback,
        .max_qrcode_version = 10,
        .qrcode_ecc_level = ESP_QRCODE_ECC_MED,
    };

    ret = esp_qrcode_generate(&qr_cfg, url);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to generate web UI QR code");
        heap_caps_free(epd_buffer);
        return ret;
    }

    ESP_LOGI(TAG, "Displaying setup complete screen");
    uint8_t *panel = splash_to_panel(portrait, epd_buffer, width, height);
    if (!panel) {
        return ESP_ERR_NO_MEM;
    }
    ret = splash_present(panel);

    heap_caps_free(panel);
    if (ret == ESP_OK) {
        ESP_LOGI(TAG, "Setup complete screen displayed successfully");
    }
    return ret;
}

esp_err_t splash_screen_display_sync(const char *url)
{
    bool portrait = splash_uses_portrait_composition();
    int width, height;
    splash_composition_dimensions(portrait, &width, &height);

    uint8_t *epd_buffer = splash_alloc_buffer(width, height);
    if (!epd_buffer) {
        return ESP_ERR_NO_MEM;
    }

    size_t epdgz_size;
    const uint8_t *epdgz =
        splash_art(portrait, sync_ready_epdgz_start, sync_ready_epdgz_end,
                   sync_ready_epdgz_portrait_start, sync_ready_epdgz_portrait_end, &epdgz_size);
    esp_err_t ret = decompress_gzip(epdgz, epdgz_size, epd_buffer, ((width + 1) / 2) * height);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to decompress sync_ready EPDGZ");
        heap_caps_free(epd_buffer);
        return ret;
    }

    ESP_LOGI(TAG, "Drawing the address QR code for: %s", url);
    s_qr_draw_ctx = (qr_draw_ctx_t){
        .buffer = epd_buffer,
        .buf_width = width,
        .buf_height = height,
        .pos_x = portrait ? SYNC_READY_QR_X_PORTRAIT : SYNC_READY_QR_X,
        .pos_y = portrait ? SYNC_READY_QR_Y_PORTRAIT : SYNC_READY_QR_Y,
        .target_size = portrait ? SYNC_READY_QR_SIZE_PORTRAIT : SYNC_READY_QR_SIZE,
    };

    // An address is short: medium error correction stays readable on a
    // panel that dithers the code's edges
    esp_qrcode_config_t qr_cfg = {
        .display_func = qr_draw_callback,
        .max_qrcode_version = 10,
        .qrcode_ecc_level = ESP_QRCODE_ECC_MED,
    };
    ret = esp_qrcode_generate(&qr_cfg, url);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to generate the address QR code");
        heap_caps_free(epd_buffer);
        return ret;
    }

    // The caller holds the display lock and records the refresh
    uint8_t *panel = splash_to_panel(portrait, epd_buffer, width, height);
    if (!panel) {
        return ESP_ERR_NO_MEM;
    }
    splash_apply_panel_rotation(panel);
    epaper_display(panel);
    heap_caps_free(panel);
    return ESP_OK;
}

esp_err_t splash_screen_display_wifi_rejected(void)
{
    bool portrait = splash_uses_portrait_composition();
    int width, height;
    splash_composition_dimensions(portrait, &width, &height);

    uint8_t *epd_buffer = splash_alloc_buffer(width, height);
    if (!epd_buffer) {
        return ESP_ERR_NO_MEM;
    }

    size_t epdgz_size;
    const uint8_t *epdgz = splash_art(portrait, wifi_rejected_epdgz_start, wifi_rejected_epdgz_end,
                                      wifi_rejected_epdgz_portrait_start,
                                      wifi_rejected_epdgz_portrait_end, &epdgz_size);
    esp_err_t ret = decompress_gzip(epdgz, epdgz_size, epd_buffer, ((width + 1) / 2) * height);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Failed to decompress wifi_rejected EPDGZ");
        heap_caps_free(epd_buffer);
        return ret;
    }

    ESP_LOGI(TAG, "Showing the Wi-Fi password rejected screen");
    uint8_t *panel = splash_to_panel(portrait, epd_buffer, width, height);
    if (!panel) {
        return ESP_ERR_NO_MEM;
    }
    splash_apply_panel_rotation(panel);
    epaper_display(panel);
    heap_caps_free(panel);
    return ESP_OK;
}
