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