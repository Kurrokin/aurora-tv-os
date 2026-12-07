# Aurora 2.4.0

- **TV submenu rebuilt** on the same layout (rail, spotlight, titled rows, title pages with episodes, Search, Watchlist) and
  the same Watched API. Rows and pages glide with composited transforms, artwork loads near the screen, and pages seen in a
  session open at once; Watched's Home is read in the background after the launcher starts.
- **Liquid Glass, one material**: panels, dialogs, settings, menus, notes, the input picker and the TV submenu use the same
  glass as Quick Settings and the dock (blurred wallpaper under a neutral tint; neutral graphite over apps and HDMI).
- **Second clock and temperature** beside the Home and Quick Settings clocks (21 cities).
- **Faster, smoother Quick Settings and panels**: shorter entrances, exits that fade and slide, and a sliding drawer in the
  overlay over HDMI and apps.
- **Glass TV settings**: a Quick Settings button that gives Aurora's settings and the TV's own Settings app the Liquid Glass
  look (bind-mounted, reversible, nothing in the firmware changes).
- **Always start on Aurora** after a restart or when the TV turns on, instead of the last HDMI input.
- **Faster launcher start**: no PC catalog or Plex reads unless the previous PC appearance is chosen, the TV header no longer
  waits for Watched, scripts load in idle moments, and the boot-time privacy pass yields the CPU.
- **PC player**: the upstream checks now match its Small subtitle default and local language settings; the package carries the
  Stop question and the Green key.

Physical checks still open on the C4 are listed in TASKS.md.
