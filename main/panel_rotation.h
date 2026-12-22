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