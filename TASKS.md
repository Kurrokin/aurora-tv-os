# Tasks

Status: ✅ done and verified on the TV · 🟡 done in code, not deployed or not verified · 🔨 in progress · ⬜ not started · ⛔ declined

## Round 1 (original request)

- ✅ Channel ▲/▼ → brightness ±5
- 🟡 LIST (left of 0) → screen off that stays off in every app incl. YouTube (bound, not pressed yet)
- ✅ Alexa → brightness 0 (press again restores)
- 🟡 LG Channels (1043) → Eco picture mode (bound, not pressed yet)
- 🟡 Movies (1083) → fireworks screensaver (bound, not pressed yet)
- ✅ Launcher that looks like the user's screenshot (clock, date, weather, app dock)
- ✅ Daily Bing wallpaper
- ✅ Long-press OK on an app: Open / Move / Remove / Add apps
- ✅ Home button opens Aurora; Aurora opens at boot
- ✅ Screensaver after 15 s idle, never during video, HDMI or live TV
- ✅ ACR / ad hosts blocked (HDMI untouched). User should still turn off **Live Plus** in the TV menu.

## Round 2 (2026-11-26)

- 🟡 **[HIGH]** Screensaver popping up when switching screens and ignoring the remote
  - ✅ backend: own fireworks + `returnTo`, idle reset on app switch, lginputhook log as activity signal
  - ⬜ `app/main.js`: on any key during fireworks, relaunch `returnTo` (unless it's Aurora/home)
  - ⬜ deploy + verify: idle 15 s in the launcher → fireworks; press any key → back where you were
- 🟡 No brightness toast from the remote buttons
- 🟡 Eco button toggles back to the last non-Eco picture mode
- 🟡 Weather in Tel Aviv
- ⬜ Make everything smaller; move the clock block to a new spot every 2 minutes (OLED burn-in protection)
- 🔨 New look from the reference video
  - ✅ markup: `app/index.next.html` (pill tabs Home / Apps / Wallpapers, time pill, control-center button, frosted dock bar)
  - ⬜ `style.css` for the new layout (frosted glass on max 3 large elements for GPU cost; wide 16:9 app tiles)
  - ⬜ `main.js`: spatial (rect-based) focus navigation across the top bar, dock, grids and control center; long-press OK framework
  - ⬜ Control center (right side): picture-mode big tile (◀ ▶ cycles), network tile (`/status`), Eco tile, screensaver tile,
    wallpaper tile (OK = next, hold = gallery), brightness slider, round buttons (screen off, settings, inputs, apps, wallpapers, LG home)
  - ⬜ Apps view (grid of all apps) and Wallpapers view (Bing gallery from `GET /wallpapers`)
  - ⬜ Smoothness: no infinite wallpaper animation, 1080p wallpaper (backend already serves it), transforms only
  - ⬜ Replace `index.html` with `index.next.html` when done
- 🟡 Wallpaper swap backend (`POST /wallpaper`, `GET /wallpapers`)
- ⬜ **Debloat** — waiting for the user to approve the list. Plan:
  - User apps (can be uninstalled; back up the app folder to `/media/developer/aurora/backup/<id>.tar.gz` first):
    Apple TV, Disney+ (two copies: `disneyplus` and `com.disney.disneyplus-prod`), PlxNative, Watched Stream, Homebrew Channel Updater
  - Built-in LG apps can't be uninstalled (read-only `/usr`). Option: hide/disable at boot by bind-mounting, fully reversible.
    Candidates: ad overlays (`adapp`, `adoverlay*`, `adhdmi1-4`, `overlaycontainer*`, `videoads`), food-delivery overlays,
    `aipromotion`, `sportsalarm`, `store-demo`, `sync-demo`, `helpandtips`, `homeoffice`, `seniorhome`, `kidshome`,
    `livedmost`, `liveginga`, `crb`, `masterbrand`, `lifeonscreen` (LG Gallery+), `sportsteamsettings`, `homeconnect`
- ⛔ Movie/TV search header playing from watched.cx (unlicensed streaming). Offered instead: search that opens Jellyfin / official apps.

## Ideas / later

- Map the gear/Settings button to open Aurora's control center when Aurora is in front
- Sleep timer tile in the control center
- Per-app idle exceptions in `config.json` (`idleIgnoreApps`)
