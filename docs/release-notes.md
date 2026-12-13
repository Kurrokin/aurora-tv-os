# Aurora 2.5.6

- System settings and the version popup show the version from the installed package.
- Home requests apps immediately and can show saved dock icons while the TV services start. The launcher loads 23% fewer bytes of HTML, CSS and JavaScript up front.
- Quick Settings starts reading picture and network state when it opens. The drawer defers expensive drawing until the slide finishes. A second press can reverse the slide without losing focus.
- Apps, wallpapers and the dock reuse existing tiles. The settings editor loads on demand. PC library requests share results for up to 30 seconds, and solo fireworks stop rendering during quiet gaps.
- Watched 26 remains the default TV tab. Browser and Live TV remain available in Launcher settings.

Deployed to the C4 on December 13 with HDMI 3 left in front. The [physical C4 checks](https://github.com/Kurrokin/aurora-tv-os/blob/v2.5.6/docs/verification/2.5.6.md) include 67 passing tests and measurements in a background WebAppMgr frame. Full restart time and visible animation smoothness still require a live check.

## Earlier releases

# Aurora 2.5.5

- **TV submenu removed; the TV tab opens the browser, or Live TV by choice** (2026-12-12, the owner's request). The TV tab opens watched.cx in
  LG's web browser. The TV submenu, the Watched player, the standalone Watched app, the Watched relay and the TV tab's app and
  PlxNative modes are gone from the code and the TV, and the TV tab's Streaming theme setting with them. Settings that no longer exist
  are dropped at start. Later the same day the TV tab got a choice in Launcher settings > TV & streaming > **TV tab**: Browser (the default) or Live TV. The C4 stays on Browser, and Live TV is blocked there. A new TV submenu is planned. Evidence: docs/verification/2.5.5.md, "TV submenu removed".
- **Launcher settings pages, four designs**: every settings page (Appearance, Home & header, Quick Settings and the rest) comes in
  **Split view** (the default: the category on the left, its settings in named groups on the right, each with a line that says
  what it does), **Tiles**, **Sidebar** (every category down the left) or **Classic** (the look before 2.5.5). Choose in
  Launcher settings > Appearance > **Settings pages**. On / Off settings are drawn as switches. The main Launcher settings list
  is unchanged.
- **Remote buttons picture**: redrawn after the owner's own remote: power, 1–9, LIST / 0 (Quick Access) / AD/SAP, the volume and
  channel rockers with mute and the microphone, Home and Input, the wheel, BACK and Settings, the four colour keys, and NETFLIX,
  Apps, Disney+, VIVO go, LG Channels and alexa. **Apps** and **••• (AD/SAP)** can now be remapped too. Every button's code
  was checked with the owner's remote: LIST sends 362, ••• 994, Apps 1038 and VIVO go 1083.
- **PC player: Next episode** in the player bar for the episodes Aurora groups from file names in the Torrents library (Plex keeps
  those files as films with no next episode). Next plays the following file straight away; the PC player stays open in between.
- **PC player checks**: the "failed" check of 2.5.3 was an upstream self-test that prints a failure on purpose; the run passed.
- **SSH not reachable** (reproduced 2026-12-12: the TV stayed on Wi-Fi but the PC could not reach it for five minutes): every 15 s the
  TV now pings its router and announces its address, and logs `LAN: router … answers / does not answer`.
- **Remote picture**: the channel ▲ ▼ arrows are drawn (the TV's fonts lacked the characters used before).
- **Sidebar design** now replaces the main Launcher settings menu too (hold OK on a category to move it).
- **Quick Settings** is as in 2.5.4: the faster and smoother attempts of this release were taken back at the owner's request.
- **Theme name**: the saved theme "Default" is now called **Default**.
- **After a restart**: Aurora is steady at about 58 s instead of 101 s; it was closed and reopened four times while the TV started.
- **Deploy** goes ahead with Aurora on screen and reopens it.

Evidence: docs/verification/2.5.5.md.

# Aurora 2.5.4

- **PC player**: when a film ends and nothing is in front, Aurora opens its PC submenu instead of staying black. An input in front
  makes Aurora wait for the player to quit first.
- **Screensaver after a pause**: moving the pointer no longer restarts the wait. New setting **After a title is paused** (15 s to 10 min,
  or the same as the screensaver delay). BACK while the screensaver is up only ends it.
- **Launcher settings**: one **Power** entry with Restart the TV and Turn off the TV. Hold OK on a category to move it (Reorder
  categories removed).
- **Picture mode**: the name follows the preset you chose. **Show all presets** lists every kind of picture; presets can be hidden.
- **Remote buttons**: a picture of the remote. Hover a button to see what it does; OK changes it (the TV's own, nothing, or an Aurora action).
- **Pixel Cleaning**: the quick-menu hint shows when it last completed.
- **Logs**: `logs/aurorad.log` on the TV keeps the power, network and SSH lines across restarts. `tools/wake-tv.ps1` wakes a TV in
  standby from `deploy.ps1`.

Evidence: docs/verification/2.5.4.md. Not verified there: the SSH failure itself, a pause with the remote held, other apps than the
PC player, Wake-on-LAN on the C4, a real press on a remapped button, and Dolby Vision on screen.

# Aurora 2.5.3

- **Turn off the TV** in Launcher settings, next to Restart: every open app (the browser, the PC player, streaming apps)
  is closed first, so nothing is left running.
- **Remote buttons** in Launcher settings: Aurora's button layout on or off, all at once or one button at a time, and each
  button says what Aurora makes it do. Off gives the button back to the TV.
- **Send a report to GitHub** (Launcher settings > System), and a report by itself after the TV restarted from a kernel
  fault. Reports are cleaned for the public repository (addresses, titles, keys removed).
- **Caps key** on the launcher keyboard (picture preset names).
- **Updater** reads releases without a token now that the repository is public.
- **PC player**: a film started from Aurora's PC submenu goes back there when it ends, and the screen stays black between
  Aurora and the film (no PC player Home in between).
- **Since 2.5.0**: Quick Settings over the TV submenu, the screensaver keeps the screen and starts 15 s after a pause,
  Watch on watched.cx, a memory guard against the out-of-memory restarts, captions through the backend, a 1920x1080
  wallpaper copy, a faster cold start (about 42 s).

Checks on the LG C4 are in docs/verification/ and TASKS.md.
