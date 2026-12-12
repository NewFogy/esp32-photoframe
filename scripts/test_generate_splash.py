"""Tests for the start-up screens made by generate_splash.py."""

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate_splash as gs

from boards import BOARDS  # noqa: E402


class SyncReadyScreen(unittest.TestCase):
    def sizes(self):
        seen = set()
        for board in BOARDS:
            w, h = board["resolution"]
            if (w, h) not in seen:
                seen.add((w, h))
                yield w, h

    def test_the_wait_is_a_warning_on_every_board(self):
        for w, h in self.sizes():
            with self.subTest(size=(w, h)):
                svg = gs.generate_sync_ready_svg(w, h)[0]
                # Said outright, in a bar of its own, not as a grey caption
                self.assertIn("comes back 3 minutes after this screen", svg)
                self.assertIn('fill="#f5c400"', svg)
                self.assertIn('font-weight="bold"', svg)

    def test_every_screen_is_black_white_and_the_panels_yellow(self):
        # Colours the panel can show as they are: anything else is a dither pattern
        allowed = {"#000000", "#ffffff", "#f5c400"}
        screens = [
            gs.generate_splash_svg,
            gs.generate_setup_complete_svg,
            gs.generate_sync_ready_svg,
            lambda w, h: gs.generate_wifi_rejected_svg(w, h, "BOOT"),
        ]
        for generate in screens:
            for w, h in self.sizes():
                with self.subTest(size=(w, h)):
                    svg = generate(w, h)[0]
                    self.assertEqual(
                        set(re.findall(r"#[0-9a-fA-F]{6}", svg.lower())) - allowed,
                        set(),
                    )
                    self.assertNotIn("opacity", svg)  # a grey is a dither pattern

    def test_no_screen_mentions_an_app_or_has_a_second_code(self):
        for generate in (
            gs.generate_splash_svg,
            gs.generate_setup_complete_svg,
            gs.generate_sync_ready_svg,
        ):
            for w, h in self.sizes():
                with self.subTest(size=(w, h)):
                    svg = generate(w, h)[0].lower()
                    for word in ("app", "download", "esp frame", "store"):
                        self.assertNotRegex(svg, rf"\b{word}\b")
                    # Only placeholders for the codes the firmware draws: the one group
                    # in the picture is the icon, not a drawn code
                    self.assertEqual(svg.count("<g "), 1)

    def test_the_wifi_code_is_big_enough_to_scan_and_on_the_screen(self):
        # The firmware draws the Wi-Fi code into this square at run time (it carries the
        # hotspot's password, so it cannot be in the picture): too small and a phone cannot read
        # the dithered modules, too low and the label under it falls off the screen
        for w, h in self.sizes():
            with self.subTest(size=(w, h)):
                _svg, x, y, size = gs.generate_splash_svg(w, h)
                self.assertGreaterEqual(size, min(w, h) * 0.25)
                self.assertGreaterEqual(x, 0)
                self.assertLessEqual(x + size, w)
                self.assertAlmostEqual(x + size / 2, w / 2, delta=1)  # in the middle
                self.assertLessEqual(y + size, h * 0.93 - 0.03 * h)

    def test_the_warning_fits_on_the_screen(self):
        for w, h in self.sizes():
            with self.subTest(size=(w, h)):
                svg = gs.generate_sync_ready_svg(w, h)[0]
                bar = re.search(
                    r'<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"'
                    r'[^>]*\n\s+fill="#f5c400"',
                    svg,
                )
                self.assertIsNotNone(bar)
                x, y, bw, bh = map(float, bar.groups())
                self.assertGreaterEqual(x, 0)
                self.assertLessEqual(x + bw, w)
                self.assertLessEqual(y + bh, h - 10)


if __name__ == "__main__":
    unittest.main()
