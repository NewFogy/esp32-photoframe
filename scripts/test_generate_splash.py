"""Tests for the start-up screens made by generate_splash.py."""

import os
import re
import sys
import tempfile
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


class PortraitComposition(unittest.TestCase):
    """The portrait variants: the panel's dimensions swapped, laid out with
    the portrait LAYOUT. The firmware composes the start-up screens in this
    space and turns them onto the panel the way photos are turned, so a
    vertically mounted frame shows them upright."""

    def sizes(self):
        seen = set()
        for board in BOARDS:
            w, h = board["resolution"]
            if (w, h) not in seen:
                seen.add((w, h))
                yield w, h

    def screens(self):
        return [
            gs.generate_splash_svg,
            gs.generate_setup_complete_svg,
            gs.generate_sync_ready_svg,
            lambda w, h: gs.generate_wifi_rejected_svg(w, h, "BOOT"),
        ]

    def test_the_portrait_variant_is_the_panel_turned_sideways(self):
        for w, h in self.sizes():
            with self.subTest(size=(w, h)):
                # The firmware composes at (h, w) and turns the result onto
                # the (w, h) panel, so the portrait screen must be drawn at
                # the swapped dimensions
                svg = gs.generate_splash_svg(h, w)[0]
                self.assertIn(f'viewBox="0 0 {h} {w}"', svg)
                self.assertIn(f'width="{h}" height="{w}"', svg)

    def test_the_portrait_variants_keep_the_panel_colors(self):
        allowed = {"#000000", "#ffffff", "#f5c400"}
        for w, h in self.sizes():
            for generate in self.screens():
                with self.subTest(size=(h, w)):
                    svg = generate(h, w)[0]
                    self.assertEqual(
                        set(re.findall(r"#[0-9a-fA-F]{6}", svg.lower())) - allowed,
                        set(),
                    )
                    self.assertNotIn("opacity", svg)  # a grey is a dither pattern

    def test_the_portrait_wifi_code_is_on_the_screen(self):
        for w, h in self.sizes():
            with self.subTest(size=(w, h)):
                _svg, x, y, size = gs.generate_splash_svg(h, w)
                self.assertGreaterEqual(size, min(w, h) * 0.25)
                self.assertGreaterEqual(x, 0)
                self.assertLessEqual(x + size, h)
                self.assertAlmostEqual(x + size / 2, h / 2, delta=1)  # in the middle
                self.assertLessEqual(y + size, w * 0.93 - 0.03 * w)

    def test_the_portrait_variant_uses_the_portrait_layout(self):
        # On a landscape panel the QR sits higher up the screen than in the
        # landscape composition, as a fraction of the screen's own height
        for w, h in self.sizes():
            if w <= h:
                continue  # already a portrait panel; its native screen is the portrait one
            with self.subTest(size=(w, h)):
                _svg, _x, y_land, _size = gs.generate_splash_svg(w, h)
                _svg2, _x2, y_port, _size2 = gs.generate_splash_svg(h, w)
                self.assertLess(y_port / w, y_land / h)


class MetaHeader(unittest.TestCase):
    def test_the_header_carries_both_compositions(self):
        meta = {"splash": (1, 2, 3), "setup_complete": (4, 5, 6), "sync_ready": (7, 8, 9)}
        meta_portrait = {
            "splash": (10, 20, 30),
            "setup_complete": (40, 50, 60),
            "sync_ready": (70, 80, 90),
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "splash_meta.h")
            gs.generate_meta_header(meta, meta_portrait, "spectra6", path)
            with open(path, encoding="utf-8") as f:
                content = f.read()
        self.assertIn("#define SPLASH_WIFI_QR_X 1", content)
        self.assertIn("#define SETUP_COMPLETE_QR_SIZE 6", content)
        self.assertIn("#define SYNC_READY_QR_Y 8", content)
        self.assertIn("#define SPLASH_WIFI_QR_X_PORTRAIT 10", content)
        self.assertIn("#define SPLASH_WIFI_QR_Y_PORTRAIT 20", content)
        self.assertIn("#define SPLASH_WIFI_QR_SIZE_PORTRAIT 30", content)
        self.assertIn("#define SETUP_COMPLETE_QR_X_PORTRAIT 40", content)
        self.assertIn("#define SETUP_COMPLETE_QR_SIZE_PORTRAIT 60", content)
        self.assertIn("#define SYNC_READY_QR_X_PORTRAIT 70", content)
        self.assertIn("#define SYNC_READY_QR_Y_PORTRAIT 80", content)
        self.assertIn("#define SYNC_READY_QR_SIZE_PORTRAIT 90", content)
        self.assertIn('#define SPLASH_DISPLAY_TYPE "spectra6"', content)


class MainWiring(unittest.TestCase):
    def test_the_generator_writes_both_compositions_and_the_meta(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_argv = sys.argv
            sys.argv = [
                "generate_splash.py",
                "--board",
                "waveshare_photopainter_73",
                "--output-dir",
                tmp,
                "--svg-only",
            ]
            try:
                gs.main()
            finally:
                sys.argv = old_argv
            names = set(os.listdir(tmp))
        for screen in ("splash", "setup_complete", "sync_ready", "wifi_rejected"):
            self.assertIn(f"{screen}.svg", names)
            self.assertIn(f"{screen}_portrait.svg", names)
        self.assertIn("splash_meta.h", names)


if __name__ == "__main__":
    unittest.main()
