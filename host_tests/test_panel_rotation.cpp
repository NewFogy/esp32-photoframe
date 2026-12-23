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

TEST(PanelRotation, NinetyDegreesClockwiseTurnsTheCorners)
{
    //  1 2 3 4        5 1
    //  5 6 7 8   ->   6 2
    //                 7 3
    //                 8 4
    const int w = 4, h = 2;
    std::vector<uint8_t> src = Make(w, h);
    int color = 1;
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            SetPixel(&src, w, x, y, color);
            color++;
        }
    }

    std::vector<uint8_t> dst((h / 2) * w, 0x11);  // src_h x src_w
    panel_rotation_rotate90cw(src.data(), w, h, dst.data());

    const int expected[4][2] = {{5, 1}, {6, 2}, {7, 3}, {8, 4}};
    for (int y = 0; y < w; y++) {
        EXPECT_EQ(Pixel(dst, h, 0, y), expected[y][0]) << "row " << y;
        EXPECT_EQ(Pixel(dst, h, 1, y), expected[y][1]) << "row " << y;
    }
}

TEST(PanelRotation, NinetyDegreesClockwisePacksTheNibblesByDestinationColumn)
{
    //  A B        C A
    //  C D   ->   D B
    // with A=2, B=5, C=9, D=12: the src bytes 0x25 / 0x9C must become the
    // dst bytes 0x92 / 0xC5 — each dst byte's even-column pixel in the high
    // nibble, gathered from the two src rows the turn pairs up
    std::vector<uint8_t> buf = Make(2, 2);
    SetPixel(&buf, 2, 0, 0, 2);
    SetPixel(&buf, 2, 1, 0, 5);
    SetPixel(&buf, 2, 0, 1, 9);
    SetPixel(&buf, 2, 1, 1, 12);

    std::vector<uint8_t> dst(2, 0x11);  // 2x2: one byte per row
    panel_rotation_rotate90cw(buf.data(), 2, 2, dst.data());

    EXPECT_EQ(dst[0], 0x92);
    EXPECT_EQ(dst[1], 0xC5);
}

TEST(PanelRotation, FourNinetyDegreeTurnsAreTheOriginal)
{
    const int w = 34, h = 20;
    std::vector<uint8_t> a((w / 2) * h);
    std::vector<uint8_t> b((h / 2) * w);  // the dimensions swap each turn
    for (size_t i = 0; i < a.size(); i++) a[i] = (uint8_t)(i * 7 + 3);
    std::vector<uint8_t> before = a;

    for (int turn = 0; turn < 4; turn++) {
        if (turn % 2 == 0) {
            panel_rotation_rotate90cw(a.data(), w, h, b.data());
        } else {
            panel_rotation_rotate90cw(b.data(), h, w, a.data());
        }
    }

    EXPECT_EQ(a, before);
}

TEST(PanelRotation, NinetyDegreesThenOneEightyMatchesTheReference)
{
    const int w = 26, h = 14;
    std::vector<uint8_t> src((w / 2) * h, 0x11);
    int color = 0;
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            SetPixel(&src, w, x, y, color % 16);
            color++;
        }
    }

    std::vector<uint8_t> dst((h / 2) * w, 0x11);  // src_h x src_w
    panel_rotation_rotate90cw(src.data(), w, h, dst.data());
    panel_rotation_rotate180(dst.data(), h, w);

    // The reference, worked out independently: the 90-degree turn maps
    // (x, y) to (src_h - 1 - y, x); the 180-degree turn in that space maps
    // (dx, dy) to (src_h - 1 - dx, src_w - 1 - dy). Together, every pixel
    // lands on (y, src_w - 1 - x).
    for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
            EXPECT_EQ(Pixel(dst, h, y, w - 1 - x), Pixel(src, w, x, y))
                << "src pixel " << x << "," << y;
        }
    }
}

// The start-up screens in the portrait composition must land on the panel the
// way photos do. image_processor.c maps a processing pixel (x, y) to the
// native pixel (proc_h - 1 - y, x); this reference applies that mapping
// directly, independent of panel_rotation.c, so the splash's turn cannot
// silently diverge from the photos'.
TEST(PanelRotation, NinetyDegreesMatchesThePhotoMapping)
{
    const int proc_w = 24, proc_h = 16;  // a small even processing space
    std::vector<uint8_t> proc((proc_w / 2) * proc_h, 0x11);
    int color = 0;
    for (int y = 0; y < proc_h; y++) {
        for (int x = 0; x < proc_w; x++) {
            SetPixel(&proc, proc_w, x, y, color % 16);
            color++;
        }
    }

    std::vector<uint8_t> glass((proc_h / 2) * proc_w, 0x11);  // native: proc_h x proc_w
    panel_rotation_rotate90cw(proc.data(), proc_w, proc_h, glass.data());

    for (int y = 0; y < proc_h; y++) {
        for (int x = 0; x < proc_w; x++) {
            // processing (x, y) -> native (proc_h - 1 - y, x)
            EXPECT_EQ(Pixel(glass, proc_h, proc_h - 1 - y, x), Pixel(proc, proc_w, x, y))
                << "processing pixel " << x << "," << y;
        }
    }
}

} // namespace