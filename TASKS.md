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
  - 🟡 `app/main.js`: any key / click / wheel during fireworks relaunches `returnTo`
  - ⬜ deploy + verify: idle 15 s in another app → fireworks; press any key → back where you were
- 🟡 No brightness toast from the remote buttons
- 🟡 Eco button toggles back to the last non-Eco picture mode
- 🟡 Weather in Tel Aviv
- 🟡 Everything smaller; clock moves every 2 minutes
- 🟡 New look from the reference video (v1.1.0; tested in desktop Chromium only)
  - ✅ markup, styles, spatial focus navigation, long-press OK, control center, Apps and Wallpapers views
  - ✅ `index.next.html` is now `index.html`
  - ⬜ deploy, then run the TV checklist in HANDOFF.md
- 🟡 Wallpaper swap backend (`POST /wallpaper`, `GET /wallpapers`)
- 🟡 **Debloat**: script written (`tv/debloat.sh` + `tv/debloat.conf`), tested on a fake filesystem only, **never run on the TV**
  - ⬜ run `debloat.sh plan` on the TV and review the matches
  - ⬜ **user approves the list**
  - ⬜ `debloat.sh apply --yes`, reboot, check that everything still works
  - User apps in the list (backed up to `/media/developer/aurora/backup/`, then uninstalled): Apple TV, Disney+ (two copies),
    PlxNative, Watched Stream, Homebrew Channel Updater
  - Built-in LG apps (hidden with a bind mount, reversible): ad overlays, `aipromotion`, `sportsalarm`, `store-demo`, `sync-demo`,
    `helpandtips`, `homeoffice`, `seniorhome`, `kidshome`, `livedmost`, `liveginga`, `crb`, `masterbrand`, `lifeonscreen`,
    `sportsteamsettings`, `homeconnect`. "Food-delivery overlays" are **not** in the list: their app IDs aren't known.
- ⛔ Movie/TV search header playing from watched.cx (unlicensed streaming). Offered instead: search that opens Jellyfin / official apps.

## Round 3 (2026-11-27)

All 🟡: tested in desktop headless Chromium against a fake TV and a fake TMDB, **not on the TV**.

- 🟡 HDMI shortcuts above the app bar (PS5 / PC / streamer icons, hold OK to change or hide)
- 🟡 Themes: Classic and Glass (from the reference video)
- 🟡 “hello” greeting, new control center, Wi-Fi list, volume and picture panels
- 🟡 Sleep time picker, Do Not Disturb, notification banners
- 🟡 Profiles, recent apps (hold BACK), Aurora settings
- 🟡 Search, content shelf and Cinema Mode (need the user's TMDB key: `tv/TMDB_KEY.txt`)
- 🟡 Backend refuses requests from ordinary websites
- ⬜ deploy and run the TV checklist in HANDOFF.md (items 8-13 are new)

## Ideas / later

- 🟡 Control center from a remote button: `tvctl.sh control-center` works in tests. **Not bound** to a button yet, because the
  Settings/gear button ID is unknown (read it from the hook log, then add it to `tv/keybinds.json`)
- 🟡 Sleep timer tile in the control center
- 🟡 Per-app idle exceptions: `idleIgnoreApps` in `tv/config.json` (list of app IDs)

## Waiting on the user (needs the TV or a decision)

1. Deploy (`sh build.sh`, then `.\deploy.ps1`) and run the TV checklist in HANDOFF.md
2. Press LIST, LG Channels and Movies to confirm those bindings
3. Turn off **Live Plus** in the TV menu
4. Approve the debloat list
5. Create a TMDB key if you want search and Cinema Mode
6. Say which device is on which HDMI port if the icons are wrong (or change them with hold OK)
