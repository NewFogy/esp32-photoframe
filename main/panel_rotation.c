#include "panel_rotation.h"

#include <stddef.h>

// The nibble pair a 180-degree turn swaps inside one byte.
static inline uint8_t nibble_swap(uint8_t byte)
{
    return (uint8_t)(((byte & 0x0F) << 4) | (byte >> 4));
}

void panel_rotation_rotate180(uint8_t *buffer, int width, int height)
{
    const int row_bytes = width / 2;

    // A 180-degree turn maps pixel (x, y) to (width - 1 - x, height - 1 - y):
    // each row pair swaps with its opposite, reversed left-to-right, and each
    // byte's two nibbles swap with the turn. One pass over half the rows, with
    // the four bytes a pair of positions needs read before any of them is
    // written, rotates in place.
    for (int y = 0; y < height / 2; y++) {
        uint8_t *top = buffer + (size_t)y * row_bytes;
        uint8_t *bottom = buffer + (size_t)(height - 1 - y) * row_bytes;
        for (int i = 0, j = row_bytes - 1; i <= j; i++, j--) {
            uint8_t t = top[i];
            uint8_t u = top[j];
            uint8_t b = bottom[i];
            uint8_t c = bottom[j];
            top[i] = nibble_swap(c);
            top[j] = nibble_swap(b);
            bottom[i] = nibble_swap(u);
            bottom[j] = nibble_swap(t);
        }
    }
}

void panel_rotation_rotate90cw(const uint8_t *src, int src_w, int src_h, uint8_t *dst)
{
    const int src_row_bytes = src_w / 2;
    const int dst_row_bytes = src_h / 2;

    // Pixel (x, y) lands on (src_h - 1 - y, x), so a dst row gathers one src
    // column: dst (dx, dy) takes src (dy, src_h - 1 - dx). Each dst byte
    // collects two neighbouring src rows — its high nibble from the pixel in
    // src row src_h - 1 - 2i, its low nibble from the pixel in the row above
    // it, src_h - 2 - 2i — and which nibble of a src byte a pixel sits in is
    // set by the src column's parity.
    for (int dy = 0; dy < src_w; dy++) {
        const uint8_t *src_col = src + dy / 2;
        const uint8_t nibble_mask = (dy % 2 == 0) ? 0xF0 : 0x0F;
        const int nibble_shift = (dy % 2 == 0) ? 4 : 0;
        uint8_t *dst_row = dst + (size_t)dy * dst_row_bytes;
        for (int i = 0; i < dst_row_bytes; i++) {
            const uint8_t *hi_byte =
                src_col + (size_t)(src_h - 1 - 2 * i) * src_row_bytes;
            const uint8_t *lo_byte =
                src_col + (size_t)(src_h - 2 - 2 * i) * src_row_bytes;
            dst_row[i] = (uint8_t)((((*hi_byte & nibble_mask) >> nibble_shift) << 4) |
                                   ((*lo_byte & nibble_mask) >> nibble_shift));
        }
    }
}