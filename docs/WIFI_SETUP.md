# WiFi Setup

A frame with no WiFi network saved starts a setup hotspot and shows a
**Scan to connect WiFi** QR code on its screen. There are two ways to give it
your network. The frame only joins **2.4 GHz** networks.

## Setup hotspot and browser (recommended)

1. The frame's hotspot is named after it, e.g. `PhotoFrame - A1B2C3` (the
   suffix comes from the frame's MAC address). It is password-protected, with a
   new random password on every boot, so a look-alike hotspot nearby can't be
   the one you send your WiFi password to.
2. Scan the QR code on the frame's screen with your phone's camera: it joins
   the hotspot with the password filled in.
3. The setup page opens as a captive portal; if it doesn't, open
   `http://192.168.4.1`.
4. Pick your network and enter its password. The frame tests the connection
   and saves it only if it works.

## SD card (boards with an SD card slot)

1. Create a file named `wifi.txt` at the root of the SD card, or in a
   `config/` folder, containing:
   ```
   YourWiFiSSID
   YourWiFiPassword
   MyPhotoFrame
   ```
   - Line 1: network name (SSID)
   - Line 2: password
   - Line 3: frame name (optional, defaults to "PhotoFrame")
   - Plain text, no quotes or extra formatting
2. Insert the card and power on the frame. It reads the file, saves the
   network and connects.
3. The frame deletes `wifi.txt` once it has read it.

## Changing the WiFi network

For a new network or a changed password: while the frame is awake (press the
wake key once if it is sleeping), hold the wake key for 5 seconds. That is the
green button on the reTerminal E1002 and E1003, the Refresh button on the E1004,
Button 3 on the XIAO boards, BOOT on the PhotoPainter, and the centre button on
the M5Paper.

The frame forgets only its WiFi network and password and restarts into the
setup hotspot above. The setup page fills in its current name and
network settings, and every other setting is kept.

## "Wi-Fi password rejected"

When the network turns the saved password down, the frame shows a
**Wi-Fi password rejected** screen, keeps the password and tries again every
minute. It never opens the setup hotspot by itself, because a look-alike access
point can reject the password on purpose to push the frame into setup mode. If
the password really changed, hold the wake key for 5 seconds as above.
