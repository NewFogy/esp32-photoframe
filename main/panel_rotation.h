#pragma once

#include <stdint.h>

// The panel's 180-degree turn for raw buffers, kept free of ESP-IDF so it is
// host-tested.

/**
 * Rotate a raw 4-bit-per-pixel panel buffer 180 degrees, in place.
 *
 * The buffer layout is the one the e-paper drivers and the Paint library use:
 * two pixels per byte, the even pixel in the high nibble (see Paint_SetPixel),
 * and rows of width/2 bytes with no padding.
 *
 * Both dimensions must be even, which every supported panel is; a caller that
 * cannot promise that should leave the buffer alone.
 */
void panel_rotation_rotate180(uint8_t *buffer, int width, int height);

/**
 * Rotate a raw 4-bit-per-pixel buffer 90 degrees clockwise into a second
 * buffer of the swapped dimensions.
 *
 * Pixel (x, y) of the src (src_w x src_h) lands on (src_h - 1 - y, x) of the
 * dst (src_h x src_w) — the same turn photos take when the display
 * orientation asks for it (image_processor.c), so a start-up screen composed
 * in portrait space ends up on the panel exactly like a portrait photo. The
 * dst rows are src_h/2 bytes wide with the same nibble packing as the src
 * (the even pixel of a byte in the high nibble).
 *
 * The dimensions change, so this cannot be done in place: src and dst must be
 * separate buffers. Both dimensions must be even, which every supported panel
 * is; a caller that cannot promise that should leave the buffers alone.
 */
void panel_rotation_rotate90cw(const uint8_t *src, int src_w, int src_h, uint8_t *dst);