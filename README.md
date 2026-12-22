# ESP32 PhotoFrame

Firmware for ESP32-based e-paper photo frames from Waveshare, Seeed Studio and M5Stack. It replaces the stock firmware with a web interface, a REST API and **significantly better image quality**.

![PhotoFrame](.img/esp32-photoframe.png)

## About this fork

This is a fork of [aitjcize/esp32-photoframe](https://github.com/aitjcize/esp32-photoframe), taken at v2.23.0. The firmware, the dithering and most of the web interface are the original author's work, released under the MIT license. All credit for that goes to Wei-Ning Huang and the project's contributors.

**Why it was forked.** The stock firmware of a Waveshare PhotoPainter wants photos copied to an SD card already dithered, with a separate tool. The original project replaced it with something far better, but adding photos is still a job for someone who is comfortable with settings, schedules and cron rules. This fork is for the other person: someone who just wants to put photos on a frame from a phone, and then leave it alone. That goal changes enough of the everyday flow that it seemed better to build it as a fork, with its own releases, than to ask the original project to change direction.

**What it adds**

- **Sync mode.** Wake the frame with its button (BOOT on the PhotoPainter) and the screen shows a QR code for its web page. Add photos from a phone, tap **End Sync**, and the frame puts a picture back and goes to sleep. No SD card shuffling and no software to install.
- **Photos are prepared in the phone's browser**, several at once, each with its own progress, and sent to an album you choose (*On display* or *Storage*). End Sync waits while a photo is still being saved.
- **Panel safety rules.** The panel is refreshed at most once every 3 minutes and at least once every 24 hours, and this holds across sleep, power cuts, a lost clock and a crash mid-refresh. The QR screen is skipped if the panel was just refreshed.
- **A simpler web page.** The first page is only for photos. Settings and firmware updates are on their own page (`/settings`), out of the way once the frame is set up. A new frame asks once whether to use the phone's time zone.
- **Plain choices for the schedule.** Every few hours, twice a day, once a day or once a week, with quiet hours at night, said back in words. The detailed editor is still there under *More schedule options*.
- **Plainer screens and wording**: black, white and yellow start-up screens, larger touch targets, a user guide ([docs/USER_GUIDE.md](docs/USER_GUIDE.md)) written for a non-technical reader, and a purple theme.
- **Hardening and tests.** Limits and clearer refusals on uploads, and a larger test suite: host tests of the firmware logic under sanitizers, static analysis, web unit tests, and browser tests against a fake frame.

**What it does not change.** The image processing, the REST API, the supported-board code and the rest of the original firmware are used as they are. Boards other than the PhotoPainter still build, but nothing here has been tested on them, and the support labels in the table below are the original author's.

**Intentions**

- Keep the original engine intact, and keep this fork small and easy to follow: changes are made for the sake of the *add photos from a phone and forget about it* flow, not to widen the feature list.
- Stay open about what is the original's and what is new: the history keeps the original commits as they were, and the fork's changes are separate commits on top.
- Follow upstream when it is practical to. There is no promise to merge every upstream change, and no wish to compete with the original project. If you need other boards, the image server, Home Assistant or an actively maintained mainline, use [the original](https://github.com/aitjcize/esp32-photoframe). Pieces that are useful beyond this fork's goals, such as the panel refresh guard or the upload hardening, may be offered back to it.
- Be honest about status: the first hardware tests were run on a Waveshare PhotoPainter on 2026-12-22. The core flow works on the real device — flashing, Wi-Fi setup, the web interface, photo uploads, the full sync cycle (wake, add photos, End Sync, restore, sleep), the 3-minute panel guard, KEY rotation, and schedule setup. Testing also surfaced issues that are being fixed, most notably that the frame's setup and start-up screens appear upside down (the splash path ignores the panel's 180° rotation; stored photos are correct), plus some web-UI rough edges. Other boards remain untested.

Issues and pull requests are welcome on this repository.

## Key Features

- 🎨 **Superior Image Quality**: dithering with the panel's measured colors, calibrated for your own display, on color and grayscale panels
- 🔋 **Smart Power Management**: deep sleep for months of battery life, or always-on for Home Assistant
- 📁 **Flexible Image Sources**: rotate through photos stored on the frame, or fetch a new picture from a URL on a schedule
- 🌐 **Web Interface**: drag-and-drop uploads, gallery, settings and battery status
- 🖼️ **Image Server**: [companion server](https://github.com/aitjcize/esp32-photoframe-server) with Google Photos, Immich, Synology Photos, Unsplash, Pexels, Telegram and AI generation, plus date/time and weather overlays
- 🏠 **Home Assistant**: [companion integration](https://github.com/aitjcize/ha-esp32-photoframe)
- ⬆️ **Firmware Updates**: over the air from GitHub releases, optionally automatic
- 📲 **Sync mode** (this fork): add photos from a phone through a QR code, no SD card shuffling
- 🔌 **REST API**: full programmatic control ([API docs](docs/API.md))

## Supported Hardware

| Board | Display | Storage | Board Name | Support |
|-------|---------|---------|------------|---------|
| [Waveshare PhotoPainter](https://www.waveshare.com/wiki/ESP32-S3-PhotoPainter) | 7.3" 6-color | SD card (SDIO) | `waveshare_photopainter_73` | Official |
| [Seeed Studio XIAO EE02](https://www.seeedstudio.com/XIAO-ePaper-DIY-Kit-EE02-for-13-3-Spectratm-6-E-Ink.html) | 13.3" 6-color | Internal flash | `seeedstudio_xiao_ee02` | Official |
| [Seeed Studio XIAO EE03](https://wiki.seeedstudio.com/getting_started_with_ee03/) | 10.3" 16-level grayscale\* | Internal flash | `seeedstudio_xiao_ee03` | |
| &nbsp;&nbsp;└ ED103TC2 (Seeed's, the default) | | | | Community |
| &nbsp;&nbsp;└ ES103TC1 | | | | Community |
| [Seeed Studio XIAO EE04](https://www.seeedstudio.com/XIAO-ePaper-EE04-DIY-Bundle-Kit.html) | 7.3" 6-color or 7.5" grayscale\* | Internal flash | `seeedstudio_xiao_ee04` | |
| &nbsp;&nbsp;└ 7.3" Spectra 6, 50-pin (the default) | | | | Community |
| &nbsp;&nbsp;└ 7.5" 4-level gray, 24-pin | | | | Untested |
| &nbsp;&nbsp;└ 7.5" black and white, 24-pin | | | | Untested |
| [Seeed Studio reTerminal E1001](https://wiki.seeedstudio.com/getting_started_with_reterminal_e1001/) | 7.5" 4-level grayscale | SD card (SPI) + Internal flash | `seeedstudio_reterminal_e1001` | Community |
| [Seeed Studio reTerminal E1002](https://www.seeedstudio.com/reTerminal-E1002-p-6533.html) | 7.3" 6-color | SD card (SPI) + Internal flash | `seeedstudio_reterminal_e1002` | Official |
| [Seeed Studio reTerminal E1003](https://www.seeedstudio.com/reTerminal-E1003-p-6731.html) | 10.3" 16-level grayscale | SD card (SPI) + Internal flash | `seeedstudio_reterminal_e1003` | Official |
| [Seeed Studio reTerminal E1004](https://www.seeedstudio.com/reTerminal-E1004-p-6692.html) | 13.3" 6-color | SD card (SPI) + Internal flash | `seeedstudio_reterminal_e1004` | Official |
| [M5Stack M5Paper v1.1](https://docs.m5stack.com/en/core/m5paper_v1.1) | 4.7" 16-level grayscale | SD card (SPI) | `m5stack_m5paper_v11` | Community |

\* A driver board that takes more than one panel: you pick yours in the web flasher, or later under **Settings > General > Panel**. See [Choosing the panel](docs/BOARDS.md#choosing-the-panel).

- **Official**: the original author owns the board and tested changes on it (before this fork).
- **Community**: I don't have the board. Support was built from its documentation and is tested by users who have one, so a release can break it without my noticing; please [open an issue](https://github.com/aitjcize/esp32-photoframe/issues) if it does.
- **Untested**: built from the panel's documentation, but nobody has reported it working yet. If you have one, please [open an issue](https://github.com/aitjcize/esp32-photoframe/issues) with what you see.

Sensors, storage and known issues for each board are in [Board Notes](docs/BOARDS.md). Want a board added, or moved to Official? See [Donate a board](#donate-a-board-). Your driver board takes a panel that isn't listed? Panel support can be added on request: [open an issue](https://github.com/aitjcize/esp32-photoframe/issues/new) naming the board and the panel (its model number, usually printed on the panel's ribbon cable).

## Getting Started

### 1. Flash the firmware

Build and flash this fork from source: see [docs/DEV.md](docs/DEV.md). (The original project's [browser flasher](https://aitjcize.github.io/esp32-photoframe/#flash) installs *its* firmware, which has no sync mode.)

### 2. Connect it to WiFi

The frame starts a setup hotspot and shows a **Scan to connect WiFi** QR code. Scan it with your phone's camera to join the hotspot, then pick your network on the setup page that opens.

The frame only joins 2.4 GHz networks. [WiFi Setup](docs/WIFI_SETUP.md) has the details, setup from an SD card, and how to change the network later.

### 3. Open the web interface

Go to `http://photoframe.local` (or the frame's IP address) to add photos. The settings and the firmware update are on a page of their own, `http://photoframe.local/settings`, with a small **Settings** link in the footer, so they are out of the way once the frame is set up. A new frame asks once whether to take its time zone from your phone. The frame is reachable while it is awake; press its wake button if it is sleeping.

**Device password (optional):** off by default. Turn it on under **Settings > General > Advanced** to require a password for the web interface and the API. The image server and the Home Assistant integration then need the same password. It keeps casual visitors on a shared network out; it is not strong protection, since it travels over plain HTTP. See [API.md → Authentication](docs/API.md#authentication), which also explains how to clear a forgotten password.

### Buttons

| Board | Wake | Rotate | Clear |
|-------|------|--------|-------|
| Waveshare PhotoPainter | BOOT button | KEY button | — |
| Seeed Studio XIAO EE02 / EE03 / EE04 | Button 3 | Button 1 | Button 2 |
| Seeed Studio reTerminal E1001 / E1002 / E1003 | Green button | Left button | Right button |
| Seeed Studio reTerminal E1004 | Refresh button | Right button | Left button |
| M5Stack M5Paper | Centre (push) button | Left button | Right button (awake only) |

- **Wake**: wakes the frame and keeps it awake with the web interface running
- **Rotate**: shows the next image (from deep sleep: wakes, rotates, sleeps again)
- **Clear**: clears the display to white (from deep sleep: wakes, clears, sleeps again)

**Adding photos (sync)**: wake the frame from sleep with its wake button (**BOOT** on the PhotoPainter). With *Settings > Power > Show the frame's address* on, the screen shows a QR code for its web page: scan it with the phone's camera, or open `http://photoframe.local` (the name set under *Settings > General*). The code is skipped when the panel was refreshed less than 3 minutes before; the page still works. Add photos on the page, then tap **End Sync** (or press the wake button again). Ending is held back while a photo is still being saved or prepared, and the frame takes no more photos once the end is accepted. Then the picture comes back: at least 3 minutes after the code went up (the panel needs the rest), from the albums when photos were added, and the frame sleeps. With the setting off and no photos added, the screen is left alone. A frame that is already awake (USB power, or deep sleep off) needs no sync: the page works as it is. A short plain-language version is in the [user guide](docs/USER_GUIDE.md).

**Setting up WiFi again**: for a new network or a changed password, hold the Wake button for 5 seconds while the frame is awake (press it once first if the frame is sleeping). The frame forgets only its WiFi network and password, keeps every other setting, and restarts into the setup hotspot from [step 2](#2-connect-it-to-wifi).

## Power and Rotation

**Deep sleep (default)**: the frame sleeps between scheduled rotations and button presses, and a battery lasts months. The web interface is reachable only while it is awake. **Always-on** (deep sleep off in **Settings > General**) keeps it reachable, which suits Home Assistant, but a battery lasts days to weeks.

**Panel refresh limits**: the 7-color panel is refreshed at most once every 3 minutes and at least once every 24 hours, as its vendor asks. A schedule or a button press that comes sooner than 3 minutes after the last refresh is skipped. A frame whose schedule has no slot within a day (a weekly schedule, or auto rotate off) still wakes about every 23 hours (an hour short of the limit, for the timer's drift) to show the current picture again, without touching the network. The frame keeps the finished picture on its storage for this. If its clock was never set (a power cut and no Wi-Fi), the limits are kept by a counter that runs through sleep instead. Over USB it does the same without sleeping.

**Auto rotate** (**Settings > Auto Rotate**) shows a new picture on a schedule, in your time zone (set in **Settings > General**). A few plain choices come first: every few hours (1 to 12), twice a day, once a day, or once a week, with optional quiet hours (no changes at night). **More schedule options** folds open the detailed editor: several schedules, days of the week, minutes, and raw rules. The panel rules still hold whatever is chosen: never more often than every 3 minutes, and a redraw at least every 24 hours. The sources of the pictures:

- **Storage** rotates through photos stored on the frame (SD card or internal flash), randomly or in order.
- **URL** fetches a picture from a URL, such as the [image server](https://github.com/aitjcize/esp32-photoframe-server). A failed fetch keeps the current picture and shows the error in the settings. A sleeping frame whose fetches keep failing backs off, from 5 minutes up to 6 hours, rather than spending battery on every scheduled wake; a successful fetch or a button press resets it.

**Low battery badge**: when the battery drops below the threshold in **Settings > Power** (10% by default), a small empty-battery icon appears in the picture's top-right corner. It is never shown on USB power or while charging, and can be turned off.

**Firmware updates**: the frame checks GitHub for a new release once a day; install it from the **Firmware Update** card at the bottom of the web interface. With **Update firmware automatically** on (off by default), a sleeping frame installs a release on a scheduled wake after showing the next picture, but waits for a later day if the battery is below 3.6 V. Firmware that keeps crashing after an update is rolled back, and the frame won't install that version on its own again.

## AI Image Generation 🤖

The web interface can generate images from a text prompt with OpenAI (GPT Image) or Google Gemini (Nano Banana). Generation runs in your browser with your own API key, then the image is uploaded to the frame. Add your keys in **Settings > AI Generation**.

## Image Quality

**🎨 [Try the Interactive Demo](https://aitjcize.github.io/esp32-photoframe/)** - Drag the slider to compare algorithms in real-time with your own images!

<table>
<tr>
<td align="center"><b>Original Image</b></td>
<td align="center"><b>Stock Algorithm<br/>(on computer)</b></td>
<td align="center"><b>Stock Algorithm<br/>(on device)</b></td>
<td align="center"><b>Our Algorithm<br/>(on device)</b></td>
</tr>
<tr>
<td><a href="https://github.com/aitjcize/esp32-photoframe/raw/refs/heads/main/.img/sample.jpg"><img src=".img/sample.jpg" width="200"/></a></td>
<td><a href="https://github.com/aitjcize/esp32-photoframe/raw/refs/heads/main/.img/stock_algorithm_on_computer.bmp"><img src=".img/stock_algorithm_on_computer.bmp" width="200"/></a></td>
<td><a href="https://github.com/aitjcize/esp32-photoframe/raw/refs/heads/main/.img/stock_algorithm.bmp"><img src=".img/stock_algorithm.bmp" width="200"/></a></td>
<td><a href="https://github.com/aitjcize/esp32-photoframe/raw/refs/heads/main/.img/our_algorithm.png"><img src=".img/our_algorithm.png" width="200"/></a></td>
</tr>
<tr>
<td align="center">Source JPEG</td>
<td align="center">Theoretical palette<br/>(looks OK on screen)</td>
<td align="center">Theoretical palette<br/>(washed out on device)</td>
<td align="center">Measured palette<br/>(accurate colors)</td>
</tr>
</table>

**Why Our Algorithm is Better:**

- ✅ **Accurate Color Matching**: Uses actual measured e-paper colors
- ✅ **Automatic Calibration**: Built-in palette calibration tool adapts to your specific display
- ✅ **Better Dithering**: Floyd-Steinberg algorithm with measured palette produces more natural color transitions
- ✅ **No Over-Saturation**: Avoids the washed-out appearance of theoretical palette matching

The measured palette accounts for the fact that e-paper displays show darker, more muted colors than pure RGB values. By dithering with these actual colors, the firmware makes better decisions about which palette color to use for each pixel, resulting in images that look significantly better on the physical display. The automatic calibration feature allows you to measure and optimize the palette for your specific device.

📖 **[Read the technical deep-dive on measured color palettes →](docs/MEASURED_PALETTE.md)**

## Companion Projects

| Project | Description |
|---------|-------------|
| [**ha-esp32-photoframe**](https://github.com/aitjcize/ha-esp32-photoframe) | Home Assistant integration for control, monitoring, and automation |
| [**esp32-photoframe-server**](https://github.com/aitjcize/esp32-photoframe-server) | Image server aggregating many photo sources — Gallery uploads, Google Photos, Immich, Synology Photos, Unsplash, Pexels, Telegram bot, URL proxy, and AI generation (OpenAI/Gemini) — with date/time & weather overlays and smart collage. Can be run as a Home Assistant add-on. |
| [**epaper-image-convert**](https://github.com/aitjcize/epaper-image-convert) | CLI tool & npm library for e-paper image conversion with advanced dithering |

**Third party:** the [Puppet](https://github.com/balloob/home-assistant-addons/tree/main/puppet) Home Assistant add-on renders a dashboard as an image; use its URL as the frame's auto rotate URL.

## Troubleshooting

- **Can't find the WiFi network / won't connect**: the frame only supports 2.4 GHz networks.
- **"Wi-Fi password rejected" on the screen**: the network turned down the saved password and the frame keeps retrying it. If the password changed, hold the wake button for 5 seconds to set up WiFi again.
- **SD card not detected**: format it as FAT32, or try another card.
- **Device not detected when flashing**: put it in download mode (on the PhotoPainter: hold BOOT and press PWR).
- **Frame restarted on its own**: if the firmware crashed, **Settings > Maintenance > Last Crash** has a one-line record; **Copy Report** copies it for a bug report.
- **Board-specific issues**: see [Board Notes](docs/BOARDS.md#known-issues).

## For Developers

- **Building from source and flashing from the command line**: [DEV.md](docs/DEV.md)
- **REST API**: [API.md](docs/API.md)
- **Building your own image server**: the URL rotation fetch protocol (headers, authentication, `ETag` / `304` caching) is in [API.md → URL Rotation Fetch](docs/API.md#url-rotation-fetch)
- **Batch processing and a local image server**: the Node.js CLI in [process-cli](process-cli/README.md)
- **Image conversion library**: [epaper-image-convert](https://github.com/aitjcize/epaper-image-convert)
- **Decoding a crash report**: [DEV.md → Decoding a crash report](docs/DEV.md#decoding-a-crash-report)

## Donate a board 🎁 (original project)

Adding a board is far easier, and keeping it working far more reliable, with the hardware on my desk. If you'd like a board supported, or a Community board moved to Official, consider donating one: [open an issue](https://github.com/aitjcize/esp32-photoframe/issues/new) naming the board and saying you'd like to donate it, and I'll follow up there on where to send it.

## Support

If the original project is useful to you, consider supporting its author: ☕

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/aitjcize)

## License

MIT. See [LICENSE](LICENSE). The project started from Waveshare's ESP32-S3-PhotoPainter sample code.

## Credits

- Original PhotoPainter sample: Waveshare ESP32-S3-PhotoPainter
- E-paper drivers: Waveshare
- ESP-IDF: Espressif Systems
