"""Tests for the sync "add photos" screen made by generate_splash.py."""

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import generate_splash as gs
except SystemExit:  # the module exits when the qrcode package is missing
    gs = None

from boards import BOARDS  # noqa: E402


@unittest.skipIf(gs is None, "needs the qrcode package")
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
                    self.assertEqual(set(re.findall(r"#[0-9a-fA-F]{6}", svg.lower())) - allowed, set())
                    self.assertNotIn("opacity", svg)  # a grey is a dither pattern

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
