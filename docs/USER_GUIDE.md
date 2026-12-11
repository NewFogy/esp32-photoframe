# Your photo frame: a short guide

For anyone using the frame. No tools needed, just a phone. The buttons are
named for the Waveshare PhotoPainter (the **BOOT** button wakes it, the **KEY**
button shows the next picture). Other boards have a wake button and a next
button too: see the button table in the [README](../README.md).

## Put new photos on the frame

1. Press the **BOOT** button while the frame is asleep. After a little while
   the screen shows a square code and the words "Add Photos".
2. Point your phone's camera at the code and open the link. Your phone and the
   frame must be on the same Wi-Fi. (No camera, or no code on the screen? Open
   `http://photoframe.local` in your phone's browser. If you gave the frame
   another name in the settings, use that name instead.)
3. Above the photo area, pick the album the photos go to. An album marked
   **On display** is shown on the frame. One marked **Storage** is only kept.
4. Tap **Tap to choose photos** and pick as many as you like. Each photo shows
   how far along it is. The phone does the hard work of preparing the pictures,
   so give it a minute for a big batch, and keep the page open.
5. When every photo is done, tap **End Sync** (or press **BOOT** again). The
   button waits while a photo is still being saved, and the frame takes no
   more photos once you have ended.
6. The picture comes back 3 minutes after the code appeared (the screen needs
   the rest of that time), and the frame goes to sleep. If you added photos,
   it picks from the albums that are on display.

The code is skipped when the screen was changed less than 3 minutes before.
The page still works: open the address as in step 2. If you turned the code off
in the settings and added no photos, the screen is left as it was.

A frame that is plugged in and awake does not need any of this: just open the
address and add photos.

## Albums: "On display" and "Storage"

Photos live in albums. A ticked album is **On display**: the frame rotates
through its photos. An album that is not ticked is **Storage**: the photos
are kept, but not shown. Tick and untick as you like.

## How a photo looks

Open a single photo (choose just one) and fold open **Photo style and
adjustments** under the picture: Balanced is the default, Vivid and Soft are
other looks, Grayscale takes the colour out. Your choice applies to the photos
you add next, until you reload the page.

## Settings

The first page is only for photos. The frame's settings (how often the
picture changes, Wi-Fi, the time zone, updates) are on their own page: tap the
small **Settings** link at the very bottom. You will rarely need it after the
first setup. A new frame asks once, at the top of the photo page, whether to
use your phone's time zone: tap **Yes, set it**.

## When does the picture change?

On the settings page (the small **Settings** link at the bottom), open the
**Auto Rotate** tab. Pick how often: every few hours, twice a day, once a day
or once a week. For "every few hours" you can switch on **Quiet hours**, so the
picture does not change at night. The page says in words what you picked and
when the next changes are. The times follow the frame's time zone. Whatever you
pick, the frame also redraws its picture about once a day: the screen needs it.

## Change the picture now

Press the **KEY** button, or the round arrow at the top of the page. The frame
shows the next picture. If the screen was changed less than 3 minutes ago, the
frame leaves it alone (the page says how long to wait; the button does not
change anything).

## Why does the screen take so long?

This kind of screen is slow: about 25 seconds, with a lot of flashing, to
draw one picture. That is normal.

It is also kept safe. The screen is refreshed **at most once every 3 minutes**
and **at least once a day**. A frame that has nothing scheduled still shows its
picture again about every 23 hours.

## Things that go wrong

- **The page won't open.** The frame sleeps most of the time and the page
  only works while it is awake. Press **BOOT**, wait a little, try again.
- **The code never appears.** The screen was changed less than 3 minutes ago,
  so it is left alone. Open the address by typing it, as in step 2.
- **End Sync won't work.** A photo is still being saved or prepared. Wait for it
  to finish. A photo that failed can be tried again or removed from the list.
- **"Device is asleep" on the page.** The frame has gone to sleep. Press
  **BOOT** to wake it, then tap **Try again**.
- **New Wi-Fi or a new password.** Press **BOOT** once to wake the frame, then
  hold it for 5 seconds. The frame forgets only its Wi-Fi and shows the setup
  code. See [WiFi Setup](WIFI_SETUP.md).

More detail: the [README](../README.md).
