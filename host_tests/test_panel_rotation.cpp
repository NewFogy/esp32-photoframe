// The 180-degree turn applied to the start-up screens' raw buffers: pixel
// (x, y) lands on (width - 1 - x, height - 1 - y) with the two nibbles of a
// byte swapped, in place, for every even-sized panel.

#include <gtest/gtest.h>

#include <cstdint>
#include <vector>

extern "C" {
#include "panel_rotation.h"
}

namespace
{

// Pixel access in the driver layout: two pixels per byte, the even pixel in
// the high nibble (the same mapping Paint_SetPixel uses)
uint8_t Pixel(const std::vector<uint8_t> &buf, int width, int x, int y)
{
    uint8_t byte = buf[y * (width / 2) + x / 2];
    return (x % 2 == 0) ? (byte >> 4) : (byte & 0x0F);
}

void SetPixel(std::vector<uint8_t> *buf, int width, int x, int y, uint8_t color)
{
    uint8_t &byte = (*buf)[y * (width / 2) + x / 2];
    if (x % 2 == 0) {
        byte = (uint8_t)((byte & 0x0F) | (color << 4));
    } else {
        byte = (uint8_t)((byte & 0xF0) | color);
    }
}

std::vector<uint8_t> Make(int width, int height)
{
    return std::vector<uint8_t>((width / 2) * height, 0x11);
}

TEST(PanelRotation, TwoByTwoTurnsTheOnlyBytePair)
{
    //  A B        D C
    //  C D  ->    B A
    std::vector<uint8_t> buf = Make(2, 2);
    SetPixel(&buf, 2, 0, 0, 2);
    SetPixel(&buf, 2, 1, 0, 5);
    SetPixel(&buf, 2, 0, 1, 9);
    SetPixel(&buf, 2, 1, 1, 12);

    panel_rotation_rotate180(buf.data(), 2, 2);

    EXPECT_EQ(Pixel(buf, 2, 0, 0), 12);
    EXPECT_EQ(Pixel(buf, 2, 1, 0), 9);
    EXPECT_EQ(Pixel(buf, 2, 0, 1), 5);
    EXPECT_EQ(Pixel(buf, 2, 1, 1), 2);
}

TEST(PanelRotation, OneBlackPixelTravelsToTheOppositeCorner)
{
    const int w = 16, h = 8;
    std::vector<uint8_t> buf = Make(w, h); // white everywhere
    SetPixel(&buf, w, 0, 0, 0);            // black at the logical origin

    panel_rotation_rotate180(buf.data(), w, h);

    EXPECT_EQ(Pixel(buf, w, w - 1, h - 1), 0);
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            if (x == w - 1 && y == h - 1) continue;
            EXPECT_EQ(Pixel(buf, w, x, y), 1) << "at " << x << "," << y;
        }
    }
}

TEST(PanelRotation, EveryPixelLandsOnItsOpposite)
{
    // A non-square, non-power-of-two panel with every position distinct
    const int w = 62, h = 38;
    std::vector<uint8_t> buf = Make(w, h);
    std::vector<uint8_t> before = buf;
    int color = 0;
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            SetPixel(&buf, w, x, y, color % 16);
            color++;
        }
    }
    before = buf;

    panel_rotation_rotate180(buf.data(), w, h);

    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            EXPECT_EQ(Pixel(buf, w, x, y), Pixel(before, w, w - 1 - x, h - 1 - y))
                << "at " << x << "," << y;
        }
    }
}

TEST(PanelRotation, TurningTwiceIsTheOriginal)
{
    const int w = 34, h = 20;
    std::vector<uint8_t> buf = Make(w, h);
    for (size_t i = 0; i < buf.size(); i++) buf[i] = (uint8_t)(i * 7 + 3);
    std::vector<uint8_t> before = buf;

    panel_rotation_rotate180(buf.data(), w, h);
    panel_rotation_rotate180(buf.data(), w, h);

    EXPECT_EQ(buf, before);
}

TEST(PanelRotation, OneUniformBufferIsUnchanged)
{
    const int w = 800, h = 480;
    std::vector<uint8_t> buf((w / 2) * h, 0x99);
    std::vector<uint8_t> before = buf;

    panel_rotation_rotate180(buf.data(), w, h);

    EXPECT_EQ(buf, before);
}

} // namespace